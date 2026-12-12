import { useEffect, useId, useMemo, useRef, useState } from "react"
import { EditorView } from "@codemirror/view"
import { closeCompletion, completionStatus } from "@codemirror/autocomplete"
import { ChartModal } from "../ui/chart-modal"
import { Input } from "../ui/input"
import { Typography } from "../ui/typography"
import { SeriesFilterInput } from "../series-filter/series-filter-input"
import { matchesSearch, splitLabels } from "./key-picker-data"
import type { PromqlNameLookup, PromqlNamePage } from "@common/src/timeseries-promql"
import type { LabelStatsFetcher } from "../metrics-explorer/explorer-data"
import type { RangeSeriesResult } from "@/state/valkey-features/range/rangeRequests"
import { cn } from "@/lib/utils"

export interface KeyPickerSource {
  // TS.MGET WITHLABELS for a selector.
  findSeries: (selector: string) => Promise<RangeSeriesResult>
  // Completion and the metrics explorer for the selector, as in the Cardinality Explorer.
  lookupNames: (lookup: PromqlNameLookup) => Promise<PromqlNamePage>
  labelStats: LabelStatsFetcher
  // The page's last selector, and where a new one is reported.
  selector: string
  onSelectorChange: (selector: string) => void
}

interface KeyPickerDialogProps {
  open: boolean
  source: KeyPickerSource
  onPick: (key: string) => void
  onClose: () => void
}

const SEARCH_DELAY_MS = 400

const chip = "rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-xs"

function OpenPicker({ source, onPick, onClose }: Omit<KeyPickerDialogProps, "open">) {
  const [result, setResult] = useState<RangeSeriesResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [text, setText] = useState("")
  const [active, setActive] = useState(-1)
  const contentRef = useRef<HTMLDivElement>(null)
  const latest = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const sourceRef = useRef(source)
  sourceRef.current = source
  const listId = useId()

  // Only the latest search's answer is shown; an empty selector clears the list.
  const search = (selector: string) => {
    clearTimeout(timer.current)
    const request = ++latest.current
    if (!selector.trim()) {
      setResult(null)
      setError(null)
      setSearching(false)
      return
    }
    setSearching(true)
    sourceRef.current.findSeries(selector).then(
      (found) => {
        if (request !== latest.current) return
        setResult(found)
        setError(null)
        setSearching(false)
        setActive(-1)
      },
      (err: unknown) => {
        if (request !== latest.current) return
        setResult(null)
        setError(err instanceof Error ? err.message : String(err))
        setSearching(false)
      },
    )
  }
  const searchRef = useRef(search)
  searchRef.current = search

  // A selector carried over from an earlier open is searched at once. Unmounting drops any answer
  // still on its way.
  useEffect(() => {
    if (sourceRef.current.selector.trim()) searchRef.current(sourceRef.current.selector)
    return () => {
      latest.current = -1
      clearTimeout(timer.current)
    }
  }, [])

  const changeSelector = (selector: string) => {
    source.onSelectorChange(selector)
    clearTimeout(timer.current)
    if (!selector.trim()) search(selector)
    else timer.current = setTimeout(() => searchRef.current(selector), SEARCH_DELAY_MS)
  }

  const { common, distinct } = useMemo(() => splitLabels(result?.rows ?? []), [result])
  const shown = useMemo(() => (result?.rows ?? []).filter((row) => matchesSearch(row, text)), [result, text])
  const activeRow = active >= 0 && active < shown.length ? shown[active] : null

  const move = (step: number) => {
    const next = Math.min(Math.max(active + step, 0), shown.length - 1)
    setActive(next)
    document.getElementById(`${listId}-${next}`)?.scrollIntoView?.({ block: "nearest" })
  }

  const countText = result && (result.total > result.rows.length
    ? `Showing the first ${result.rows.length.toLocaleString()} of ${result.total.toLocaleString()} series`
    : `${result.total.toLocaleString()} series`)

  const message = (body: string) => <Typography className="py-6 text-center" variant="bodySm">{body}</Typography>

  return (
    <ChartModal
      onClose={onClose}
      onEscapeKeyDown={(e) => {
        // Escape with completions showing closes the completions, not the picker. The dialog sees
        // Escape before the editor does, and keeping the dialog open stops the editor seeing it at
        // all, so the completions are closed here.
        const dom = contentRef.current?.querySelector<HTMLElement>(".cm-editor")
        const view = dom ? EditorView.findFromDOM(dom) : null
        if (view && completionStatus(view.state) !== null) {
          closeCompletion(view)
          e.preventDefault()
        }
      }}
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        contentRef.current?.querySelector<HTMLElement>(".cm-content, textarea")?.focus()
      }}
      open
      subtitle="Write a series selector, then pick a series."
      title="Pick a key"
    >
      {/* React bubbles events out of the portal to the host's tree, so a submit in here stops before
          it reaches a form the key field sits in. */}
      <div className="flex max-h-[70vh] flex-col gap-3" onSubmit={(e) => e.stopPropagation()} ref={contentRef}>
        <div className="flex flex-col gap-1.5">
          <SeriesFilterInput
            aria-label="Series selector"
            labelStats={source.labelStats}
            lookupNames={source.lookupNames}
            onChange={changeSelector}
            onExplorerAccept={(selector) => search(selector)}
            onSubmit={() => search(sourceRef.current.selector)}
            placeholder={"go_threads{pod=\"coredns-94lv9sr2wz-z2mvv\"}"}
            value={source.selector}
          />
          {error && <span className="break-all text-sm text-destructive" role="alert">{error}</span>}
        </div>

        {!error && !source.selector.trim() && message("Write a series selector to find keys, e.g. go_threads{pod=\"…\"}.")}

        {!error && source.selector.trim() && result && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Typography variant="bodySm">{countText}</Typography>
              {searching && <Typography className="text-muted-foreground" variant="bodyXs">Searching…</Typography>}
            </div>
            {common.length > 0 && result.rows.length > 1 && (
              <div className="flex max-h-20 flex-wrap items-center gap-1.5 overflow-y-auto">
                <Typography variant="bodyXs">All share:</Typography>
                {common.map(([name, value]) => <span className={chip} key={name}>{name}={value}</span>)}
              </div>
            )}
            {result.rows.length === 0 ? message("No series match this selector.") : (
              <>
                <Input
                  aria-activedescendant={activeRow ? `${listId}-${active}` : undefined}
                  aria-controls={listId}
                  aria-expanded
                  aria-label="Search keys and labels"
                  onChange={(e) => {
                    setText(e.currentTarget.value)
                    setActive(-1)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                      e.preventDefault()
                      move(1)
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault()
                      move(-1)
                    } else if (e.key === "Enter") {
                      e.preventDefault()
                      if (activeRow) onPick(activeRow.key)
                    }
                  }}
                  placeholder="Search keys and labels"
                  role="combobox"
                  spellCheck={false}
                  value={text}
                />
                {shown.length === 0 ? message(result.total > result.rows.length
                  // The search box filters only the series listed, so say so when there are more.
                  ? `None of the first ${result.rows.length.toLocaleString()} series match the search. Narrow the selector to search the rest.`
                  : "No series match the search.") : (
                  <ul aria-label="Matching series" className="min-h-0 flex-1 overflow-y-auto rounded-md border" id={listId} role="listbox">
                    {shown.map((row, i) => (
                      <li
                        aria-selected={i === active}
                        className={cn(
                          "flex cursor-pointer flex-wrap items-center gap-1.5 border-b px-3 py-1.5 last:border-b-0 hover:bg-muted",
                          i === active && "bg-accent",
                        )}
                        id={`${listId}-${i}`}
                        key={row.key}
                        onClick={() => onPick(row.key)}
                        role="option"
                      >
                        <span className="mr-1 break-all font-mono text-sm">{row.key}</span>
                        {distinct.filter((name) => row.labels[name] !== undefined).map((name) => (
                          <span className={chip} key={name}>{name}={row.labels[name]}</span>
                        ))}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </>
        )}

        {!error && source.selector.trim() && !result && searching && message("Searching…")}
      </div>
    </ChartModal>
  )
}

// Finds a RANGE key by its labels: a series selector, the series it matches, and a pick.
// Mounted only while open, so each open starts from the page's last selector with a fresh list.
export function KeyPickerDialog({ open, ...props }: KeyPickerDialogProps) {
  return open ? <OpenPicker {...props} /> : null
}

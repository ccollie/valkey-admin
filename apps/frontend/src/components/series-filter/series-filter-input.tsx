import { useEffect, useMemo, useRef, useState } from "react"
import CodeMirror from "@uiw/react-codemirror"
import { BookOpen, Filter } from "lucide-react"
import { ValkeyPrometheusClient } from "../promql-query/promql-codemirror"
import { MetricsExplorerDialog } from "../metrics-explorer/metrics-explorer-dialog"
import { Button } from "../ui/button"
import { filterEditorExtensions } from "./series-filter-extensions"
import { applyExplorerResult, explorerTarget, type ExplorerTarget } from "./explorer-target"
import type { EditorView } from "@codemirror/view"
import type { PromqlNameLookup } from "@common/src/timeseries-promql"
import type { LabelStatsFetcher } from "../metrics-explorer/explorer-data"
import { cn } from "@/lib/utils"

interface SeriesFilterInputProps {
  value: string
  onChange: (value: string) => void
  // Runs on Enter, or Mod-Enter when multiline.
  onSubmit: () => void
  // Fetches names for completion; leave it out to only highlight and lint.
  lookupNames?: (lookup: PromqlNameLookup) => Promise<string[]>
  // Fetches TS.LABELSTATS for a selector; passing it shows the metrics explorer icon.
  labelStats?: LabelStatsFetcher
  // One selector per line, each its own FILTER argument (split them with filterArgs).
  multiline?: boolean
  // Called with the whole new value once a selector accepted from the metrics explorer is in place.
  onExplorerAccept?: (value: string) => void
  placeholder?: string
  "aria-label": string
  className?: string
}

// The text the explorer opened on, and the part of it an accepted selector replaces.
interface OpenExplorer {
  doc: string
  target: ExplorerTarget
}

// An editor for FILTER series selectors: highlighting, completion from the server, and the
// server's parse errors shown inline before the query runs.
export function SeriesFilterInput({
  value,
  onChange,
  onSubmit,
  lookupNames,
  labelStats,
  multiline = false,
  onExplorerAccept,
  placeholder,
  "aria-label": ariaLabel,
  className,
}: SeriesFilterInputProps) {
  // The extensions are built once per configuration, so they reach the latest callbacks through refs.
  const submitRef = useRef(onSubmit)
  submitRef.current = onSubmit
  const lookupRef = useRef(lookupNames)
  lookupRef.current = lookupNames
  const completes = lookupNames !== undefined
  const viewRef = useRef<EditorView | null>(null)
  const [explorer, setExplorer] = useState<OpenExplorer | null>(null)
  const explorerOpen = explorer !== null
  const explorerOpened = useRef(false)

  const extensions = useMemo(
    () =>
      filterEditorExtensions({
        ariaLabel,
        multiline,
        placeholder,
        // Caches lookups for the editor's life, as the PromQL editor does.
        names: completes ? new ValkeyPrometheusClient((lookup) => lookupRef.current!(lookup), () => []) : undefined,
        submit: () => submitRef.current(),
      }),
    [ariaLabel, multiline, placeholder, completes],
  )

  // Focus goes back to the editor once the dialog has unmounted; until then its focus trap takes it away.
  useEffect(() => {
    if (explorerOpen) explorerOpened.current = true
    else if (explorerOpened.current) viewRef.current?.focus()
  }, [explorerOpen])

  // The text and cursor the explorer works from; without an editor, the cursor is at the end.
  const current = () => {
    const view = viewRef.current
    const doc = view ? view.state.doc.toString() : value
    return { doc, cursor: view ? view.state.selection.main.head : doc.length }
  }

  const openExplorer = () => {
    const { doc, cursor } = current()
    setExplorer({ doc, target: explorerTarget(doc, cursor, multiline) })
  }

  const acceptExplorer = (text: string) => {
    if (!explorer) return
    const { doc, cursor } = current()
    // The text changed under the dialog, so the range found on opening may no longer be the selector.
    const target = doc === explorer.doc ? explorer.target : explorerTarget(doc, cursor, multiline)
    let next = doc.slice(0, target.from) + text + doc.slice(target.to)
    if (viewRef.current) {
      applyExplorerResult(viewRef.current, target, text)
      next = viewRef.current.state.doc.toString()
    } else {
      onChange(next)
    }
    setExplorer(null)
    onExplorerAccept?.(next)
  }

  return (
    <div
      className={cn(
        "flex min-w-0 items-start gap-2 rounded-md border border-input bg-white px-3 shadow-xs dark:bg-input/30",
        "transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50",
        className,
      )}
    >
      <Filter className="mt-2.5 shrink-0 text-muted-foreground" size={16} />
      <CodeMirror
        aria-label={ariaLabel}
        basicSetup={false}
        className="min-w-0 flex-1 text-sm"
        extensions={extensions}
        onChange={onChange}
        onCreateEditor={(view) => (viewRef.current = view)}
        theme="none"
        value={value}
      />
      {labelStats && (
        <>
          <Button
            aria-label="Open metrics explorer"
            className="-mr-1.5 mt-1.5 size-6 self-start text-muted-foreground hover:text-foreground"
            onClick={openExplorer}
            size="icon"
            title="Open metrics explorer"
            type="button"
            variant="ghost"
          >
            <BookOpen size={16} />
          </Button>
          <MetricsExplorerDialog
            initialText={explorer?.target.text ?? ""}
            labelStats={labelStats}
            onAccept={acceptExplorer}
            onClose={() => setExplorer(null)}
            open={explorerOpen}
          />
        </>
      )}
    </div>
  )
}

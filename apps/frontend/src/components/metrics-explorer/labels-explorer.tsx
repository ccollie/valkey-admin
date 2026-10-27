// Ported from Prometheus web/ui/mantine-ui/src/pages/query/MetricsExplorer/LabelsExplorer.tsx (Apache-2.0).
import { useState, type ReactNode } from "react"
import { ArrowLeft, Check, Copy } from "lucide-react"
import { Alert } from "../ui/alert"
import { Button } from "../ui/button"
import { ButtonGroup } from "../ui/button-group"
import { Skeleton } from "../ui/skeleton"
import { copyToClipboard } from "../timeseries-chart/copy-matcher"
import { LabelTableRow } from "./label-row"
import { MatcherPill } from "./matcher-pill"
import { useLabelsExplorerData } from "./use-labels-explorer-data"
import { formatSelector, hasPositiveMatcher, removeMatcher, setLabelMatcher, type ExplorerSelector } from "./explorer-selector"
import type { LabelSort, LabelStatsFetcher } from "./explorer-data"
import { cn } from "@/lib/utils"

const SORT_OPTIONS = [
  { value: "cardinality", label: "By cardinality" },
  { value: "alphabetic", label: "Alphabetic" },
]

export const UNSUPPORTED_MESSAGE = "The metrics explorer needs TS.LABELSTATS from the valkey-timeseries module."

// A table header cell that stays put while the rows scroll under it; callers add its `top`. The rule under it is an
// inset shadow, since a collapsed table's borders scroll away with the rows rather than staying on the pinned cells.
export const PINNED_HEADER_CELL =
  "sticky z-10 bg-white px-4 py-2 font-semibold shadow-[inset_0_-2px_0_var(--color-border)] " +
  "dark:bg-tw-dark-primary dark:shadow-[inset_0_-2px_0_var(--color-tw-dark-border)]"

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-20 shrink-0 font-semibold">{label}</span>
      {children}
    </div>
  )
}

interface LabelsExplorerProps {
  selector: ExplorerSelector
  labelStats: LabelStatsFetcher
  onChange: (selector: ExplorerSelector) => void
  onBack: () => void
  onUse: (selector: ExplorerSelector) => void
}

// Narrows a selector by its labels: shows each label's values under the current matchers and
// lets the user add, change and remove matchers.
export function LabelsExplorer({ selector, labelStats, onChange, onBack, onUse }: LabelsExplorerProps) {
  const [sort, setSort] = useState<LabelSort>("cardinality")
  // Labels the user opened or closed. The rest start closed, except those with matchers. Kept here rather than in
  // the rows, which remount on every selector change, so a label stays as the user left it.
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  const { status, refreshing, totalSeries, rows, error, expand } = useLabelsExplorerData(selector, labelStats, sort)
  const text = formatSelector(selector)
  const positive = hasPositiveMatcher(selector)

  const remove = (index: number) => {
    // A selector with no metric and no matchers selects nothing: back to the metric list.
    if (selector.metric === null && selector.matchers.length === 1) onBack()
    else onChange(removeMatcher(selector, index))
  }

  let results: ReactNode
  if (!positive) {
    results = <p className="py-6 text-center text-muted-foreground">Add a filter that selects a value, or pick a metric</p>
  } else if (status === "error" && error) {
    results = <Alert variant="destructive">{error.unsupported ? UNSUPPORTED_MESSAGE : error.message}</Alert>
  } else if (status === "loading") {
    results = (
      <div className="flex flex-col gap-3">
        {Array.from({ length: 10 }, (_, i) => <Skeleton className="h-10 w-full" key={i} />)}
      </div>
    )
  } else {
    results = (
      <table className={cn("w-full transition-opacity", refreshing && "opacity-50")}>
        <thead>
          <tr className="text-left">
            <th className={cn(PINNED_HEADER_CELL, "top-0")}>Label</th>
            <th className={cn(PINNED_HEADER_CELL, "top-0")}>Values</th>
          </tr>
        </thead>
        {/* Keyed by the selector so each change closes open editors and expanded lists. */}
        <tbody key={text}>
          {rows.map((row) => {
            const open = toggled[row.name] ?? row.matchers.length > 0
            return (
              <LabelTableRow
                key={row.name}
                onApply={(matcher) => onChange(setLabelMatcher(selector, matcher))}
                onExpand={() => expand(row.name)}
                onPick={(value) => onChange(setLabelMatcher(selector, { label: row.name, op: "=", value }))}
                onRemove={(matcher) => remove(selector.matchers.indexOf(matcher))}
                onToggle={() => setToggled({ ...toggled, [row.name]: !open })}
                open={open}
                row={row}
              />
            )
          })}
        </tbody>
      </table>
    )
  }

  return (
    // Shrinks to the dialog's height so the header stays put and only the label table scrolls.
    <div className="flex min-h-0 flex-col gap-4 text-sm">
      <div className="flex shrink-0 flex-col gap-3">
        <Field label="Selector:">
          <code className="min-w-0 flex-1 rounded-md border bg-muted px-2.5 py-1 font-mono break-all dark:border-tw-dark-border">
            {text}
          </code>
          <Button disabled={!positive} onClick={() => onUse(selector)} size="sm">
            <Check />
            Use selector
          </Button>
          <Button onClick={() => copyToClipboard(text, "selector")} size="sm" title="Copy selector to clipboard" variant="outline">
            <Copy />
            Copy
          </Button>
        </Field>
        <Field label="Filters:">
          <div aria-label="Filters" className="flex flex-wrap gap-1" role="group">
            {selector.matchers.length > 0
              ? selector.matchers.map((m, i) => <MatcherPill key={i} matcher={m} onRemove={() => remove(i)} />)
              : "No label filters"}
          </div>
        </Field>
        <Field label="Results:">
          {status === "loading" ? "loading…" : totalSeries !== null ? `${totalSeries.toLocaleString()} series` : "—"}
        </Field>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-2">
        <Button onClick={onBack} size="sm" variant="outline">
          <ArrowLeft />
          Back to all metrics
        </Button>
        <ButtonGroup onChange={(value) => setSort(value as LabelSort)} options={SORT_OPTIONS} value={sort} />
      </div>
      <div className="min-h-0 overflow-y-auto">{results}</div>
    </div>
  )
}

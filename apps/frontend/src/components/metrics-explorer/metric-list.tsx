// Ported from Prometheus web/ui/mantine-ui/src/pages/query/MetricsExplorer/MetricsExplorer.tsx (Apache-2.0).
import { useEffect, useMemo, useState, type ReactNode } from "react"
import { Copy, CornerDownLeft, ZoomIn } from "lucide-react"
import { CARDINALITY, type CardinalityStat } from "@common/src/timeseries-cardinality"
import { Alert } from "../ui/alert"
import { Button } from "../ui/button"
import { SearchInput } from "../ui/search-input"
import { Skeleton } from "../ui/skeleton"
import { copyToClipboard } from "../timeseries-chart/copy-matcher"
import { PINNED_HEADER_CELL, UNSUPPORTED_MESSAGE } from "./labels-explorer"
import { toError, type LabelsExplorerError } from "./use-labels-explorer-data"
import { filterMetrics, type FuzzyMatch, type LabelStatsFetcher } from "./explorer-data"
import { cn } from "@/lib/utils"

const PAGE_SIZE = 100
const FILTER_DELAY_MS = 250
// Pinned just under the search box (h-10 plus its pb-4).
const HEADER_CLASS = cn(PINNED_HEADER_CELL, "top-14")

// The name split into runs of matched and unmatched characters.
function matchRuns(name: string, indices: number[]) {
  const matched = new Set(indices)
  const runs: { text: string; hit: boolean }[] = []
  let at = 0
  for (const char of name) {
    const hit = matched.has(at)
    const last = runs[runs.length - 1]
    if (last?.hit === hit) last.text += char
    else runs.push({ text: char, hit })
    at += char.length
  }
  return runs
}

function RowAction({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Button
      aria-label={label}
      className="size-7"
      onClick={(e) => {
        // The row itself opens the metric.
        e.stopPropagation()
        onClick()
      }}
      size="icon"
      title={label}
      variant="ghost"
    >
      {children}
    </Button>
  )
}

interface MetricListProps {
  labelStats: LabelStatsFetcher
  onExplore: (metric: string) => void
  onUse: (metric: string) => void
}

// The first step of the metrics explorer: the metrics with the most series, filtered by name.
// Callers keep `labelStats` referentially stable: a new function refetches.
export function MetricList({ labelStats, onExplore, onUse }: MetricListProps) {
  const [metrics, setMetrics] = useState<CardinalityStat[] | null>(null)
  const [error, setError] = useState<LabelsExplorerError | null>(null)
  const [text, setText] = useState("")
  const [query, setQuery] = useState("")
  const [shown, setShown] = useState(PAGE_SIZE)

  useEffect(() => {
    let cancelled = false
    labelStats({ filter: "" })
      .then((stats) => {
        if (!cancelled) setMetrics(stats.seriesCountByMetricName)
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(toError(e))
      })
    return () => {
      cancelled = true
    }
  }, [labelStats])

  // Filters once typing has paused, and starts over at the first page.
  useEffect(() => {
    if (text === query) return
    const timer = setTimeout(() => {
      setQuery(text)
      setShown(PAGE_SIZE)
    }, FILTER_DELAY_MS)
    return () => clearTimeout(timer)
  }, [text, query])

  const matches = useMemo<FuzzyMatch[]>(() => filterMetrics(query, metrics ?? []), [query, metrics])

  let results: ReactNode
  if (error) {
    results = <Alert variant="destructive">{error.unsupported ? UNSUPPORTED_MESSAGE : error.message}</Alert>
  } else if (!metrics) {
    results = (
      <div className="flex flex-col gap-3">
        {Array.from({ length: 10 }, (_, i) => <Skeleton className="h-10 w-full" key={i} />)}
      </div>
    )
  } else if (matches.length === 0) {
    results = (
      <p className="py-6 text-center text-muted-foreground">
        {metrics.length === 0 ? "No metrics found" : "No metrics match"}
      </p>
    )
  } else {
    results = (
      <>
        <table className="w-full">
          <thead>
            <tr className="text-left">
              <th className={HEADER_CLASS}>Metric</th>
              {/* As narrow as its widest count, so the row actions sit right beside it. */}
              <th className={cn(HEADER_CLASS, "w-px pl-2 text-right whitespace-nowrap")}>Series</th>
            </tr>
          </thead>
          <tbody>
            {matches.slice(0, shown).map(({ name, count, indices }) => (
              <tr
                aria-label={name}
                className="cursor-pointer border-b hover:bg-accent dark:border-tw-dark-border"
                key={name}
                onClick={() => onExplore(name)}
              >
                <td className="py-1.5 pl-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono break-all">
                      {matchRuns(name, indices).map(({ text, hit }, i) =>
                        hit ? <b className="text-primary" key={i}>{text}</b> : text)}
                    </span>
                    <div className="flex shrink-0 gap-1">
                      <RowAction label="Explore metric" onClick={() => onExplore(name)}><ZoomIn /></RowAction>
                      <RowAction label="Use metric" onClick={() => onUse(name)}><CornerDownLeft /></RowAction>
                      <RowAction label="Copy metric name" onClick={() => copyToClipboard(name, "metric name")}><Copy /></RowAction>
                    </div>
                  </div>
                </td>
                <td className="py-1.5 pr-4 pl-2 text-right whitespace-nowrap tabular-nums">{count.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {matches.length > shown && (
          <Button className="mt-4 self-center" onClick={() => setShown(shown + PAGE_SIZE)} size="sm" variant="outline">
            Show more
          </Button>
        )}
      </>
    )
  }

  return (
    // No gap: the space under the search box is its own padding, so the pinned column headers can sit at a
    // fixed offset below it.
    // Keeps its full height and scrolls with the dialog: shrunk, its pinned children would stop at its bottom.
    <div className="flex shrink-0 flex-col text-sm">
      {!error && (
        // Stays in view while the list scrolls under it, so its background matches the dialog's.
        <div className="sticky top-0 z-10 bg-white pb-4 dark:bg-tw-dark-primary">
          <SearchInput
            aria-label="Filter metric names"
            autoFocus
            onChange={(e) => setText(e.currentTarget.value)}
            onClear={() => setText("")}
            placeholder="Filter metric names…"
            value={text}
          />
        </div>
      )}
      {metrics && metrics.length >= CARDINALITY.MAX_TOP_N && (
        <p className="mb-4 text-muted-foreground">
          {`Showing the ${CARDINALITY.MAX_TOP_N.toLocaleString()} metrics with the most series`}
        </p>
      )}
      {results}
    </div>
  )
}

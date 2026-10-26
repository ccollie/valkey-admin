// Ported from Prometheus web/ui/mantine-ui/src/pages/query/MetricsExplorer/MetricsExplorer.tsx (Apache-2.0).
import { useEffect, useMemo, useState, type ReactNode } from "react"
import { Copy, CornerDownLeft, ZoomIn } from "lucide-react"
import { CARDINALITY, type CardinalityStat } from "@common/src/timeseries-cardinality"
import { Alert } from "../ui/alert"
import { Button } from "../ui/button"
import { SearchInput } from "../ui/search-input"
import { Skeleton } from "../ui/skeleton"
import { copyToClipboard } from "../timeseries-chart/copy-matcher"
import { UNSUPPORTED_MESSAGE } from "./labels-explorer"
import { toError, type LabelsExplorerError } from "./use-labels-explorer-data"
import { filterMetrics, type FuzzyMatch, type LabelStatsFetcher } from "./explorer-data"

const PAGE_SIZE = 100
const FILTER_DELAY_MS = 250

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
            <tr className="border-b-2 text-left dark:border-tw-dark-border">
              <th className="px-4 py-2 font-semibold">Metric</th>
              <th className="px-4 py-2 text-right font-semibold">Series</th>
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
                <td className="px-4 py-1.5">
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
                <td className="px-4 py-1.5 text-right tabular-nums">{count.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {matches.length > shown && (
          <Button className="self-center" onClick={() => setShown(shown + PAGE_SIZE)} size="sm" variant="outline">
            Show more
          </Button>
        )}
      </>
    )
  }

  return (
    <div className="flex flex-col gap-4 text-sm">
      {!error && (
        <SearchInput
          aria-label="Filter metric names"
          autoFocus
          onChange={(e) => setText(e.currentTarget.value)}
          onClear={() => setText("")}
          placeholder="Filter metric names…"
          value={text}
        />
      )}
      {metrics && metrics.length >= CARDINALITY.MAX_TOP_N && (
        <p className="text-muted-foreground">
          {`Showing the ${CARDINALITY.MAX_TOP_N.toLocaleString()} metrics with the most series`}
        </p>
      )}
      {results}
    </div>
  )
}

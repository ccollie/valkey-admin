import { useId, useState } from "react"
import { useSelector } from "react-redux"
import { CircleChevronDown, CircleChevronUp, Dot, RotateCcw, Search } from "lucide-react"
import { formatBytes } from "@common/src/bytes-conversion"
import { ERROR, PENDING } from "@common/src/constants"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Button } from "../ui/button"
import { Input } from "../ui/input"
import { Label } from "../ui/label"
import { Switch } from "../ui/switch"
import { TooltipIcon } from "../ui/tooltip-icon"
import { Typography } from "../ui/typography"
import { TsSection, type TsColumn } from "./ts-section"
import {
  describeDebugError,
  formatMetricValue,
  formatQuantile,
  formatRate,
  isClusterOnlyMetric,
  metricUnit
} from "./ts-dashboard-utils"
import type { TsHistogram, TsMetric, TsMetricsSource } from "@common/src/timeseries-dashboard"
import { useAppDispatch } from "@/hooks/hooks"
import {
  metricsResetRequested,
  selectTsMetricsResetError,
  selectTsMetricsResetStatus,
  type TsMetricRate
} from "@/state/valkey-features/timeseries-dashboard/timeSeriesDashboardSlice"
import { cn } from "@/lib/utils"

type MetricRow = TsMetric & { rate: TsMetricRate | null }

const isIdle = (row: TsMetric) =>
  row.kind === "counter" ? row.value === 0 : row.kind === "histogram" ? row.value.count === 0 : false

const formatMetricRate = (row: MetricRow) => {
  if (row.kind === "gauge") return ""
  if (row.rate == null) return "—"
  return row.kind === "counter" && metricUnit(row.name) === "bytes"
    ? `${formatBytes(row.rate.perSec)}/s`
    : formatRate(row.rate.perSec)
}

function GaugeValue({ name, value }: { name: string; value: number | Record<string, number> }) {
  if (typeof value === "number") return <>{formatMetricValue(name, value)}</>
  return (
    <dl className="flex flex-col items-end gap-0.5">
      {Object.entries(value).map(([node, v]) => (
        <div className="flex gap-2" key={node}>
          <dt><Typography className="text-muted-foreground" variant="bodyXs">{node}</Typography></dt>
          <dd>{formatMetricValue(name, v)}</dd>
        </div>
      ))}
    </dl>
  )
}

// The interval's observations when there were any, otherwise everything since the last reset.
function Distribution({ name, histogram, interval }: { name: string; histogram: TsHistogram; interval: TsHistogram | null }) {
  const shown = interval && interval.count > 0 ? interval : histogram
  if (shown.count === 0) return <>—</>
  return (
    <span title={shown === interval ? "Last refresh interval" : "Since startup or the last reset"}>
      avg {formatMetricValue(name, shown.sum / shown.count)} · p50 {formatQuantile(name, shown, 0.5)} · p99{" "}
      {formatQuantile(name, shown, 0.99)}
    </span>
  )
}

const columns: TsColumn<MetricRow>[] = [
  {
    id: "name",
    header: "Metric",
    cell: (row) => (
      <span className="flex items-center gap-1">
        <Typography className="flex items-center" variant="bodySm">
          <Dot aria-hidden className="shrink-0 text-primary" size={30} />
          {row.name}
        </Typography>
        {row.description && <TooltipIcon description={row.description} size={13} />}
      </span>
    ),
  },
  { id: "kind", header: "Kind", className: "w-24", cell: (row) => row.kind },
  {
    id: "value",
    header: "Value",
    align: "right",
    className: "w-48",
    cell: (row) => row.kind === "histogram"
      ? `${formatMetricValue("", row.value.count)} obs`
      : row.kind === "gauge"
        ? <GaugeValue name={row.name} value={row.value} />
        : formatMetricValue(row.name, row.value),
  },
  { id: "rate", header: "Per second", align: "right", className: "w-28", cell: formatMetricRate },
  {
    id: "distribution",
    header: "Distribution",
    align: "right",
    className: "w-80 whitespace-nowrap",
    cell: (row) => row.kind === "histogram"
      ? <Distribution histogram={row.value} interval={row.rate?.interval ?? null} name={row.name} />
      : "",
  },
]

// A group's metrics, styled like the rows of the main Dashboard's accordions. The column headers are for screen
// readers only, as the group's header already says what it lists.
function MetricTable({ caption, rows }: { caption: string; rows: MetricRow[] }) {
  const align = (column: TsColumn<MetricRow>) => (column.align === "right" ? "text-right" : "text-left")
  return (
    <table className="w-full">
      <caption className="sr-only">{caption}</caption>
      <thead className="sr-only">
        <tr>
          {columns.map((column) => <th key={column.id} scope="col">{column.header}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr className="border-b last:border-b-0 dark:border-tw-dark-border" key={row.name}>
            {columns.map((column) => (
              <td className={cn("px-2 tabular-nums", align(column), column.className)} key={column.id}>
                {column.cell(row)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const matchesSearch = (row: MetricRow, needle: string) => row.name.toLowerCase().includes(needle)

interface MetricGroupProps {
  section: string
  rows: MetricRow[]
  // The section's metrics before the search narrows them.
  total: number
  open: boolean
  onToggle: () => void
}

function MetricGroup({ section, rows, total, open, onToggle }: MetricGroupProps) {
  const bodyId = useId()
  const count = rows.length === total ? `${total}` : `${rows.length} of ${total}`
  const ToggleIcon = open ? CircleChevronUp : CircleChevronDown
  return (
    <li>
      {/* Styled like the main Dashboard's accordion headers. */}
      <button
        aria-controls={bodyId}
        aria-expanded={open}
        className="flex h-14 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-input px-2 py-4
          text-left shadow-xs hover:bg-primary/20"
        onClick={onToggle}
        type="button"
      >
        <span className="flex flex-col gap-1">
          <Typography as="span" variant="label">{section}</Typography>
          <Typography as="span" variant="bodyXs">{count} {total === 1 ? "metric" : "metrics"}</Typography>
        </span>
        <ToggleIcon aria-hidden className="text-primary hover:text-primary/80" />
      </button>
      {open && (
        <div className="rounded-b border bg-gray-50 px-2 py-3 text-sm dark:border-tw-dark-border dark:bg-gray-800" id={bodyId}>
          <MetricTable caption={`Timeseries module metrics: ${section}`} rows={rows} />
        </div>
      )}
    </li>
  )
}

// Asks once before resetting, since every reader of the counters starts over with this one.
function ResetButton({ connectionId }: { connectionId: string }) {
  const dispatch = useAppDispatch()
  const status = useSelector(selectTsMetricsResetStatus(connectionId))
  const [confirming, setConfirming] = useState(false)

  if (!confirming) {
    return (
      <Button
        disabled={status === PENDING}
        onClick={() => setConfirming(true)}
        size="sm"
        title="Start counters and histograms over from zero (TS._DEBUG METRICS RESET)"
        variant="outline"
      >
        <RotateCcw className={cn(status === PENDING && "animate-spin")} size={15} />
        Reset
      </Button>
    )
  }
  return (
    <div className="flex items-center gap-1">
      <Button
        onClick={() => {
          setConfirming(false)
          dispatch(metricsResetRequested({ connectionId }))
        }}
        size="sm"
        variant="destructiveGhost"
      >
        Reset for everyone
      </Button>
      <Button onClick={() => setConfirming(false)} size="sm" variant="ghost">Cancel</Button>
    </div>
  )
}

interface TsMetricsProps {
  connectionId: string
  cluster: boolean
  // From INFO when TS._DEBUG METRICS was refused, and null when INFO had none either; `error`
  // says why METRICS was refused.
  metrics: TsMetric[] | null
  source: TsMetricsSource | null
  rates: Record<string, TsMetricRate> | null
  error: string | null
}

function describeSource(source: TsMetricsSource | null, cluster: boolean): string {
  if (source === "info") {
    return "From the module's INFO sections, which mirror most of TS._DEBUG METRICS without needing debug mode. " +
      "Counters run since startup; rates cover the last refresh interval. " +
      (cluster
        ? "Counters are summed over the primaries (replicas are not read), and gauges are listed per primary."
        : "Fan-out and slot migration metrics apply only to a cluster, so they are not listed on a standalone server.")
  }
  return "From TS._DEBUG METRICS: events inside commands and background work (maintenance tasks, RDB saves and " +
    "loads, blocking reads, worker lanes, the cluster map, fan-out) that INFO commandstats cannot see. " +
    "Counters run since startup or the last reset; rates and percentiles cover the last refresh interval. " +
    (cluster
      ? "Counters and histograms are summed over every node, replicas included, and gauges are listed per node. " +
        "Reading them is itself a fan-out, so each refresh adds to the fan-out counters."
      : "Cluster map, fan-out and slot migration metrics apply only to a cluster, so they are not listed on a " +
        "standalone server.")
}

export function TsMetrics({ connectionId, cluster, metrics, source, rates, error }: TsMetricsProps) {
  const [hideIdle, setHideIdle] = useState(true)
  const [query, setQuery] = useState("")
  // By section name, so groups stay open across refreshes.
  const [openSections, setOpenSections] = useState<ReadonlySet<string>>(new Set())
  const resetStatus = useSelector(selectTsMetricsResetStatus(connectionId))
  const resetError = useSelector(selectTsMetricsResetError(connectionId))

  const listed = (metrics ?? [])
    .filter((metric) => cluster || !isClusterOnlyMetric(metric.name))
    .map((metric) => ({ ...metric, rate: rates?.[metric.name] ?? null }) as MetricRow)
  const shown = hideIdle ? listed.filter((row) => !isIdle(row)) : listed
  const hidden = listed.length - shown.length
  const needle = query.trim().toLowerCase()
  // In the module's order. A section with nothing shown or matched has no group.
  const groups = [...new Set(shown.map((row) => row.section))]
    .map((section) => {
      const inSection = shown.filter((row) => row.section === section)
      return { section, total: inSection.length, rows: inSection.filter((row) => matchesSearch(row, needle)) }
    })
    .filter((group) => group.rows.length > 0)

  // As on the main Dashboard: a search opens the groups it matches, and clearing it closes them all.
  const handleSearch = (value: string) => {
    const next = value.trim().toLowerCase()
    setQuery(value)
    setOpenSections(new Set(next ? shown.filter((row) => matchesSearch(row, next)).map((row) => row.section) : []))
  }
  const toggleSection = (section: string) => setOpenSections((open) => {
    const next = new Set(open)
    if (!next.delete(section)) next.add(section)
    return next
  })

  return (
    <TsSection
      actions={metrics && (
        <div className="flex items-center gap-3">
          <Label className="cursor-pointer font-normal" title="Hide counters and histograms that are still at zero">
            <Switch checked={hideIdle} onCheckedChange={setHideIdle} />
            Hide idle
          </Label>
          {/* INFO counts since startup whatever METRICS RESET does. */}
          {source === "debug" && <ResetButton connectionId={connectionId} />}
        </div>
      )}
      description={describeSource(source, cluster)}
      title="Module metrics"
    >
      {source === "info" && (
        <div className="px-4 pt-4">
          <Alert>
            <AlertTitle>Reduced metrics from INFO</AlertTitle>
            <AlertDescription>
              TS._DEBUG METRICS is unavailable, so histograms, descriptions, the worker lane and cluster map metrics,
              and Reset are missing. {describeDebugError(error ?? "TS._DEBUG METRICS returned nothing", "METRICS")}
            </AlertDescription>
          </Alert>
        </div>
      )}
      {resetStatus === ERROR && resetError && (
        <div className="px-4 pt-4">
          <Alert variant="destructive">
            <AlertTitle>Unable to reset the metrics</AlertTitle>
            <AlertDescription>{describeDebugError(resetError.message, "METRICS RESET")}</AlertDescription>
          </Alert>
        </div>
      )}
      {metrics == null ? (
        <div className="p-4">
          <Alert>
            <AlertTitle>Module metrics are unavailable</AlertTitle>
            <AlertDescription>{describeDebugError(error ?? "TS._DEBUG METRICS returned nothing", "METRICS")}</AlertDescription>
          </Alert>
        </div>
      ) : (
        <div className="flex flex-col gap-3 p-4">
          <div className="relative">
            <Search
              aria-hidden
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              size={18}
            />
            <Input
              aria-label="Search metrics"
              className="pl-10"
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="Search metrics..."
              type="text"
              value={query}
            />
          </div>
          {groups.length === 0 ? (
            <Typography className="py-6 text-center text-muted-foreground" variant="bodySm">
              {needle
                ? `No metrics match "${query.trim()}"`
                : hidden > 0 ? `All ${hidden} metrics are idle` : "The module reported no metrics"}
            </Typography>
          ) : (
            <ul className="flex flex-col gap-2">
              {groups.map((group) => (
                <MetricGroup
                  key={group.section}
                  onToggle={() => toggleSection(group.section)}
                  open={openSections.has(group.section)}
                  rows={group.rows}
                  section={group.section}
                  total={group.total}
                />
              ))}
            </ul>
          )}
          {hidden > 0 && (
            <Typography className="text-muted-foreground" variant="bodyXs">
              {hidden} idle {hidden === 1 ? "metric" : "metrics"} hidden
            </Typography>
          )}
        </div>
      )}
    </TsSection>
  )
}

import { useId, useState } from "react"
import { CircleChevronDown, CircleChevronUp, Dot, Search } from "lucide-react"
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
  formatCompact,
  formatCounterRate,
  formatMetricValue,
  formatQuantile,
  metricAppliesTo,
  metricSectionLabel,
  metricUnit,
  summarizeGauge
} from "./ts-dashboard-utils"
import type { TsHistogram, TsMetric, TsMetricsSource } from "@common/src/timeseries-dashboard"
import { type TsMetricRate } from "@/state/valkey-features/timeseries-dashboard/timeSeriesDashboardSlice"
import { cn } from "@/lib/utils"

type MetricRow = TsMetric & { rate: TsMetricRate | null }

// Never moved since startup or the last reset. A counter that moved once stays listed, so rows
// don't come and go between refreshes; its rate says whether it is moving now.
const isUnused = (row: TsMetric) =>
  row.kind === "counter" ? row.value === 0 : row.kind === "histogram" ? row.value.count === 0 : false

// Primary addresses, for marking the replicas among a gauge's nodes. Empty when they can't be
// told apart: on a standalone server, or when no node address matches a primary's.
type Replicas = (nodes: string[]) => ReadonlySet<string>

const muted = (text: string) => <Typography as="span" className="text-muted-foreground" variant="bodyXs">{text}</Typography>

// A per-node gauge leads with one value, as a standalone gauge does: the highest, which is the
// busiest queue, the stalest cluster map or the latest completed run. Every node's value, replicas
// marked, is a click away.
function GaugeValue({ name, value, replicas }: { name: string; value: number | Record<string, number>; replicas: Replicas }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  if (typeof value === "number") return <>{formatMetricValue(name, value)}</>
  const summary = summarizeGauge(value)
  if (summary == null) return <>—</>
  const nodes = Object.keys(value)
  const replicaSet = replicas(nodes)
  const highest = metricUnit(name) === "timestamp" ? "latest" : "highest"
  return (
    <div className="flex flex-col items-end gap-0.5">
      <span className="flex items-baseline gap-2">
        {muted(summary.node == null ? `all ${nodes.length} nodes` : `${highest}, ${summary.node}`)}
        <span>{formatMetricValue(name, summary.value)}</span>
      </span>
      <Button
        aria-controls={listId}
        aria-expanded={open}
        className="h-auto p-0 text-xs"
        onClick={() => setOpen(!open)}
        size="sm"
        variant="link"
      >
        {open ? "Hide nodes" : `Show ${nodes.length} nodes`}
      </Button>
      {open && (
        <dl className="flex flex-col items-end gap-0.5" id={listId}>
          {Object.entries(value).map(([node, v]) => (
            <div className="flex gap-2" key={node}>
              <dt>{muted(replicaSet.has(node) ? `${node} (replica)` : node)}</dt>
              <dd>{formatMetricValue(name, v)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

// A counter's total since startup or the last reset, then its rate over the last refresh
// interval, which reads the same on a standalone server and summed over a cluster's nodes.
function CounterValue({ name, value, rate }: { name: string; value: number; rate: TsMetricRate | null }) {
  return (
    <>
      {formatMetricValue(name, value)}
      {rate && <> {muted("·")} {formatCounterRate(name, rate.perSec)}</>}
    </>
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

const metricColumns = (replicas: Replicas): TsColumn<MetricRow>[] => [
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
  {
    id: "value",
    header: "Value",
    align: "right",
    className: "w-48 whitespace-nowrap",
    cell: (row) => row.kind === "histogram"
      ? (
        <>
          <Distribution histogram={row.value} interval={row.rate?.interval ?? null} name={row.name} />
          {` (${formatCompact(row.value.count)} obs)`}
        </>
      )
      : row.kind === "gauge"
        ? <GaugeValue name={row.name} replicas={replicas} value={row.value} />
        : <CounterValue name={row.name} rate={row.rate} value={row.value} />,
  },
]

// A group's metrics, styled like the rows of the main Dashboard's accordions. The column headers are for screen
// readers only, as the group's header already says what it lists.
function MetricTable({ caption, rows, columns }: { caption: string; rows: MetricRow[]; columns: TsColumn<MetricRow>[] }) {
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
  columns: TsColumn<MetricRow>[]
  rows: MetricRow[]
  // The section's metrics before the search narrows them.
  total: number
  open: boolean
  onToggle: () => void
}

function MetricGroup({ section, columns, rows, total, open, onToggle }: MetricGroupProps) {
  const bodyId = useId()
  const count = rows.length === total ? `${total}` : `${rows.length} of ${total}`
  const ToggleIcon = open ? CircleChevronUp : CircleChevronDown
  const label = metricSectionLabel(section)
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
          <Typography as="span" variant="label">{label}</Typography>
          <Typography as="span" variant="bodyXs">{count} {total === 1 ? "metric" : "metrics"}</Typography>
        </span>
        <ToggleIcon aria-hidden className="text-primary hover:text-primary/80" />
      </button>
      {open && (
        <div className="rounded-b border bg-gray-50 px-2 py-3 text-sm dark:border-tw-dark-border dark:bg-gray-800" id={bodyId}>
          <MetricTable caption={`Timeseries module metrics: ${label}`} columns={columns} rows={rows} />
        </div>
      )}
    </li>
  )
}

interface TsMetricsProps {
  cluster: boolean
  // From INFO when TS._DEBUG METRICS was refused, and null when INFO had none either; `error`
  // says why METRICS was refused.
  metrics: TsMetric[] | null
  source: TsMetricsSource | null
  rates: Record<string, TsMetricRate> | null
  error: string | null
  // The primaries' addresses, for marking the replicas among a gauge's nodes.
  primaries?: string[]
}

const CLUSTER_UNLISTED =
  "The standalone TS.MRANGE worker lane (exec_mrange_*) is not listed: in a cluster, TS.MRANGE fans out and runs " +
  "on the fan-out lane."

function describeSource(source: TsMetricsSource | null, cluster: boolean): string {
  if (source === "info") {
    return "From the module's INFO sections, which mirror most of TS._DEBUG METRICS without needing debug mode. " +
      "Counters show their total since startup, then their rate over the last refresh interval. " +
      (cluster
        ? "Counters are summed over the primaries (replicas are not read). Gauges show the highest primary, with " +
          "every primary's value a click away. " +
          CLUSTER_UNLISTED
        : "Fan-out and slot migration metrics apply only to a cluster, so they are not listed on a standalone server.")
  }
  return "From TS._DEBUG METRICS: events inside commands and background work (maintenance tasks, RDB saves and " +
    "loads, blocking reads, worker lanes, the cluster map, fan-out) that INFO commandstats cannot see. " +
    "Counters show their total since startup or the last reset, then their rate over the last refresh interval; " +
    "percentiles cover the last refresh interval. " +
    (cluster
      ? "Counters and histograms are summed over every node, replicas included. Gauges show the highest node, " +
        "with every node's value, replicas marked, a click away. Reading them is itself a fan-out, so each " +
        "refresh adds to the fan-out counters and shows as one running fan-out on every node. " + CLUSTER_UNLISTED
      : "Cluster map, fan-out and slot migration metrics apply only to a cluster, so they are not listed on a " +
        "standalone server.")
}

export function TsMetrics({ cluster, metrics, source, rates, error, primaries = [] }: TsMetricsProps) {
  const [hideUnused, setHideUnused] = useState(true)
  const [query, setQuery] = useState("")
  // By section name, so groups stay open across refreshes.
  const [openSections, setOpenSections] = useState<ReadonlySet<string>>(new Set())

  const listed = (metrics ?? [])
    .filter((metric) => metricAppliesTo(metric.name, cluster))
    .map((metric) => ({ ...metric, rate: rates?.[metric.name] ?? null }) as MetricRow)
  const shown = hideUnused ? listed.filter((row) => !isUnused(row)) : listed
  const hidden = listed.length - shown.length
  const needle = query.trim().toLowerCase()
  // In the module's order. A section with nothing shown or matched has no group.
  // Only when some node address matches a primary's, so a naming mismatch marks nothing.
  const primarySet = new Set(primaries)
  const columns = metricColumns((nodes) =>
    nodes.some((node) => primarySet.has(node)) ? new Set(nodes.filter((node) => !primarySet.has(node))) : new Set())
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
        <Label className="cursor-pointer font-normal" title="Hide counters and histograms that have not moved since startup or the last reset">
          <Switch checked={hideUnused} onCheckedChange={setHideUnused} />
          Hide unused
        </Label>
      )}
      description={describeSource(source, cluster)}
      title="Module metrics"
    >
      {source === "info" && (
        <div className="px-4 pt-4">
          <Alert>
            <AlertTitle>Reduced metrics from INFO</AlertTitle>
            <AlertDescription>
              TS._DEBUG METRICS is unavailable, so histograms, descriptions, and the worker lane and cluster map
              metrics are missing. {describeDebugError(error ?? "TS._DEBUG METRICS returned nothing", "METRICS")}
            </AlertDescription>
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
                : hidden > 0 ? `All ${hidden} metrics are unused` : "The module reported no metrics"}
            </Typography>
          ) : (
            <ul className="flex flex-col gap-2">
              {groups.map((group) => (
                <MetricGroup
                  columns={columns}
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
              {hidden} unused {hidden === 1 ? "metric" : "metrics"} hidden
            </Typography>
          )}
        </div>
      )}
    </TsSection>
  )
}

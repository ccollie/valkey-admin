import { useState } from "react"
import { useSelector } from "react-redux"
import { RotateCcw } from "lucide-react"
import { formatBytes } from "@common/src/bytes-conversion"
import { ERROR, PENDING } from "@common/src/constants"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Button } from "../ui/button"
import { Label } from "../ui/label"
import { Switch } from "../ui/switch"
import { TabGroup, type TabOption } from "../ui/tab-group"
import { TooltipIcon } from "../ui/tooltip-icon"
import { Typography } from "../ui/typography"
import { TsSection, TsTable, type TsColumn } from "./ts-section"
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

const ALL = "all"

const isIdle = (row: MetricRow) =>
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
      <span className="flex items-center gap-2">
        <Typography variant="code">{row.name}</Typography>
        {row.description && <TooltipIcon description={row.description} size={12} />}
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
    className: "w-80",
    cell: (row) => row.kind === "histogram"
      ? <Distribution histogram={row.value} interval={row.rate?.interval ?? null} name={row.name} />
      : "",
  },
]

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
  const [section, setSection] = useState<string>(ALL)
  const [hideIdle, setHideIdle] = useState(true)
  const resetStatus = useSelector(selectTsMetricsResetStatus(connectionId))
  const resetError = useSelector(selectTsMetricsResetError(connectionId))

  const listed = (metrics ?? []).filter((metric) => cluster || !isClusterOnlyMetric(metric.name))
  const sections = [...new Set(listed.map((metric) => metric.section))]
  const tabs: TabOption<string>[] = [{ id: ALL, label: "All" }, ...sections.map((id) => ({ id, label: id }))]
  // The chosen section's tab can disappear, such as the fan-out one when the connection stops being a cluster.
  const activeSection = sections.includes(section) ? section : ALL
  const inSection = listed
    .filter((metric) => activeSection === ALL || metric.section === activeSection)
    .map((metric) => ({ ...metric, rate: rates?.[metric.name] ?? null }) as MetricRow)
  const rows = hideIdle ? inSection.filter((row) => !isIdle(row)) : inSection
  const hidden = inSection.length - rows.length

  return (
    <TsSection
      actions={metrics && (
        <div className="flex items-center gap-3">
          <TabGroup activeTab={activeSection} className="border-b-0" onChange={setSection} tabs={tabs} />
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
      ) : rows.length === 0 ? (
        <Typography className="px-4 py-6 text-center text-muted-foreground" variant="bodySm">
          {hidden > 0 ? `All ${hidden} metrics here are idle` : "The module reported no metrics"}
        </Typography>
      ) : (
        <>
          <TsTable caption="Timeseries module metrics" columns={columns} rowKey={(row) => row.name} rows={rows} />
          {hidden > 0 && (
            <Typography className="px-4 py-2 text-muted-foreground" variant="bodyXs">
              {hidden} idle {hidden === 1 ? "metric" : "metrics"} hidden
            </Typography>
          )}
        </>
      )}
    </TsSection>
  )
}

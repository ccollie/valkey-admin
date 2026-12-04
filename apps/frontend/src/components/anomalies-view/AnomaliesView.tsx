import { useEffect, useMemo, useState } from "react"
import { useSelector } from "react-redux"
import { Link, useParams } from "react-router"
import { ChartSpline, TriangleAlert, ZoomOut } from "lucide-react"
import { AppHeader } from "../ui/app-header"
import RouteContainer from "../ui/route-container"
import { Button } from "../ui/button"
import { DateRangePicker } from "../ui/date-range-picker"
import { EmptyState } from "../ui/empty-state"
import { Label } from "../ui/label"
import { Switch } from "../ui/switch"
import { Typography } from "../ui/typography"
import { seriesColor } from "../timeseries-chart/chart-data"
import { DisplayModeToggle } from "../timeseries-chart/display-mode-toggle"
import { QueryChartPanel } from "../timeseries-chart/query-chart-panel"
import { useZoomableRange } from "../timeseries-chart/use-zoomable-range"
import { formatAxisValue } from "../key-browser/key-details/timeseries/format"
import { useTimeSeriesPath } from "../timeseries-dashboard/use-cardinality-path"
import { useKeyPickerSource } from "../range-view/use-key-picker-source"
import { AnomaliesQueryForm } from "./anomalies-query-form"
import { AnomaliesTable } from "./anomalies-table"
import { buildAnomaliesChart } from "./anomalies-chart-data"
import { useAnomaliesRun } from "./use-anomalies-run"
import type { ReactNode } from "react"
import type { OutliersPayload } from "@common/src/timeseries-outliers"
import { useAppDispatch } from "@/hooks/hooks"
import {
  displayModeChanged,
  pageOpened,
  queryChanged,
  rangeChanged,
  selectAnomaliesEntry,
  showFencesChanged,
  type AnomaliesRun
} from "@/state/valkey-features/anomalies/anomaliesSlice"

// TS.OUTLIERS refuses a range with fewer samples than this.
const MIN_SAMPLES = 3

const TOO_FEW_SAMPLES = `Not enough samples in this range to detect anomalies (needs at least ${MIN_SAMPLES})`

// "1 anomaly", "1,440 samples".
const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`

// "2 anomalies in 1,440 samples · zscore · fences -1.2 to 8.4 · 12 ms", or "control limits 202.86M to
// 339.47M" for EWMA and "decision interval ±12.5" for CUSUM in place of the fences. A missing fence or limit leaves its side open; a pending
// re-run has no time yet.
function describeRun(run: AnomaliesRun, result: OutliersPayload): string {
  const method = run.resultCommand?.method ?? run.command.method
  const parts = [
    `${count(result.anomalyCount, "anomaly", "anomalies")} in ${count(result.sampleCount, "sample", "samples")}`,
    result.method || method,
  ]
  const bound = (v: number | null, open: string) => (v === null ? open : formatAxisValue(v))
  const { fences, controlLimits } = result
  if (fences && (fences.lower !== null || fences.upper !== null)) {
    parts.push(`fences ${bound(fences.lower, "-∞")} to ${bound(fences.upper, "∞")}`)
  } else if ((result.method === "cusum" || method === "cusum") && controlLimits?.upper != null) {
    // CUSUM reports its limits as ±offsets that bound the cumulative sum, not as levels of the series.
    parts.push(`decision interval ±${formatAxisValue(controlLimits.upper)}`)
  } else if (controlLimits && (controlLimits.lower !== null || controlLimits.upper !== null)) {
    parts.push(`control limits ${bound(controlLimits.lower, "-∞")} to ${bound(controlLimits.upper, "∞")}`)
  }
  if (run.elapsedMs !== null) parts.push(`${run.elapsedMs} ms`)
  return parts.join(" · ")
}

// A message in place of the chart, with any way out of it.
function ChartNotice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 py-8 text-center">
      <Typography className="text-muted-foreground" variant="bodySm">{children}</Typography>
      {action}
    </div>
  )
}

// Finds the anomalies in one time-series key with TS.OUTLIERS and marks them on its line.
export const AnomaliesView = () => {
  const dispatch = useAppDispatch()
  const { id } = useParams()
  const connectionId = id!
  const entry = useSelector(selectAnomaliesEntry(connectionId))
  const timeSeriesPath = useTimeSeriesPath()
  const { run: runQuery, rerun } = useAnomaliesRun(connectionId)
  const [hidden, setHidden] = useState<Set<string>>(new Set())

  // Suggestions for the key field and the key picker, as on RANGE.
  const { suggestKeys, keyPicker } = useKeyPickerSource(connectionId)

  useEffect(() => {
    dispatch(pageOpened({ connectionId }))
  }, [connectionId, dispatch])

  // The chart redraws whenever it is given a new overlay, so both are rebuilt only when the run,
  // Fences or the line's visibility changes.
  const run = entry?.run ?? null
  const showFences = entry?.showFences ?? true
  const built = useMemo(() => buildAnomaliesChart(run, showFences, seriesColor(0)), [run, showFences])
  // Markers on a hidden line would float over nothing.
  const lineHidden = built.chart.series.some((s) => hidden.has(s.key))
  const overlay = useMemo(
    () => (built.overlay && lineHidden ? { ...built.overlay, markers: [] } : built.overlay),
    [built, lineHidden],
  )

  const { changeRange, zoom, resetZoom } = useZoomableRange(entry, (range, zoomOrigin) => {
    dispatch(rangeChanged(zoomOrigin === undefined ? { connectionId, range } : { connectionId, range, zoomOrigin }))
    rerun(range)
  })

  if (!entry) return null

  if (entry.unsupported) {
    return (
      <RouteContainer>
        <AppHeader icon={<TriangleAlert size={20} />} title="Anomalies" />
        <EmptyState
          description={
            "TS.OUTLIERS is provided by the valkey-timeseries module. Load the module on this server to find anomalies in its time series."
          }
          icon={<TriangleAlert size={48} />}
          title="TimeSeries module not available"
        />
      </RouteContainer>
    )
  }

  const result = run?.result ?? null
  // The module may refuse the range or answer it with an empty result; both read the same.
  const tooFewSamples = run !== null &&
    (run.reason === "tooFewSamples" || (run.status !== "failed" && result !== null && result.sampleCount < MIN_SAMPLES))
  const showAllData = entry.range.kind === "all" ? undefined : (
    <Button onClick={() => changeRange({ kind: "all" })} size="sm" variant="outline">Show all data</Button>
  )

  const chartArea = () => {
    // The form stays below, so the query can run again once the module has the command.
    if (entry.missingCommand) {
      return (
        <EmptyState
          className="py-8"
          description={`This server's valkey-timeseries module has no ${entry.missingCommand}. Outlier detection needs a build that includes it.`}
          icon={<TriangleAlert size={48} />}
          title={`${entry.missingCommand} not available`}
        />
      )
    }
    if (run?.status === "failed" && run.reason === "missingKey") return <ChartNotice>No time series named {run.command.key}</ChartNotice>
    if (tooFewSamples) return <ChartNotice action={showAllData}>{TOO_FEW_SAMPLES}</ChartNotice>
    // Its error is shown with the query.
    if (run?.status === "failed") return <ChartNotice>No result: the run failed.</ChartNotice>
    if (run?.status === "pending" && !result) return <ChartNotice>Running TS.OUTLIERS…</ChartNotice>
    return (
      <QueryChartPanel
        chart={built.chart}
        displayMode={entry.displayMode}
        hasRuns={run !== null}
        hidden={hidden}
        noSeriesText="No result"
        notRunText="Enter a key and run it to mark its anomalies here."
        onHiddenChange={setHidden}
        onResetZoom={entry.zoomOrigin ? resetZoom : undefined}
        onShowAllData={() => changeRange({ kind: "all" })}
        onZoom={zoom}
        overlay={overlay}
        window={entry.window}
      />
    )
  }

  return (
    <RouteContainer>
      <AppHeader
        description="Find anomalies in one time-series key with TS.OUTLIERS"
        icon={<TriangleAlert size={20} />}
        title="Anomalies"
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <DateRangePicker allowAll onChange={changeRange} value={entry.range} />
          {/* Here rather than in the chart, so it is still reachable when a message replaces the chart. */}
          {entry.zoomOrigin && (
            <Button onClick={resetZoom} size="sm" variant="outline">
              <ZoomOut />Reset zoom
            </Button>
          )}
          {entry.lastRunAt && (
            <Typography variant="bodyXs">Last run at {new Date(entry.lastRunAt).toLocaleTimeString()}</Typography>
          )}
        </div>
        <div className="flex items-center gap-3">
          <Label
            className="cursor-pointer text-xs font-normal"
            title="Shade the normal band between the method's fences (ESD and EWMA have none)"
          >
            <Switch
              checked={entry.showFences}
              onCheckedChange={(checked) => dispatch(showFencesChanged({ connectionId, showFences: checked }))}
            />
            Fences
          </Label>
          <DisplayModeToggle
            onChange={(displayMode) => dispatch(displayModeChanged({ connectionId, displayMode }))}
            value={entry.displayMode}
          />
          <Button asChild size="sm" variant="outline">
            <Link title="Back to the TimeSeries dashboard" to={timeSeriesPath}>
              <ChartSpline size={15} />
              TimeSeries
            </Link>
          </Button>
        </div>
      </div>
      {/* The chart stays in view; the query and the anomalies below it scroll. */}
      <div className="flex max-h-[60vh] shrink-0 flex-col gap-2 overflow-y-auto">{chartArea()}</div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-4">
        <AnomaliesQueryForm
          autoFocus={!entry.query.key && !run}
          keyPicker={keyPicker}
          missingCommand={entry.missingCommand}
          onChange={(changes) => dispatch(queryChanged({ connectionId, changes }))}
          onRun={runQuery}
          query={entry.query}
          range={entry.range}
          run={run}
          suggestKeys={suggestKeys}
        />
        {run && result && !tooFewSamples && (
          <>
            <div className="flex flex-col gap-1">
              <Typography variant="bodySm">{describeRun(run, result)}</Typography>
              {result.decimated && (
                <Typography className="text-muted-foreground" variant="bodyXs">
                  Showing {result.points.length.toLocaleString()} of {result.sampleCount.toLocaleString()} samples on the chart
                  {result.anomaliesTruncated ? "." : "; every anomaly is marked."}
                </Typography>
              )}
              {result.anomaliesTruncated && (
                <Typography className="text-muted-foreground" variant="bodyXs">
                  First {result.anomalies.length.toLocaleString()} of {result.anomalyCount.toLocaleString()} anomalies marked.
                </Typography>
              )}
            </div>
            <AnomaliesTable anomalies={result.anomalies} />
          </>
        )}
      </div>
    </RouteContainer>
  )
}

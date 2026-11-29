import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { ChartArea, ChartLine, Grid3x3, Loader2, ZoomOut } from "lucide-react"
import { PENDING } from "@common/src/constants"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Button } from "../ui/button"
import { ButtonGroup } from "../ui/button-group"
import { DateRangePicker } from "../ui/date-range-picker"
import { createColorAssigner } from "../timeseries-chart/chart-data"
import { HeatmapChart } from "../timeseries-chart/heatmap-chart"
import { SeriesChart } from "../timeseries-chart/series-chart"
import { maxSpanForStep } from "../timeseries-chart/zoom"
import { EmptyResult, PromqlResultView, QueryStats } from "./promql-result-view"
import { ResolutionInput } from "./promql-time-controls"
import { buildGraphData, type StepGrid } from "./promql-graph-data"
import { buildHeatmaps, graphModeFor, groupHistograms, type HistogramGroup } from "./promql-heatmap-data"
import { SeriesName } from "./series-name"
import { usePanelQuery } from "./use-panel-query"
import type { PromqlMatrixSeries, PromqlRangeQuery } from "@common/src/timeseries-promql"
import type { HeatmapScale } from "../timeseries-chart/heatmap-cells"
import type { TimeWindow } from "../timeseries-chart/zoom"
import type { GraphLegendSettings, PromqlGraphDisplayMode, PromqlPanel } from "@/state/valkey-features/promql/promqlSlice"
import type { DateRange } from "@/utils/dateRange"
import { valueType } from "@/lib/promql/ast"
import { parsePromql } from "@/lib/promql/parse"
import { humanizedValueType, nodeValueType } from "@/lib/promql/utils"

// A panel's range and end time as the picker's range: with no end time it is the last `range`, ending now.
const panelRange = ({ range, endTime }: Pick<PromqlPanel, "range" | "endTime">): DateRange =>
  endTime === null ? { kind: "relative", durationMs: range } : { kind: "absolute", start: endTime - range, end: endTime }

const fromPickerRange = (picked: DateRange): Pick<PromqlPanel, "range" | "endTime"> | null => {
  switch (picked.kind) {
    case "relative":
      return { range: picked.durationMs, endTime: null }
    case "absolute":
      return { range: Math.round(picked.end - picked.start), endTime: Math.round(picked.end) }
    case "all":
      // Not offered here: a range query needs bounds.
      return null
  }
}

// The type of an expression that a range query refuses: a range vector, such as the `metric[5m]` inside
// rate() picked in the tree view, or a string. Null when it can be graphed, and when the parser cannot
// tell, so that a query that does not parse is still sent and the server reports why.
function ungraphableType(expr: string): valueType | null {
  let type: valueType | null
  try {
    type = nodeValueType(parsePromql(expr))
  } catch {
    return null
  }
  return type === valueType.matrix || type === valueType.string ? type : null
}

// Beyond this many histograms the rest are left out with a notice, as lines are past MAX_GRAPH_SERIES.
export const MAX_HEATMAPS = 20
const HEATMAP_HEIGHT = 360
// Several heatmaps are drawn lower, so more of them fit on screen.
const MULTI_HEATMAP_HEIGHT = 240

function HeatmapResult({ groups, grid, query, onZoom, maxZoomSpan }: {
  groups: HistogramGroup[]
  grid: StepGrid
  query: PromqlRangeQuery
  onZoom: (window: TimeWindow) => void
  maxZoomSpan: number
}) {
  const [scale, setScale] = useState<HeatmapScale>("percent")
  const heatmaps = useMemo(() => buildHeatmaps(groups.slice(0, MAX_HEATMAPS), grid), [groups, grid])
  const height = heatmaps.length > 1 ? MULTI_HEATMAP_HEIGHT : HEATMAP_HEIGHT
  return (
    <>
      {groups.length > heatmaps.length && (
        <Alert>
          <AlertTitle>Showing limited results</AlertTitle>
          <AlertDescription>
            The query returned {groups.length.toLocaleString()} histograms; only the first {heatmaps.length} are drawn.
          </AlertDescription>
        </Alert>
      )}
      {heatmaps.some((h) => h.rawCounters) && (
        <Alert>
          <AlertTitle>Cumulative bucket counters</AlertTitle>
          <AlertDescription>
            Each step shows every observation since the counters started. Wrap the expression in rate() or increase()
            to see the observations made during each step.
          </AlertDescription>
        </Alert>
      )}
      <div className="flex justify-end">
        <ButtonGroup
          onChange={(value) => setScale(value as HeatmapScale)}
          options={[
            { value: "percent", label: "% of step" },
            { value: "count", label: "Count" },
          ]}
          value={scale}
        />
      </div>
      {heatmaps.map((heatmap) => (
        <section className="flex flex-col gap-1" key={heatmap.key}>
          {Object.keys(heatmap.labels).length > 0 && (
            <div className="font-mono text-sm break-all">
              <SeriesName format labels={heatmap.labels} />
            </div>
          )}
          <HeatmapChart
            cells={heatmap}
            domain={[query.start, query.end]}
            height={height}
            label={`Heatmap of ${heatmap.name}`}
            maxZoomSpan={maxZoomSpan}
            onZoom={onZoom}
            scale={scale}
          />
        </section>
      ))}
    </>
  )
}

function GraphResult({ matrix, histograms, query, displayMode, legend, onChangeLegend, onZoom, maxZoomSpan }: {
  matrix: PromqlMatrixSeries[]
  // The histograms the matrix is made of; null when it is not histogram buckets.
  histograms: HistogramGroup[] | null
  query: PromqlRangeQuery
  displayMode: PromqlGraphDisplayMode
  legend: GraphLegendSettings
  onChangeLegend: (changes: Partial<GraphLegendSettings>) => void
  onZoom: (window: TimeWindow) => void
  maxZoomSpan: number
}) {
  // One per mounted graph, so a series keeps its color across results while it stays in them.
  const [colorFor] = useState(createColorAssigner)
  // The query the matrix answers, which sets the steps its lines are drawn on. While the next query
  // loads, the matrix is still the last result's and `query` is already the next one's, whose steps
  // would cut the old lines to pieces and blank the chart until the new result arrives.
  const [answered, setAnswered] = useState({ matrix, query })
  if (answered.matrix !== matrix) setAnswered({ matrix, query })
  const grid = answered.matrix === matrix ? answered.query : query
  const mode = graphModeFor(displayMode, histograms !== null)
  const data = useMemo(
    () => (mode === "heatmap" ? null : buildGraphData(matrix, query.expr, undefined, grid, colorFor)),
    [mode, matrix, query.expr, grid, colorFor],
  )
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  if (mode === "heatmap" && histograms) {
    return <HeatmapResult grid={grid} groups={histograms} maxZoomSpan={maxZoomSpan} onZoom={onZoom} query={query} />
  }
  if (!data || mode === "heatmap" || data.series.length === 0) return <EmptyResult />
  return (
    <>
      {data.totalSeries > data.series.length && (
        <Alert>
          <AlertTitle>Showing limited results</AlertTitle>
          <AlertDescription>
            The query returned {data.totalSeries.toLocaleString()} series; only the first {data.series.length} are graphed.
          </AlertDescription>
        </Alert>
      )}
      <SeriesChart
        displayMode={mode}
        domain={[query.start, query.end]}
        hidden={hidden}
        legend={legend}
        maxZoomSpan={maxZoomSpan}
        onChangeLegend={onChangeLegend}
        onHiddenChange={setHidden}
        onZoom={onZoom}
        series={data.series}
      />
    </>
  )
}

interface PromqlGraphTabProps {
  connectionId: string
  panel: PromqlPanel
  onChange: (changes: Partial<Pick<PromqlPanel, "endTime" | "range" | "resolution" | "displayMode" | "legend" | "zoomOrigin">>) => void
}

export function PromqlGraphTab({ connectionId, panel, onChange }: PromqlGraphTabProps) {
  // A range query of a range vector or a string is an error, so it is not sent.
  const ungraphable = useMemo(() => ungraphableType(panel.expr), [panel.expr])
  const query = usePanelQuery(connectionId, panel, "range", ungraphable === null)
  // The expression of the result on screen. While a query for that same expression loads (a zoom, or a
  // new range or step), the graph stays opaque and interactive. A new expression loads over the previous
  // one's lines, and a graph mounted mid-load has no result of its own yet: both are dimmed.
  const settledExpr = query && query.status !== PENDING && query.result ? query.query.expr : null
  const [shownExpr, setShownExpr] = useState(settledExpr)
  if (settledExpr !== null && settledExpr !== shownExpr) setShownExpr(settledExpr)
  // The chart commits a gesture that a rebuild cuts short with the onZoom it was given on an earlier
  // render, so the zoom and reset handlers read the latest panel from here, not from their closure.
  const panelRef = useRef(panel)
  useLayoutEffect(() => {
    panelRef.current = panel
  })

  // A zoom sets the range and end time the way the inputs do. The reducer only stores the origin it is
  // given, so a later zoom passes the first one's on rather than the already zoomed range.
  const zoom = ([start, end]: TimeWindow) => {
    const { endTime, range, zoomOrigin } = panelRef.current
    onChange({ range: Math.round(end - start), endTime: Math.round(end), zoomOrigin: zoomOrigin ?? { endTime, range } })
  }
  // Whether the result on screen is histogram buckets, which can be drawn as a heatmap.
  const shownResult = query?.result
  const histograms = useMemo(
    () => (shownResult?.resultType === "matrix" ? groupHistograms(shownResult.result) : null),
    [shownResult],
  )
  const mode = graphModeFor(panel.displayMode, histograms !== null)

  const resetZoom = () => {
    const origin = panelRef.current.zoomOrigin
    if (origin) onChange({ range: origin.range, endTime: origin.endTime, zoomOrigin: null })
  }

  if (ungraphable !== null) {
    return (
      <Alert>
        <AlertTitle>This expression cannot be graphed</AlertTitle>
        <AlertDescription>
          {ungraphable === valueType.matrix
            ? "It evaluates to a range vector, which holds a window of raw samples per series rather than one value " +
              "per step. The Table tab shows those samples. To graph it, wrap it in a function that takes a range " +
              "vector, such as rate() or avg_over_time()."
            : `It evaluates to a ${humanizedValueType[ungraphable]}, which a range query cannot return. The Table tab shows its value.`}
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <DateRangePicker
            onChange={(picked) => {
              const changes = fromPickerRange(picked)
              if (changes) onChange(changes)
            }}
            shiftable
            value={panelRange(panel)}
          />
          <ResolutionInput
            onChangeResolution={(resolution) => onChange({ resolution })}
            range={panel.range}
            resolution={panel.resolution}
          />
          {/* Here rather than in the chart, so it is still reachable over an error or an empty result. */}
          {panel.zoomOrigin && (
            <Button onClick={resetZoom} size="sm" variant="outline">
              <ZoomOut />Reset zoom
            </Button>
          )}
        </div>
        <ButtonGroup
          // Picking the mode already drawn keeps "auto", so the next histogram is still a heatmap.
          onChange={(displayMode) => displayMode !== mode && onChange({ displayMode: displayMode as PromqlGraphDisplayMode })}
          options={[
            { value: "lines", label: <><ChartLine size={15} />Unstacked</> },
            { value: "stacked", label: <><ChartArea size={15} />Stacked</> },
            ...(histograms ? [{ value: "heatmap", label: <><Grid3x3 size={15} />Heatmap</> }] : []),
          ]}
          value={mode}
        />
      </div>
      <div className="flex items-center gap-2 empty:hidden">
        <QueryStats query={query} />
        {query?.status === PENDING && <Loader2 aria-label="Loading" className="animate-spin text-muted-foreground" size={14} />}
      </div>
      <PromqlResultView interactiveWhilePending={shownExpr === query?.query.expr} query={query}>
        {(result) =>
          result.resultType === "matrix" && query?.query.kind === "range" ? (
            <GraphResult
              displayMode={panel.displayMode}
              histograms={histograms}
              // Remounts for another expression, so hidden series do not carry over to unrelated lines.
              // A zoom, a new range or a new step keeps them.
              key={query.query.expr}
              legend={panel.legend}
              matrix={result.result}
              maxZoomSpan={maxSpanForStep(panel.resolution)}
              onChangeLegend={(changes) => onChange({ legend: { ...panel.legend, ...changes } })}
              onZoom={zoom}
              query={query.query}
            />
          ) : (
            <Alert variant="destructive">
              <AlertTitle>Unexpected result</AlertTitle>
              <AlertDescription>A range query returned a {result.resultType} instead of a matrix.</AlertDescription>
            </Alert>
          )
        }
      </PromqlResultView>
    </div>
  )
}

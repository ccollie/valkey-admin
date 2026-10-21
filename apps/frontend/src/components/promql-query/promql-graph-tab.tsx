import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { ChartArea, ChartLine, Loader2, ZoomOut } from "lucide-react"
import { PENDING } from "@common/src/constants"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Button } from "../ui/button"
import { ButtonGroup } from "../ui/button-group"
import { createColorAssigner } from "../timeseries-chart/chart-data"
import { SeriesChart } from "../timeseries-chart/series-chart"
import { maxSpanForStep } from "../timeseries-chart/zoom"
import { EmptyResult, PromqlResultView, QueryStats } from "./promql-result-view"
import { RangeInput, ResolutionInput, TimeInput } from "./promql-time-controls"
import { buildGraphData } from "./promql-graph-data"
import { usePanelQuery } from "./use-panel-query"
import type { PromqlMatrixSeries, PromqlRangeQuery } from "@common/src/timeseries-promql"
import type { TimeWindow } from "../timeseries-chart/zoom"
import type { GraphDisplayMode, GraphLegendSettings, PromqlPanel } from "@/state/valkey-features/promql/promqlSlice"

function GraphResult({ matrix, query, displayMode, legend, onChangeLegend, onZoom, maxZoomSpan }: {
  matrix: PromqlMatrixSeries[]
  query: PromqlRangeQuery
  displayMode: GraphDisplayMode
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
  const data = useMemo(() => buildGraphData(matrix, query.expr, undefined, grid, colorFor), [matrix, query.expr, grid, colorFor])
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  if (data.series.length === 0) return <EmptyResult />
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
        displayMode={displayMode}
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
  const query = usePanelQuery(connectionId, panel, "range")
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
  const resetZoom = () => {
    const origin = panelRef.current.zoomOrigin
    if (origin) onChange({ range: origin.range, endTime: origin.endTime, zoomOrigin: null })
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <RangeInput onChangeRange={(range) => onChange({ range })} range={panel.range} />
          <TimeInput label="End time" onChangeTime={(endTime) => onChange({ endTime })} range={panel.range} time={panel.endTime} />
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
          onChange={(displayMode) => onChange({ displayMode: displayMode as GraphDisplayMode })}
          options={[
            { value: "lines", label: <><ChartLine size={15} />Unstacked</> },
            { value: "stacked", label: <><ChartArea size={15} />Stacked</> },
          ]}
          value={panel.displayMode}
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

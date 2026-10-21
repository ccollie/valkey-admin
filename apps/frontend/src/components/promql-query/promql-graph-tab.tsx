import { useMemo, useState } from "react"
import { ChartArea, ChartLine } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { ButtonGroup } from "../ui/button-group"
import { createColorAssigner } from "../timeseries-chart/chart-data"
import { SeriesChart } from "../timeseries-chart/series-chart"
import { EmptyResult, PromqlResultView, QueryStats } from "./promql-result-view"
import { RangeInput, ResolutionInput, TimeInput } from "./promql-time-controls"
import { buildGraphData } from "./promql-graph-data"
import { usePanelQuery } from "./use-panel-query"
import type { PromqlMatrixSeries, PromqlRangeQuery } from "@common/src/timeseries-promql"
import type { GraphDisplayMode, GraphLegendSettings, PromqlPanel } from "@/state/valkey-features/promql/promqlSlice"

function GraphResult({ matrix, query, displayMode, legend, onChangeLegend }: {
  matrix: PromqlMatrixSeries[]
  query: PromqlRangeQuery
  displayMode: GraphDisplayMode
  legend: GraphLegendSettings
  onChangeLegend: (changes: Partial<GraphLegendSettings>) => void
}) {
  // One per mounted graph, so a series keeps its color across results while it stays in them.
  const [colorFor] = useState(createColorAssigner)
  const data = useMemo(() => buildGraphData(matrix, query.expr, undefined, query, colorFor), [matrix, query, colorFor])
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
        onChangeLegend={onChangeLegend}
        onHiddenChange={setHidden}
        series={data.series}
      />
    </>
  )
}

interface PromqlGraphTabProps {
  connectionId: string
  panel: PromqlPanel
  onChange: (changes: Partial<Pick<PromqlPanel, "endTime" | "range" | "resolution" | "displayMode" | "legend">>) => void
}

export function PromqlGraphTab({ connectionId, panel, onChange }: PromqlGraphTabProps) {
  const query = usePanelQuery(connectionId, panel, "range")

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
      <QueryStats query={query} />
      <PromqlResultView query={query}>
        {(result) =>
          result.resultType === "matrix" && query?.query.kind === "range" ? (
            <GraphResult
              displayMode={panel.displayMode}
              // Remounts on a new result so hidden series do not carry over to unrelated lines.
              key={JSON.stringify(query.query)}
              legend={panel.legend}
              matrix={result.result}
              onChangeLegend={(changes) => onChange({ legend: { ...panel.legend, ...changes } })}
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

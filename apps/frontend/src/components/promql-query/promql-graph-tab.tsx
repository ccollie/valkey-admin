import { useMemo, useState } from "react"
import { ChartArea, ChartLine } from "lucide-react"
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Typography } from "../ui/typography"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { ButtonGroup } from "../ui/button-group"
import { Button } from "../ui/button"
import { axisTimeFormatter, formatAxisValue, formatSampleTime, formatSampleValue } from "../key-browser/key-details/timeseries/format"
import { EmptyResult, PromqlResultView, QueryStats } from "./promql-result-view"
import { RangeInput, ResolutionInput, TimeInput } from "./promql-time-controls"
import { buildGraphData, type GraphData, type GraphSeries } from "./promql-graph-data"
import { usePanelQuery } from "./use-panel-query"
import type { PromqlMatrixSeries, PromqlRangeQuery } from "@common/src/timeseries-promql"
import type { GraphDisplayMode, PromqlPanel } from "@/state/valkey-features/promql/promqlSlice"
import { cn } from "@/lib/utils"

const CHART_HEIGHT = 360
// Most series listed in the tooltip, highest values first.
const MAX_TOOLTIP_SERIES = 10
const tickStyle = { fill: "var(--muted-foreground)", fontSize: 12 }

interface GraphTooltipProps {
  active?: boolean
  label?: string | number
  payload?: ReadonlyArray<{ dataKey?: unknown; value?: unknown }>
  seriesByKey: Map<string, GraphSeries>
}

function GraphTooltip({ active, label, payload, seriesByKey }: GraphTooltipProps) {
  if (!active || !payload?.length) return null
  const entries = payload
    .filter((p) => typeof p.value === "number")
    .map((p) => ({ series: seriesByKey.get(String(p.dataKey)), value: p.value as number }))
    .filter((e): e is { series: GraphSeries; value: number } => e.series !== undefined)
    .sort((a, b) => b.value - a.value)
  return (
    <div className="max-w-xl rounded-md border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md">
      <Typography variant="bodyXs">{formatSampleTime(Number(label))}</Typography>
      {entries.slice(0, MAX_TOOLTIP_SERIES).map(({ series, value }) => (
        <div className="flex items-center gap-2" key={series.key}>
          <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: series.color }} />
          <Typography className="truncate" variant="code">{series.name}</Typography>
          <Typography className="ml-auto pl-3 tabular-nums" variant="code">{formatSampleValue(value)}</Typography>
        </div>
      ))}
      {entries.length > MAX_TOOLTIP_SERIES && (
        <Typography className="text-muted-foreground" variant="bodyXs">
          and {entries.length - MAX_TOOLTIP_SERIES} more
        </Typography>
      )}
    </div>
  )
}

interface GraphLegendProps {
  series: GraphSeries[]
  hidden: Set<string>
  onToggle: (key: string) => void
  onShowAll: () => void
}

function GraphLegend({ series, hidden, onToggle, onShowAll }: GraphLegendProps) {
  return (
    <div className="flex flex-col gap-1">
      <ul className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
        {series.map((s) => (
          <li key={s.key}>
            <button
              className={cn(
                "flex w-full cursor-pointer items-center gap-2 rounded-sm px-1 py-0.5 text-left hover:bg-muted",
                hidden.has(s.key) && "opacity-40",
              )}
              onClick={() => onToggle(s.key)}
              title={hidden.has(s.key) ? "Show series" : "Hide series"}
              type="button"
            >
              <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
              <Typography className="break-all" variant="code">{s.name}</Typography>
            </button>
          </li>
        ))}
      </ul>
      {hidden.size > 0 && (
        <Button className="self-start" onClick={onShowAll} size="sm" variant="link">Show all series</Button>
      )}
    </div>
  )
}

interface PromqlGraphProps {
  data: GraphData
  query: PromqlRangeQuery
  displayMode: GraphDisplayMode
}

function PromqlGraph({ data, query, displayMode }: PromqlGraphProps) {
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const seriesByKey = useMemo(() => new Map(data.series.map((s) => [s.key, s])), [data.series])
  const formatTick = axisTimeFormatter(query.end - query.start)
  const visible = data.series.filter((s) => !hidden.has(s.key))
  const stacked = displayMode === "stacked"
  const Chart = stacked ? AreaChart : LineChart

  const toggle = (key: string) =>
    setHidden((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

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
      <figure aria-label={`Graph of ${data.series.length} series`} className="w-full" style={{ height: CHART_HEIGHT }}>
        <ResponsiveContainer height="100%" width="100%">
          <Chart data={data.rows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
            <XAxis
              allowDataOverflow
              dataKey="t"
              domain={[query.start, query.end]}
              minTickGap={48}
              scale="time"
              stroke="var(--border)"
              tick={tickStyle}
              tickFormatter={formatTick}
              type="number"
            />
            <YAxis domain={["auto", "auto"]} stroke="var(--border)" tick={tickStyle} tickFormatter={formatAxisValue} width={64} />
            <Tooltip
              content={({ active, payload, label }) => (
                <GraphTooltip active={active} label={label} payload={payload} seriesByKey={seriesByKey} />
              )}
              cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }}
              isAnimationActive={false}
            />
            {visible.map((s) =>
              stacked ? (
                <Area
                  dataKey={s.key}
                  fill={s.color}
                  fillOpacity={0.25}
                  isAnimationActive={false}
                  key={s.key}
                  name={s.name}
                  stackId="stack"
                  stroke={s.color}
                  strokeWidth={1.5}
                  type="linear"
                />
              ) : (
                <Line
                  activeDot={{ r: 4, stroke: "var(--background)", strokeWidth: 2 }}
                  connectNulls={false}
                  dataKey={s.key}
                  dot={false}
                  isAnimationActive={false}
                  key={s.key}
                  name={s.name}
                  stroke={s.color}
                  strokeWidth={1.5}
                  type="linear"
                />
              ),
            )}
          </Chart>
        </ResponsiveContainer>
      </figure>
      <GraphLegend hidden={hidden} onShowAll={() => setHidden(new Set())} onToggle={toggle} series={data.series} />
    </>
  )
}

function GraphResult({ matrix, query, displayMode }: {
  matrix: PromqlMatrixSeries[]
  query: PromqlRangeQuery
  displayMode: GraphDisplayMode
}) {
  const data = useMemo(() => buildGraphData(matrix), [matrix])
  if (data.series.length === 0) return <EmptyResult />
  // Remounts on a new result so hidden series do not carry over to unrelated lines.
  return <PromqlGraph data={data} displayMode={displayMode} key={JSON.stringify(query)} query={query} />
}

interface PromqlGraphTabProps {
  connectionId: string
  panel: PromqlPanel
  onChange: (changes: Partial<Pick<PromqlPanel, "endTime" | "range" | "resolution" | "displayMode">>) => void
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
            <GraphResult displayMode={panel.displayMode} matrix={result.result} query={query.query} />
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

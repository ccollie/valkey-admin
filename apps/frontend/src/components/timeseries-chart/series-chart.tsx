import { useMemo, useState } from "react"
import { Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Typography } from "../ui/typography"
import { axisTimeFormatter, formatAxisValue, formatSampleTime, formatSampleValue } from "../key-browser/key-details/timeseries/format"
import { buildChartRows, chartTimes, pointsAt, seriesExtent, typicalStep, type GraphSeries } from "./chart-data"
import { GraphLegend } from "./graph-legend"
import { nextHiddenSeries } from "./legend-data"
import type { GraphDisplayMode, GraphLegendSettings } from "./legend-settings"

const CHART_HEIGHT = 360
// Most series listed in the tooltip, highest values first.
const MAX_TOOLTIP_SERIES = 10
const tickStyle = { fill: "var(--muted-foreground)", fontSize: 12 }

interface GraphTooltipProps {
  active?: boolean
  label?: string | number
  series: GraphSeries[]
  steps: Map<string, number>
}

// Lists each series' sample nearest the hovered time, within half its usual spacing, so series
// sampled at different times still show up together.
function GraphTooltip({ active, label, series, steps }: GraphTooltipProps) {
  if (!active || label === undefined) return null
  const t = Number(label)
  const entries = pointsAt(series, t, steps).sort((a, b) => b.point.v - a.point.v)
  if (entries.length === 0) return null
  return (
    <div className="max-w-xl rounded-md border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md">
      <Typography variant="bodyXs">{formatSampleTime(t)}</Typography>
      {entries.slice(0, MAX_TOOLTIP_SERIES).map(({ series: s, point }) => (
        <div className="flex items-center gap-2" key={s.key}>
          <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
          <Typography className="truncate" variant="code">{s.name}</Typography>
          <Typography className="ml-auto pl-3 tabular-nums" variant="code">{formatSampleValue(point.v)}</Typography>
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

interface SeriesChartProps {
  series: GraphSeries[]
  // The time axis; null fits it to the samples.
  domain: [number, number] | null
  displayMode?: GraphDisplayMode
  legend: GraphLegendSettings
  onChangeLegend: (changes: Partial<GraphLegendSettings>) => void
  // Series left off the chart, by key; owned by the caller so other views can isolate series too.
  hidden: ReadonlySet<string>
  onHiddenChange: (hidden: Set<string>) => void
}

export function SeriesChart({
  series,
  domain,
  displayMode = "lines",
  legend,
  onChangeLegend,
  hidden,
  onHiddenChange,
}: SeriesChartProps) {
  const stacked = displayMode === "stacked"
  const visible = useMemo(() => series.filter((s) => !hidden.has(s.key)), [series, hidden])
  const steps = useMemo(() => new Map(series.map((s) => [s.key, typicalStep(s.points)])), [series])
  // Stacking needs every series' values aligned in one row per time; lines draw from their own
  // samples and hover over every series' sample times.
  const rows = useMemo(() => (stacked ? buildChartRows(visible) : chartTimes(visible)), [stacked, visible])
  // The time under the cursor, for the hover dots. Recharts' own active dot is placed by index into
  // the chart's rows, which do not line up with each line's points, so lines draw their own.
  const [hoverTime, setHoverTime] = useState<number | null>(null)
  const axis = domain ?? seriesExtent(series)
  const formatTick = axisTimeFormatter(axis ? axis[1] - axis[0] : 0)
  const Chart = stacked ? AreaChart : LineChart

  // The lines only change with the series, so hovering redraws just the dots.
  const lines = useMemo(
    () =>
      visible.map((s) =>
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
            activeDot={false}
            connectNulls={false}
            data={s.points}
            dataKey="v"
            dot={false}
            isAnimationActive={false}
            key={s.key}
            name={s.name}
            stroke={s.color}
            strokeWidth={1.5}
            type="linear"
          />
        ),
      ),
    [visible, stacked],
  )
  const dots = !stacked && hoverTime !== null ? pointsAt(visible, hoverTime, steps) : []

  const allKeys = series.map((s) => s.key)
  const clickSeries = (key: string, toggleOnly: boolean) => onHiddenChange(nextHiddenSeries(hidden, key, allKeys, toggleOnly))

  return (
    <>
      {/* Keeps its height inside a height-limited flex column, such as the MRANGE view's pinned chart area. */}
      <figure aria-label={`Graph of ${series.length} series`} className="w-full shrink-0" style={{ height: CHART_HEIGHT }}>
        <ResponsiveContainer height="100%" width="100%">
          <Chart
            data={rows}
            margin={{ top: 8, right: 16, bottom: 0, left: 0 }}
            onMouseLeave={() => setHoverTime(null)}
            onMouseMove={({ activeLabel }) => setHoverTime(activeLabel === undefined ? null : Number(activeLabel))}
          >
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
            <XAxis
              allowDataOverflow
              dataKey="t"
              domain={axis ?? ["auto", "auto"]}
              minTickGap={48}
              scale="time"
              stroke="var(--border)"
              tick={tickStyle}
              tickFormatter={formatTick}
              type="number"
            />
            <YAxis domain={["auto", "auto"]} stroke="var(--border)" tick={tickStyle} tickFormatter={formatAxisValue} width={64} />
            <Tooltip
              content={({ active, label }) => <GraphTooltip active={active} label={label} series={visible} steps={steps} />}
              cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }}
              isAnimationActive={false}
            />
            {lines}
            {dots.map(({ series: s, point }) => (
              <ReferenceDot
                fill={s.color}
                ifOverflow="discard"
                key={s.key}
                r={4}
                stroke="var(--background)"
                strokeWidth={2}
                x={point.t}
                y={point.v}
              />
            ))}
          </Chart>
        </ResponsiveContainer>
      </figure>
      <GraphLegend
        hidden={hidden}
        onChangeSettings={onChangeLegend}
        onClickSeries={clickSeries}
        onShowAll={() => onHiddenChange(new Set())}
        series={series}
        settings={legend}
      />
    </>
  )
}

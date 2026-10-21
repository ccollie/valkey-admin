import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import uPlot from "uplot"
import { formatPrometheusDuration } from "@common/src/timeseries-promql"
import { Typography } from "../ui/typography"
import { axisTimeFormatter, formatAxisValue } from "../key-browser/key-details/timeseries/format"
import { readPalette, resolveCssColor, type ChartPalette } from "./chart-colors"
import { seriesExtent, type GraphSeries } from "./chart-data"
import { GraphLegend } from "./graph-legend"
import { nextHiddenSeries } from "./legend-data"
import { buildUplotData, stackData, type UplotTable } from "./uplot-data"
import type { GraphDisplayMode, GraphLegendSettings } from "./legend-settings"
import "uplot/dist/uPlot.min.css"

const CHART_HEIGHT = 360
const LINE_WIDTH = 1.5
// The y axis' width, which fits compact values such as "1.25M".
const Y_AXIS_SIZE = 64
// Least room between time ticks, in CSS pixels: a label such as "Oct 20, 01:10 AM" and a gap.
const X_TICK_SPACE = 120
// How far a time axis with a single sample time reaches to either side of it.
const SINGLE_TIME_PAD = 30_000

const stackFill = (stroke: string) => `color-mix(in srgb, ${stroke} 25%, transparent)`

// The app themes by a "dark" class on the root element (see DarkModeContext). Watching the class keeps
// the chart's resolved colors in step without needing that provider.
const subscribeToTheme = (onChange: () => void) => {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  return () => observer.disconnect()
}
const isDarkTheme = () => document.documentElement.classList.contains("dark")

// The time axis: the domain, else the drawn samples' span; null leaves it to uPlot.
function timeRange(domain: [number, number] | null, drawn: GraphSeries[]): [number, number] | null {
  const range = domain ?? seriesExtent(drawn)
  if (range === null || range[0] < range[1]) return range
  return [range[0] - SINGLE_TIME_PAD, range[1] + SINGLE_TIME_PAD]
}

// A stack's y axis always shows 0, where the bottom series fills down to.
const stackedRange: uPlot.Range.Function = (_u, min, max) =>
  min == null || max == null ? [min, max] : uPlot.rangeNum(Math.min(0, min), max, 0.1, true)

interface ChartOptionsInput {
  width: number
  table: UplotTable
  stacked: boolean
  hidden: ReadonlySet<string>
  palette: ChartPalette
  // Where colors are resolved, so they see the theme's variables.
  host: HTMLElement
  // Read whenever the x scale is set, so a new domain or new data never moves the axis off it.
  xRange: () => [number, number] | null
}

function chartOptions({ width, table, stacked, hidden, palette, host, xRange }: ChartOptionsInput): uPlot.Options {
  // Most series share the theme's few chart colors, so each distinct color is resolved once.
  const resolved = new Map<string, string>()
  const resolve = (color: string) => {
    let value = resolved.get(color)
    if (value === undefined) {
      value = resolveCssColor(color, host)
      resolved.set(color, value)
    }
    return value
  }
  const strokes = table.series.map((s) => resolve(s.color))
  const fills = stacked ? strokes.map((stroke) => resolve(stackFill(stroke))) : []
  const frame = { stroke: palette.border, width: 1 }
  const ticks = { ...frame, size: 6 }

  return {
    width,
    height: CHART_HEIGHT,
    // x values are milliseconds, as the series' times are.
    ms: 1,
    legend: { show: false },
    // Only the time line follows the pointer: no per-series hover points, and no drag-to-zoom.
    cursor: { y: false, points: { show: false }, drag: { x: false, y: false, setScale: false } },
    scales: {
      x: { time: true, range: (_u, min, max) => xRange() ?? [min, max] },
      // The y axis fits the series shown inside the visible time window.
      y: stacked ? { range: stackedRange } : {},
    },
    axes: [
      {
        stroke: palette.mutedForeground,
        space: X_TICK_SPACE,
        grid: { show: false },
        ticks,
        border: { show: true, ...frame },
        values: (u, splits) => {
          const format = axisTimeFormatter((u.scales.x.max ?? 0) - (u.scales.x.min ?? 0))
          return splits.map(format)
        },
      },
      {
        size: Y_AXIS_SIZE,
        stroke: palette.mutedForeground,
        grid: { ...frame, dash: [3, 3] },
        ticks,
        border: { show: true, ...frame },
        values: (_u, splits) => splits.map(formatAxisValue),
      },
    ],
    // uPlot's series 0 is x, so input series i is uPlot series i + 1.
    series: [
      {},
      ...table.series.map((s, i): uPlot.Series => ({
        label: s.name,
        stroke: strokes[i],
        width: LINE_WIDTH,
        points: { show: false },
        // null is a gap (missing, NaN or infinite) and breaks the line; undefined has no sample and is bridged.
        spanGaps: false,
        // A stack holds only the visible series; lines hide series with setSeries.
        show: stacked || !hidden.has(s.key),
        ...(stacked && { fill: fills[i] }),
      })),
    ],
    // Each stacked series fills down to the one below it; the bottom one fills down to 0.
    ...(stacked && { bands: table.series.slice(1).map((_, i) => ({ series: [i + 2, i + 1] as [number, number], fill: fills[i + 1] })) }),
  }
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
  // Lines draw every series and hide some with setSeries; a stack is of the visible series only.
  const drawnInput = stacked ? visible : series
  const table = useMemo(() => buildUplotData(drawnInput), [drawnInput])
  const data = useMemo(() => (stacked ? stackData(table.data) : table.data), [stacked, table])
  const xRange = useMemo(() => timeRange(domain, table.series), [domain, table])
  const [xMin, xMax] = xRange ?? [null, null]
  // uPlot's series are fixed once it is created, so a different set of series rebuilds it.
  const seriesKeys = useMemo(() => JSON.stringify(table.series.map((s) => s.key)), [table])
  const hasVisible = visible.length > 0

  const dark = useSyncExternalStore(subscribeToTheme, isDarkTheme)
  // The theme's colors, resolved for the canvas; null until the figure is mounted.
  const [palette, setPalette] = useState<ChartPalette | null>(null)

  const figureRef = useRef<HTMLElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const plotRef = useRef<uPlot | null>(null)
  // What the live chart was last given, so an update sends only what changed.
  const drawnRef = useRef<{ data: uPlot.AlignedData; hidden: ReadonlySet<string>; xRange: [number, number] | null } | null>(null)
  const xRangeRef = useRef(xRange)
  // The current props, for building the chart, which runs only when it must be rebuilt.
  const latestRef = useRef({ table, data, hidden })

  // Declared first, so the effects below see this render's values.
  useLayoutEffect(() => {
    latestRef.current = { table, data, hidden }
    xRangeRef.current = xRange
  })

  useLayoutEffect(() => {
    if (figureRef.current) setPalette(readPalette(figureRef.current))
  }, [dark])

  useLayoutEffect(() => {
    const figure = figureRef.current
    const root = rootRef.current
    if (!palette || !hasVisible || !figure || !root) return
    const { table, data, hidden } = latestRef.current
    const options = chartOptions({ width: figure.clientWidth, table, stacked, hidden, palette, host: figure, xRange: () => xRangeRef.current })
    const plot = new uPlot(options, data, root)
    plotRef.current = plot
    drawnRef.current = { data, hidden, xRange: xRangeRef.current }
    return () => {
      plot.destroy()
      plotRef.current = null
      drawnRef.current = null
    }
  }, [seriesKeys, stacked, palette, hasVisible])

  useLayoutEffect(() => {
    const plot = plotRef.current
    const drawn = drawnRef.current
    if (!plot || !drawn || drawn.data === data) return
    plot.setData(data)
    drawn.data = data
  }, [data])

  // In a stack a hidden series leaves the stack, which changes the series and rebuilds the chart.
  useLayoutEffect(() => {
    const plot = plotRef.current
    const drawn = drawnRef.current
    if (stacked || !plot || !drawn || drawn.hidden === hidden) return
    const was = drawn.hidden
    plot.batch(() => {
      table.series.forEach((s, i) => {
        const show = !hidden.has(s.key)
        if (show === was.has(s.key)) plot.setSeries(i + 1, { show })
      })
    })
    drawn.hidden = hidden
  }, [hidden, stacked, table])

  useLayoutEffect(() => {
    const plot = plotRef.current
    const drawn = drawnRef.current
    if (!plot || !drawn || xMin === null || xMax === null) return
    if (drawn.xRange?.[0] === xMin && drawn.xRange[1] === xMax) return
    plot.setScale("x", { min: xMin, max: xMax })
    drawn.xRange = [xMin, xMax]
  }, [xMin, xMax])

  useEffect(() => {
    const figure = figureRef.current
    if (!figure) return
    const observer = new ResizeObserver(() => plotRef.current?.setSize({ width: figure.clientWidth, height: CHART_HEIGHT }))
    observer.observe(figure)
    return () => observer.disconnect()
  }, [])

  const allKeys = series.map((s) => s.key)
  const clickSeries = (key: string, toggleOnly: boolean) => onHiddenChange(nextHiddenSeries(hidden, key, allKeys, toggleOnly))

  return (
    <>
      {/* Keeps its height inside a height-limited flex column, such as the MRANGE view's pinned chart area. */}
      <figure
        aria-label={`Graph of ${series.length} series`}
        className="relative w-full shrink-0"
        ref={figureRef}
        style={{ height: CHART_HEIGHT }}
      >
        <div ref={rootRef} />
      </figure>
      {table.snapStep !== null && (
        <Typography className="text-muted-foreground" variant="bodyXs">
          {`Samples aligned to ${formatPrometheusDuration(table.snapStep)} for display.`}
        </Typography>
      )}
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

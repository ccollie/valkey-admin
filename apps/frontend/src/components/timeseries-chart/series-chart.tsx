import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import uPlot from "uplot"
import { formatPrometheusDuration } from "@common/src/timeseries-duration"
import { Typography } from "../ui/typography"
import { axisTimeFormatter, formatAxisTicks } from "../key-browser/key-details/timeseries/format"
import { isDarkTheme, readPalette, resolveCssColor, subscribeToTheme, type ChartPalette } from "./chart-colors"
import { seriesExtent, typicalStep, type GraphSeries } from "./chart-data"
import { attachGestures, selectedWindow, selectUnlessPanning, type GestureOptions } from "./chart-gestures"
import { ChartHover } from "./chart-hover"
import { drawBand, drawMarkers, overlayYExtent, type ChartOverlay, type OverlayColors } from "./chart-overlay"
import { GraphLegend } from "./graph-legend"
import { SimpleLegend } from "./simple-legend"
import { createChartHover, type ChartHoverController } from "./hover-controller"
import { nextHiddenSeries } from "./legend-data"
import { buildUplotData, stackData, type UplotTable } from "./uplot-data"
import { clampWindow, MAX_ZOOM_SPAN, type TimeWindow } from "./zoom"
import type { GraphDisplayMode, GraphLegendSettings } from "./legend-settings"
import "uplot/dist/uPlot.min.css"
import "./series-chart.css"

const CHART_HEIGHT = 360
const LINE_WIDTH = 1.5
// The focused series' line: the one nearest the pointer, or the one whose legend entry is hovered.
const FOCUSED_LINE_WIDTH = 3
// How near the pointer has to come to a line, up or down in CSS pixels, to focus it.
const FOCUS_PROXIMITY = 30
// The y axis' least width, which fits compact values such as "1.25M". It widens for longer labels.
const Y_AXIS_SIZE = 64

// As uPlot's axis auto-size example: the tick and its gap, plus the longest label in the axis' font.
// A label such as "0.000135" is wider than the compact values the least width was set for, and would
// otherwise run off the chart's left edge. After the first cycle, the size uPlot settled on is kept,
// so the axis cannot keep resizing itself.
function yAxisSize(u: uPlot, values: string[] | null, axisIdx: number, cycleNum: number): number {
  const axis = u.axes[axisIdx] as uPlot.Axis & { _size?: number; font?: string[] | string }
  if (cycleNum > 1 && axis._size != null) return axis._size
  const longest = (values ?? []).reduce((acc, value) => (String(value).length > acc.length ? String(value) : acc), "")
  if (!longest || typeof u.ctx?.measureText !== "function") return Y_AXIS_SIZE
  const font = Array.isArray(axis.font) ? axis.font[0] : axis.font
  if (font) u.ctx.font = font
  const width = u.ctx.measureText(longest).width / (uPlot.pxRatio || 1)
  return Math.max(Y_AXIS_SIZE, Math.ceil((axis.ticks?.size ?? 10) + (axis.gap ?? 5) + width))
}
// Least room between time ticks, in CSS pixels: a label such as "Oct 20, 01:10 AM" and a gap.
const X_TICK_SPACE = 120
// How far a time axis with a single sample time reaches to either side of it.
const SINGLE_TIME_PAD = 30_000

const areaFill = (stroke: string) => `color-mix(in srgb, ${stroke} 25%, transparent)`
const OVERLAY_BAND_FILL = "color-mix(in srgb, var(--chart-2) 12%, transparent)"

const NO_SELECTION = { left: 0, top: 0, width: 0, height: 0 }

// The time axis: the domain, else the drawn samples' span; null leaves it to uPlot.
function timeRange(domain: [number, number] | null, drawn: GraphSeries[]): [number, number] | null {
  const range = domain ?? seriesExtent(drawn)
  if (range === null || range[0] < range[1]) return range
  return [range[0] - SINGLE_TIME_PAD, range[1] + SINGLE_TIME_PAD]
}

// A stack's y axis always shows 0, where the bottom series fills down to.
const stackedRange: uPlot.Range.Function = (_u, min, max) =>
  min == null || max == null ? [min, max] : uPlot.rangeNum(Math.min(0, min), max, 0.1, true)

// The y axis reaches the overlay's fences as well as the samples, padded as uPlot pads the samples alone.
const overlayRange = (overlay: () => ChartOverlay | null): uPlot.Range.Function => (_u, min, max) => {
  const extent = overlayYExtent(overlay())
  const from = extent ? Math.min(min ?? extent[0], extent[0]) : min
  const to = extent ? Math.max(max ?? extent[1], extent[1]) : max
  return from == null || to == null ? [from, to] : uPlot.rangeNum(from, to, 0.1, true)
}

// What uPlot passes the setSeries hook: setSeries' options, which its types give as a Series.
type SetSeriesOptions = Parameters<uPlot["setSeries"]>[1]

// Draws the focused series' line thicker. uPlot reports no focus as a null series, still with focus true.
function emphasizeFocused(u: uPlot, seriesIdx: number | null, opts: SetSeriesOptions) {
  if (opts.focus === undefined) return
  const focused = opts.focus ? seriesIdx : null
  let changed = false
  u.series.forEach((s, i) => {
    if (i === 0) return
    const width = i === focused ? FOCUSED_LINE_WIDTH : LINE_WIDTH
    if (s.width !== width) {
      s.width = width
      changed = true
    }
  })
  // Only the line widths changed, so the paths and axes are kept.
  if (changed) u.redraw(false, false)
}

interface ChartOptionsInput {
  width: number
  table: UplotTable
  displayMode: GraphDisplayMode
  hidden: ReadonlySet<string>
  palette: ChartPalette
  // Where colors are resolved, so they see the theme's variables.
  host: HTMLElement
  // Read whenever the x scale is set, so a new domain or new data never moves the axis off it.
  xRange: () => [number, number] | null
  hover: ChartHoverController
  // Called with a released drag selection; null leaves dragging off.
  onSelect: ((u: uPlot) => void) | null
  // Read whenever the chart draws, so a new overlay needs only a redraw; null draws no overlay.
  overlay: (() => ChartOverlay | null) | null
}

interface ChartOptionsResult {
  options: uPlot.Options
  // The color each table series is drawn in, in order; the hover dots use them too.
  strokes: string[]
}

function chartOptions({
  width, table, displayMode, hidden, palette, host, xRange, hover, onSelect, overlay,
}: ChartOptionsInput): ChartOptionsResult {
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
  const stacked = displayMode === "stacked"
  const filled = stacked || displayMode === "area"
  const strokes = table.series.map((s) => resolve(s.color))
  const fills = filled ? strokes.map((stroke) => resolve(areaFill(stroke))) : []
  const frame = { stroke: palette.border, width: 1 }
  const ticks = { ...frame, size: 6 }
  // Dashed lines across the plot at each labeled tick, on both axes.
  const grid = { ...frame, dash: [3, 3] }
  // The band lies under the series and the markers over them.
  let overlayHooks: Partial<uPlot.Hooks.Arrays> = {}
  if (overlay) {
    const colors: OverlayColors = {
      marker: resolve("var(--destructive)"),
      band: resolve(OVERLAY_BAND_FILL),
      fence: resolve("var(--muted-foreground)"),
      ring: palette.background,
    }
    overlayHooks = {
      drawClear: [(u) => {
        const band = overlay()?.band
        if (band) drawBand(u, band, colors)
      }],
      draw: [(u) => drawMarkers(u, overlay()?.markers ?? [], colors), ...(hover.hooks.draw ?? [])],
    }
  }

  const options: uPlot.Options = {
    width,
    height: CHART_HEIGHT,
    // x values are milliseconds, as the series' times are.
    ms: 1,
    legend: { show: false },
    hooks: { ...hover.hooks, setSeries: [emphasizeFocused], ...(onSelect && { setSelect: [onSelect] }), ...overlayHooks },
    // A focused series is drawn thicker, and the others stay as they are rather than fading.
    focus: { alpha: 1 },
    // Only the time line follows the pointer: no per-series hover points. The line nearest the pointer is
    // focused. A drag selects a window when the chart can zoom, but uPlot never zooms by itself: onSelect does.
    cursor: {
      y: false,
      points: { show: false },
      focus: { prox: FOCUS_PROXIMITY },
      drag: { x: onSelect !== null, y: false, setScale: false },
      ...(onSelect && { bind: { mousedown: selectUnlessPanning } }),
    },
    scales: {
      x: { time: true, range: (_u, min, max) => xRange() ?? [min, max] },
      // The y axis fits the series shown inside the visible time window, and an overlay's fences.
      y: stacked ? { range: stackedRange } : overlay ? { range: overlayRange(overlay) } : {},
    },
    axes: [
      {
        stroke: palette.mutedForeground,
        space: X_TICK_SPACE,
        grid,
        ticks,
        border: { show: true, ...frame },
        values: (u, splits) => {
          const format = axisTimeFormatter((u.scales.x.max ?? 0) - (u.scales.x.min ?? 0))
          return splits.map(format)
        },
      },
      {
        size: yAxisSize,
        stroke: palette.mutedForeground,
        grid,
        ticks,
        border: { show: true, ...frame },
        values: (_u, splits) => formatAxisTicks(splits),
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
        // An area fills down to 0, uPlot's default; a stack's bands below override that.
        ...(filled && { fill: fills[i] }),
      })),
    ],
    // Each stacked series fills down to the one below it; the bottom one fills down to 0.
    ...(stacked && { bands: table.series.slice(1).map((_, i) => ({ series: [i + 2, i + 1] as [number, number], fill: fills[i + 1] })) }),
  }
  return { options, strokes }
}

interface SeriesChartProps {
  series: GraphSeries[]
  // The time axis; null fits it to the samples.
  domain: [number, number] | null
  displayMode?: GraphDisplayMode
  // The full legend's settings and how to change them. Without them the chart shows a simple legend:
  // a swatch and name per series.
  legend?: GraphLegendSettings
  onChangeLegend?: (changes: Partial<GraphLegendSettings>) => void
  // Series left off the chart, by key; owned by the caller so other views can isolate series too.
  hidden: ReadonlySet<string>
  onHiddenChange: (hidden: Set<string>) => void
  // Called once per finished gesture with a window already clamped to the limits. Without it the
  // chart has no zoom or pan gestures.
  onZoom?: (window: TimeWindow) => void
  // Widest window a gesture may reach; defaults to MAX_ZOOM_SPAN.
  maxZoomSpan?: number
  // Markers and a band drawn with the series, in lines and area modes.
  overlay?: ChartOverlay | null
}

export function SeriesChart({
  series,
  domain,
  displayMode = "lines",
  legend,
  onChangeLegend,
  hidden,
  onHiddenChange,
  onZoom,
  maxZoomSpan,
  overlay = null,
}: SeriesChartProps) {
  const zoomable = onZoom !== undefined
  // The chart's hooks and y range come with its options, so gaining or losing an overlay rebuilds it.
  const hasOverlay = overlay !== null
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
  // The hover tooltip and dots read the series as drawn, minus the hidden ones: snapped times and all.
  const shown = useMemo(() => table.series.filter((s) => !hidden.has(s.key)), [table, hidden])
  const steps = useMemo(() => new Map(table.series.map((s) => [s.key, typicalStep(s.points)])), [table])
  // Holds where the pointer is, so only the hover re-renders as it moves, not the legend.
  const [hover] = useState(createChartHover)

  const dark = useSyncExternalStore(subscribeToTheme, isDarkTheme)
  // The theme's colors, resolved for the canvas; null until the figure is mounted.
  const [palette, setPalette] = useState<ChartPalette | null>(null)

  const figureRef = useRef<HTMLElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const plotRef = useRef<uPlot | null>(null)
  // What the live chart was last given, so an update sends only what changed.
  const drawnRef = useRef<{
    data: uPlot.AlignedData
    hidden: ReadonlySet<string>
    xRange: [number, number] | null
    overlay: ChartOverlay | null
  } | null>(null)
  // What the time axis shows: the x scale's range function answers it for every setScale.
  const xRangeRef = useRef(xRange)
  // A gesture's window that is on the axis and not yet committed. While there is one, the axis keeps
  // it and a new domain waits: the preview is the window the user is looking at.
  const uncommittedRef = useRef<TimeWindow | null>(null)
  // False once the component unmounts, so taking the chart down then commits no gesture.
  const mountedRef = useRef(true)
  // The current props, for building the chart, which runs only when it must be rebuilt, and for the
  // gestures, which must not rebuild it or attach again when a callback changes.
  const latestRef = useRef({ table, data, hidden })
  const onZoomRef = useRef(onZoom)
  const maxZoomSpanRef = useRef(maxZoomSpan)
  // Read by the chart's draw hooks and y range, so a new overlay needs only a redraw.
  const overlayRef = useRef(overlay)

  // Declared first, so the effects below see this render's values.
  useLayoutEffect(() => {
    latestRef.current = { table, data, hidden }
    if (uncommittedRef.current === null) xRangeRef.current = xRange
    onZoomRef.current = onZoom
    maxZoomSpanRef.current = maxZoomSpan
    overlayRef.current = overlay
  })

  // Declared before the chart's effect, so on unmount this cleanup runs before the chart's.
  useLayoutEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useLayoutEffect(() => {
    if (figureRef.current) setPalette(readPalette(figureRef.current))
  }, [dark])

  useLayoutEffect(() => {
    // The last chart's cleanup committed any gesture it left; the new chart starts from that
    // window, which xRangeRef still holds.
    uncommittedRef.current = null
    const figure = figureRef.current
    const root = rootRef.current
    if (!palette || !hasVisible || !figure || !root) return
    const { table, data, hidden } = latestRef.current
    const maxSpan = () => maxZoomSpanRef.current ?? MAX_ZOOM_SPAN
    // Puts a window on the axis. The range function answers the ref, so the ref is set first.
    const showWindow = (u: uPlot, window: TimeWindow) => {
      xRangeRef.current = window
      if (drawnRef.current) drawnRef.current.xRange = window
      u.setScale("x", { min: window[0], max: window[1] })
    }
    // A released drag selection zooms to it, unless it is under a second.
    const onSelect = (u: uPlot) => {
      const selected = selectedWindow(u)
      u.setSelect(NO_SELECTION, false)
      const window = selected && clampWindow(selected, maxSpan())
      if (!window) return
      showWindow(u, window)
      onZoomRef.current?.(window)
    }
    const { options, strokes } = chartOptions({
      width: figure.clientWidth,
      table,
      displayMode,
      hidden,
      palette,
      host: figure,
      xRange: () => xRangeRef.current,
      hover,
      onSelect: zoomable ? onSelect : null,
      overlay: hasOverlay ? () => overlayRef.current : null,
    })
    const plot = new uPlot(options, data, root)
    const colors = new Map(table.series.map((s, i) => [s.key, strokes[i]]))
    const stopHover = hover.attach(plot, { figure, colors, ring: palette.background })
    plotRef.current = plot
    drawnRef.current = { data, hidden, xRange: xRangeRef.current, overlay: overlayRef.current }
    const gestures: GestureOptions = {
      getWindow: () => {
        const { min, max } = plot.scales.x
        if (min != null && max != null) return [min, max]
        // No window at all is one no gesture can zoom or pan.
        return xRangeRef.current ?? [0, 0]
      },
      getMaxSpan: maxSpan,
      preview: (window) => {
        uncommittedRef.current = window
        showWindow(plot, window)
      },
      commit: (window) => {
        uncommittedRef.current = null
        onZoomRef.current?.(window)
      },
    }
    // Attached at once rather than in uPlot's ready hook, which runs a microtask later: no gesture
    // can come before then, and a chart destroyed in between leaves nothing behind.
    const stopGestures = zoomable ? attachGestures(plot, gestures) : null
    return () => {
      stopGestures?.()
      stopHover()
      plot.destroy()
      plotRef.current = null
      drawnRef.current = null
      // Detaching cancels a gesture's pending commit, so a rebuild (a new series set from the last
      // zoom's reply, say) commits it now and the page queries it once. Unmounting commits nothing.
      // The window stays in uncommittedRef until the next build clears it: React runs every cleanup
      // before any setup, and the latest-props effect would otherwise move xRangeRef off it first.
      const uncommitted = uncommittedRef.current
      if (uncommitted && mountedRef.current) onZoomRef.current?.(uncommitted)
    }
  }, [seriesKeys, displayMode, palette, hasVisible, hover, zoomable, hasOverlay])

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
    if (!plot || !drawn || xMin === null || xMax === null || uncommittedRef.current !== null) return
    if (drawn.xRange?.[0] === xMin && drawn.xRange[1] === xMax) return
    plot.setScale("x", { min: xMin, max: xMax })
    drawn.xRange = [xMin, xMax]
  }, [xMin, xMax])

  useLayoutEffect(() => {
    const plot = plotRef.current
    const drawn = drawnRef.current
    if (!plot || !drawn || drawn.overlay === overlay) return
    const extent = overlayYExtent(overlay)
    const drawnExtent = overlayYExtent(drawn.overlay)
    drawn.overlay = overlay
    // New fences move the y axis, which only setting the scales again re-ranges; new markers alone
    // keep the paths and scales.
    if (extent?.[0] !== drawnExtent?.[0] || extent?.[1] !== drawnExtent?.[1]) plot.redraw()
    else plot.redraw(false)
  }, [overlay])

  useEffect(() => {
    const figure = figureRef.current
    if (!figure) return
    const observer = new ResizeObserver(() => plotRef.current?.setSize({ width: figure.clientWidth, height: CHART_HEIGHT }))
    observer.observe(figure)
    return () => observer.disconnect()
  }, [])

  const allKeys = series.map((s) => s.key)
  const clickSeries = (key: string, toggleOnly: boolean) => onHiddenChange(nextHiddenSeries(hidden, key, allKeys, toggleOnly))
  // A hidden series has no line to focus, so focusing it focuses none.
  const focusSeries = (key: string | null) => {
    const index = key === null || hidden.has(key) ? -1 : table.series.findIndex((s) => s.key === key)
    plotRef.current?.setSeries(index < 0 ? null : index + 1, { focus: true })
  }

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
        <ChartHover figureRef={figureRef} hover={hover} series={shown} stacked={stacked} steps={steps} />
      </figure>
      {table.snapStep !== null && (
        <Typography className="text-muted-foreground" variant="bodyXs">
          {`Samples aligned to ${formatPrometheusDuration(table.snapStep)} for display.`}
        </Typography>
      )}
      {legend && onChangeLegend ? (
        <GraphLegend
          hidden={hidden}
          onChangeSettings={onChangeLegend}
          onClickSeries={clickSeries}
          onFocusSeries={focusSeries}
          onShowAll={() => onHiddenChange(new Set())}
          series={series}
          settings={legend}
        />
      ) : (
        <SimpleLegend hidden={hidden} onClickSeries={clickSeries} onFocusSeries={focusSeries} series={series} />
      )}
    </>
  )
}

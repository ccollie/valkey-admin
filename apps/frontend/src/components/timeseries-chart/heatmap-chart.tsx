// Adapted from the VictoriaMetrics UI (Apache-2.0), https://github.com/VictoriaMetrics/VictoriaMetrics:
//   app/vmui/packages/vmui/src/components/Chart/Heatmap/HeatmapChart/HeatmapChart.tsx,
//   app/vmui/packages/vmui/src/components/Chart/Heatmap/LegendHeatmap/LegendHeatmap.tsx and
//   app/vmui/packages/vmui/src/utils/uplot/heatmap.ts (heatmapPaths, countsToFills).
// Changed: the cells are painted in a draw hook from the bucket table, not as a faceted series; a
// column covers its query step; rows are buckets, labeled with their bounds; one sequential ramp,
// turned round on a dark page, replaces the fixed 16-color gradient; hovering reads out and outlines
// one cell; and zoom and pan use the line chart's gestures.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react"
import uPlot from "uplot"
import { Typography } from "../ui/typography"
import { axisTimeFormatter, formatSampleTime, formatSampleValue } from "../key-browser/key-details/timeseries/format"
import { isDarkTheme, readPalette, subscribeToTheme, type ChartPalette } from "./chart-colors"
import { attachGestures, selectedWindow, selectUnlessPanning, type GestureOptions } from "./chart-gestures"
import { tooltipPosition } from "./chart-tooltip"
import {
  boundLabel,
  boundSplits,
  bucketRangeText,
  cellAt,
  cellValue,
  formatCellValue,
  heatmapRamp,
  rampIndex,
  valueRange,
  type HeatmapCells,
  type HeatmapScale
} from "./heatmap-cells"
import { clampWindow, MAX_ZOOM_SPAN, type TimeWindow } from "./zoom"
import "uplot/dist/uPlot.min.css"
import "./series-chart.css"

// The row axis' width, which fits bounds such as "2.5k" and "+Inf".
const Y_AXIS_SIZE = 64
// Least room between time ticks, in CSS pixels, as on the line chart.
const X_TICK_SPACE = 120

// Cells narrower than this many device pixels are drawn touching, with no gap between them.
const MIN_GAPPED_CELL = 6

const NO_SELECTION = { left: 0, top: 0, width: 0, height: 0 }

// The cell under the pointer, and where it and the pointer are, in CSS pixels from the figure's corner.
interface HoveredCell {
  row: number
  col: number
  left: number
  top: number
  box: { left: number; top: number; width: number; height: number }
}

interface Drawn {
  cells: HeatmapCells
  scale: HeatmapScale
  range: [number, number] | null
  ramp: string[]
}

// Paints each cell with a count in its ramp step, one path per step, inside the plot area.
function drawCells(u: uPlot, { cells, scale, range, ramp }: Drawn) {
  const { ctx, bbox } = u
  // A device pixel of the page's background between neighbouring cells, where they are wide (or tall)
  // enough that it does not stripe them.
  const pixel = Math.round(window.devicePixelRatio || 1)
  const gapFor = (size: number) => (size >= MIN_GAPPED_CELL * pixel ? pixel : 0)
  const xGap = gapFor(Math.abs(u.valToPos(cells.step, "x", true) - u.valToPos(0, "x", true)))
  const yGap = gapFor(Math.abs(u.valToPos(1, "y", true) - u.valToPos(0, "y", true)))
  const paths = ramp.map(() => new Path2D())
  const xMin = u.scales.x.min ?? -Infinity
  const xMax = u.scales.x.max ?? Infinity
  const rowEdges = cells.buckets.map((_, row) => [u.valToPos(row + 1, "y", true), u.valToPos(row, "y", true)])
  cells.times.forEach((t, col) => {
    if (t < xMin || t - cells.step > xMax) return
    const left = u.valToPos(t - cells.step, "x", true)
    const width = u.valToPos(t, "x", true) - left - xGap
    if (width <= 0) return
    rowEdges.forEach(([top, bottom], row) => {
      const level = rampIndex(cellValue(cells, scale, row, col), range, ramp.length)
      if (level >= 0) paths[level].rect(left, top, width, Math.max(1, bottom - top - yGap))
    })
  })
  ctx.save()
  ctx.beginPath()
  ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height)
  ctx.clip()
  paths.forEach((path, i) => {
    ctx.fillStyle = ramp[i]
    ctx.fill(path)
  })
  ctx.restore()
}

function HeatmapTooltip({ cells, hovered, figureRef }: { cells: HeatmapCells; hovered: HoveredCell; figureRef: RefObject<HTMLElement | null> }) {
  const tooltipRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: 0, top: 0 })
  // Moved, once it can be measured, before it is painted.
  useLayoutEffect(() => {
    const tooltip = tooltipRef.current
    const figure = figureRef.current
    if (!tooltip || !figure) return
    const { width, height } = tooltip.getBoundingClientRect()
    const next = tooltipPosition(hovered, { width, height }, { width: figure.clientWidth, height: figure.clientHeight })
    setPosition((prev) => (prev.left === next.left && prev.top === next.top ? prev : next))
  }, [hovered, figureRef])

  const { row, col } = hovered
  const count = cells.counts[row][col]
  const share = cellValue(cells, "percent", row, col)
  return (
    <div className="pointer-events-none absolute z-10 w-max" data-slot="chart-tooltip" ref={tooltipRef} style={position}>
      <div className="rounded-md border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md">
        <Typography variant="bodyXs">{formatSampleTime(cells.times[col])}</Typography>
        <Typography variant="code">{bucketRangeText(cells.buckets[row])}</Typography>
        <div className="grid grid-cols-[auto_auto] gap-x-3">
          <Typography className="text-muted-foreground" variant="bodyXs">Count</Typography>
          <Typography className="text-right tabular-nums" variant="code">{count === null ? "—" : formatSampleValue(count)}</Typography>
          <Typography className="text-muted-foreground" variant="bodyXs">Share of step</Typography>
          <Typography className="text-right tabular-nums" variant="code">{share === null ? "—" : formatCellValue(share, "percent")}</Typography>
        </div>
      </div>
    </div>
  )
}

// The ramp from the least to the most a cell holds.
function HeatmapLegend({ range, ramp, scale }: { range: [number, number] | null; ramp: string[]; scale: HeatmapScale }) {
  if (range === null) {
    return <Typography className="text-muted-foreground" variant="bodyXs">No observations in this range.</Typography>
  }
  return (
    <div className="flex items-center gap-2" data-slot="heatmap-legend">
      <Typography className="tabular-nums text-muted-foreground" variant="bodyXs">{formatCellValue(range[0], scale)}</Typography>
      <div aria-hidden className="flex h-2.5 w-40 overflow-hidden rounded-sm">
        {ramp.map((color) => <span className="flex-1" key={color} style={{ backgroundColor: color }} />)}
      </div>
      <Typography className="tabular-nums text-muted-foreground" variant="bodyXs">{formatCellValue(range[1], scale)}</Typography>
    </div>
  )
}

interface HeatmapChartProps {
  cells: HeatmapCells
  scale: HeatmapScale
  // The time axis.
  domain: [number, number]
  height: number
  // Names the figure for assistive technology.
  label: string
  // Called once per finished gesture with a window already clamped to the limits. Without it the
  // chart has no zoom or pan gestures.
  onZoom?: (window: TimeWindow) => void
  // Widest window a gesture may reach; defaults to MAX_ZOOM_SPAN.
  maxZoomSpan?: number
}

export function HeatmapChart({ cells, scale, domain, height, label, onZoom, maxZoomSpan }: HeatmapChartProps) {
  const zoomable = onZoom !== undefined
  const dark = useSyncExternalStore(subscribeToTheme, isDarkTheme)
  const ramp = useMemo(() => heatmapRamp(dark), [dark])
  const range = useMemo(() => valueRange(cells, scale), [cells, scale])
  const [xMin, xMax] = domain
  // The theme's colors, resolved for the canvas; null until the figure is mounted.
  const [palette, setPalette] = useState<ChartPalette | null>(null)
  const [hovered, setHovered] = useState<HoveredCell | null>(null)

  const figureRef = useRef<HTMLElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const plotRef = useRef<uPlot | null>(null)
  // What the cells are painted from, read on every draw.
  const drawnRef = useRef<Drawn>({ cells, scale, range, ramp })
  // What the time axis shows, as on the line chart; see SeriesChart for the gesture bookkeeping.
  const xRangeRef = useRef<TimeWindow>(domain)
  const uncommittedRef = useRef<TimeWindow | null>(null)
  const mountedRef = useRef(true)
  const onZoomRef = useRef(onZoom)
  const maxZoomSpanRef = useRef(maxZoomSpan)

  useLayoutEffect(() => {
    drawnRef.current = { cells, scale, range, ramp }
    onZoomRef.current = onZoom
    maxZoomSpanRef.current = maxZoomSpan
  })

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
    uncommittedRef.current = null
    setHovered(null)
    const figure = figureRef.current
    const root = rootRef.current
    if (!palette || !figure || !root) return
    const rows = drawnRef.current.cells.buckets.length
    const maxSpan = () => maxZoomSpanRef.current ?? MAX_ZOOM_SPAN
    const showWindow = (u: uPlot, window: TimeWindow) => {
      xRangeRef.current = window
      u.setScale("x", { min: window[0], max: window[1] })
    }
    const onSelect = (u: uPlot) => {
      const selected = selectedWindow(u)
      u.setSelect(NO_SELECTION, false)
      const window = selected && clampWindow(selected, maxSpan())
      if (!window) return
      showWindow(u, window)
      onZoomRef.current?.(window)
    }
    const onCursor = (u: uPlot) => {
      const left = u.cursor.left ?? -1
      const top = u.cursor.top ?? -1
      const { cells } = drawnRef.current
      const cell = left >= 0 && top >= 0 ? cellAt(cells, u.posToVal(left, "x"), u.posToVal(top, "y")) : null
      if (!cell) {
        setHovered((prev) => (prev === null ? prev : null))
        return
      }
      const over = u.over.getBoundingClientRect()
      const frame = figure.getBoundingClientRect()
      const dx = over.left - frame.left
      const dy = over.top - frame.top
      const t = cells.times[cell.col]
      const boxLeft = u.valToPos(t - cells.step, "x")
      const boxTop = u.valToPos(cell.row + 1, "y")
      setHovered({
        ...cell,
        left: dx + left,
        top: dy + top,
        box: { left: dx + boxLeft, top: dy + boxTop, width: u.valToPos(t, "x") - boxLeft, height: u.valToPos(cell.row, "y") - boxTop },
      })
    }
    const frame = { stroke: palette.border, width: 1 }
    const ticks = { ...frame, size: 6 }
    const { times } = drawnRef.current.cells
    const options: uPlot.Options = {
      width: figure.clientWidth,
      height,
      ms: 1,
      legend: { show: false },
      cursor: {
        x: false,
        y: false,
        points: { show: false },
        drag: { x: zoomable, y: false, setScale: false },
        ...(zoomable && { bind: { mousedown: selectUnlessPanning } }),
      },
      scales: {
        x: { time: true, range: () => xRangeRef.current },
        y: { auto: false, range: [0, rows] },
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
          grid: { show: false },
          ticks,
          border: { show: true, ...frame },
          splits: (u) => boundSplits(rows, u.bbox.height / (window.devicePixelRatio || 1)),
          values: (_u, splits) => splits.map((k) => boundLabel(drawnRef.current.cells.buckets, k)),
        },
      ],
      // The cells are painted by the draw hook; the one series only puts the y scale in use.
      series: [{}, { scale: "y", paths: () => null, points: { show: false } }],
      hooks: {
        draw: [(u) => drawCells(u, drawnRef.current)],
        setCursor: [onCursor],
        // A zoom moves the cells out from under an outline.
        setScale: [() => setHovered((prev) => (prev === null ? prev : null))],
        ...(zoomable && { setSelect: [onSelect] }),
      },
    }
    const plot = new uPlot(options, [times, times.map(() => null)], root)
    plotRef.current = plot
    const gestures: GestureOptions = {
      getWindow: () => {
        const { min, max } = plot.scales.x
        return min != null && max != null ? [min, max] : xRangeRef.current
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
    const stopGestures = zoomable ? attachGestures(plot, gestures) : null
    return () => {
      stopGestures?.()
      plot.destroy()
      plotRef.current = null
      // As on the line chart: a rebuild commits a gesture it cut short; unmounting commits nothing.
      const uncommitted = uncommittedRef.current
      if (uncommitted && mountedRef.current) onZoomRef.current?.(uncommitted)
    }
  }, [cells, palette, height, zoomable])

  // A new scale or theme repaints the cells the chart already has.
  useLayoutEffect(() => {
    plotRef.current?.redraw(false)
  }, [scale, ramp])

  useLayoutEffect(() => {
    const plot = plotRef.current
    if (uncommittedRef.current !== null) return
    xRangeRef.current = [xMin, xMax]
    if (plot && (plot.scales.x.min !== xMin || plot.scales.x.max !== xMax)) plot.setScale("x", { min: xMin, max: xMax })
  }, [xMin, xMax])

  useEffect(() => {
    const figure = figureRef.current
    if (!figure) return
    const observer = new ResizeObserver(() => plotRef.current?.setSize({ width: figure.clientWidth, height }))
    observer.observe(figure)
    return () => observer.disconnect()
  }, [height])

  return (
    <>
      <figure aria-label={label} className="relative w-full shrink-0" ref={figureRef} style={{ height }}>
        <div ref={rootRef} />
        {hovered && (
          <>
            <div
              aria-hidden
              className="pointer-events-none absolute rounded-[1px] ring-2 ring-foreground"
              data-slot="heatmap-hover-cell"
              style={hovered.box}
            />
            <HeatmapTooltip cells={cells} figureRef={figureRef} hovered={hovered} />
          </>
        )}
      </figure>
      <HeatmapLegend ramp={ramp} range={range} scale={scale} />
    </>
  )
}

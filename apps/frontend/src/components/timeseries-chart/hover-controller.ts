import type { SeriesPoint } from "./chart-data"
import type uPlot from "uplot"

// A hover dot's radius, and the width of the ring around it that sets it off from the line, in CSS pixels.
const DOT_RADIUS = 4
const DOT_RING_WIDTH = 2

// Where the pointer is over the plot: CSS pixels from the top left of the chart's figure, and the
// time under it, in ms.
export interface HoverCursor {
  left: number
  top: number
  time: number
}

// What the dots are drawn with.
interface DotStyle {
  // Each series' color, by key, as the canvas can use it.
  colors: ReadonlyMap<string, string>
  // The ring's color: the page's background.
  ring: string
}

interface AttachOptions extends DotStyle {
  // The element the tooltip is placed in; the cursor's position is measured from its corner.
  figure: HTMLElement
}

// Marks samples on a transparent canvas over the plot area, so hovering never redraws the chart.
interface DotsLayer {
  // Marks these samples, and no others; none clears.
  show(entries: readonly SeriesPoint[]): void
  // Draws the samples marked last again, where the chart's scales have since moved them.
  repaint(): void
  destroy(): void
}

function createDotsLayer(plot: uPlot, { colors, ring }: DotStyle): DotsLayer {
  const canvas = document.createElement("canvas")
  Object.assign(canvas.style, { position: "absolute", left: "0", top: "0", pointerEvents: "none" })
  plot.over.appendChild(canvas)
  const ctx = canvas.getContext("2d")

  let marked: readonly SeriesPoint[] = []
  // Whether the canvas may have something on it.
  let painted = false

  const paint = () => {
    if (!ctx) return
    const width = plot.over.clientWidth
    const height = plot.over.clientHeight
    // The canvas has a pixel for each device pixel and is drawn in CSS pixels.
    const ratio = window.devicePixelRatio || 1
    const pixelsWide = Math.round(width * ratio)
    const pixelsHigh = Math.round(height * ratio)
    if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
      canvas.width = pixelsWide
      canvas.height = pixelsHigh
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)
    painted = marked.length > 0

    ctx.lineWidth = DOT_RING_WIDTH
    ctx.strokeStyle = ring
    for (const { series, point } of marked) {
      const color = colors.get(series.key)
      const x = plot.valToPos(point.t, "x")
      const y = plot.valToPos(point.v, "y")
      // A sample outside the plot area is not drawn.
      if (color === undefined || !(x >= 0 && x <= width && y >= 0 && y <= height)) continue
      ctx.beginPath()
      ctx.arc(x, y, DOT_RADIUS, 0, 2 * Math.PI)
      ctx.fillStyle = color
      ctx.fill()
      ctx.stroke()
    }
  }

  return {
    show(entries) {
      marked = entries
      if (entries.length > 0 || painted) paint()
    },
    repaint() {
      if (marked.length > 0) paint()
    },
    destroy() {
      marked = []
      canvas.remove()
    },
  }
}

// Follows the pointer over one chart at a time. It holds the pointer's position for ChartHover to
// show, without re-rendering anything of its own, and marks the dots on the chart.
export interface ChartHoverController {
  // Hooks for the chart's options.
  hooks: Pick<uPlot.Hooks.Arrays, "setCursor" | "draw">
  // Follows this chart from now on. Returns what stops following it, for when it is destroyed.
  attach(plot: uPlot, options: AttachOptions): () => void
  // The pointer's position, or null when it is off the plot; for useSyncExternalStore.
  subscribe(listener: () => void): () => void
  getCursor(): HoverCursor | null
  // Marks these samples with dots, and no others; none clears.
  showDots(entries: readonly SeriesPoint[]): void
}

export function createChartHover(): ChartHoverController {
  let cursor: HoverCursor | null = null
  const listeners = new Set<() => void>()
  let attached: { plot: uPlot; figure: HTMLElement; dots: DotsLayer } | null = null
  // Whether a frame is waiting; the id is kept to cancel it.
  let scheduled = false
  let frame = 0

  const setCursor = (next: HoverCursor | null) => {
    if (next === cursor) return
    if (next && cursor && next.left === cursor.left && next.top === cursor.top && next.time === cursor.time) return
    cursor = next
    listeners.forEach((listener) => listener())
  }

  // Reads where the pointer is now, whichever moves led to this frame.
  const publish = () => {
    if (!attached) return
    const { plot, figure } = attached
    const { left, top } = plot.cursor
    // The pointer is off the plot when it is negative, or when uPlot has no position for it.
    if (left == null || top == null || left < 0 || top < 0) return setCursor(null)
    const over = plot.over.getBoundingClientRect()
    const box = figure.getBoundingClientRect()
    setCursor({ left: over.left - box.left + left, top: over.top - box.top + top, time: plot.posToVal(left, "x") })
  }

  const cancelFrame = () => {
    if (!scheduled) return
    cancelAnimationFrame(frame)
    scheduled = false
  }

  // uPlot calls this on every move of the pointer; the work waits for the next frame.
  const onCursor = (plot: uPlot) => {
    if (!attached || attached.plot !== plot || scheduled) return
    scheduled = true
    frame = requestAnimationFrame(() => {
      scheduled = false
      publish()
    })
  }

  return {
    hooks: {
      setCursor: [onCursor],
      draw: [() => attached?.dots.repaint()],
    },
    attach(plot, { figure, colors, ring }) {
      const dots = createDotsLayer(plot, { colors, ring })
      attached = { plot, figure, dots }
      return () => {
        cancelFrame()
        dots.destroy()
        attached = null
        setCursor(null)
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getCursor: () => cursor,
    showDots: (entries) => attached?.dots.show(entries),
  }
}

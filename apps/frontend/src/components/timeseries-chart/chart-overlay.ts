// Marks drawn on the series chart's canvas besides its series: a marker per notable sample, and a
// shaded band between two fences. Drawn in canvas pixels, as uPlot's hooks are.
import type uPlot from "uplot"

// A sample to mark: ▲ above it (direction 1) or ▼ below it (-1).
export interface ChartMarker {
  t: number
  v: number
  direction: 1 | -1
}

// The normal range: shaded between the fences, with a line at each and one at the center. A null
// fence leaves that side open to the plot's edge.
export interface ChartBand {
  lower: number | null
  upper: number | null
  center: number | null
}

export interface ChartOverlay {
  markers: ChartMarker[]
  band: ChartBand | null
}

// Colors a canvas can use, already resolved.
export interface OverlayColors {
  marker: string
  band: string
  fence: string
  // Sets the markers off from the lines: the page's background.
  ring: string
}

// A marker's height and the ring around it, in CSS pixels.
const MARKER_HEIGHT = 6
const MARKER_RING_WIDTH = 1.5
// Room between a sample and its marker's base, in CSS pixels, so the marker does not cover the sample.
const MARKER_GAP = 2
const LINE_WIDTH = 1
// The fences are dashed and the center is dotted, in CSS pixels.
const FENCE_DASH = [6, 4]
const CENTER_DASH = [2, 3]

const pixelRatio = () => window.devicePixelRatio || 1

const isFiniteNumber = (v: number | null): v is number => v !== null && Number.isFinite(v)

// The span of the band's finite fences, which the y axis should show; null when there are none.
export function overlayYExtent(overlay: ChartOverlay | null | undefined): [number, number] | null {
  const fences = [overlay?.band?.lower ?? null, overlay?.band?.upper ?? null].filter(isFiniteNumber)
  return fences.length === 0 ? null : [Math.min(...fences), Math.max(...fences)]
}

// Runs draw with the context clipped to the plot area, so nothing spills over the axes.
function clipped(u: uPlot, draw: (ctx: CanvasRenderingContext2D) => void) {
  const { ctx, bbox } = u
  ctx.save()
  ctx.beginPath()
  ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height)
  ctx.clip()
  try {
    draw(ctx)
  } finally {
    ctx.restore()
  }
}

// For the drawClear hook, so the band lies under the series.
export function drawBand(u: uPlot, band: ChartBand, colors: OverlayColors): void {
  const { left, top, width, height } = u.bbox
  const ratio = pixelRatio()
  const y = (v: number) => u.valToPos(v, "y", true)
  const fences = [band.lower, band.upper].filter(isFiniteNumber)
  clipped(u, (ctx) => {
    if (fences.length > 0) {
      // A missing upper fence opens the band to the top edge, and a missing lower one to the bottom.
      const from = isFiniteNumber(band.upper) ? y(band.upper) : top
      const to = isFiniteNumber(band.lower) ? y(band.lower) : top + height
      ctx.fillStyle = colors.band
      ctx.fillRect(left, from, width, to - from)
    }
    const line = (v: number) => {
      ctx.beginPath()
      ctx.moveTo(left, y(v))
      ctx.lineTo(left + width, y(v))
      ctx.stroke()
    }
    ctx.strokeStyle = colors.fence
    ctx.lineWidth = LINE_WIDTH * ratio
    if (fences.length > 0) {
      ctx.setLineDash(FENCE_DASH.map((d) => d * ratio))
      fences.forEach(line)
    }
    if (isFiniteNumber(band.center)) {
      ctx.setLineDash(CENTER_DASH.map((d) => d * ratio))
      line(band.center)
    }
  })
}

// For the draw hook, so the markers lie over the series. Markers outside the scales are skipped.
export function drawMarkers(u: uPlot, markers: ChartMarker[], colors: OverlayColors): void {
  const { x: xScale, y: yScale } = u.scales
  const inScale = (v: number, scale: uPlot.Scale) => scale.min != null && scale.max != null && v >= scale.min && v <= scale.max
  const ratio = pixelRatio()
  const height = MARKER_HEIGHT * ratio
  // Equilateral: half the base is the height over √3.
  const halfBase = height / Math.sqrt(3)
  const gap = MARKER_GAP * ratio
  clipped(u, (ctx) => {
    ctx.fillStyle = colors.marker
    ctx.strokeStyle = colors.ring
    ctx.lineWidth = MARKER_RING_WIDTH * ratio
    for (const { t, v, direction } of markers) {
      if (!Number.isFinite(v) || !inScale(t, xScale) || !inScale(v, yScale)) continue
      const x = u.valToPos(t, "x", true)
      // Canvas y grows downward, so ▲ (direction 1) goes up, to smaller y.
      const base = u.valToPos(v, "y", true) - direction * gap
      const apex = base - direction * height
      ctx.beginPath()
      ctx.moveTo(x, apex)
      ctx.lineTo(x - halfBase, base)
      ctx.lineTo(x + halfBase, base)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    }
  })
}

// Adapted from the VictoriaMetrics UI (Apache-2.0), https://github.com/VictoriaMetrics/VictoriaMetrics:
//   app/vmui/packages/vmui/src/hooks/uplot/useReadyChart.ts (the wheel handler) and
//   app/vmui/packages/vmui/src/hooks/uplot/useZoomChart.ts (the `+`/`-` key handler).
// Changed: ported to pure functions over millisecond windows, with the cursor given as a 0..1
// fraction of the width, and added window limits (clampWindow).
import { PROMQL } from "@common/src/timeseries-promql"
import type { GraphResolution } from "@/state/valkey-features/promql/promqlSlice"

// [start, end] in ms.
export type TimeWindow = [start: number, end: number]

// No window is narrower than this (ms).
export const MIN_ZOOM_SPAN = 1_000

// No window is wider than this (ms): 730 days.
export const MAX_ZOOM_SPAN = 730 * 86_400_000

// One wheel notch scales the span by this factor (vmui's value).
const ZOOM_FACTOR = 0.9

// null when narrower than MIN_ZOOM_SPAN (or not a span at all); wider than maxSpan is narrowed
// around its center; anything in range is returned as is.
export function clampWindow(window: TimeWindow, maxSpan: number = MAX_ZOOM_SPAN): TimeWindow | null {
  const [start, end] = window
  const span = end - start
  if (!(span >= MIN_ZOOM_SPAN)) return null
  if (span <= maxSpan) return window
  const center = start + span / 2
  return [center - maxSpan / 2, center + maxSpan / 2]
}

// anchor is the cursor's fraction (0..1) of the width; the time under it stays put. One notch scales
// the span by 0.9. Callers clamp the result.
export function zoomAround(window: TimeWindow, anchor: number, zoomIn: boolean): TimeWindow {
  const [start, end] = window
  const span = end - start
  const atCursor = start + anchor * span
  const nextSpan = zoomIn ? span * ZOOM_FACTOR : span / ZOOM_FACTOR
  const nextStart = atCursor - anchor * nextSpan
  return [nextStart, nextStart + nextSpan]
}

// Moves the window by delta ms.
export function shiftWindow(window: TimeWindow, delta: number): TimeWindow {
  return [window[0] + delta, window[1] + delta]
}

// 10% off each end (zoom in) or added to each end (zoom out).
export function stepZoom(window: TimeWindow, zoomIn: boolean): TimeWindow {
  const [start, end] = window
  const f = (end - start) / 10
  return zoomIn ? [start + f, end - f] : [start - f, end + f]
}

// The widest window the resolution allows: a fixed or custom step caps its points per series at what
// the server accepts. The server counts a range query's points as steps + 1 (the first step falls on
// the start), so the window holds one step fewer than the maximum number of points.
export function maxSpanForStep(resolution: GraphResolution): number {
  if (resolution.type === "auto") return MAX_ZOOM_SPAN
  return Math.min(MAX_ZOOM_SPAN, resolution.step * (PROMQL.MAX_POINTS_PER_SERIES - 1))
}

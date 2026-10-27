// Adapted from the VictoriaMetrics UI (Apache-2.0), https://github.com/VictoriaMetrics/VictoriaMetrics:
//   app/vmui/packages/vmui/src/hooks/uplot/useReadyChart.ts,
//   app/vmui/packages/vmui/src/hooks/uplot/useDragChart.ts and
//   app/vmui/packages/vmui/src/hooks/uplot/useZoomChart.ts.
// Changed: framework-free (DOM listeners over uPlot's `over` element, no hooks); each gesture previews
// the window as it goes and commits once (debounced for wheel, keys and touch, on release for a pan)
// instead of updating the period on every event; the `+`/`-` keys act only while the pointer is over
// the chart; panning has no speed factor, so the content follows the pointer; a two-finger touch move
// pans with the midpoint of the fingers and scales the span by the change in their distance (the
// time under the midpoint stays under it), instead of vmui's fixed 1/50 step per event.
import { clampWindow, shiftWindow, stepZoom, zoomAround, type TimeWindow } from "./zoom"
import type uPlot from "uplot"

// uPlot starts a selection on any left-button mousedown, but with Ctrl or Cmd held the drag is a pan.
// Otherwise this filters as uPlot's own bind does: the left button, on the element itself.
export const selectUnlessPanning: uPlot.Cursor.MouseListenerFactory = (_u, targ, handler) => (event) => {
  if (!event.ctrlKey && !event.metaKey && event.button === 0 && event.target === targ) handler(event)
  return null
}

// The part of a uPlot instance the gestures use.
export interface GestureChart {
  over: HTMLElement
  cursor: { left?: number | null }
  select: { left: number; width: number }
  posToVal(pos: number, scale: string): number
}

export interface GestureOptions {
  getWindow: () => TimeWindow // what the axis shows now
  getMaxSpan: () => number
  preview: (window: TimeWindow) => void // the axis follows the gesture
  commit: (window: TimeWindow) => void // once per finished gesture
  commitDelayMs?: number // default 300
}

const DEFAULT_COMMIT_DELAY_MS = 300

// A change in the distance between two fingers under this (px) is noise, not a pinch.
const MIN_PINCH_PX = 1

// Keys typed here are not ours.
const EDITABLE = "input, textarea, [contenteditable=\"\"], [contenteditable=\"true\"], .cm-editor"

interface TouchPoint {
  clientX: number
  clientY: number
}

interface PanState {
  startX: number
  startWindow: TimeWindow
  msPerPx: number
  moved: boolean
}

interface TouchMeasure {
  midX: number // the midpoint of the two touches
  distance: number // between the two touches
}

// From the drag selection, ascending; null when empty.
export function selectedWindow(u: GestureChart): TimeWindow | null {
  const { left, width } = u.select
  if (!(width > 0)) return null
  const a = u.posToVal(left, "x")
  const b = u.posToVal(left + width, "x")
  return a <= b ? [a, b] : [b, a]
}

// jsdom may not define TouchEvent, so read `touches` by shape.
function readTouches(event: Event): [TouchPoint, TouchPoint] | null {
  const touches = (event as Event & { touches?: ArrayLike<TouchPoint> }).touches
  if (!touches || touches.length !== 2) return null
  return [touches[0], touches[1]]
}

function measureTouches([first, second]: [TouchPoint, TouchPoint]): TouchMeasure {
  return {
    midX: (first.clientX + second.clientX) / 2,
    distance: Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY),
  }
}

// Returns a function that removes every listener.
export function attachGestures(u: GestureChart, options: GestureOptions): () => void {
  const over = u.over
  const doc = over.ownerDocument
  const delay = options.commitDelayMs ?? DEFAULT_COMMIT_DELAY_MS

  // The window a gesture in progress has previewed. It is what the next event of the gesture starts
  // from, because the axis behind getWindow() may not have caught up yet. Cleared by a commit.
  let pending: TimeWindow | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  // A chart rebuilt under the pointer gets no mouseenter until the pointer leaves and comes back.
  let pointerOver = over.matches(":hover")
  let pan: PanState | null = null
  let touchPrev: TouchMeasure | null = null

  const current = (): TimeWindow => pending ?? options.getWindow()

  const cancelCommit = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  const commitNow = () => {
    cancelCommit()
    const next = pending
    pending = null
    if (next) options.commit(next)
  }

  const commitSoon = () => {
    cancelCommit()
    timer = setTimeout(commitNow, delay)
  }

  // Previews the candidate unless it is not a usable window. True when it did.
  const show = (candidate: TimeWindow): boolean => {
    if (!Number.isFinite(candidate[0]) || !Number.isFinite(candidate[1])) return false
    const next = clampWindow(candidate, options.getMaxSpan())
    if (!next) return false
    pending = next
    options.preview(next)
    return true
  }

  // A zoom or pinch step from the current window; zooming out of the widest window does nothing,
  // since clampWindow would only narrow it around its center.
  const zoom = (zoomIn: boolean, step: (from: TimeWindow) => TimeWindow): boolean => {
    const from = current()
    if (!zoomIn && from[1] - from[0] >= options.getMaxSpan()) return false
    return show(step(from))
  }

  const overWidth = (): number => over.getBoundingClientRect().width

  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault() // else the browser zooms the page
    if (event.deltaY === 0) return
    const width = overWidth()
    if (!(width > 0)) return
    const left = u.cursor.left
    const anchor = Math.min(1, left != null && left > 0 ? left / width : 0)
    const zoomIn = event.deltaY < 0
    if (zoom(zoomIn, (from) => zoomAround(from, anchor, zoomIn))) commitSoon()
  }

  const onMouseMove = (event: MouseEvent) => {
    if (!pan) return
    const delta = -pan.msPerPx * (event.clientX - pan.startX)
    if (show(shiftWindow(pan.startWindow, delta))) pan.moved = true
  }

  const endPan = () => {
    doc.removeEventListener("mousemove", onMouseMove)
    doc.removeEventListener("mouseup", onMouseUp)
    pan = null
  }

  function onMouseUp() {
    const moved = pan?.moved ?? false
    endPan()
    if (moved) commitNow()
    else if (pending) commitSoon() // an earlier wheel or key burst still waits for its commit
  }

  const onMouseDown = (event: MouseEvent) => {
    if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return
    const width = overWidth()
    if (!(width > 0)) return
    event.preventDefault() // else the drag selects text
    endPan()
    cancelCommit() // a commit of the window the drag starts from would come mid-drag
    const startWindow = current()
    pan = { startX: event.clientX, startWindow, msPerPx: (startWindow[1] - startWindow[0]) / width, moved: false }
    doc.addEventListener("mousemove", onMouseMove)
    doc.addEventListener("mouseup", onMouseUp)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!pointerOver) return
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const zoomIn = event.key === "+" || event.key === "="
    if (!zoomIn && event.key !== "-") return
    const target = event.target
    if (target instanceof Element && target.closest(EDITABLE)) return
    event.preventDefault()
    if (zoom(zoomIn, (from) => stepZoom(from, zoomIn))) commitSoon()
  }

  const onTouchStart = (event: Event) => {
    const touches = readTouches(event)
    touchPrev = touches ? measureTouches(touches) : null
  }

  const onTouchMove = (event: Event) => {
    const touches = readTouches(event)
    if (!touches || !touchPrev) return
    event.preventDefault() // else the page scrolls or zooms
    const before = touchPrev
    const now = measureTouches(touches)

    // A distance change under a pixel is noise: the old distance stays the baseline until the change
    // adds up to a pixel, so a slow pinch still zooms. The midpoint always advances.
    const pinched = before.distance > 0 && now.distance > 0 && Math.abs(now.distance - before.distance) >= MIN_PINCH_PX
    touchPrev = { midX: now.midX, distance: pinched || before.distance <= 0 ? now.distance : before.distance }

    const { left, width } = over.getBoundingClientRect()
    if (!(width > 0)) return
    const from = current()
    const span = from[1] - from[0]
    // Fingers closing together zoom out. At the widest window the zoom is skipped and the pan still
    // applies, since clampWindow would only narrow the window around its center.
    const ratio = pinched ? before.distance / now.distance : 1
    const nextSpan = ratio > 1 && span >= options.getMaxSpan() ? span : span * ratio
    if (nextSpan === span && now.midX === before.midX) return

    // The time that was under the midpoint stays under it, wherever the midpoint went.
    const timeAtMidpoint = from[0] + ((before.midX - left) / width) * span
    const start = timeAtMidpoint - ((now.midX - left) / width) * nextSpan
    if (show([start, start + nextSpan])) commitSoon()
  }

  const onTouchEnd = () => {
    touchPrev = null
  }

  const onMouseEnter = () => {
    pointerOver = true
  }

  const onMouseLeave = () => {
    pointerOver = false
  }

  over.addEventListener("wheel", onWheel, { passive: false })
  over.addEventListener("mousedown", onMouseDown)
  over.addEventListener("mouseenter", onMouseEnter)
  over.addEventListener("mouseleave", onMouseLeave)
  over.addEventListener("touchstart", onTouchStart)
  over.addEventListener("touchmove", onTouchMove, { passive: false })
  over.addEventListener("touchend", onTouchEnd)
  over.addEventListener("touchcancel", onTouchEnd)
  doc.addEventListener("keydown", onKeyDown)

  return () => {
    cancelCommit()
    pending = null
    endPan()
    touchPrev = null
    over.removeEventListener("wheel", onWheel)
    over.removeEventListener("mousedown", onMouseDown)
    over.removeEventListener("mouseenter", onMouseEnter)
    over.removeEventListener("mouseleave", onMouseLeave)
    over.removeEventListener("touchstart", onTouchStart)
    over.removeEventListener("touchmove", onTouchMove)
    over.removeEventListener("touchend", onTouchEnd)
    over.removeEventListener("touchcancel", onTouchEnd)
    doc.removeEventListener("keydown", onKeyDown)
  }
}

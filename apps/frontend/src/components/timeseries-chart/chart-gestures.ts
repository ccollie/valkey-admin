// Adapted from the VictoriaMetrics UI (Apache-2.0), https://github.com/VictoriaMetrics/VictoriaMetrics:
//   app/vmui/packages/vmui/src/hooks/uplot/useReadyChart.ts,
//   app/vmui/packages/vmui/src/hooks/uplot/useDragChart.ts and
//   app/vmui/packages/vmui/src/hooks/uplot/useZoomChart.ts.
// Changed: framework-free (DOM listeners over uPlot's `over` element, no hooks); each gesture previews
// the window as it goes and commits once (debounced for wheel, keys and touch, on release for a pan)
// instead of updating the period on every event; the `+`/`-` keys act only while the pointer is over
// the chart; panning has no speed factor, so the content follows the pointer; a two-finger touch move
// either pinches or pans, not both.
import { clampWindow, shiftWindow, stepZoom, zoomAround, type TimeWindow } from "./zoom"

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

// A pinch event changes the span by this fraction of it at each end (vmui's value).
const PINCH_FRACTION = 1 / 50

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
  x: number // the first touch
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
  return { x: first.clientX, distance: Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY) }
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
  let pointerOver = false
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
    touchPrev = now
    const width = overWidth()
    if (!(width > 0)) return

    const spread = now.distance - before.distance // positive: the fingers move apart
    const dx = now.x - before.x
    let shown = false
    if (spread !== 0 && Math.abs(spread) >= Math.abs(dx)) {
      const zoomIn = spread > 0
      shown = zoom(zoomIn, ([start, end]) => {
        const amount = (end - start) * PINCH_FRACTION * (zoomIn ? 1 : -1)
        return [start + amount, end - amount]
      })
    } else if (dx !== 0) {
      const from = current()
      shown = show(shiftWindow(from, -((from[1] - from[0]) / width) * dx))
    }
    if (shown) commitSoon()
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

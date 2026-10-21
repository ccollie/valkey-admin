import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { attachGestures, selectedWindow, type GestureChart } from "./chart-gestures"
import { MAX_ZOOM_SPAN, type TimeWindow } from "./zoom"

const WIDTH = 1000

function makeChart(): GestureChart {
  const over = document.createElement("div")
  document.body.appendChild(over)
  over.getBoundingClientRect = () =>
    ({
      width: WIDTH, height: 360, left: 0, top: 0, right: WIDTH, bottom: 360, x: 0, y: 0, toJSON: () => ({}),
    }) as DOMRect
  return {
    over,
    cursor: { left: 500 },
    select: { left: 0, width: 0 },
    posToVal: (pos) => pos,
  }
}

const detachers: Array<() => void> = []

interface SetupOptions {
  window?: TimeWindow
  maxSpan?: number
  // Whether the pointer is already over the chart when the gestures attach.
  hovered?: boolean
}

// getWindow always answers `window`: the axis never catches up with a gesture, as in a burst of events.
function setup({ window = [0, 10_000], maxSpan = MAX_ZOOM_SPAN, hovered }: SetupOptions = {}) {
  const chart = makeChart()
  if (hovered !== undefined) {
    chart.over.matches = ((selector: string) => selector === ":hover" && hovered) as HTMLElement["matches"]
  }
  const options = {
    getWindow: vi.fn<() => TimeWindow>(() => window),
    getMaxSpan: vi.fn<() => number>(() => maxSpan),
    preview: vi.fn<(w: TimeWindow) => void>(),
    commit: vi.fn<(w: TimeWindow) => void>(),
  }
  const detach = attachGestures(chart, options)
  detachers.push(detach)
  return { chart, over: chart.over, options, detach }
}

function wheel(target: EventTarget, init: WheelEventInit = {}): WheelEvent {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100, ctrlKey: true, ...init })
  target.dispatchEvent(event)
  return event
}

function mouse(target: EventTarget, type: string, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

function key(target: EventTarget, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

// jsdom may not define TouchEvent, so a touch event is a plain Event with `touches`.
function touch(target: EventTarget, type: string, xs: number[]): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.assign(event, { touches: xs.map((clientX) => ({ clientX, clientY: 50 })) })
  target.dispatchEvent(event)
  return event
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  detachers.splice(0).forEach((detach) => detach())
  document.body.innerHTML = ""
  vi.useRealTimers()
})

describe("wheel", () => {
  it("Ctrl+wheel previews at once and commits once, 300 ms after the last event", () => {
    const { over, options } = setup()

    wheel(over)
    vi.advanceTimersByTime(100)
    wheel(over)
    vi.advanceTimersByTime(100)
    wheel(over)

    expect(options.preview).toHaveBeenCalledTimes(3)
    expect(options.commit).not.toHaveBeenCalled()

    vi.advanceTimersByTime(299)
    expect(options.commit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)

    expect(options.commit).toHaveBeenCalledTimes(1)
    expect(options.commit).toHaveBeenCalledWith(options.preview.mock.calls[2][0])
  })

  it("compounds a burst on the previewed window, not on what the axis shows", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    wheel(over)
    wheel(over)
    wheel(over)

    // Three notches in at the middle: 10000 * 0.9^3 = 7290 centered on 5000.
    const [start, end] = options.preview.mock.calls[2][0]
    expect(start).toBeCloseTo(1_355)
    expect(end).toBeCloseTo(8_645)
  })

  it("starts the next gesture from the axis again once the commit is done", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    wheel(over)
    vi.advanceTimersByTime(300)
    wheel(over)

    expect(options.preview.mock.calls[1][0]).toEqual(options.preview.mock.calls[0][0])
  })

  it("accepts Meta in place of Ctrl", () => {
    const { over, options } = setup()

    wheel(over, { ctrlKey: false, metaKey: true })

    expect(options.preview).toHaveBeenCalledTimes(1)
  })

  it("ignores a wheel without Ctrl or Meta", () => {
    const { over, options } = setup()

    const event = wheel(over, { ctrlKey: false })
    vi.advanceTimersByTime(300)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it("calls preventDefault on a handled wheel", () => {
    const { over } = setup()

    expect(wheel(over).defaultPrevented).toBe(true)
  })

  it("registers a non-passive wheel listener so preventDefault works", () => {
    const chart = makeChart()
    const add = vi.spyOn(chart.over, "addEventListener")

    detachers.push(
      attachGestures(chart, { getWindow: () => [0, 10_000], getMaxSpan: () => MAX_ZOOM_SPAN, preview: vi.fn(), commit: vi.fn() }),
    )

    expect(add).toHaveBeenCalledWith("wheel", expect.any(Function), { passive: false })
  })

  it("keeps the time under the cursor in place and zooms in on a negative deltaY", () => {
    const { chart, over, options } = setup()

    // The wait for the commit lets the second gesture start from the axis again.
    chart.cursor.left = 0
    wheel(over)
    vi.advanceTimersByTime(300)
    chart.cursor.left = WIDTH
    wheel(over)

    expect(options.preview.mock.calls[0][0]).toEqual([0, 9_000])
    expect(options.preview.mock.calls[1][0]).toEqual([1_000, 10_000])
  })

  it("zooms out on a positive deltaY", () => {
    const { chart, over, options } = setup()

    chart.cursor.left = 0
    wheel(over, { deltaY: 100 })

    const [start, end] = options.preview.mock.calls[0][0]
    expect(start).toBe(0)
    expect(end).toBeCloseTo(10_000 / 0.9)
  })

  it("anchors at the left edge when the cursor is unset or negative", () => {
    const { chart, over, options } = setup()

    chart.cursor.left = null
    wheel(over)
    vi.advanceTimersByTime(300)
    chart.cursor.left = -10
    wheel(over)

    expect(options.preview.mock.calls[0][0]).toEqual([0, 9_000])
    expect(options.preview.mock.calls[1][0]).toEqual([0, 9_000])
  })

  it("ignores a wheel with no vertical movement", () => {
    const { over, options } = setup()

    wheel(over, { deltaY: 0, deltaX: 40 })

    expect(options.preview).not.toHaveBeenCalled()
  })

  it("does nothing when zooming out from the widest window", () => {
    const { over, options } = setup({ window: [0, 10_000], maxSpan: 10_000 })

    wheel(over, { deltaY: 100 })
    vi.advanceTimersByTime(300)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
  })

  it("still zooms in from the widest window", () => {
    const { over, options } = setup({ window: [0, 10_000], maxSpan: 10_000 })

    wheel(over)

    expect(options.preview).toHaveBeenCalledTimes(1)
  })

  it("ignores a gesture that would leave a window under one second", () => {
    const { over, options } = setup({ window: [0, 1_000] })

    wheel(over)
    vi.advanceTimersByTime(300)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
  })

  it("does not change state when an event is ignored", () => {
    const { over, options } = setup({ window: [0, 1_200] })

    wheel(over) // 1080 ms: fine
    wheel(over) // 972 ms: under a second, ignored
    vi.advanceTimersByTime(300)

    expect(options.preview).toHaveBeenCalledTimes(1)
    expect(options.commit).toHaveBeenCalledTimes(1)
    expect(options.commit).toHaveBeenCalledWith(options.preview.mock.calls[0][0])
  })

  it("ignores a candidate that is not finite", () => {
    const chart = makeChart()
    const options = {
      getWindow: () => [0, Number.MAX_VALUE] as TimeWindow,
      getMaxSpan: () => Infinity,
      preview: vi.fn(),
      commit: vi.fn(),
    }
    detachers.push(attachGestures(chart, options))

    wheel(chart.over, { deltaY: 100 })
    mouse(chart.over, "mouseenter")
    key(document, { key: "-" })
    vi.advanceTimersByTime(300)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
  })
})

describe("pan", () => {
  it("Ctrl-drag pans and commits on release", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    mouse(over, "mousedown", { ctrlKey: true, clientX: 100 })
    mouse(document, "mousemove", { clientX: 200 })

    // 10 ms per px; content follows the pointer, so dragging right shows earlier times.
    expect(options.preview).toHaveBeenCalledTimes(1)
    expect(options.preview).toHaveBeenLastCalledWith([-1_000, 9_000])
    expect(options.commit).not.toHaveBeenCalled()

    mouse(document, "mouseup", { clientX: 200 })
    vi.advanceTimersByTime(1_000)

    expect(options.commit).toHaveBeenCalledTimes(1)
    expect(options.commit).toHaveBeenCalledWith([-1_000, 9_000])
  })

  it("measures every move from where the drag started", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    mouse(over, "mousedown", { ctrlKey: true, clientX: 100 })
    mouse(document, "mousemove", { clientX: 200 })
    mouse(document, "mousemove", { clientX: 50 })
    mouse(document, "mouseup", { clientX: 50 })

    expect(options.preview).toHaveBeenLastCalledWith([500, 10_500])
    expect(options.commit).toHaveBeenCalledWith([500, 10_500])
  })

  it("accepts Meta in place of Ctrl", () => {
    const { over, options } = setup()

    mouse(over, "mousedown", { metaKey: true, clientX: 100 })
    mouse(document, "mousemove", { clientX: 200 })

    expect(options.preview).toHaveBeenCalledTimes(1)
  })

  it("does not commit a release without movement", () => {
    const { over, options } = setup()

    mouse(over, "mousedown", { ctrlKey: true, clientX: 100 })
    mouse(document, "mouseup", { clientX: 100 })
    vi.advanceTimersByTime(1_000)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
  })

  it("does nothing on a mousedown without Ctrl or Meta", () => {
    const { over, options } = setup()

    mouse(over, "mousedown", { clientX: 100 })
    mouse(document, "mousemove", { clientX: 200 })
    mouse(document, "mouseup", { clientX: 200 })
    vi.advanceTimersByTime(1_000)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
  })

  it("does nothing on a mousedown with a button other than the left one", () => {
    const { over, options } = setup()

    mouse(over, "mousedown", { ctrlKey: true, button: 2, clientX: 100 })
    mouse(document, "mousemove", { clientX: 200 })

    expect(options.preview).not.toHaveBeenCalled()
  })

  it("stops following the pointer after the release", () => {
    const { over, options } = setup()

    mouse(over, "mousedown", { ctrlKey: true, clientX: 100 })
    mouse(document, "mousemove", { clientX: 200 })
    mouse(document, "mouseup", { clientX: 200 })
    mouse(document, "mousemove", { clientX: 300 })
    mouse(document, "mouseup", { clientX: 300 })
    vi.advanceTimersByTime(1_000)

    expect(options.preview).toHaveBeenCalledTimes(1)
    expect(options.commit).toHaveBeenCalledTimes(1)
  })

  it("does not follow the pointer before a mousedown on the chart", () => {
    const { options } = setup()

    mouse(document, "mousemove", { clientX: 200 })

    expect(options.preview).not.toHaveBeenCalled()
  })

  it("starts from the previewed window and holds back the wheel commit while dragging", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    wheel(over) // [500, 9500], still waiting for its commit
    vi.advanceTimersByTime(200)
    mouse(over, "mousedown", { ctrlKey: true, clientX: 100 })
    mouse(document, "mousemove", { clientX: 200 }) // 9 ms per px: shifts by -900
    vi.advanceTimersByTime(500)

    expect(options.commit).not.toHaveBeenCalled()

    mouse(document, "mouseup", { clientX: 200 })

    expect(options.commit).toHaveBeenCalledTimes(1)
    expect(options.commit).toHaveBeenCalledWith([-400, 8_600])
  })

  it("still commits an earlier wheel when the drag never moved", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    wheel(over)
    const previewed = options.preview.mock.calls[0][0]
    mouse(over, "mousedown", { ctrlKey: true, clientX: 100 })
    mouse(document, "mouseup", { clientX: 100 })

    expect(options.commit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(300)

    expect(options.commit).toHaveBeenCalledTimes(1)
    expect(options.commit).toHaveBeenCalledWith(previewed)
  })

  it("ignores a move when the window is under one second", () => {
    const { over, options } = setup({ window: [0, 500] })

    mouse(over, "mousedown", { ctrlKey: true, clientX: 100 })
    mouse(document, "mousemove", { clientX: 200 })
    mouse(document, "mouseup", { clientX: 200 })
    vi.advanceTimersByTime(1_000)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
  })
})

describe("keys", () => {
  it("+ and - zoom 10% only with the pointer over the chart", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    key(document, { key: "+" })
    expect(options.preview).not.toHaveBeenCalled()

    mouse(over, "mouseenter")
    key(document, { key: "+" })
    expect(options.preview).toHaveBeenLastCalledWith([1_000, 9_000])
    expect(options.commit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(300)
    expect(options.commit).toHaveBeenCalledTimes(1)
    expect(options.commit).toHaveBeenLastCalledWith([1_000, 9_000])

    key(document, { key: "-" })
    expect(options.preview).toHaveBeenLastCalledWith([-1_000, 11_000])
    vi.advanceTimersByTime(300)
    expect(options.commit).toHaveBeenCalledTimes(2)
    expect(options.commit).toHaveBeenLastCalledWith([-1_000, 11_000])

    mouse(over, "mouseleave")
    key(document, { key: "+" })
    key(document, { key: "-" })
    vi.advanceTimersByTime(300)
    expect(options.preview).toHaveBeenCalledTimes(2)
    expect(options.commit).toHaveBeenCalledTimes(2)
  })

  it("treats = as +", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    mouse(over, "mouseenter")
    key(document, { key: "=" })

    expect(options.preview).toHaveBeenLastCalledWith([1_000, 9_000])
  })

  it("commits a burst of keys once, 300 ms after the last, on the previewed window", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    mouse(over, "mouseenter")
    key(document, { key: "+" })
    key(document, { key: "+" })
    vi.advanceTimersByTime(200)
    key(document, { key: "+" })
    vi.advanceTimersByTime(299)

    expect(options.commit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)

    // 10000 -> 8000 -> 6400 -> 5120, each cut evenly from both ends.
    expect(options.commit).toHaveBeenCalledTimes(1)
    expect(options.commit).toHaveBeenCalledWith(options.preview.mock.calls[2][0])
    const [start, end] = options.preview.mock.calls[2][0]
    expect(end - start).toBeCloseTo(5_120)
  })

  it("calls preventDefault on a handled key, and only then", () => {
    const { over } = setup()

    expect(key(document, { key: "+" }).defaultPrevented).toBe(false)
    mouse(over, "mouseenter")
    expect(key(document, { key: "+" }).defaultPrevented).toBe(true)
    expect(key(document, { key: "a" }).defaultPrevented).toBe(false)
  })

  // Each factory attaches what it builds to the page and returns the element the key is typed in.
  it.each([
    ["an input", () => document.body.appendChild(document.createElement("input"))],
    ["a textarea", () => document.body.appendChild(document.createElement("textarea"))],
    ["a contenteditable element", () => {
      const host = document.body.appendChild(document.createElement("div"))
      host.setAttribute("contenteditable", "true")
      return host.appendChild(document.createElement("span"))
    }],
    ["a bare contenteditable element", () => {
      const host = document.body.appendChild(document.createElement("div"))
      host.setAttribute("contenteditable", "")
      return host
    }],
    ["a code editor", () => {
      const host = document.body.appendChild(document.createElement("div"))
      host.className = "cm-editor"
      return host.appendChild(document.createElement("div"))
    }],
  ])("ignores a key typed in %s", (_name, make) => {
    const { over, options } = setup()
    mouse(over, "mouseenter")

    const event = key(make(), { key: "+" })
    vi.advanceTimersByTime(300)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Meta", { metaKey: true }],
    ["Alt", { altKey: true }],
  ])("ignores + with %s held", (_name, modifier) => {
    const { over, options } = setup()
    mouse(over, "mouseenter")

    key(document, { key: "+", ...modifier })

    expect(options.preview).not.toHaveBeenCalled()
  })

  it("ignores other keys", () => {
    const { over, options } = setup()
    mouse(over, "mouseenter")

    key(document, { key: "a" })
    key(document, { key: "ArrowLeft" })

    expect(options.preview).not.toHaveBeenCalled()
  })

  it("does nothing when zooming out from the widest window", () => {
    const { over, options } = setup({ window: [0, 10_000], maxSpan: 10_000 })
    mouse(over, "mouseenter")

    key(document, { key: "-" })
    vi.advanceTimersByTime(300)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
  })

  it("ignores a gesture that would leave a window under one second", () => {
    const { over, options } = setup({ window: [0, 1_100] })
    mouse(over, "mouseenter")

    key(document, { key: "+" }) // 880 ms
    vi.advanceTimersByTime(300)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
  })

  // A chart rebuilt under the pointer gets no mouseenter until the pointer leaves and comes back.
  it("acts at once when the pointer is already over the chart as the gestures attach", () => {
    const { options } = setup({ window: [0, 10_000], hovered: true })

    key(document, { key: "+" })

    expect(options.preview).toHaveBeenLastCalledWith([1_000, 9_000])
  })

  it("waits for the pointer when it is not over the chart as the gestures attach", () => {
    const { over, options } = setup({ window: [0, 10_000], hovered: false })

    key(document, { key: "+" })
    expect(options.preview).not.toHaveBeenCalled()

    mouse(over, "mouseenter")
    key(document, { key: "+" })
    expect(options.preview).toHaveBeenCalledTimes(1)
  })
})

// The fake chart is 1000 px wide at left 0, and these windows are 10000 ms: 10 ms per px.
describe("touch", () => {
  it("a rigid two-finger drag pans like the mouse and does not zoom", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    touch(over, "touchstart", [100, 300])
    touch(over, "touchmove", [200, 400])

    expect(options.preview).toHaveBeenCalledTimes(1)
    const [start, end] = options.preview.mock.calls[0][0]
    expect(start).toBeCloseTo(-1_000)
    expect(end - start).toBeCloseTo(10_000)
    vi.advanceTimersByTime(300)
    expect(options.commit).toHaveBeenCalledTimes(1)
    expect(options.commit).toHaveBeenCalledWith(options.preview.mock.calls[0][0])
  })

  it("a symmetric pinch-in zooms out about the midpoint and does not pan", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    touch(over, "touchstart", [450, 550])
    touch(over, "touchmove", [460, 540]) // 100 px -> 80 px: the span grows by 100 / 80

    const [start, end] = options.preview.mock.calls[0][0]
    expect(end - start).toBeCloseTo(12_500)
    expect((start + end) / 2).toBeCloseTo(5_000) // the midpoint (500 px) stayed at 5000 ms
  })

  it("spreading two fingers apart zooms in about the midpoint", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    touch(over, "touchstart", [450, 550])
    touch(over, "touchmove", [440, 560]) // 100 px -> 120 px: the span shrinks by 100 / 120

    const [start, end] = options.preview.mock.calls[0][0]
    expect(end - start).toBeCloseTo(10_000 / 1.2)
    expect((start + end) / 2).toBeCloseTo(5_000)
  })

  it("zooms about the midpoint, not the center of the window", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    touch(over, "touchstart", [100, 300]) // midpoint at 200 px: 2000 ms
    touch(over, "touchmove", [120, 280]) // 200 px -> 160 px

    const [start, end] = options.preview.mock.calls[0][0]
    expect(end - start).toBeCloseTo(12_500)
    expect(start + 0.2 * (end - start)).toBeCloseTo(2_000)
  })

  it("keeps the time under the midpoint under it while pinching and drifting", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    touch(over, "touchstart", [400, 600])
    touch(over, "touchmove", [430, 590]) // midpoint 500 -> 510 px, 200 px -> 160 px

    const [start, end] = options.preview.mock.calls[0][0]
    expect(end - start).toBeCloseTo(12_500)
    expect(start + 0.51 * (end - start)).toBeCloseTo(5_000) // 5000 ms was under 500 px, now under 510 px
  })

  it("a one-finger-moved event makes a proportionate change, not a fixed step", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    touch(over, "touchstart", [100, 300])
    touch(over, "touchmove", [101, 300]) // 200 px -> 199 px, midpoint 0.5 px

    const [start, end] = options.preview.mock.calls[0][0]
    expect(end - start).toBeCloseTo(10_000 * (200 / 199), 1)
    expect(Math.abs(start)).toBeLessThan(20)
    expect(end - start).toBeLessThan(10_100) // far from the 4% a fixed step would make
  })

  it("does not follow a change in finger distance under one pixel", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    touch(over, "touchstart", [100, 300])
    touch(over, "touchmove", [100.4, 300]) // 200 px -> 199.6 px, midpoint 0.2 px

    const [start, end] = options.preview.mock.calls[0][0]
    expect(end - start).toBeCloseTo(10_000) // the pan still follows the midpoint
    expect(start).toBeCloseTo(-2)
  })

  it("adds up small distance changes, so a slow pinch still zooms", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    touch(over, "touchstart", [100, 300])
    touch(over, "touchmove", [100.6, 300]) // 0.6 px: under the threshold
    touch(over, "touchmove", [101.2, 300]) // 1.2 px from the start: zooms by 200 / 198.8

    const first = options.preview.mock.calls[0][0]
    const second = options.preview.mock.calls[1][0]
    expect(first[1] - first[0]).toBeCloseTo(10_000)
    expect(second[1] - second[0]).toBeCloseTo(10_000 * (200 / 198.8), 1)
  })

  it("does not zoom when the fingers start on the same point", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    touch(over, "touchstart", [500, 500])
    touch(over, "touchmove", [450, 550]) // the midpoint did not move and there is no distance to compare

    expect(options.preview).not.toHaveBeenCalled()
  })

  it("previews every move and commits once, 300 ms after the last, on the previewed window", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    touch(over, "touchstart", [450, 550])
    touch(over, "touchmove", [460, 540])
    vi.advanceTimersByTime(100)
    touch(over, "touchmove", [470, 530]) // 80 px -> 60 px, on top of the first zoom

    expect(options.preview).toHaveBeenCalledTimes(2)
    const [start, end] = options.preview.mock.calls[1][0]
    expect(end - start).toBeCloseTo(10_000 * (100 / 60))
    expect(options.commit).not.toHaveBeenCalled()

    vi.advanceTimersByTime(299)
    expect(options.commit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)

    expect(options.commit).toHaveBeenCalledTimes(1)
    expect(options.commit).toHaveBeenCalledWith(options.preview.mock.calls[1][0])
  })

  it("reads the direction from the last move, so reversing a pinch reverses the zoom", () => {
    const { over, options } = setup({ window: [0, 10_000] })

    touch(over, "touchstart", [450, 550])
    touch(over, "touchmove", [460, 540]) // closer: out
    touch(over, "touchmove", [450, 550]) // apart again: back in

    const [start, end] = options.preview.mock.calls[1][0]
    expect(end - start).toBeCloseTo(10_000)
    expect((start + end) / 2).toBeCloseTo(5_000)
  })

  it("calls preventDefault on a handled touchmove", () => {
    const { over } = setup()

    touch(over, "touchstart", [450, 550])

    expect(touch(over, "touchmove", [460, 540]).defaultPrevented).toBe(true)
  })

  it("does not zoom out of the widest window", () => {
    const { over, options } = setup({ window: [0, 10_000], maxSpan: 10_000 })

    touch(over, "touchstart", [450, 550])
    touch(over, "touchmove", [460, 540])
    vi.advanceTimersByTime(300)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
  })

  it("still pans at the widest window while the fingers pinch out", () => {
    const { over, options } = setup({ window: [0, 10_000], maxSpan: 10_000 })

    touch(over, "touchstart", [400, 600])
    touch(over, "touchmove", [430, 590]) // closing, but the midpoint moved 10 px

    const [start, end] = options.preview.mock.calls[0][0]
    expect(start).toBeCloseTo(-100)
    expect(end - start).toBeCloseTo(10_000)
  })

  it("ignores a gesture that would leave a window under one second", () => {
    const { over, options } = setup({ window: [0, 1_000] })

    touch(over, "touchstart", [450, 550])
    touch(over, "touchmove", [440, 560])
    vi.advanceTimersByTime(300)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
  })

  it("ignores one finger, and a move that did not start with two", () => {
    const { over, options } = setup()

    touch(over, "touchstart", [100])
    touch(over, "touchmove", [200])
    touch(over, "touchmove", [200, 400])
    vi.advanceTimersByTime(300)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
  })

  it("stops tracking when the fingers lift", () => {
    const { over, options } = setup()

    touch(over, "touchstart", [450, 550])
    touch(over, "touchend", [])
    touch(over, "touchmove", [460, 540])

    expect(options.preview).not.toHaveBeenCalled()
  })

  it("stops tracking when the touch is cancelled", () => {
    const { over, options } = setup()

    touch(over, "touchstart", [450, 550])
    touch(over, "touchcancel", [])
    touch(over, "touchmove", [460, 540])

    expect(options.preview).not.toHaveBeenCalled()
  })
})

describe("detach", () => {
  it("removes its listeners, so later events do nothing", () => {
    const { over, options, detach } = setup()
    mouse(over, "mouseenter")

    detach()
    wheel(over)
    key(document, { key: "+" })
    mouse(over, "mousedown", { ctrlKey: true, clientX: 100 })
    mouse(document, "mousemove", { clientX: 200 })
    touch(over, "touchstart", [450, 550])
    touch(over, "touchmove", [460, 540])
    vi.advanceTimersByTime(1_000)

    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
  })

  it("cancels a pending commit", () => {
    const { over, options, detach } = setup()

    wheel(over)
    detach()
    vi.advanceTimersByTime(1_000)

    expect(options.preview).toHaveBeenCalledTimes(1)
    expect(options.commit).not.toHaveBeenCalled()
  })

  it("ends a drag in progress: removes the exact listeners the drag put on the document", () => {
    const { over, options, detach } = setup()
    const add = vi.spyOn(document, "addEventListener")
    mouse(over, "mousedown", { ctrlKey: true, clientX: 100 })
    const added = (type: string) => add.mock.calls.find(([name]) => name === type)?.[1]
    const onMove = added("mousemove")
    const onUp = added("mouseup")
    expect(onMove).toBeTypeOf("function")
    expect(onUp).toBeTypeOf("function")
    // The spy comes after the mousedown, which clears any earlier drag by itself.
    const remove = vi.spyOn(document, "removeEventListener")

    detach()

    // Checked before any event is dispatched: a leaked mouseup listener would remove itself.
    expect(remove).toHaveBeenCalledWith("mousemove", onMove)
    expect(remove).toHaveBeenCalledWith("mouseup", onUp)

    mouse(document, "mousemove", { clientX: 200 })
    mouse(document, "mouseup", { clientX: 200 })
    vi.advanceTimersByTime(1_000)
    expect(options.preview).not.toHaveBeenCalled()
    expect(options.commit).not.toHaveBeenCalled()
  })

  it("removes the document key listener it added", () => {
    const add = vi.spyOn(document, "addEventListener")
    const { detach } = setup()
    const onKey = add.mock.calls.find(([name]) => name === "keydown")?.[1]
    expect(onKey).toBeTypeOf("function")
    const remove = vi.spyOn(document, "removeEventListener")

    detach()

    expect(remove).toHaveBeenCalledWith("keydown", onKey)
  })

  it("can be called twice", () => {
    const { detach } = setup()

    detach()

    expect(() => detach()).not.toThrow()
  })
})

describe("selectedWindow", () => {
  it("converts a selection to a window and returns null when its width is 0", () => {
    const chart = makeChart()
    chart.posToVal = (pos, scale) => (scale === "x" ? 1_000 + pos * 10 : Number.NaN)

    chart.select = { left: 100, width: 200 }
    expect(selectedWindow(chart)).toEqual([2_000, 4_000])

    chart.select = { left: 100, width: 0 }
    expect(selectedWindow(chart)).toBeNull()
  })

  it("returns the ends in ascending order when the scale runs backwards", () => {
    const chart = makeChart()
    chart.posToVal = (pos) => 10_000 - pos * 10
    chart.select = { left: 100, width: 200 }

    expect(selectedWindow(chart)).toEqual([7_000, 9_000])
  })

  it("returns null for a selection that is not a width", () => {
    const chart = makeChart()
    chart.select = { left: 100, width: Number.NaN }

    expect(selectedWindow(chart)).toBeNull()
  })
})

import { describe, it, expect } from "vitest"
import {
  MAX_STEPS_PER_SERIES,
  MAX_ZOOM_SPAN,
  MIN_ZOOM_SPAN,
  clampWindow,
  maxSpanForStep,
  shiftWindow,
  stepZoom,
  zoomAround,
  type TimeWindow
} from "./zoom"

const DAY = 86_400_000

describe("limits", () => {
  it("allows one second to 730 days and 11,000 steps per series", () => {
    expect(MIN_ZOOM_SPAN).toBe(1_000)
    expect(MAX_ZOOM_SPAN).toBe(730 * DAY)
    expect(MAX_STEPS_PER_SERIES).toBe(11_000)
  })
})

describe("zoomAround", () => {
  it("zooms in around the middle", () => {
    expect(zoomAround([0, 1000], 0.5, true)).toEqual([50, 950])
  })

  it("keeps the left edge when zooming in at the left", () => {
    expect(zoomAround([0, 1000], 0, true)).toEqual([0, 900])
  })

  it("zooms out around the middle", () => {
    const [start, end] = zoomAround([0, 1000], 0.5, false)
    expect(end - start).toBeCloseTo(1000 / 0.9)
    expect((start + end) / 2).toBeCloseTo(500)
  })

  it("keeps the time under the cursor in place", () => {
    const [start, end] = zoomAround([1000, 2000], 0.25, true)
    expect(start + 0.25 * (end - start)).toBeCloseTo(1250)
    expect(end - start).toBeCloseTo(900)
  })
})

describe("stepZoom", () => {
  it("takes 10% off each end when zooming in", () => {
    expect(stepZoom([0, 1000], true)).toEqual([100, 900])
  })

  it("adds 10% to each end when zooming out", () => {
    expect(stepZoom([0, 1000], false)).toEqual([-100, 1100])
  })
})

describe("shiftWindow", () => {
  it("moves both ends by the delta", () => {
    expect(shiftWindow([0, 1000], 250)).toEqual([250, 1250])
    expect(shiftWindow([0, 1000], -250)).toEqual([-250, 750])
  })
})

describe("clampWindow", () => {
  it("rejects a window narrower than the minimum span", () => {
    expect(clampWindow([0, 999])).toBeNull()
  })

  it("rejects a window that is not a finite span", () => {
    expect(clampWindow([Number.NaN, 5000])).toBeNull()
    expect(clampWindow([5000, 1000])).toBeNull()
  })

  it("accepts a window of exactly the minimum span", () => {
    expect(clampWindow([0, MIN_ZOOM_SPAN])).toEqual([0, MIN_ZOOM_SPAN])
  })

  it("narrows a window wider than the maximum around its center", () => {
    const wide: TimeWindow = [0, 800 * DAY]
    const clamped = clampWindow(wide)
    expect(clamped).not.toBeNull()
    const [start, end] = clamped!
    expect(end - start).toBe(MAX_ZOOM_SPAN)
    expect((start + end) / 2).toBe(400 * DAY)
  })

  it("narrows to a given maximum span", () => {
    expect(clampWindow([0, 1_000_000], 400_000)).toEqual([300_000, 700_000])
  })

  it("returns a window within the limits unchanged", () => {
    const window: TimeWindow = [1_700_000_000_000, 1_700_000_900_000]
    expect(clampWindow(window)).toEqual(window)
    expect(clampWindow([0, MAX_ZOOM_SPAN])).toEqual([0, MAX_ZOOM_SPAN])
  })
})

describe("maxSpanForStep", () => {
  it("is the overall maximum for an automatic step", () => {
    expect(maxSpanForStep({ type: "auto", density: "medium" })).toBe(MAX_ZOOM_SPAN)
  })

  it("allows 11,000 steps of a fixed step", () => {
    expect(maxSpanForStep({ type: "fixed", step: 10_000 })).toBe(110_000_000)
  })

  it("never exceeds the overall maximum", () => {
    expect(maxSpanForStep({ type: "custom", step: 1e9 })).toBe(MAX_ZOOM_SPAN)
  })
})

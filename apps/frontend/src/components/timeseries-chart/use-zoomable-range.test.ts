import { describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { useZoomableRange, type RangeChangeHandler, type ZoomableRange } from "./use-zoomable-range"
import type { MrangeRange } from "@common/src/timeseries-mrange"

const LAST_HOUR: MrangeRange = { kind: "relative", durationMs: 3_600_000 }
const UNZOOMED: ZoomableRange = { range: LAST_HOUR, zoomOrigin: null }

// Holds the range as a page's slice would, so each change re-renders the hook with it.
// "no state" is a page whose state does not exist yet; passing undefined would pick the default instead.
function renderZoomable(initial: ZoomableRange | "no state" = UNZOOMED) {
  let state = initial === "no state" ? undefined : initial
  const onRangeChange = vi.fn<RangeChangeHandler>((range, zoomOrigin) => {
    state = { range, zoomOrigin: zoomOrigin ?? null }
    view.rerender({ current: state })
  })
  const view = renderHook(({ current }) => useZoomableRange(current, onRangeChange), { initialProps: { current: state } })
  return { view, onRangeChange, state: () => state }
}

describe("useZoomableRange", () => {
  it("passes the range from before the zoom as its origin, rounding the window", () => {
    const { view, onRangeChange } = renderZoomable()
    act(() => view.result.current.zoom([1000.4, 2000.6]))
    expect(onRangeChange).toHaveBeenCalledWith({ kind: "absolute", start: 1000, end: 2001 }, LAST_HOUR)
  })

  it("keeps the first zoom's origin through a second zoom", () => {
    const { view, onRangeChange, state } = renderZoomable()
    act(() => view.result.current.zoom([1000, 2000]))
    act(() => view.result.current.zoom([1200, 1800]))
    expect(onRangeChange).toHaveBeenLastCalledWith({ kind: "absolute", start: 1200, end: 1800 }, LAST_HOUR)
    expect(state()).toEqual({ range: { kind: "absolute", start: 1200, end: 1800 }, zoomOrigin: LAST_HOUR })
  })

  it("resets to the origin, and does nothing when not zoomed", () => {
    const { view, onRangeChange, state } = renderZoomable()
    act(() => view.result.current.resetZoom())
    expect(onRangeChange).not.toHaveBeenCalled()

    act(() => view.result.current.zoom([1000, 2000]))
    act(() => view.result.current.resetZoom())
    expect(onRangeChange).toHaveBeenLastCalledWith(LAST_HOUR)
    expect(state()).toEqual({ range: LAST_HOUR, zoomOrigin: null })
  })

  it("reads the latest range from a handler kept from an earlier render", () => {
    const { view, onRangeChange } = renderZoomable()
    const stale = view.result.current
    act(() => view.result.current.zoom([1000, 2000]))
    // A gesture the chart commits with the handlers from before the first zoom.
    act(() => stale.zoom([1200, 1800]))
    expect(onRangeChange).toHaveBeenLastCalledWith({ kind: "absolute", start: 1200, end: 1800 }, LAST_HOUR)
    // Its render was not zoomed, so only the latest range has an origin to reset to.
    act(() => stale.resetZoom())
    expect(onRangeChange).toHaveBeenLastCalledWith(LAST_HOUR)
  })

  it("sets a range by hand without an origin, and ignores gestures before the page's state exists", () => {
    const { view, onRangeChange } = renderZoomable("no state")
    act(() => view.result.current.zoom([1000, 2000]))
    expect(onRangeChange).not.toHaveBeenCalled()
    act(() => view.result.current.changeRange({ kind: "all" }))
    expect(onRangeChange).toHaveBeenCalledWith({ kind: "all" })
    expect(onRangeChange.mock.calls[0]).toHaveLength(1)
  })
})

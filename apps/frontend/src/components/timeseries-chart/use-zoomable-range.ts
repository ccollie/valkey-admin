import { useLayoutEffect, useRef } from "react"
import type { MrangeRange } from "@common/src/timeseries-mrange"
import type { TimeWindow } from "./zoom"

// A page's range and, while zoomed, the range from before its first zoom.
export interface ZoomableRange {
  range: MrangeRange
  zoomOrigin: MrangeRange | null
}

// Stores a new range (and re-runs what needs it). A zoom passes the range from before the first
// zoom as `zoomOrigin`; anything else leaves it out, which clears it.
export type RangeChangeHandler = (range: MrangeRange, zoomOrigin?: MrangeRange | null) => void

// Zoom, Reset zoom, and hand-set range changes for a page whose chart zooms (RANGE, ANOMALIES).
// `current` is undefined until the page's state exists; zoom and reset do nothing until then.
export function useZoomableRange(current: ZoomableRange | undefined, onRangeChange: RangeChangeHandler) {
  // The chart commits a gesture that a rebuild cuts short with the onZoom it was given on an earlier
  // render, so the zoom and reset handlers read the latest range, and call the latest handler (which
  // reruns the latest queries), from here.
  const latestRef = useRef({ current, onRangeChange })
  useLayoutEffect(() => {
    latestRef.current = { current, onRangeChange }
  })

  return {
    // A range set by hand, which leaves nothing to reset to.
    changeRange: (range: MrangeRange) => onRangeChange(range),
    zoom: ([start, end]: TimeWindow) => {
      const { current, onRangeChange } = latestRef.current
      if (current) onRangeChange({ kind: "absolute", start: Math.round(start), end: Math.round(end) }, current.zoomOrigin ?? current.range)
    },
    resetZoom: () => {
      const { current, onRangeChange } = latestRef.current
      if (current?.zoomOrigin) onRangeChange(current.zoomOrigin)
    },
  }
}

import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react"
import { pointsAt, type GraphSeries } from "./chart-data"
import { GraphTooltip, tooltipPosition } from "./chart-tooltip"
import type { ChartHoverController } from "./hover-controller"

interface ChartHoverProps {
  hover: ChartHoverController
  // The series drawn and shown, with each one's usual spacing between samples.
  series: GraphSeries[]
  steps: ReadonlyMap<string, number>
  // A stack's drawn values are running totals, so its samples are listed but not marked.
  stacked: boolean
  // The tooltip is placed inside this element.
  figureRef: RefObject<HTMLElement | null>
}

// The hover tooltip, and the dots, for the samples under the pointer. It re-renders as the pointer
// moves, so the rest of the chart, with its legend, does not.
export function ChartHover({ hover, series, steps, stacked, figureRef }: ChartHoverProps) {
  const cursor = useSyncExternalStore(hover.subscribe, hover.getCursor)
  // Derived from the series, so a refresh that moves the samples moves the tooltip with them.
  const entries = useMemo(() => (cursor ? pointsAt(series, cursor.time, steps) : []), [cursor, series, steps])

  useLayoutEffect(() => {
    hover.showDots(stacked ? [] : entries)
  }, [hover, entries, stacked])

  const tooltipRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: 0, top: 0 })
  // The tooltip renders where it was last, and is moved, once it can be measured, before it is painted.
  useLayoutEffect(() => {
    const tooltip = tooltipRef.current
    const figure = figureRef.current
    if (!cursor || !tooltip || !figure) return
    const { width, height } = tooltip.getBoundingClientRect()
    const next = tooltipPosition(cursor, { width, height }, { width: figure.clientWidth, height: figure.clientHeight })
    setPosition((prev) => (prev.left === next.left && prev.top === next.top ? prev : next))
  }, [cursor, entries, figureRef])

  if (!cursor || entries.length === 0) return null

  // The time of the sample nearest the pointer: series sampled at other times list theirs.
  const nearest = entries.reduce((best, entry) =>
    Math.abs(entry.point.t - cursor.time) < Math.abs(best.point.t - cursor.time) ? entry : best,
  )
  return (
    <div className="pointer-events-none absolute z-10 w-max" data-slot="chart-tooltip" ref={tooltipRef} style={position}>
      <GraphTooltip entries={entries} time={nearest.point.t} />
    </div>
  )
}

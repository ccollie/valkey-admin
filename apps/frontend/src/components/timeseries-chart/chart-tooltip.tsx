import { Typography } from "../ui/typography"
import { formatSampleTime, formatSampleValue } from "../key-browser/key-details/timeseries/format"
import type { SeriesPoint } from "./chart-data"

// Most series listed in the tooltip, highest values first.
const MAX_TOOLTIP_SERIES = 10

// Space between the pointer and the tooltip, in CSS pixels.
export const TOOLTIP_GAP = 12

interface Point {
  left: number
  top: number
}

interface Size {
  width: number
  height: number
}

// Where the tooltip's top left goes: right of and below the cursor, flipped to the other side of it
// where it would pass the right or bottom edge of bounds, and never negative. The cursor is in the
// same coordinates as the result, and bounds is the area the tooltip belongs in, from the origin.
// eslint-disable-next-line react-refresh/only-export-components
export function tooltipPosition(cursor: Point, tooltip: Size, bounds: Size, gap: number = TOOLTIP_GAP): Point {
  let left = cursor.left + gap
  let top = cursor.top + gap
  if (left + tooltip.width > bounds.width) left = cursor.left - gap - tooltip.width
  if (top + tooltip.height > bounds.height) top = cursor.top - gap - tooltip.height
  return { left: Math.max(0, left), top: Math.max(0, top) }
}

interface GraphTooltipProps {
  // The time shown at the top.
  time: number
  // Each series' sample at that time, in any order.
  entries: SeriesPoint[]
}

// Lists the highest values first, with each series' color, name and value; nothing without entries.
export function GraphTooltip({ time, entries }: GraphTooltipProps) {
  if (entries.length === 0) return null
  const sorted = [...entries].sort((a, b) => b.point.v - a.point.v)
  return (
    <div className="max-w-xl rounded-md border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md">
      <Typography variant="bodyXs">{formatSampleTime(time)}</Typography>
      {sorted.slice(0, MAX_TOOLTIP_SERIES).map(({ series: s, point }) => (
        <div className="flex items-center gap-2" key={s.key}>
          <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
          <Typography className="truncate" variant="code">{s.name}</Typography>
          <Typography className="ml-auto pl-3 tabular-nums" variant="code">{formatSampleValue(point.v)}</Typography>
        </div>
      ))}
      {sorted.length > MAX_TOOLTIP_SERIES && (
        <Typography className="text-muted-foreground" variant="bodyXs">
          and {sorted.length - MAX_TOOLTIP_SERIES} more
        </Typography>
      )}
    </div>
  )
}

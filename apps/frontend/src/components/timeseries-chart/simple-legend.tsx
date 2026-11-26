import { Typography } from "../ui/typography"
import type { GraphSeries } from "./chart-data"
import { cn } from "@/lib/utils"

interface SimpleLegendProps {
  series: GraphSeries[]
  hidden: ReadonlySet<string>
  // A click shows only that series; with Ctrl or Cmd held it hides or shows just that one.
  onClickSeries: (key: string, toggleOnly: boolean) => void
  // Called with the series whose entry the pointer or keyboard is on, and null once it leaves.
  onFocusSeries: (key: string | null) => void
}

// A color swatch and name per series, wrapping in rows under the chart: no settings, groups, or statistics.
export function SimpleLegend({ series, hidden, onClickSeries, onFocusSeries }: SimpleLegendProps) {
  return (
    <ul aria-label="Legend" className="flex flex-wrap gap-x-1 gap-y-0.5">
      {series.map((s) => (
        <li className="min-w-0" key={s.key}>
          <button
            className={cn(
              "flex max-w-full cursor-pointer items-center gap-1.5 rounded-sm px-1.5 py-0.5 text-left hover:bg-muted",
              hidden.has(s.key) && "line-through opacity-40",
            )}
            onBlur={() => onFocusSeries(null)}
            onClick={(e) => onClickSeries(s.key, e.ctrlKey || e.metaKey)}
            onFocus={() => onFocusSeries(s.key)}
            onPointerEnter={() => onFocusSeries(s.key)}
            onPointerLeave={() => onFocusSeries(null)}
            title={`${s.name}\nClick to show only this series; Ctrl or Cmd click to hide or show it`}
            type="button"
          >
            <span aria-hidden className="size-2.5 shrink-0 rounded-xs" style={{ backgroundColor: s.color }} />
            <Typography as="span" className="truncate" variant="bodyXs">{s.name}</Typography>
          </button>
        </li>
      ))}
    </ul>
  )
}

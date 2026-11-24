import { useState, type ReactNode } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button } from "./button"
import { Typography } from "./typography"
import { cn } from "@/lib/utils"
import { monthGrid, startOfDay } from "@/utils/dateRange"

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const monthTitle = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" })
const dayName = new Intl.DateTimeFormat(undefined, { dateStyle: "full" })

interface CalendarProps {
  // The selected day: any instant within it.
  value: number
  // Called with the local midnight of the day picked.
  onSelect: (day: number) => void
  // For marking today, and for Show today.
  now: number
  className?: string
}

// A month of days to pick one from, opening on the month of `value`.
export function Calendar({ value, onSelect, now, className }: CalendarProps) {
  const [view, setView] = useState(() => {
    const d = new Date(value)
    return { year: d.getFullYear(), month: d.getMonth() }
  })
  const selected = startOfDay(value)
  const today = startOfDay(now)
  const todayDate = new Date(now)
  const showingToday = view.year === todayDate.getFullYear() && view.month === todayDate.getMonth()

  const moveMonth = (by: number) => {
    const d = new Date(view.year, view.month + by, 1)
    setView({ year: d.getFullYear(), month: d.getMonth() })
  }

  return (
    <div className={cn("flex w-64 flex-col gap-2", className)}>
      <div className="flex items-center justify-between">
        <Typography aria-live="polite" as="span" variant="label">
          {monthTitle.format(new Date(view.year, view.month, 1))}
        </Typography>
        <div className="flex items-center">
          <MonthButton label="Previous month" onClick={() => moveMonth(-1)}><ChevronLeft /></MonthButton>
          <MonthButton label="Next month" onClick={() => moveMonth(1)}><ChevronRight /></MonthButton>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {WEEKDAYS.map((name) => (
          <abbr className="py-1 text-xs text-muted-foreground no-underline" key={name} title={name}>{name[0]}</abbr>
        ))}
        {monthGrid(view.year, view.month).map((day, i) =>
          day === null ? (
            <span aria-hidden key={`empty-${i}`} />
          ) : (
            <button
              aria-label={dayName.format(day)}
              aria-pressed={day === selected}
              className={cn(
                "flex h-8 cursor-pointer items-center justify-center rounded-md text-sm outline-none",
                "hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
                day === today && "border border-primary",
                day === selected && "bg-primary text-primary-foreground hover:bg-primary/80 hover:text-primary-foreground",
              )}
              key={day}
              onClick={() => onSelect(day)}
              type="button"
            >
              {new Date(day).getDate()}
            </button>
          ),
        )}
      </div>
      {!showingToday && (
        <Button
          className="self-center"
          onClick={() => setView({ year: todayDate.getFullYear(), month: todayDate.getMonth() })}
          size="sm"
          type="button"
          variant="link"
        >
          Show today
        </Button>
      )}
    </div>
  )
}

function MonthButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Button aria-label={label} className="size-7" onClick={onClick} size="icon" title={label} type="button" variant="ghost">
      {children}
    </Button>
  )
}

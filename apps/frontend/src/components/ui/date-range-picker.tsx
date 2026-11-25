import { useEffect, useId, useRef, useState, type RefObject } from "react"
import { AlarmClock, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock } from "lucide-react"
import { Button } from "./button"
import { Calendar } from "./calendar"
import { Input } from "./input"
import { Typography } from "./typography"
import { cn } from "@/lib/utils"
import {
  ALL_DATA_LABEL,
  CALENDAR_PRESETS,
  LATEST_SAMPLES_LABEL,
  RELATIVE_PRESETS,
  describeRange,
  formatDateTime,
  localTimeZone,
  parseDateTime,
  presetLabel,
  rangeBounds,
  shiftRange,
  withDate,
  type DateRange,
  type PickerRange
} from "@/utils/dateRange"

const HOUR = 60 * 60 * 1000
// Where the cursor lands in "2026-11-23 22:39:38" after a day is picked: on the time, to adjust it next.
const TIME_START = 11

interface Draft {
  from: string
  to: string
  // What the fields read when the picker opened. Applying them unchanged keeps the range as it was, so a
  // relative range is not fixed at the moment the picker opened.
  initialFrom: string
  initialTo: string
  // The time the picker opened: today, for the calendars.
  now: number
}

interface DateRangePickerProps {
  // "latest" only where `onLatest` is given.
  value: PickerRange
  onChange: (range: DateRange) => void
  // Offers "All data" in the list, for a page that can query every sample.
  allowAll?: boolean
  // Offers "Latest samples" first in the list, for a page that can show the samples it already has.
  onLatest?: () => void
  // Adds buttons either side that move the range by half its length.
  shiftable?: boolean
  // Which edge of the trigger the panel lines up with.
  align?: "start" | "end"
  // Keeps the panel to one column, the quick ranges above the fields, for a picker in a narrow column
  // of the page, where the two side by side would be cut off.
  stacked?: boolean
  className?: string
}

// A time range picker modeled on VMUI's: a button showing the range, which opens From and To fields with
// calendars beside a list of relative ranges. Times are read and written in the browser's time zone.
export function DateRangePicker(
  { value, onChange, allowAll = false, onLatest, shiftable = false, align = "start", stacked = false, className }: DateRangePickerProps,
) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const open = draft !== null
  const label = describeRange(value, Date.now())

  const openPanel = () => {
    const now = Date.now()
    const bounds = rangeBounds(value, now) ?? { start: now - HOUR, end: now }
    const from = formatDateTime(bounds.start)
    const to = formatDateTime(bounds.end)
    setDraft({ from, to, initialFrom: from, initialTo: to, now })
  }

  const close = (refocus = true) => {
    setDraft(null)
    if (refocus) triggerRef.current?.focus()
  }

  const pick = (range: DateRange) => {
    onChange(range)
    close()
  }
  const pickLatest = onLatest && (() => {
    onLatest()
    close()
  })
  // A range with no bounds has nothing to move.
  const shift = (direction: -1 | 1) => {
    if (value.kind !== "latest") onChange(shiftRange(value, direction, Date.now()))
  }
  const unbounded = value.kind === "all" || value.kind === "latest"

  useDismiss(rootRef, open, () => close(false), () => close())

  return (
    <div className={cn("relative flex items-center gap-1", className)} ref={rootRef}>
      {shiftable && (
        <Button
          aria-label="Move time range back"
          disabled={unbounded}
          onClick={() => shift(-1)}
          size="icon"
          title="Move time range back"
          type="button"
          variant="ghost"
        >
          <ChevronLeft />
        </Button>
      )}
      <Button
        aria-controls={open ? panelId : undefined}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`Time range: ${label}`}
        onClick={() => (open ? close(false) : openPanel())}
        ref={triggerRef}
        title={value.kind === "relative" ? `Time range: ${label}, ending now` : `Time range: ${label}`}
        type="button"
        variant="outline"
      >
        <Clock />
        <span className="tabular-nums">{label}</span>
        <ChevronDown className={cn("transition-transform", open && "rotate-180")} />
      </Button>
      {shiftable && (
        <Button
          aria-label="Move time range forward"
          disabled={unbounded}
          onClick={() => shift(1)}
          size="icon"
          title="Move time range forward"
          type="button"
          variant="ghost"
        >
          <ChevronRight />
        </Button>
      )}
      {draft && (
        <RangePanel
          align={align}
          allowAll={allowAll}
          draft={draft}
          id={panelId}
          onCancel={() => close()}
          onChange={setDraft}
          onPick={pick}
          onPickLatest={pickLatest}
          stacked={stacked}
          value={value}
        />
      )}
    </div>
  )
}

interface RangePanelProps {
  id: string
  value: PickerRange
  draft: Draft
  allowAll: boolean
  align: "start" | "end"
  stacked: boolean
  onChange: (draft: Draft) => void
  onPick: (range: DateRange) => void
  onPickLatest?: () => void
  onCancel: () => void
}

function RangePanel({ id, value, draft, allowAll, align, stacked, onChange, onPick, onPickLatest, onCancel }: RangePanelProps) {
  const start = parseDateTime(draft.from)
  const end = parseDateTime(draft.to)
  const rangeError = start !== null && end !== null && start >= end ? "From must be before To" : null
  const valid = start !== null && end !== null && rangeError === null
  const bounded = value.kind === "relative" || value.kind === "absolute"
  const unchanged = bounded && draft.from === draft.initialFrom && draft.to === draft.initialTo
  const active = presetLabel(value, draft.now)
  const zone = localTimeZone(draft.now)

  const apply = () => {
    if (start === null || end === null || rangeError !== null) return
    if (unchanged) onCancel()
    else onPick({ kind: "absolute", start, end })
  }

  return (
    <div
      aria-label="Time range"
      className={cn(
        "absolute top-full z-50 mt-1 flex flex-col-reverse rounded-md border bg-popover text-popover-foreground shadow-md",
        !stacked && "sm:flex-row",
        "dark:border-tw-dark-border dark:bg-tw-dark-primary",
        align === "end" ? "right-0" : "left-0",
      )}
      id={id}
      role="dialog"
    >
      <form
        className="flex w-72 flex-col gap-3 p-3"
        onSubmit={(e) => {
          e.preventDefault()
          apply()
        }}
      >
        <DateTimeField label="From" now={draft.now} onChange={(from) => onChange({ ...draft, from })} value={draft.from} />
        <DateTimeField label="To" now={draft.now} onChange={(to) => onChange({ ...draft, to })} value={draft.to} />
        {rangeError && (
          <Typography className="text-destructive" role="alert" variant="bodyXs">{rangeError}</Typography>
        )}
        <div className="flex items-center justify-between gap-2" title="Times are in the browser's time zone">
          <Typography as="span" className="truncate" variant="bodySm">{zone.name}</Typography>
          <Typography as="span" className="shrink-0 text-muted-foreground tabular-nums" variant="bodySm">{zone.offset}</Typography>
        </div>
        {value.kind === "absolute" && (
          <Button
            className="self-center"
            onClick={() => onPick({ kind: "relative", durationMs: value.end - value.start })}
            size="sm"
            title="Keep this range's length, ending now"
            type="button"
            variant="ghost"
          >
            <AlarmClock />Switch to now
          </Button>
        )}
        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button onClick={onCancel} size="sm" type="button" variant="outline">Cancel</Button>
          <Button disabled={!valid} size="sm" type="submit">Apply</Button>
        </div>
      </form>
      <ul
        aria-label="Quick ranges"
        className={cn(
          "flex max-h-48 flex-col overflow-y-auto border-b py-1 dark:border-tw-dark-border",
          !stacked && "sm:max-h-80 sm:w-44 sm:border-b-0 sm:border-l",
        )}
      >
        {onPickLatest && (
          <PresetItem active={value.kind === "latest"} label={LATEST_SAMPLES_LABEL} onClick={onPickLatest} />
        )}
        {RELATIVE_PRESETS.map((preset) => (
          <PresetItem
            active={active === preset.label}
            key={preset.label}
            label={preset.label}
            onClick={() => onPick({ kind: "relative", durationMs: preset.durationMs })}
          />
        ))}
        {CALENDAR_PRESETS.map((preset) => (
          <PresetItem
            active={active === preset.label}
            key={preset.label}
            label={preset.label}
            onClick={() => onPick(preset.range(Date.now()))}
          />
        ))}
        {allowAll && (
          <PresetItem active={value.kind === "all"} label={ALL_DATA_LABEL} onClick={() => onPick({ kind: "all" })} />
        )}
      </ul>
    </div>
  )
}

function PresetItem({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <li>
      <button
        aria-pressed={active}
        className={cn(
          "w-full cursor-pointer px-3 py-1.5 text-left text-sm outline-none",
          "hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground",
          active && "bg-primary/10 font-medium text-primary",
        )}
        onClick={onClick}
        type="button"
      >
        {label}
      </button>
    </li>
  )
}

interface DateTimeFieldProps {
  label: string
  value: string
  now: number
  onChange: (value: string) => void
}

// A date and time typed as "YYYY-MM-DD HH:mm:ss", or picked from a calendar.
function DateTimeField({ label, value, now, onChange }: DateTimeFieldProps) {
  const inputId = useId()
  const errorId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [focusTime, setFocusTime] = useState(false)
  const parsed = parseDateTime(value)
  const invalid = parsed === null

  // After a day is picked, the cursor goes to the time, which the new value has replaced by then.
  useEffect(() => {
    if (!focusTime) return
    inputRef.current?.focus()
    inputRef.current?.setSelectionRange(TIME_START, value.length)
    setFocusTime(false)
  }, [focusTime, value])

  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs text-muted-foreground" htmlFor={inputId}>{label}</label>
      <div className="flex items-center gap-1">
        <Input
          aria-describedby={invalid ? errorId : undefined}
          aria-invalid={invalid}
          autoComplete="off"
          className="h-8 font-mono tabular-nums"
          id={inputId}
          inputMode="numeric"
          onChange={(e) => onChange(e.target.value)}
          placeholder="YYYY-MM-DD HH:mm:ss"
          ref={inputRef}
          spellCheck={false}
          value={value}
        />
        <Button
          aria-expanded={calendarOpen}
          aria-label={`${calendarOpen ? "Hide" : "Show"} ${label} calendar`}
          className="size-8"
          onClick={() => setCalendarOpen(!calendarOpen)}
          size="icon"
          title={`${label} calendar`}
          type="button"
          variant="ghost"
        >
          <CalendarDays />
        </Button>
      </div>
      {invalid && (
        <Typography className="text-destructive" id={errorId} variant="bodyXs">Enter a date and time as YYYY-MM-DD HH:mm:ss</Typography>
      )}
      {calendarOpen && (
        <Calendar
          className="mt-1 self-center"
          now={now}
          onSelect={(day) => {
            onChange(formatDateTime(withDate(parsed ?? now, day)))
            setCalendarOpen(false)
            setFocusTime(true)
          }}
          value={parsed ?? now}
        />
      )}
    </div>
  )
}

// While `active`: calls `onOutside` for a press outside `ref`, and `onEscape` for Escape wherever focus is,
// since the panel opens with focus still on its trigger.
function useDismiss(ref: RefObject<HTMLElement | null>, active: boolean, onOutside: () => void, onEscape: () => void) {
  const handlers = useRef({ onOutside, onEscape })
  useEffect(() => {
    handlers.current = { onOutside, onEscape }
  })
  useEffect(() => {
    if (!active) return
    const pointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) handlers.current.onOutside()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") handlers.current.onEscape()
    }
    document.addEventListener("pointerdown", pointer)
    document.addEventListener("keydown", key)
    return () => {
      document.removeEventListener("pointerdown", pointer)
      document.removeEventListener("keydown", key)
    }
  }, [ref, active])
}

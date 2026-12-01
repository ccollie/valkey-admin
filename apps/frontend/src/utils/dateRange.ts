import { formatPrometheusDuration } from "@common/src/timeseries-duration"

// What the date range picker selects. A relative range ends now; "all" is every sample, where a page offers it.
export type DateRange =
  | { kind: "relative"; durationMs: number }
  | { kind: "absolute"; start: number; end: number }
  | { kind: "all" }

// The Key Browser's default, offered by the picker where a page handles it: the samples fetched with the
// key, which cover whatever time they span rather than a range.
export type LatestRange = { kind: "latest" }

// What the picker can show as chosen.
export type PickerRange = DateRange | LatestRange

export const LATEST_SAMPLES_LABEL = "Latest samples"

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export interface RelativePreset {
  label: string
  durationMs: number
}

// The relative ranges offered in the picker's list, as in VMUI.
export const RELATIVE_PRESETS: RelativePreset[] = [
  { label: "Last 5 minutes", durationMs: 5 * MINUTE },
  { label: "Last 15 minutes", durationMs: 15 * MINUTE },
  { label: "Last 30 minutes", durationMs: 30 * MINUTE },
  { label: "Last 1 hour", durationMs: HOUR },
  { label: "Last 3 hours", durationMs: 3 * HOUR },
  { label: "Last 6 hours", durationMs: 6 * HOUR },
  { label: "Last 12 hours", durationMs: 12 * HOUR },
  { label: "Last 24 hours", durationMs: 24 * HOUR },
  { label: "Last 2 days", durationMs: 2 * DAY },
  { label: "Last 7 days", durationMs: 7 * DAY },
  { label: "Last 30 days", durationMs: 30 * DAY },
  { label: "Last 90 days", durationMs: 90 * DAY },
  { label: "Last 180 days", durationMs: 180 * DAY },
  { label: "Last 1 year", durationMs: 365 * DAY },
]

// Local midnight of the day `ms` falls in. Built from date parts rather than by subtracting hours, so a
// daylight saving change that day does not move it.
export const startOfDay = (ms: number): number => {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

// The whole local day `offsetDays` from the one `now` falls in, to its last millisecond.
const wholeDay = (now: number, offsetDays: number): { start: number; end: number } => {
  const d = new Date(now)
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays).getTime()
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays + 1).getTime()
  return { start, end: next - 1 }
}

export interface CalendarPreset {
  label: string
  range: (now: number) => Extract<DateRange, { kind: "absolute" }>
}

// Whole calendar days. They resolve to absolute ranges when picked, as VMUI's do.
export const CALENDAR_PRESETS: CalendarPreset[] = [
  { label: "Today", range: (now) => ({ kind: "absolute", ...wholeDay(now, 0) }) },
  { label: "Yesterday", range: (now) => ({ kind: "absolute", ...wholeDay(now, -1) }) },
]

export const ALL_DATA_LABEL = "All data"

// The preset `range` is, if any: a relative range by its duration, a whole day by its bounds.
export function presetLabel(range: PickerRange, now: number): string | null {
  switch (range.kind) {
    case "latest":
      return LATEST_SAMPLES_LABEL
    case "all":
      return ALL_DATA_LABEL
    case "relative":
      return RELATIVE_PRESETS.find((p) => p.durationMs === range.durationMs)?.label ?? null
    case "absolute":
      return CALENDAR_PRESETS.find((p) => {
        const day = p.range(now)
        return day.start === range.start && day.end === range.end
      })?.label ?? null
  }
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0")

// Local time as "2026-11-23 22:39:38", the form the From and To fields read and write.
export const formatDateTime = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

// "YYYY-MM-DD HH:mm:ss" in local time, or with a "T" between, as ISO writes it. Seconds may be left out.
const DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/

// The instant a From or To field names, or null when it is not a real local date and time: a month 13 or a
// 31 November is refused rather than rolled over into the next month.
export function parseDateTime(text: string): number | null {
  const match = DATE_TIME_PATTERN.exec(text.trim())
  if (!match) return null
  const [year, month, day, hours, minutes, seconds = 0] = match.slice(1).map((part) => (part === undefined ? 0 : Number(part)))
  if (hours > 23 || minutes > 59 || seconds > 59) return null
  const d = new Date(year, month - 1, day, hours, minutes, seconds)
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null
  return d.getTime()
}

// What the trigger button shows for `range`.
export function describeRange(range: PickerRange, now: number): string {
  const preset = presetLabel(range, now)
  if (preset !== null) return preset
  if (range.kind === "relative") return `Last ${formatPrometheusDuration(range.durationMs)}`
  if (range.kind === "absolute") return `${formatDateTime(range.start)} – ${formatDateTime(range.end)}`
  return ALL_DATA_LABEL
}

// The bounds a range covers at `now`; "all" and "latest" have none.
export function rangeBounds(range: PickerRange, now: number): { start: number; end: number } | null {
  if (range.kind === "relative") return { start: now - range.durationMs, end: now }
  if (range.kind === "absolute") return { start: range.start, end: range.end }
  return null
}

// The range moved by half its length, earlier (-1) or later (1). A relative range is fixed at `now` first,
// since "the last hour, half an hour ago" is an absolute range.
export function shiftRange(range: DateRange, direction: -1 | 1, now: number): DateRange {
  const bounds = rangeBounds(range, now)
  if (bounds === null) return range
  const step = Math.round((bounds.end - bounds.start) / 2) * direction
  return { kind: "absolute", start: bounds.start + step, end: bounds.end + step }
}

// The browser's time zone and its offset at `now`, as "UTC+01:00". The picker reads and writes local time.
export function localTimeZone(now: number): { name: string; offset: string } {
  const name = Intl.DateTimeFormat().resolvedOptions().timeZone || "Local time"
  const minutes = -new Date(now).getTimezoneOffset()
  const sign = minutes < 0 ? "-" : "+"
  const abs = Math.abs(minutes)
  return { name, offset: `UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}` }
}

// The 42 cells of a month view, six weeks from Sunday: each a local midnight, or null before the 1st and
// after the last day.
export function monthGrid(year: number, month: number): (number | null)[] {
  const first = new Date(year, month, 1)
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const cells: (number | null)[] = Array(42).fill(null)
  for (let day = 1; day <= daysInMonth; day++) {
    cells[first.getDay() + day - 1] = new Date(year, month, day).getTime()
  }
  return cells
}

// `time` moved to the date of `day`, keeping its time of day.
export function withDate(time: number, day: number): number {
  const t = new Date(time)
  const d = new Date(day)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), t.getHours(), t.getMinutes(), t.getSeconds()).getTime()
}

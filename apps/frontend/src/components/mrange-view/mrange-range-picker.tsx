import { useState } from "react"
import { Input } from "../ui/input"
import { Select } from "../ui/select"
import type { MrangeRange } from "@common/src/timeseries-mrange"

const MINUTE = 60_000
const HOUR = 60 * MINUTE

const RANGE_PRESETS: { label: string; durationMs: number }[] = [
  { label: "Last 15 minutes", durationMs: 15 * MINUTE },
  { label: "Last hour", durationMs: HOUR },
  { label: "Last 6 hours", durationMs: 6 * HOUR },
  { label: "Last 24 hours", durationMs: 24 * HOUR },
  { label: "Last 7 days", durationMs: 7 * 24 * HOUR },
]

// datetime-local works in local time without a zone: "2026-10-04T12:30:05". Seconds are kept, since a
// zoomed window can be shorter than a minute.
const pad = (n: number) => String(n).padStart(2, "0")
const toLocalInput = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

const optionValue = (range: MrangeRange): string =>
  range.kind === "relative" ? String(range.durationMs) : range.kind

// An input's text for a time it now shows. Text that already reads as that time is kept as typed: an
// input leaves zero seconds out of its value, and writing the same time back with them would reset a
// field the user is still typing in.
const follow = (draft: string, ms: number) => (new Date(draft).getTime() === ms ? draft : toLocalInput(ms))

const sameRange = (a: MrangeRange, b: MrangeRange): boolean =>
  optionValue(a) === optionValue(b) && (a.kind !== "absolute" || (b.kind === "absolute" && a.start === b.start && a.end === b.end))

interface MrangeRangePickerProps {
  range: MrangeRange
  onChange: (range: MrangeRange) => void
}

export function MrangeRangePicker({ range, onChange }: MrangeRangePickerProps) {
  // Custom keeps its own draft until both ends form a valid range.
  const [start, setStart] = useState(range.kind === "absolute" ? toLocalInput(range.start) : toLocalInput(Date.now() - HOUR))
  const [end, setEnd] = useState(range.kind === "absolute" ? toLocalInput(range.end) : toLocalInput(Date.now()))
  // The range the draft last followed. When another one arrives (a chart zoom, Reset zoom, or the
  // draft's own range applied), an absolute one replaces the draft. A draft that does not apply yet
  // changes no range, so it stays as typed.
  const [followed, setFollowed] = useState(range)
  if (!sameRange(followed, range)) {
    setFollowed(range)
    if (range.kind === "absolute") {
      setStart(follow(start, range.start))
      setEnd(follow(end, range.end))
    }
  }

  const applyCustom = (from: string, to: string) => {
    const s = new Date(from).getTime()
    const e = new Date(to).getTime()
    if (Number.isFinite(s) && Number.isFinite(e) && s < e) onChange({ kind: "absolute", start: s, end: e })
  }

  const select = (value: string) => {
    if (value === "all") onChange({ kind: "all" })
    else if (value === "absolute") applyCustom(start, end)
    else onChange({ kind: "relative", durationMs: Number(value) })
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select aria-label="Time range" className="h-9" onChange={(e) => select(e.currentTarget.value)} value={optionValue(range)}>
        {RANGE_PRESETS.map((p) => <option key={p.durationMs} value={String(p.durationMs)}>{p.label}</option>)}
        <option value="absolute">Custom range</option>
        <option value="all">All data</option>
      </Select>
      {range.kind === "absolute" && (
        <>
          <Input
            aria-label="Start time"
            className="h-9 w-auto"
            onChange={(e) => {
              setStart(e.currentTarget.value)
              applyCustom(e.currentTarget.value, end)
            }}
            step={1}
            type="datetime-local"
            value={start}
          />
          <span className="text-muted-foreground">to</span>
          <Input
            aria-label="End time"
            className="h-9 w-auto"
            onChange={(e) => {
              setEnd(e.currentTarget.value)
              applyCustom(start, e.currentTarget.value)
            }}
            step={1}
            type="datetime-local"
            value={end}
          />
        </>
      )}
    </div>
  )
}

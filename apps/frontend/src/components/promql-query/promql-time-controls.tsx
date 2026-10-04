import { useEffect, useState } from "react"
import { ChevronLeft, ChevronRight, Minus, Plus, X } from "lucide-react"
import { formatPrometheusDuration, parsePrometheusDuration } from "@common/src/timeseries-promql"
import { Button } from "../ui/button"
import { Input } from "../ui/input"
import { Select } from "../ui/select"
import { getEffectiveResolution, type GraphResolution } from "@/state/valkey-features/promql/promqlSlice"

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const RANGE_STEPS = [
  SECOND, 10 * SECOND, MINUTE, 5 * MINUTE, 15 * MINUTE, 30 * MINUTE, HOUR, 2 * HOUR, 6 * HOUR, 12 * HOUR,
  DAY, 2 * DAY, 7 * DAY, 14 * DAY, 28 * DAY, 56 * DAY, 112 * DAY, 182 * DAY, 365 * DAY, 730 * DAY,
]

const FIXED_RESOLUTIONS = [10 * SECOND, 30 * SECOND, MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR]

// datetime-local works in local time without a zone: "2026-10-04T12:30:05".
const pad = (n: number) => String(n).padStart(2, "0")
const toLocalInput = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

// A duration field that only commits a valid Prometheus duration, on blur or Enter.
function DurationInput({ value, onChange, label, className }: {
  value: number
  onChange: (ms: number) => void
  label: string
  className?: string
}) {
  const [text, setText] = useState(formatPrometheusDuration(value))
  useEffect(() => setText(formatPrometheusDuration(value)), [value])

  const commit = () => {
    const parsed = parsePrometheusDuration(text)
    if (parsed === null || parsed <= 0) setText(formatPrometheusDuration(value))
    else if (parsed !== value) onChange(parsed)
  }

  return (
    <Input
      aria-label={label}
      className={className}
      onBlur={commit}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && commit()}
      style={{ width: `calc(1.5rem + ${text.length + 1}ch)` }}
      title={label}
      value={text}
    />
  )
}

interface RangeInputProps {
  range: number
  onChangeRange: (range: number) => void
}

export function RangeInput({ range, onChangeRange }: RangeInputProps) {
  const decrease = () => {
    const step = [...RANGE_STEPS].reverse().find((s) => s < range)
    if (step) onChangeRange(step)
  }
  const increase = () => {
    const step = RANGE_STEPS.find((s) => s > range)
    if (step) onChangeRange(step)
  }

  return (
    <div className="flex items-center gap-1">
      <Button aria-label="Decrease range" onClick={decrease} size="icon" title="Decrease range" variant="ghost">
        <Minus size={14} />
      </Button>
      <DurationInput className="text-center" label="Range" onChange={onChangeRange} value={range} />
      <Button aria-label="Increase range" onClick={increase} size="icon" title="Increase range" variant="ghost">
        <Plus size={14} />
      </Button>
    </div>
  )
}

interface TimeInputProps {
  // ms; null means now.
  time: number | null
  // The arrows move the time by half of this, in ms.
  range: number
  label: string
  onChangeTime: (time: number | null) => void
}

export function TimeInput({ time, range, label, onChangeTime }: TimeInputProps) {
  const base = () => time ?? Date.now()

  return (
    <div className="flex items-center gap-1">
      <Button
        aria-label={`Move ${label.toLowerCase()} back`}
        onClick={() => onChangeTime(base() - range / 2)}
        size="icon"
        title={`Move ${label.toLowerCase()} back`}
        variant="ghost"
      >
        <ChevronLeft size={16} />
      </Button>
      <div className="relative">
        <Input
          aria-label={label}
          className="w-56 pr-8"
          onChange={(e) => {
            const ms = new Date(e.target.value).getTime()
            onChangeTime(e.target.value && Number.isFinite(ms) ? ms : null)
          }}
          // Picking a date from "now" starts at the current time rather than at an empty field.
          onFocus={() => time === null && onChangeTime(Date.now())}
          placeholder={label}
          step={1}
          title={time === null ? `${label}: now` : label}
          type="datetime-local"
          value={time === null ? "" : toLocalInput(time)}
        />
        {time !== null && (
          <button
            aria-label={`Reset ${label.toLowerCase()} to now`}
            className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
            onClick={() => onChangeTime(null)}
            title="Reset to now"
            type="button"
          >
            <X size={14} />
          </button>
        )}
      </div>
      <Button
        aria-label={`Move ${label.toLowerCase()} forward`}
        onClick={() => onChangeTime(base() + range / 2)}
        size="icon"
        title={`Move ${label.toLowerCase()} forward`}
        variant="ghost"
      >
        <ChevronRight size={16} />
      </Button>
    </div>
  )
}

interface ResolutionInputProps {
  resolution: GraphResolution
  range: number
  onChangeResolution: (resolution: GraphResolution) => void
}

export function ResolutionInput({ resolution, range, onChangeResolution }: ResolutionInputProps) {
  const value = resolution.type === "auto"
    ? resolution.density
    : resolution.type === "fixed" ? String(resolution.step) : "custom"

  const handleSelect = (next: string) => {
    if (next === "low" || next === "medium" || next === "high") {
      onChangeResolution({ type: "auto", density: next })
    } else if (next === "custom") {
      // Starts from the step currently in effect.
      onChangeResolution({ type: "custom", step: getEffectiveResolution(resolution, range) })
    } else {
      onChangeResolution({ type: "fixed", step: Number(next) })
    }
  }

  return (
    <div className="flex items-center gap-2">
      <Select
        aria-label="Resolution"
        className="h-9 w-44"
        onChange={(e) => handleSelect(e.target.value)}
        title={`Resolution: ${formatPrometheusDuration(getEffectiveResolution(resolution, range))} step`}
        value={value}
      >
        <optgroup label="Automatic resolution">
          <option value="low">Low res.</option>
          <option value="medium">Medium res.</option>
          <option value="high">High res.</option>
        </optgroup>
        <optgroup label="Fixed resolution">
          {FIXED_RESOLUTIONS.map((ms) => (
            <option key={ms} value={String(ms)}>{formatPrometheusDuration(ms)}</option>
          ))}
        </optgroup>
        <optgroup label="Custom resolution">
          <option value="custom">Enter value...</option>
        </optgroup>
      </Select>
      {resolution.type === "custom" && (
        <DurationInput
          label="Custom resolution"
          onChange={(step) => onChangeResolution({ type: "custom", step })}
          value={resolution.step}
        />
      )}
    </div>
  )
}

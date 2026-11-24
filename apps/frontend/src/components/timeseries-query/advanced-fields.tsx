import { MRANGE, type MrangeBucketTimestamp } from "@common/src/timeseries-mrange"
import { Input } from "../ui/input"
import { Label } from "../ui/label"
import { Select } from "../ui/select"
import { Switch } from "../ui/switch"
import { Field } from "./field"
import { valueRange } from "./values"

// The Advanced options TS.MRANGE and TS.RANGE share. Each edits one field of the query's
// advanced options, kept as typed.

type ValueRange = { min: string; max: string } | null

interface FieldProps<T> {
  value: T
  onChange: (value: T) => void
  error?: string
  disabled?: boolean
}

export function FilterByValueField({ value, onChange, error }: FieldProps<ValueRange>) {
  return (
    <Field error={error} label="Filter by value">
      <Input
        aria-label="Minimum value"
        className="h-9 w-24 font-mono"
        onChange={(e) => onChange(valueRange(e.currentTarget.value, value?.max ?? ""))}
        placeholder="min"
        value={value?.min ?? ""}
      />
      <Input
        aria-label="Maximum value"
        className="h-9 w-24 font-mono"
        onChange={(e) => onChange(valueRange(value?.min ?? "", e.currentTarget.value))}
        placeholder="max"
        value={value?.max ?? ""}
      />
    </Field>
  )
}

export function CountField({ value, onChange, error, title = "Most samples per series" }: FieldProps<string> & { title?: string }) {
  return (
    <Field error={error} label="Count">
      <Input
        aria-label="Count"
        className="h-9 w-24 font-mono"
        onChange={(e) => onChange(e.currentTarget.value)}
        placeholder="all"
        title={title}
        value={value}
      />
    </Field>
  )
}

export function AlignField({ value, onChange, error, disabled }: FieldProps<string>) {
  return (
    <Field error={error} label="Align">
      <Input
        aria-label="Align"
        className="h-9 w-28 font-mono"
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.value)}
        placeholder="start, end, ms"
        value={value}
      />
    </Field>
  )
}

export function BucketTimestampField({ value, onChange, disabled }: FieldProps<"" | MrangeBucketTimestamp>) {
  return (
    <Field label="Bucket timestamp">
      <Select
        aria-label="Bucket timestamp"
        className="h-9"
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.value as "" | MrangeBucketTimestamp)}
        value={value}
      >
        <option value="">Default (start)</option>
        {MRANGE.BUCKET_TIMESTAMPS.map((bt) => <option key={bt} value={bt}>{bt}</option>)}
      </Select>
    </Field>
  )
}

// A switch, without its own Field: it sits in the Options field with the page's other switches.
export function LatestSwitch({ value, onChange }: FieldProps<boolean>) {
  return (
    <Label className="cursor-pointer font-normal" title="Report the latest, possibly partial, compacted bucket (LATEST)">
      <Switch checked={value} onCheckedChange={onChange} />
      Latest
    </Label>
  )
}

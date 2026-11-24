import {
  MRANGE,
  conditionRule,
  type MrangeAggregation,
  type MrangeAggregator,
  type MrangeCondition,
  type MrangeConditionOp
} from "@common/src/timeseries-mrange"
import { Input } from "../ui/input"
import { Label } from "../ui/label"
import { Select } from "../ui/select"
import { Switch } from "../ui/switch"
import { Field } from "./field"
import { nextCondition } from "./values"

interface ConditionInputProps {
  label: string
  aggregator: MrangeAggregator
  condition: MrangeCondition | null
  onChange: (condition: MrangeCondition | null) => void
}

// The inline condition of countif>5: required for some aggregators, optional for count and sum.
export function ConditionInput({ label, aggregator, condition, onChange }: ConditionInputProps) {
  const rule = conditionRule(aggregator)
  if (rule === "none") return null
  return (
    <>
      <Select
        aria-label={`${label} condition operator`}
        className="h-9 w-20"
        onChange={(e) => {
          const op = e.currentTarget.value as MrangeConditionOp | ""
          onChange(op ? { op, value: condition?.value ?? "" } : null)
        }}
        value={condition?.op ?? ""}
      >
        {rule === "optional" && <option value="">—</option>}
        {MRANGE.CONDITION_OPS.map((op) => <option key={op} value={op}>{op}</option>)}
      </Select>
      <Input
        aria-label={`${label} condition value`}
        className="h-9 w-20 font-mono"
        disabled={!condition && rule === "optional"}
        onChange={(e) => onChange({ op: condition?.op ?? ">", value: e.currentTarget.value })}
        placeholder="5"
        value={condition?.value ?? ""}
      />
    </>
  )
}

interface AggregationFieldsProps {
  aggregation: MrangeAggregation | null
  empty: boolean
  error?: string
  onChange: (changes: { aggregation?: MrangeAggregation | null; empty?: boolean }) => void
}

// The aggregator, its condition, the bucket, and Fill missing (EMPTY).
export function AggregationFields({ aggregation, empty, error, onChange }: AggregationFieldsProps) {
  return (
    <Field error={error} label="Aggregation">
      <Select
        aria-label="Aggregator"
        className="h-9"
        onChange={(e) => {
          const aggregator = e.currentTarget.value as MrangeAggregator | ""
          onChange({
            aggregation: aggregator
              ? { aggregator, condition: nextCondition(aggregator, aggregation?.condition ?? null), bucket: aggregation?.bucket ?? "1m" }
              : null,
          })
        }}
        value={aggregation?.aggregator ?? ""}
      >
        <option value="">None (raw samples)</option>
        {MRANGE.AGGREGATORS.map((a) => <option key={a} value={a}>{a}</option>)}
      </Select>
      {aggregation && (
        <>
          <ConditionInput
            aggregator={aggregation.aggregator}
            condition={aggregation.condition}
            label="Aggregation"
            onChange={(condition) => onChange({ aggregation: { ...aggregation, condition } })}
          />
          <Input
            aria-label="Bucket"
            className="h-9 w-24 font-mono"
            onChange={(e) => onChange({ aggregation: { ...aggregation, bucket: e.currentTarget.value } })}
            placeholder="1m"
            title="Bucket size: a duration such as 30s, 5m, 1h, or milliseconds"
            value={aggregation.bucket}
          />
          <Label className="cursor-pointer font-normal" title="Report empty buckets too (EMPTY)">
            <Switch checked={empty} onCheckedChange={(empty) => onChange({ empty })} />
            Fill missing
          </Label>
        </>
      )}
    </Field>
  )
}

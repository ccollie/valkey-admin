import { useState, type ReactNode } from "react"
import { ChevronRight } from "lucide-react"
import {
  MRANGE,
  MRANGE_REDUCERS,
  conditionRule,
  type MrangeAggregator,
  type MrangeCondition,
  type MrangeConditionOp,
  type MrangeErrors
} from "@common/src/timeseries-mrange"
import { Input } from "../ui/input"
import { Label } from "../ui/label"
import { Select } from "../ui/select"
import { Switch } from "../ui/switch"
import type { PromqlNameLookup } from "@common/src/timeseries-promql"
import type { MrangeQuery, MrangeQueryChanges } from "@/state/valkey-features/mrange/mrangeSlice"
import { cn } from "@/lib/utils"

function Field({ label, error, className, children }: { label: string; error?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="flex items-center gap-1.5">{children}</div>
      {error && <span className="text-xs text-destructive" role="alert">{error}</span>}
    </div>
  )
}

interface ConditionInputProps {
  label: string
  aggregator: MrangeAggregator
  condition: MrangeCondition | null
  onChange: (condition: MrangeCondition | null) => void
}

// The inline condition of countif>5: required for some aggregators, optional for count and sum.
function ConditionInput({ label, aggregator, condition, onChange }: ConditionInputProps) {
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

// A new aggregator keeps the old condition only where it still applies.
const nextCondition = (aggregator: MrangeAggregator, condition: MrangeCondition | null): MrangeCondition | null => {
  const rule = conditionRule(aggregator)
  if (rule === "none") return null
  return condition ?? (rule === "required" ? { op: ">", value: "" } : null)
}

interface MrangeQueryFieldsProps {
  query: MrangeQuery
  errors: MrangeErrors
  cluster: boolean
  onChange: (changes: MrangeQueryChanges) => void
  lookupNames: (lookup: PromqlNameLookup) => Promise<string[]>
}

export function MrangeQueryFields({ query, errors, cluster, onChange, lookupNames }: MrangeQueryFieldsProps) {
  const { aggregation, groupBy, advanced } = query
  const [labelNames, setLabelNames] = useState<string[] | null>(null)
  const setAdvanced = (changes: Partial<MrangeQuery["advanced"]>) => onChange({ advanced: { ...advanced, ...changes } })
  // Label names for the Group by suggestions, fetched on first focus.
  const loadLabelNames = () => {
    if (labelNames !== null) return
    setLabelNames([])
    lookupNames({ kind: "labelNames" }).then(setLabelNames, () => setLabelNames([]))
  }
  const datalistId = `mrange-labels-${query.id}`

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Field className="w-44" label="Legend">
          <Input
            aria-label="Legend"
            className="h-9 font-mono"
            onChange={(e) => onChange({ legend: e.currentTarget.value })}
            placeholder="{{label}}"
            title="Name this query's series with text and {{label}} placeholders"
            value={query.legend}
          />
        </Field>
        <Field error={errors.aggregationCondition ?? errors.bucket} label="Aggregation">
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
                <Switch checked={query.empty} onCheckedChange={(empty) => onChange({ empty })} />
                Fill missing
              </Label>
            </>
          )}
        </Field>
        <Field error={errors.groupByLabel ?? errors.reducerCondition} label="Group by">
          <Input
            aria-label="Group by label"
            className="h-9 w-36 font-mono"
            list={datalistId}
            onChange={(e) => {
              const label = e.currentTarget.value
              // An empty label turns grouping off.
              onChange({ groupBy: label ? { label, reducer: groupBy?.reducer ?? "sum", condition: groupBy?.condition ?? null } : null })
            }}
            onFocus={loadLabelNames}
            placeholder="label"
            value={groupBy?.label ?? ""}
          />
          <datalist id={datalistId}>{labelNames?.map((name) => <option key={name} value={name} />)}</datalist>
          {groupBy && (
            <>
              <Select
                aria-label="Reducer"
                className="h-9"
                onChange={(e) => {
                  const reducer = e.currentTarget.value as MrangeAggregator
                  onChange({ groupBy: { ...groupBy, reducer, condition: nextCondition(reducer, groupBy.condition) } })
                }}
                value={groupBy.reducer}
              >
                {MRANGE_REDUCERS.map((r) => <option key={r} value={r}>{r}</option>)}
              </Select>
              <ConditionInput
                aggregator={groupBy.reducer}
                condition={groupBy.condition}
                label="Reducer"
                onChange={(condition) => onChange({ groupBy: { ...groupBy, condition } })}
              />
            </>
          )}
        </Field>
      </div>

      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground [&::-webkit-details-marker]:hidden">
          <ChevronRight aria-hidden className="transition-transform group-open:rotate-90" size={14} />
          Advanced
        </summary>
        <div className="mt-2 flex flex-wrap items-start gap-x-4 gap-y-3">
          <Field error={errors.filterByValue} label="Filter by value">
            <Input
              aria-label="Minimum value"
              className="h-9 w-24 font-mono"
              onChange={(e) => setAdvanced({ filterByValue: valueRange(e.currentTarget.value, advanced.filterByValue?.max ?? "") })}
              placeholder="min"
              value={advanced.filterByValue?.min ?? ""}
            />
            <Input
              aria-label="Maximum value"
              className="h-9 w-24 font-mono"
              onChange={(e) => setAdvanced({ filterByValue: valueRange(advanced.filterByValue?.min ?? "", e.currentTarget.value) })}
              placeholder="max"
              value={advanced.filterByValue?.max ?? ""}
            />
          </Field>
          <Field error={errors.filterByTs} label="Filter by timestamps">
            <Input
              aria-label="Filter by timestamps"
              className="h-9 w-56 font-mono"
              onChange={(e) => setAdvanced({ filterByTs: e.currentTarget.value })}
              placeholder="ms, comma-separated"
              value={advanced.filterByTs}
            />
          </Field>
          <Field error={errors.count} label="Count">
            <Input
              aria-label="Count"
              className="h-9 w-24 font-mono"
              onChange={(e) => setAdvanced({ count: e.currentTarget.value })}
              placeholder="all"
              title="Most samples per series"
              value={advanced.count}
            />
          </Field>
          <Field error={errors.align} label="Align">
            <Input
              aria-label="Align"
              className="h-9 w-28 font-mono"
              disabled={!aggregation}
              onChange={(e) => setAdvanced({ align: e.currentTarget.value })}
              placeholder="start, end, ms"
              value={advanced.align}
            />
          </Field>
          <Field label="Bucket timestamp">
            <Select
              aria-label="Bucket timestamp"
              className="h-9"
              disabled={!aggregation}
              onChange={(e) => setAdvanced({ bucketTimestamp: e.currentTarget.value as MrangeQuery["advanced"]["bucketTimestamp"] })}
              value={advanced.bucketTimestamp}
            >
              <option value="">Default (start)</option>
              {MRANGE.BUCKET_TIMESTAMPS.map((bt) => <option key={bt} value={bt}>{bt}</option>)}
            </Select>
          </Field>
          <Field label="Options">
            <Label className="cursor-pointer font-normal" title="Report the latest, possibly partial, compacted bucket (LATEST)">
              <Switch checked={advanced.latest} onCheckedChange={(latest) => setAdvanced({ latest })} />
              Latest
            </Label>
            <Label
              className="cursor-pointer font-normal"
              title={groupBy ? "Not available with Group by" : "Leave out series without samples (EXCLUDEEMPTY)"}
            >
              <Switch
                checked={advanced.excludeEmpty && !groupBy}
                disabled={!!groupBy}
                onCheckedChange={(excludeEmpty) => setAdvanced({ excludeEmpty })}
              />
              Exclude empty
            </Label>
          </Field>
          {cluster && (
            <Field label="Hashtags">
              <Input
                aria-label="Hashtags"
                className="h-9 w-40 font-mono"
                onChange={(e) => setAdvanced({ hashtag: e.currentTarget.value })}
                placeholder="tag-a,tag-b"
                title="Query only the nodes that own these hash tags"
                value={advanced.hashtag}
              />
            </Field>
          )}
        </div>
      </details>
    </div>
  )
}

// Both bounds empty turns the filter off.
const valueRange = (min: string, max: string) => (min.trim() || max.trim() ? { min, max } : null)

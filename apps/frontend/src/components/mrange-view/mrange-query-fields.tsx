import { useState } from "react"
import { ChevronRight, X } from "lucide-react"
import { MRANGE_REDUCERS, type MrangeAggregator, type MrangeErrors } from "@common/src/timeseries-mrange"
import { Button } from "../ui/button"
import { Input } from "../ui/input"
import { Label } from "../ui/label"
import { Select } from "../ui/select"
import { Switch } from "../ui/switch"
import { Field } from "../timeseries-query/field"
import { AggregationFields, ConditionInput } from "../timeseries-query/aggregation-fields"
import { nextCondition } from "../timeseries-query/values"
import {
  AlignField,
  BucketTimestampField,
  CountField,
  FilterByValueField,
  LatestSwitch
} from "../timeseries-query/advanced-fields"
import type { PromqlNameLookup, PromqlNamePage } from "@common/src/timeseries-promql"
import type { MrangeQuery, MrangeQueryChanges } from "@/state/valkey-features/mrange/mrangeSlice"

interface MrangeQueryFieldsProps {
  query: MrangeQuery
  errors: MrangeErrors
  cluster: boolean
  onChange: (changes: MrangeQueryChanges) => void
  lookupNames: (lookup: PromqlNameLookup) => Promise<PromqlNamePage>
}

export function MrangeQueryFields({ query, errors, cluster, onChange, lookupNames }: MrangeQueryFieldsProps) {
  const { aggregation, groupBy, advanced } = query
  const [labelNames, setLabelNames] = useState<string[] | null>(null)
  const setAdvanced = (changes: Partial<MrangeQuery["advanced"]>) => onChange({ advanced: { ...advanced, ...changes } })
  // Label names for the Group by suggestions, fetched on first focus.
  const loadLabelNames = () => {
    if (labelNames !== null) return
    setLabelNames([])
    lookupNames({ kind: "labelNames" }).then((page) => setLabelNames(page.names), () => setLabelNames([]))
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
        <AggregationFields
          aggregation={aggregation}
          empty={query.empty}
          error={errors.aggregationCondition ?? errors.bucket}
          onChange={onChange}
        />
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
              <Button
                aria-label="Clear Group by"
                className="size-9 text-muted-foreground hover:text-primary"
                onClick={() => onChange({ groupBy: null })}
                size="icon"
                title="Stop grouping: list every series"
                type="button"
                variant="ghost"
              >
                <X size={16} />
              </Button>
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
          <FilterByValueField
            error={errors.filterByValue}
            onChange={(filterByValue) => setAdvanced({ filterByValue })}
            value={advanced.filterByValue}
          />
          <CountField error={errors.count} onChange={(count) => setAdvanced({ count })} value={advanced.count} />
          <AlignField disabled={!aggregation} error={errors.align} onChange={(align) => setAdvanced({ align })} value={advanced.align} />
          <BucketTimestampField
            disabled={!aggregation}
            onChange={(bucketTimestamp) => setAdvanced({ bucketTimestamp })}
            value={advanced.bucketTimestamp}
          />
          <Field label="Options">
            <LatestSwitch onChange={(latest) => setAdvanced({ latest })} value={advanced.latest} />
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


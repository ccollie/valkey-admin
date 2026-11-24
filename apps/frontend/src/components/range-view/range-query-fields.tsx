import { ChevronRight } from "lucide-react"
import { Input } from "../ui/input"
import { Field } from "../timeseries-query/field"
import { AggregationFields } from "../timeseries-query/aggregation-fields"
import {
  AlignField,
  BucketTimestampField,
  CountField,
  FilterByValueField,
  LatestSwitch
} from "../timeseries-query/advanced-fields"
import type { RangeErrors } from "@common/src/timeseries-range"
import type { RangeQuery, RangeQueryChanges } from "@/state/valkey-features/range/rangeSlice"

interface RangeQueryFieldsProps {
  query: RangeQuery
  errors: RangeErrors
  onChange: (changes: RangeQueryChanges) => void
}

// Everything but the key: the legend, the aggregation, and the Advanced TS.RANGE options.
export function RangeQueryFields({ query, errors, onChange }: RangeQueryFieldsProps) {
  const { aggregation, advanced } = query
  const setAdvanced = (changes: Partial<RangeQuery["advanced"]>) => onChange({ advanced: { ...advanced, ...changes } })

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Field className="w-44" label="Legend">
          <Input
            aria-label="Legend"
            className="h-9 font-mono"
            onChange={(e) => onChange({ legend: e.currentTarget.value })}
            placeholder={`${query.ref}: <key>`}
            title="Name this query's line on the chart"
            value={query.legend}
          />
        </Field>
        <AggregationFields
          aggregation={aggregation}
          empty={query.empty}
          error={errors.aggregationCondition ?? errors.bucket}
          onChange={onChange}
        />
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
          <Field error={errors.filterByTs} label="Filter by timestamps">
            <Input
              aria-label="Filter by timestamps"
              className="h-9 w-48 font-mono"
              onChange={(e) => setAdvanced({ filterByTs: e.currentTarget.value })}
              placeholder="ms, ms, …"
              title="Only samples at these timestamps (FILTER_BY_TS)"
              value={advanced.filterByTs}
            />
          </Field>
          <CountField
            error={errors.count}
            onChange={(count) => setAdvanced({ count })}
            title="Most samples, or buckets when aggregating"
            value={advanced.count}
          />
          <AlignField disabled={!aggregation} error={errors.align} onChange={(align) => setAdvanced({ align })} value={advanced.align} />
          <BucketTimestampField
            disabled={!aggregation}
            onChange={(bucketTimestamp) => setAdvanced({ bucketTimestamp })}
            value={advanced.bucketTimestamp}
          />
          <Field label="Options">
            <LatestSwitch onChange={(latest) => setAdvanced({ latest })} value={advanced.latest} />
          </Field>
        </div>
      </details>
    </div>
  )
}

import { LoaderCircle } from "lucide-react"
import {
  TIMESERIES,
  TIMESERIES_BUCKETS,
  formatTimeSeriesDuration,
  type TimeSeriesAggregator,
  type TimeSeriesView
} from "@common/src/timeseries"
import { DateRangePicker } from "../../../ui/date-range-picker"
import { Select } from "../../../ui/select"

interface TimeSeriesRangeControlsProps {
  view: TimeSeriesView
  loading: boolean
  onChange: (view: TimeSeriesView) => void
}

// What the chart and the samples table show: the time range, and an optional aggregation.
export function TimeSeriesRangeControls({ view, loading, onChange }: TimeSeriesRangeControlsProps) {
  const isRaw = view.aggregator === "raw"

  return (
    <div className="flex flex-wrap items-center gap-3">
      {/* The RANGE page's picker, plus the samples fetched with the key, which the chart opens on. Stacked,
          since the key details column is too narrow for its panel's two columns side by side. */}
      <DateRangePicker
        allowAll
        onChange={(range) => onChange({ ...view, range })}
        onLatest={() => onChange({ ...view, range: { kind: "latest" } })}
        stacked
        value={view.range}
      />

      {/* No visible labels: the options say what they are, and the title says the rest on hover. */}
      <Select
        aria-label="Aggregation"
        id="ts-aggregator"
        onChange={(e) => onChange({ ...view, aggregator: e.target.value as TimeSeriesAggregator | "raw" })}
        title="Aggregation"
        value={view.aggregator}
      >
        <option value="raw">Raw samples</option>
        {TIMESERIES.AGGREGATORS.map((agg) => (
          <option key={agg} value={agg}>{agg}</option>
        ))}
      </Select>

      <Select
        aria-label="Bucket duration"
        disabled={isRaw}
        id="ts-bucket"
        onChange={(e) => onChange({
          ...view,
          bucketDuration: e.target.value === "auto" ? "auto" : Number(e.target.value),
        })}
        title={isRaw ? "Bucket duration, for an aggregation" : "Bucket duration"}
        value={String(view.bucketDuration)}
      >
        <option value="auto">Auto bucket</option>
        {TIMESERIES_BUCKETS.map((ms) => (
          <option key={ms} value={ms}>{formatTimeSeriesDuration(ms)}</option>
        ))}
      </Select>

      {loading && (
        <LoaderCircle aria-label="Loading samples" className="animate-spin text-muted-foreground" size={18} />
      )}
    </div>
  )
}

import { LoaderCircle } from "lucide-react"
import {
  TIMESERIES,
  TIMESERIES_BUCKETS,
  TIMESERIES_WINDOWS,
  formatTimeSeriesDuration,
  type TimeSeriesAggregator,
  type TimeSeriesView,
  type TimeSeriesWindow
} from "@common/src/timeseries"
import { Label } from "../../../ui/label"
import { Select } from "../../../ui/select"

interface TimeSeriesRangeControlsProps {
  view: TimeSeriesView
  loading: boolean
  onChange: (view: TimeSeriesView) => void
}

export function TimeSeriesRangeControls({ view, loading, onChange }: TimeSeriesRangeControlsProps) {
  const isRaw = view.aggregator === "raw"

  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="ts-window">Window</Label>
        <Select
          aria-label="Time window"
          id="ts-window"
          onChange={(e) => onChange({ ...view, window: e.target.value as TimeSeriesWindow })}
          value={view.window}
        >
          {Object.entries(TIMESERIES_WINDOWS).map(([value, { label }]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </Select>
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="ts-aggregator">Aggregation</Label>
        <Select
          aria-label="Aggregation"
          id="ts-aggregator"
          onChange={(e) => onChange({ ...view, aggregator: e.target.value as TimeSeriesAggregator | "raw" })}
          value={view.aggregator}
        >
          <option value="raw">Raw samples</option>
          {TIMESERIES.AGGREGATORS.map((agg) => (
            <option key={agg} value={agg}>{agg}</option>
          ))}
        </Select>
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="ts-bucket">Bucket</Label>
        <Select
          aria-label="Bucket duration"
          disabled={isRaw}
          id="ts-bucket"
          onChange={(e) => onChange({
            ...view,
            bucketDuration: e.target.value === "auto" ? "auto" : Number(e.target.value),
          })}
          value={String(view.bucketDuration)}
        >
          <option value="auto">Auto</option>
          {TIMESERIES_BUCKETS.map((ms) => (
            <option key={ms} value={ms}>{formatTimeSeriesDuration(ms)}</option>
          ))}
        </Select>
      </div>

      {loading && (
        <LoaderCircle aria-label="Loading samples" className="mb-2.5 animate-spin text-muted-foreground" size={18} />
      )}
    </div>
  )
}

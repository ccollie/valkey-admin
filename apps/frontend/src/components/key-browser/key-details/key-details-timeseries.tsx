import { useSelector } from "react-redux"
import { TriangleAlert } from "lucide-react"
import { KEY_TYPES } from "@common/src/constants"
import {
  DEFAULT_TIMESERIES_VIEW,
  TIMESERIES,
  buildTimeSeriesQuery,
  formatTimeSeriesDuration,
  isDefaultTimeSeriesView,
  type TimeSeriesAlter,
  type TimeSeriesElements,
  type TimeSeriesView
} from "@common/src/timeseries"
import { Typography } from "../../ui/typography"
import { Alert, AlertDescription } from "../../ui/alert"
import { TsSection } from "../../timeseries-dashboard/ts-section"
import { TimeSeriesInfoPanel } from "./timeseries/timeseries-info"
import { TimeSeriesChart } from "./timeseries/timeseries-chart"
import { TimeSeriesRangeControls } from "./timeseries/timeseries-range-controls"
import { TimeSeriesRules } from "./timeseries/timeseries-rules"
import { TimeSeriesSamplesTable } from "./timeseries/timeseries-samples-table"
import { useAppDispatch } from "@/hooks/hooks"
import {
  getTimeSeriesRangeRequested,
  timeSeriesRangeCleared,
  updateKeyRequested
} from "@/state/valkey-features/keys/keyBrowserSlice"
import { selectTimeSeriesRange } from "@/state/valkey-features/keys/keyBrowserSelectors"

interface KeyDetailsTimeSeriesProps {
  selectedKey: string;
  selectedKeyInfo: {
    name: string;
    type: "TSDB-TYPE";
    ttl: number;
    size: number;
    collectionSize?: number;
    elements: TimeSeriesElements;
  };
  connectionId: string;
  readOnly: boolean;
}

export default function KeyDetailsTimeSeries(
  { selectedKey, selectedKeyInfo, connectionId, readOnly = false }: KeyDetailsTimeSeriesProps,
) {
  const dispatch = useAppDispatch()
  const range = useSelector(selectTimeSeriesRange(connectionId, selectedKey))

  const elements = selectedKeyInfo.elements
  const view = range?.view ?? DEFAULT_TIMESERIES_VIEW
  const samples = range ? range.samples : elements.samples
  const aggregated = view.aggregator !== "raw"
  const valueLabel = aggregated ? view.aggregator : "Value"

  const handleViewChange = (next: TimeSeriesView) => {
    if (isDefaultTimeSeriesView(next)) {
      dispatch(timeSeriesRangeCleared({ connectionId, key: selectedKey }))
    } else {
      dispatch(getTimeSeriesRangeRequested({
        connectionId,
        key: selectedKey,
        view: next,
        query: buildTimeSeriesQuery(next, elements),
      }))
    }
  }

  const update = (changes: Pick<Parameters<typeof updateKeyRequested>[0], "tsAddSamples" | "tsDeleteRanges" | "tsAlter">) =>
    dispatch(updateKeyRequested({ connectionId, key: selectedKey, keyType: KEY_TYPES.TIMESERIES, ...changes }))

  const handleAdd = (timestamp: number | "*", value: number) => update({ tsAddSamples: [{ timestamp, value }] })
  const handleDelete = (timestamp: number) => update({ tsDeleteRanges: [{ from: timestamp, to: timestamp }] })
  const handleAlter = (alter: TimeSeriesAlter) => update({ tsAlter: alter })

  // Keeps a section revealed on expand clear of the key header, which stays pinned above it.
  const sectionClass = "scroll-mt-20"
  const bucket = range?.query.aggregation?.bucketDuration
  const showingRecentOnly = !range && elements.info.totalSamples > elements.samples.length

  return (
    <div className="flex flex-col w-full py-4 gap-4">
      <TimeSeriesInfoPanel className={sectionClass} info={elements.info} onSave={handleAlter} readOnly={readOnly} />

      <TimeSeriesRules className={sectionClass} rules={elements.info.rules} />

      {/* Above the Chart card rather than in it: they set the samples table's rows too, and stay in reach
          while the card is collapsed. Boxed like the cards around it, without a header or a collapse toggle. */}
      <div
        aria-label="Time range and aggregation"
        className="rounded-md border border-input p-4 shadow-xs"
        role="group"
      >
        <TimeSeriesRangeControls loading={range?.loading ?? false} onChange={handleViewChange} view={view} />
      </div>

      <TsSection className={sectionClass} title="Chart">
        <div className="flex flex-col gap-3 p-4">
          {range?.error && (
            <Alert variant="warning">
              <TriangleAlert className="w-4 h-4" />
              <AlertDescription>{range.error}</AlertDescription>
            </Alert>
          )}

          <TimeSeriesChart samples={samples} valueLabel={valueLabel} />

          <Typography variant="bodyXs">
            {showingRecentOnly &&
              `Showing the newest ${elements.samples.length.toLocaleString()} of ${elements.info.totalSamples.toLocaleString()} samples. `}
            {bucket != null && `${view.aggregator} per ${formatTimeSeriesDuration(bucket)} bucket. `}
            {range?.truncated &&
              `Limited to the first ${TIMESERIES.RANGE_SAMPLE_LIMIT.toLocaleString()} points; narrow the window or aggregate.`}
          </Typography>
        </div>
      </TsSection>

      <TimeSeriesSamplesTable
        aggregated={aggregated}
        className={sectionClass}
        onAdd={handleAdd}
        onDelete={handleDelete}
        readOnly={readOnly}
        samples={samples}
        valueLabel={valueLabel}
      />
    </div>
  )
}

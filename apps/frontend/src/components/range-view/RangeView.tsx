import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useSelector } from "react-redux"
import { Link, useParams } from "react-router"
import { ChartArea, ChartLine, ChartSpline, Play, Plus, ZoomOut } from "lucide-react"
import { CARDINALITY } from "@common/src/timeseries-cardinality"
import { AppHeader } from "../ui/app-header"
import RouteContainer from "../ui/route-container"
import { Button } from "../ui/button"
import { ButtonGroup } from "../ui/button-group"
import { DateRangePicker } from "../ui/date-range-picker"
import { EmptyState } from "../ui/empty-state"
import { Typography } from "../ui/typography"
import { createColorAssigner } from "../timeseries-chart/chart-data"
import { QueryChartPanel } from "../timeseries-chart/query-chart-panel"
import { useTimeSeriesPath } from "../timeseries-dashboard/use-cardinality-path"
import { RangeQueryRow } from "./range-query-row"
import { buildRangeChart } from "./range-chart-data"
import { useRangeRun } from "./use-range-run"
import type { MrangeRange } from "@common/src/timeseries-mrange"
import type { TimeWindow } from "../timeseries-chart/zoom"
import type { SeriesNameLookup } from "@common/src/timeseries-names"
import type { LabelStatsFetcher } from "../metrics-explorer/explorer-data"
import type { KeyPickerSource } from "./key-picker-dialog"
import { useAppDispatch } from "@/hooks/hooks"
import {
  displayModeChanged,
  pageOpened,
  queryAdded,
  queryChanged,
  queryDuplicated,
  queryRemoved,
  rangeChanged,
  selectRangeEntry,
  type RangeDisplayMode
} from "@/state/valkey-features/range/rangeSlice"
import { requestRangeKeys, requestRangeSeries } from "@/state/valkey-features/range/rangeRequests"
import { requestSeriesNames } from "@/state/valkey-features/series-names/seriesNames"
import { requestLabelStats } from "@/state/valkey-features/cardinality/cardinalityRequests"

const DISPLAY_MODES = [
  { value: "lines", label: <><ChartLine size={14} />Line</> },
  { value: "area", label: <><ChartArea size={14} />Area</> },
]

// Charts single time-series keys with TS.RANGE: one key per query, every query on one chart.
export const RangeView = () => {
  const dispatch = useAppDispatch()
  const { id } = useParams()
  const connectionId = id!
  const entry = useSelector(selectRangeEntry(connectionId))
  const timeSeriesPath = useTimeSeriesPath()
  const { runQuery, runAll, rerun } = useRangeRun(connectionId)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  // One per mounted page, so a line keeps its color across runs while it stays in them.
  const [colorFor] = useState(createColorAssigner)

  // Suggestions for the key fields, answered by SCAN … TYPE TSDB-TYPE.
  const suggestKeys = useCallback(
    (prefix: string) => requestRangeKeys(dispatch, connectionId, prefix),
    [dispatch, connectionId],
  )

  // The key picker: TS.MGET WITHLABELS for its selector, with the selector's completion and metrics
  // explorer built as the MRANGE view builds them. The last selector is shared by every query's picker.
  const [pickerSelector, setPickerSelector] = useState("")
  const findSeries = useCallback(
    (selector: string) => requestRangeSeries(dispatch, connectionId, selector),
    [dispatch, connectionId],
  )
  const lookupNames = useCallback(
    (lookup: SeriesNameLookup) => requestSeriesNames(dispatch, connectionId, lookup),
    [dispatch, connectionId],
  )
  const labelStats = useCallback<LabelStatsFetcher>(
    ({ filter, label }) => requestLabelStats(dispatch, connectionId, { match: filter, focusLabel: label ?? "", topN: CARDINALITY.MAX_TOP_N }),
    [dispatch, connectionId],
  )
  const keyPicker = useMemo<KeyPickerSource>(
    () => ({ findSeries, lookupNames, labelStats, selector: pickerSelector, onSelectorChange: setPickerSelector }),
    [findSeries, lookupNames, labelStats, pickerSelector],
  )

  useEffect(() => {
    dispatch(pageOpened({ connectionId }))
  }, [connectionId, dispatch])

  const queries = entry?.queries
  const runs = entry?.runs
  const chart = useMemo(() => buildRangeChart(queries ?? [], runs ?? {}, colorFor), [queries, runs, colorFor])

  // A zoom passes the range from before the first zoom as `zoomOrigin`; anything else leaves it out,
  // which clears it.
  const changeRange = (range: MrangeRange, zoomOrigin?: MrangeRange | null) => {
    dispatch(rangeChanged(zoomOrigin === undefined ? { connectionId, range } : { connectionId, range, zoomOrigin }))
    rerun(range)
  }
  // The chart commits a gesture that a rebuild cuts short with the onZoom it was given on an earlier
  // render, so the zoom and reset handlers read the latest entry, and rerun the latest queries, from here.
  const latestRef = useRef({ entry, changeRange })
  useLayoutEffect(() => {
    latestRef.current = { entry, changeRange }
  })

  const zoom = ([start, end]: TimeWindow) => {
    const { entry, changeRange } = latestRef.current
    if (entry) changeRange({ kind: "absolute", start: Math.round(start), end: Math.round(end) }, entry.zoomOrigin ?? entry.range)
  }
  const resetZoom = () => {
    const { entry, changeRange } = latestRef.current
    if (entry?.zoomOrigin) changeRange(entry.zoomOrigin)
  }

  if (!entry) return null

  if (entry.unsupported) {
    return (
      <RouteContainer>
        <AppHeader icon={<ChartLine size={20} />} title="RANGE" />
        <EmptyState
          description={"TS.RANGE is provided by the valkey-timeseries module. Load the module on this server to chart its time series."}
          icon={<ChartLine size={48} />}
          title="TimeSeries module not available"
        />
      </RouteContainer>
    )
  }

  // The first visit's empty query takes focus, ready for a key.
  const focusFirst = entry.queries.length === 1 && !entry.queries[0].key && Object.keys(entry.runs).length === 0

  return (
    <RouteContainer>
      <AppHeader
        description="Chart single time-series keys with TS.RANGE on one chart"
        icon={<ChartLine size={20} />}
        title="RANGE"
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <DateRangePicker allowAll onChange={(range) => changeRange(range)} value={entry.range} />
          {/* Here rather than in the chart, so it is still reachable when an empty result replaces the chart. */}
          {entry.zoomOrigin && (
            <Button onClick={resetZoom} size="sm" variant="outline">
              <ZoomOut />Reset zoom
            </Button>
          )}
          <Button disabled={!entry.queries.some((q) => q.enabled)} onClick={runAll} size="sm">
            <Play size={14} />
            Run all
          </Button>
          <Button onClick={() => dispatch(queryAdded({ connectionId }))} size="sm" variant="outline">
            <Plus size={14} />
            Add query
          </Button>
          {entry.lastRunAt && (
            <Typography variant="bodyXs">Last run at {new Date(entry.lastRunAt).toLocaleTimeString()}</Typography>
          )}
        </div>
        <div className="flex items-center gap-2">
          <div aria-label="Chart style" role="group">
            <ButtonGroup
              onChange={(value) => dispatch(displayModeChanged({ connectionId, displayMode: value as RangeDisplayMode }))}
              options={DISPLAY_MODES}
              value={entry.displayMode}
            />
          </div>
          <Button asChild size="sm" variant="outline">
            <Link title="Back to the TimeSeries dashboard" to={timeSeriesPath}>
              <ChartSpline size={15} />
              TimeSeries
            </Link>
          </Button>
        </div>
      </div>
      {/* The chart stays in view; only the query list below it scrolls. */}
      <div className="flex max-h-[60vh] shrink-0 flex-col gap-2 overflow-y-auto">
        <QueryChartPanel
          chart={chart}
          displayMode={entry.displayMode}
          hasRuns={Object.keys(entry.runs).length > 0}
          hidden={hidden}
          noSeriesText="No key returned samples"
          notRunText="Run a query to draw its key here."
          onHiddenChange={setHidden}
          onResetZoom={entry.zoomOrigin ? resetZoom : undefined}
          onShowAllData={() => changeRange({ kind: "all" })}
          onZoom={zoom}
          window={entry.window}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-4">
        {entry.queries.length === 0 ? (
          <EmptyState
            description="Each query runs TS.RANGE on one key and adds its line to the chart."
            icon={<ChartLine size={48} />}
            title="Add a query"
          />
        ) : (
          entry.queries.map((query) => (
            <RangeQueryRow
              autoFocus={focusFirst}
              key={query.id}
              keyPicker={keyPicker}
              onChange={(changes) => dispatch(queryChanged({ connectionId, queryId: query.id, changes }))}
              onDuplicate={() => dispatch(queryDuplicated({ connectionId, queryId: query.id }))}
              onRemove={() => dispatch(queryRemoved({ connectionId, queryId: query.id }))}
              onRun={() => runQuery(query)}
              query={query}
              range={entry.range}
              run={entry.runs[query.id]}
              suggestKeys={suggestKeys}
            />
          ))
        )}
      </div>
    </RouteContainer>
  )
}

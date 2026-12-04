import { useEffect, useMemo, useState } from "react"
import { useSelector } from "react-redux"
import { Link, useNavigate, useParams } from "react-router"
import { ChartLine, ChartSpline, Play, Plus, ZoomOut } from "lucide-react"
import { AppHeader } from "../ui/app-header"
import RouteContainer from "../ui/route-container"
import { Button } from "../ui/button"
import { DateRangePicker } from "../ui/date-range-picker"
import { EmptyState } from "../ui/empty-state"
import { Typography } from "../ui/typography"
import { createColorAssigner } from "../timeseries-chart/chart-data"
import { DisplayModeToggle } from "../timeseries-chart/display-mode-toggle"
import { QueryChartPanel } from "../timeseries-chart/query-chart-panel"
import { useZoomableRange } from "../timeseries-chart/use-zoomable-range"
import { useAnomaliesPath, useTimeSeriesPath } from "../timeseries-dashboard/use-cardinality-path"
import { RangeQueryRow } from "./range-query-row"
import { buildRangeChart } from "./range-chart-data"
import { useRangeRun } from "./use-range-run"
import { useKeyPickerSource } from "./use-key-picker-source"
import { useAppDispatch } from "@/hooks/hooks"
import {
  displayModeChanged,
  pageOpened,
  queryAdded,
  queryChanged,
  queryDuplicated,
  queryRemoved,
  rangeChanged,
  selectRangeEntry
} from "@/state/valkey-features/range/rangeSlice"
import {
  queryChanged as anomaliesQueryChanged,
  rangeChanged as anomaliesRangeChanged
} from "@/state/valkey-features/anomalies/anomaliesSlice"

// Charts single time-series keys with TS.RANGE: one key per query, every query on one chart.
export const RangeView = () => {
  const dispatch = useAppDispatch()
  const { id } = useParams()
  const connectionId = id!
  const entry = useSelector(selectRangeEntry(connectionId))
  const timeSeriesPath = useTimeSeriesPath()
  const anomaliesPath = useAnomaliesPath()
  const navigate = useNavigate()
  const { runQuery, runAll, rerun } = useRangeRun(connectionId)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  // One per mounted page, so a line keeps its color across runs while it stays in them.
  const [colorFor] = useState(createColorAssigner)

  // Suggestions for the key fields and the key picker. The last selector is shared by every query's picker.
  const { suggestKeys, keyPicker } = useKeyPickerSource(connectionId)

  useEffect(() => {
    dispatch(pageOpened({ connectionId }))
  }, [connectionId, dispatch])

  const queries = entry?.queries
  const runs = entry?.runs
  const chart = useMemo(() => buildRangeChart(queries ?? [], runs ?? {}, colorFor), [queries, runs, colorFor])

  const { changeRange, zoom, resetZoom } = useZoomableRange(entry, (range, zoomOrigin) => {
    dispatch(rangeChanged(zoomOrigin === undefined ? { connectionId, range } : { connectionId, range, zoomOrigin }))
    rerun(range)
  })

  if (!entry) return null

  // Fills in the ANOMALIES page's key and range, keeping its method and options, and opens it. It does
  // not run there: TS.OUTLIERS can take far longer than TS.RANGE, so the user starts it.
  const findAnomalies = (key: string) => {
    dispatch(anomaliesQueryChanged({ connectionId, changes: { key: key.trim() } }))
    dispatch(anomaliesRangeChanged({ connectionId, range: entry.range }))
    navigate(anomaliesPath)
  }

  if (entry.unsupported) {
    return (
      <RouteContainer>
        <AppHeader icon={<ChartLine size={20} />} title="Range" />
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
        title="Range"
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <DateRangePicker allowAll onChange={changeRange} value={entry.range} />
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
          <DisplayModeToggle
            onChange={(displayMode) => dispatch(displayModeChanged({ connectionId, displayMode }))}
            value={entry.displayMode}
          />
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
              onFindAnomalies={() => findAnomalies(query.key)}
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

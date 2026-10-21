import { useCallback, useEffect, useMemo, useState } from "react"
import { useSelector } from "react-redux"
import { Link, useParams } from "react-router"
import { ChartSpline, ChartNoAxesCombined, Play, Plus } from "lucide-react"
import { AppHeader } from "../ui/app-header"
import RouteContainer from "../ui/route-container"
import { Button } from "../ui/button"
import { EmptyState } from "../ui/empty-state"
import { Typography } from "../ui/typography"
import { createColorAssigner } from "../timeseries-chart/chart-data"
import { nextHiddenSeries } from "../timeseries-chart/legend-data"
import { useTimeSeriesPath } from "../timeseries-dashboard/use-cardinality-path"
import { MrangeChartPanel } from "./mrange-chart-panel"
import { MrangeQueryRow } from "./mrange-query-row"
import { MrangeRangePicker } from "./mrange-range-picker"
import { buildMrangeChart } from "./mrange-chart-data"
import { useMrangeRun } from "./use-mrange-run"
import type { MrangeRange } from "@common/src/timeseries-mrange"
import type { PromqlNameLookup } from "@common/src/timeseries-promql"
import { useAppDispatch } from "@/hooks/hooks"
import {
  legendChanged,
  pageOpened,
  queryAdded,
  queryChanged,
  queryDuplicated,
  queryRemoved,
  rangeChanged,
  selectMrangeEntry
} from "@/state/valkey-features/mrange/mrangeSlice"
import { requestPromqlNames } from "@/state/valkey-features/promql/promqlRequests"

export const MrangeView = () => {
  const dispatch = useAppDispatch()
  const { id, clusterId } = useParams()
  const connectionId = id!
  const entry = useSelector(selectMrangeEntry(connectionId))
  const timeSeriesPath = useTimeSeriesPath()
  const { runQuery, runAll, rerun } = useMrangeRun(connectionId)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  // One per mounted page, so a series keeps its color across runs while it stays in them.
  const [colorFor] = useState(createColorAssigner)

  // Completion for the filter editors, answered by TS.METRICNAMES / TS.LABELNAMES / TS.LABELVALUES.
  const lookupNames = useCallback(
    (lookup: PromqlNameLookup) => requestPromqlNames(dispatch, connectionId, lookup),
    [dispatch, connectionId],
  )

  useEffect(() => {
    dispatch(pageOpened({ connectionId }))
  }, [connectionId, dispatch])

  const queries = entry?.queries
  const runs = entry?.runs
  const chart = useMemo(() => buildMrangeChart(queries ?? [], runs ?? {}, undefined, colorFor), [queries, runs, colorFor])
  // Series currently drawn, with their line colors, for each query's series table.
  const colors = useMemo(
    () => new Map(chart.series.filter((s) => !hidden.has(s.key)).map((s) => [s.key, s.color])),
    [chart.series, hidden],
  )

  if (!entry) return null

  const changeRange = (range: MrangeRange) => {
    dispatch(rangeChanged({ connectionId, range }))
    rerun(range)
  }
  const isolate = (key: string) => setHidden(nextHiddenSeries(hidden, key, chart.series.map((s) => s.key), false))

  if (entry.unsupported) {
    return (
      <RouteContainer>
        <AppHeader icon={<ChartNoAxesCombined size={20} />} title="MRANGE" />
        <EmptyState
          description={
            "TS.MRANGE is provided by the valkey-timeseries module. Load the module on this server to query its time series."
          }
          icon={<ChartNoAxesCombined size={48} />}
          title="TimeSeries module not available"
        />
      </RouteContainer>
    )
  }

  return (
    <RouteContainer>
      <AppHeader
        description="Query several sets of time series with TS.MRANGE and compare them on one chart"
        icon={<ChartNoAxesCombined size={20} />}
        title="MRANGE"
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <MrangeRangePicker onChange={changeRange} range={entry.range} />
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
        <Button asChild size="sm" variant="outline">
          <Link title="Back to the TimeSeries dashboard" to={timeSeriesPath}>
            <ChartSpline size={15} />
            TimeSeries
          </Link>
        </Button>
      </div>
      {/* The chart stays in view; only the query list below it scrolls. */}
      <div className="flex max-h-[60vh] shrink-0 flex-col gap-2 overflow-y-auto">
        <MrangeChartPanel
          chart={chart}
          hasRuns={Object.keys(entry.runs).length > 0}
          hidden={hidden}
          legend={entry.legend}
          onChangeLegend={(changes) => dispatch(legendChanged({ connectionId, changes }))}
          onHiddenChange={setHidden}
          onShowAllData={() => changeRange({ kind: "all" })}
          window={entry.window}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-4">
        {entry.queries.length === 0 ? (
          <EmptyState
            description="Each query runs TS.MRANGE and adds its series to the chart."
            icon={<ChartNoAxesCombined size={48} />}
            title="Add a query"
          />
        ) : (
          entry.queries.map((query) => (
            <MrangeQueryRow
              cluster={clusterId !== undefined}
              colors={colors}
              key={query.id}
              lookupNames={lookupNames}
              onChange={(changes) => dispatch(queryChanged({ connectionId, queryId: query.id, changes }))}
              onDuplicate={() => dispatch(queryDuplicated({ connectionId, queryId: query.id }))}
              onIsolate={isolate}
              onRemove={() => dispatch(queryRemoved({ connectionId, queryId: query.id }))}
              onRun={() => runQuery(query)}
              query={query}
              range={entry.range}
              run={entry.runs[query.id]}
            />
          ))
        )}
      </div>
    </RouteContainer>
  )
}

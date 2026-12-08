import { useCallback, useEffect } from "react"
import { useSelector } from "react-redux"
import { Link, useParams } from "react-router"
import { ChartBarDecreasing, ChartLine, ChartNoAxesCombined, ChartSpline, RefreshCcw, SquareFunction, TriangleAlert } from "lucide-react"
import { formatBytes } from "@common/src/bytes-conversion"
import { PENDING } from "@common/src/constants"
import { TS_CONFIG, TS_DASHBOARD, dbIndexCounts } from "@common/src/timeseries-dashboard"
import { AppHeader } from "../ui/app-header"
import RouteContainer from "../ui/route-container"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Button } from "../ui/button"
import { EmptyState } from "../ui/empty-state"
import { LoadingState } from "../ui/loading-state"
import { Typography } from "../ui/typography"
import { TsKpis } from "./ts-kpis"
import { TsTrendChart } from "./ts-trend-chart"
import { TsMemoryBreakdown } from "./ts-memory-breakdown"
import { TsPromqlPool } from "./ts-promql-pool"
import { TsCommandTable } from "./ts-command-table"
import { TsStringPool } from "./ts-string-pool"
import { TsNodeTable } from "./ts-node-table"
import { TsConfigTable } from "./ts-config-table"
import { TsMetrics } from "./ts-metrics"
import { TsInflight } from "./ts-inflight"
import { useDistinctLabels } from "./use-distinct-labels"
import { useAnomaliesPath, useCardinalityPath, useMrangePath, usePromqlPath, useRangePath } from "./use-cardinality-path"
import { formatBytesShort, formatCompact, formatCount, formatRate, moduleHeapBytes } from "./ts-dashboard-utils"
import { useAppDispatch } from "@/hooks/hooks"
import {
  pollingStarted,
  pollingStopped,
  selectTsDashboardError,
  selectTsDashboardHistory,
  selectTsDashboardLastUpdatedAt,
  selectTsDashboardRates,
  selectTsDashboardSnapshot,
  selectTsDashboardStatus,
  selectTsDashboardTotals,
  selectTsMetricRates,
  statsRequested
} from "@/state/valkey-features/timeseries-dashboard/timeSeriesDashboardSlice"
import { requestLabelStats } from "@/state/valkey-features/cardinality/cardinalityRequests"
import { cn } from "@/lib/utils"

const POLL_SECONDS = TS_DASHBOARD.POLL_INTERVAL_MS / 1000
const formatRateTick = (perSec: number) => formatCompact(perSec)
const debugModeOf = (config: Record<string, string>) =>
  TS_CONFIG.DEBUG_MODE in config ? config[TS_CONFIG.DEBUG_MODE] === "yes" : null

export const TimeSeriesDashboard = () => {
  const dispatch = useAppDispatch()
  const { id } = useParams()
  const connectionId = id!
  const status = useSelector(selectTsDashboardStatus(connectionId))
  const snapshot = useSelector(selectTsDashboardSnapshot(connectionId))
  const totals = useSelector(selectTsDashboardTotals(connectionId))
  const rates = useSelector(selectTsDashboardRates(connectionId))
  const history = useSelector(selectTsDashboardHistory(connectionId))
  const metricRates = useSelector(selectTsMetricRates(connectionId))
  const error = useSelector(selectTsDashboardError(connectionId))
  const lastUpdatedAt = useSelector(selectTsDashboardLastUpdatedAt(connectionId))
  const pending = status === PENDING
  const cardinalityPath = useCardinalityPath()
  const promqlPath = usePromqlPath()
  const mrangePath = useMrangePath()
  const rangePath = useRangePath()
  const anomaliesPath = useAnomaliesPath()
  // TS.LABELSTATS TOTALS on the connection's database: the totals without the ranked lists.
  const fetchLabelTotals = useCallback(
    () => requestLabelStats(dispatch, connectionId, { match: "", focusLabel: "", topN: 1, totals: true }),
    [connectionId, dispatch],
  )
  const distinct = useDistinctLabels(connectionId, fetchLabelTotals)

  // Refreshes while the page is open; history survives navigating away and back.
  useEffect(() => {
    dispatch(pollingStarted({ connectionId }))
    return () => {
      dispatch(pollingStopped({ connectionId }))
    }
  }, [connectionId, dispatch])

  const renderContent = () => {
    if (error?.unsupported) {
      return (
        <EmptyState
          description={
            "These statistics come from the INFO sections of the valkey-timeseries module. " +
            "Load the module on this server to see them."
          }
          icon={<ChartSpline size={48} />}
          title="TimeSeries module not available"
        />
      )
    }
    if (!snapshot || !totals) {
      return error ? (
        <Alert variant="destructive">
          <AlertTitle>Unable to load timeseries statistics</AlertTitle>
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      ) : (
        <LoadingState message="Loading timeseries statistics..." />
      )
    }
    const nodeCount = snapshot.nodes.length
    const { debug, db } = snapshot
    const dbCounts = dbIndexCounts(totals, db)
    return (
      <>
        {/* Polling keeps going after a failure, so stale figures stay visible with the error above them. */}
        {error && (
          <Alert variant="destructive">
            <AlertTitle>Showing the last successful refresh</AlertTitle>
            <AlertDescription>{error.message}</AlertDescription>
          </Alert>
        )}
        <TsKpis cluster={snapshot.cluster} db={db} distinct={distinct} nodeCount={nodeCount} totals={totals} />
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <TsTrendChart
            current={dbCounts ? formatCount(dbCounts.series) : "—"}
            dataKey="series"
            format={formatCompact}
            history={history}
            title={`Series in db ${db}`}
          />
          <TsTrendChart
            current={formatBytes(moduleHeapBytes(totals))}
            dataKey="heapBytes"
            format={formatBytesShort}
            history={history}
            title="Module heap, all dbs"
          />
          <TsTrendChart
            current={formatRate(rates?.ingestCallsPerSec)}
            dataKey="ingestCallsPerSec"
            format={formatRateTick}
            history={history}
            title="Ingest calls/s, all dbs"
          />
          <TsTrendChart
            current={formatRate(rates?.readCallsPerSec)}
            dataKey="readCallsPerSec"
            format={formatRateTick}
            history={history}
            title="Read calls/s, all dbs"
          />
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          <TsMemoryBreakdown cluster={snapshot.cluster} db={db} totals={totals} />
          <TsPromqlPool
            cancelledPerSec={rates?.promqlCancelledPerSec ?? null}
            config={snapshot.config}
            nodes={snapshot.nodes.map((node) => node.promql)}
            pool={totals.promql}
            rejectedPerSec={rates?.promqlRejectedPerSec ?? null}
          />
        </div>
        <TsCommandTable commands={totals.commands} rates={rates} />
        <TsMetrics
          cluster={snapshot.cluster}
          error={debug.error}
          metrics={debug.metrics}
          primaries={snapshot.nodes.map((node) => node.nodeId)}
          rates={metricRates}
          source={debug.metricsSource}
        />
        {snapshot.cluster && <TsInflight db={db} error={debug.error} requests={debug.inflight} />}
        <TsStringPool
          cluster={snapshot.cluster}
          connectionId={connectionId}
          debugMode={debugModeOf(snapshot.config)}
          internedStrings={totals.internedStrings}
          internedStringsBytes={totals.internedStringsBytes}
          primaries={snapshot.nodes.map((node) => node.nodeId)}
        />
        {nodeCount > 1 && <TsNodeTable db={db} nodes={snapshot.nodes} />}
        <TsConfigTable config={snapshot.config} params={debug.configParams} />
      </>
    )
  }

  return (
    <RouteContainer>
      <AppHeader
        description={
          "Series in this connection's database, plus the valkey-timeseries module's memory, ingestion and query " +
          "load across every database"
        }
        icon={<ChartSpline size={20} />}
        title="TimeSeries"
      />
      <div className="flex items-center justify-between gap-3">
        <Typography variant="bodyXs">
          {lastUpdatedAt
            ? `Last updated at: ${new Date(lastUpdatedAt).toLocaleString()} · refreshes every ${POLL_SECONDS}s`
            : `Refreshes every ${POLL_SECONDS}s`}
        </Typography>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="outline">
            <Link title="Find the metric names and labels that create the most series" to={cardinalityPath}>
              <ChartBarDecreasing size={15} />
              Cardinality Explorer
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link title="Chart single time-series keys with TS.RANGE on one chart" to={rangePath}>
              <ChartLine size={15} />
              RANGE
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link title="Find anomalies in one time-series key with TS.OUTLIERS" to={anomaliesPath}>
              <TriangleAlert size={15} />
              Anomalies
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link title="Query several sets of series with TS.MRANGE and compare them on one chart" to={mrangePath}>
              <ChartNoAxesCombined size={15} />
              MRANGE
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link title="Evaluate PromQL expressions against this server's time series" to={promqlPath}>
              <SquareFunction size={15} />
              PromQL
            </Link>
          </Button>
          <Button
            aria-label="Refresh"
            disabled={pending}
            onClick={() => dispatch(statsRequested({ connectionId }))}
            size="sm"
            title="Refresh"
            variant="outline"
          >
            <RefreshCcw className={cn("hover:text-primary", pending && "animate-spin")} size={15} />
          </Button>
        </div>
      </div>
      {/* Sections keep their natural height and the page scrolls, rather than shrinking to fit. */}
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        <div className="flex flex-col gap-4">{renderContent()}</div>
      </div>
    </RouteContainer>
  )
}

import { useEffect } from "react"
import { useSelector } from "react-redux"
import { Link, useParams } from "react-router"
import { ChartSpline, Plus, RefreshCcw, SquareFunction } from "lucide-react"
import { PENDING } from "@common/src/constants"
import { AppHeader } from "../ui/app-header"
import RouteContainer from "../ui/route-container"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Button } from "../ui/button"
import { EmptyState } from "../ui/empty-state"
import { Typography } from "../ui/typography"
import { useTimeSeriesPath } from "../timeseries-dashboard/use-cardinality-path"
import { PromqlPanel } from "./promql-panel"
import { useAppDispatch } from "@/hooks/hooks"
import {
  namesRequested,
  pageOpened,
  panelAdded,
  selectPromqlMetricNames,
  selectPromqlMetricNamesError,
  selectPromqlMetricNamesStatus,
  selectPromqlPanels,
  selectPromqlQueryLists
} from "@/state/valkey-features/promql/promqlSlice"
import { cn } from "@/lib/utils"

export const PromqlQuery = () => {
  const dispatch = useAppDispatch()
  const { id } = useParams()
  const connectionId = id!
  const panels = useSelector(selectPromqlPanels(connectionId))
  const metricNames = useSelector(selectPromqlMetricNames(connectionId))
  const metricNamesStatus = useSelector(selectPromqlMetricNamesStatus(connectionId))
  const metricNamesError = useSelector(selectPromqlMetricNamesError(connectionId))
  // Autocompletion offers the connection's saved history, which holds the session's queries too.
  const { saved: queryHistory } = useSelector(selectPromqlQueryLists(connectionId))
  const timeSeriesPath = useTimeSeriesPath()
  const loadingNames = metricNamesStatus === PENDING

  const loadMetricNames = () => dispatch(namesRequested({ connectionId, lookup: { kind: "metricNames" } }))

  useEffect(() => {
    dispatch(pageOpened({ connectionId }))
  }, [connectionId, dispatch])

  // Metric names feed autocompletion and tell whether the module is loaded at all. Loaded on
  // the first visit; later visits keep the list until it is refreshed.
  useEffect(() => {
    if (metricNamesStatus === undefined && panels.length > 0) {
      dispatch(namesRequested({ connectionId, lookup: { kind: "metricNames" } }))
    }
  }, [connectionId, dispatch, metricNamesStatus, panels.length])

  const renderContent = () => {
    // A build without the name lookups can still evaluate queries, so only a missing module
    // replaces the page.
    if (metricNamesError?.unsupported && !metricNamesError.missingCommand) {
      return (
        <EmptyState
          description={
            "PromQL queries are evaluated by TS.QUERY and TS.QUERYRANGE, which are provided by the valkey-timeseries " +
            "module. Load the module on this server to query its time series."
          }
          icon={<SquareFunction size={48} />}
          title="TimeSeries module not available"
        />
      )
    }
    return (
      <>
        {metricNamesError && (
          <Alert variant="destructive">
            <AlertTitle>Unable to load metric names</AlertTitle>
            <AlertDescription>
              {metricNamesError.missingCommand
                ? "Autocompletion will not suggest metric names: this build of valkey-timeseries does not include " +
                  `${metricNamesError.missingCommand}.`
                : `Autocompletion will not suggest metric names: ${metricNamesError.message}`}
            </AlertDescription>
          </Alert>
        )}
        {panels.map((panel) => (
          <PromqlPanel
            connectionId={connectionId}
            key={panel.id}
            metricNames={metricNames}
            panel={panel}
            queryHistory={queryHistory}
          />
        ))}
        <Button className="self-start" onClick={() => dispatch(panelAdded({ connectionId }))} variant="outline">
          <Plus size={15} />
          Add query
        </Button>
      </>
    )
  }

  return (
    <RouteContainer>
      <AppHeader
        description="Evaluate PromQL expressions against the valkey-timeseries module"
        icon={<SquareFunction size={20} />}
        title="PromQL Query"
      />
      <div className="flex items-center justify-between gap-3">
        <Typography variant="bodyXs">
          {loadingNames
            ? "Loading metric names…"
            : metricNamesStatus !== undefined && `${metricNames.length.toLocaleString()} metric names available for autocompletion`}
        </Typography>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="outline">
            <Link title="Back to the TimeSeries dashboard" to={timeSeriesPath}>
              <ChartSpline size={15} />
              TimeSeries
            </Link>
          </Button>
          <Button
            aria-label="Refresh metric names"
            disabled={loadingNames}
            onClick={loadMetricNames}
            size="sm"
            title="Refresh metric names"
            variant="outline"
          >
            <RefreshCcw className={cn("hover:text-primary", loadingNames && "animate-spin")} size={15} />
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pb-4">{renderContent()}</div>
    </RouteContainer>
  )
}

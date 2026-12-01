import { useCallback, useEffect, useState } from "react"
import { useSelector } from "react-redux"
import { useParams } from "react-router"
import { ChartBarDecreasing, Lightbulb, RefreshCcw } from "lucide-react"
import { PENDING } from "@common/src/constants"
import {
  CARDINALITY,
  drillDownCardinality,
  type CardinalityQuery,
  type CardinalitySection as SectionId
} from "@common/src/timeseries-cardinality"
import { AppHeader } from "../ui/app-header"
import RouteContainer from "../ui/route-container"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Button } from "../ui/button"
import { EmptyState } from "../ui/empty-state"
import { LoadingState } from "../ui/loading-state"
import { Typography } from "../ui/typography"
import { CardinalityQueryForm } from "./cardinality-query-form"
import { CardinalityTotals } from "./cardinality-totals"
import { CardinalityTips } from "./cardinality-tips"
import { CardinalitySection } from "./cardinality-section"
import type { SeriesNameLookup } from "@common/src/timeseries-names"
import type { LabelStatsFetcher } from "../metrics-explorer/explorer-data"
import { useAppDispatch } from "@/hooks/hooks"
import {
  cardinalityRequested,
  selectCardinalityError,
  selectCardinalityLastUpdatedAt,
  selectCardinalityQuery,
  selectCardinalitySections,
  selectCardinalityStatus,
  selectCardinalityTotals
} from "@/state/valkey-features/cardinality/cardinalitySlice"
import { requestLabelStats } from "@/state/valkey-features/cardinality/cardinalityRequests"
import { requestSeriesNames } from "@/state/valkey-features/series-names/seriesNames"
import { cn } from "@/lib/utils"

export const CardinalityExplorer = () => {
  const dispatch = useAppDispatch()
  const { id } = useParams()
  const connectionId = id!
  const query = useSelector(selectCardinalityQuery(connectionId))
  const status = useSelector(selectCardinalityStatus(connectionId))
  const totals = useSelector(selectCardinalityTotals(connectionId))
  const sections = useSelector(selectCardinalitySections(connectionId))
  const error = useSelector(selectCardinalityError(connectionId))
  const lastUpdatedAt = useSelector(selectCardinalityLastUpdatedAt(connectionId))
  const [showTips, setShowTips] = useState(false)
  const pending = status === PENDING

  const run = (next: CardinalityQuery) => dispatch(cardinalityRequested({ connectionId, query: next }))

  // Completion for the selector editor, answered by TS.METRICNAMES / TS.LABELNAMES / TS.LABELVALUES.
  const lookupNames = useCallback(
    (lookup: SeriesNameLookup) => requestSeriesNames(dispatch, connectionId, lookup),
    [dispatch, connectionId],
  )

  // The metrics explorer's counts, kept apart from this page's own TS.LABELSTATS result.
  const labelStats = useCallback<LabelStatsFetcher>(
    ({ filter, label }) => requestLabelStats(dispatch, connectionId, { match: filter, focusLabel: label ?? "", topN: CARDINALITY.MAX_TOP_N }),
    [dispatch, connectionId],
  )

  // Loaded on the first visit; later visits keep the last result until it is refreshed.
  useEffect(() => {
    if (status === undefined) {
      dispatch(cardinalityRequested({ connectionId, query }))
    }
  }, [status, connectionId, query, dispatch])

  const handleSelect = (section: SectionId, name: string) => run(drillDownCardinality(section, name, query))

  const renderContent = () => {
    if (error?.unsupported) {
      return (
        <EmptyState
          description={
            "Cardinality statistics come from TS.LABELSTATS, which is provided by the valkey-timeseries module. " +
            "Load the module on this server to explore series cardinality."
          }
          icon={<ChartBarDecreasing size={48} />}
          title="TimeSeries module not available"
        />
      )
    }
    if (error) {
      return (
        <Alert variant="destructive">
          <AlertTitle>Unable to load cardinality statistics</AlertTitle>
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      )
    }
    if (!totals) {
      return <LoadingState message="Loading cardinality statistics..." />
    }
    return (
      <>
        <CardinalityTotals isFiltered={query.match !== ""} totals={totals} />
        {totals.totalSeries === 0 ? (
          <EmptyState
            description={query.match ? "No series match this selector." : "This database has no time series."}
            icon={<ChartBarDecreasing size={48} />}
            title="No series found"
          />
        ) : (
          <div className={cn("flex flex-col gap-4", pending && "opacity-50 pointer-events-none")}>
            {sections.map((section) => (
              <CardinalitySection
                focusLabel={query.focusLabel}
                key={section.id}
                onSelect={handleSelect}
                section={section}
              />
            ))}
          </div>
        )}
      </>
    )
  }

  return (
    <RouteContainer>
      <AppHeader
        description="Find the metric names and labels that contribute the most time series"
        icon={<ChartBarDecreasing size={20} />}
        title="Cardinality Explorer"
      />
      {/* Remounts with the new query when it changes outside the form (drill-down, reset). */}
      <CardinalityQueryForm
        key={JSON.stringify(query)}
        labelStats={labelStats}
        lookupNames={lookupNames}
        onRun={run}
        pending={pending}
        query={query}
      />
      <div className="flex items-center justify-between gap-3">
        <Typography variant="bodyXs">
          {pending
            ? "Loading…"
            : lastUpdatedAt && `Last updated at: ${new Date(lastUpdatedAt).toLocaleString()}`}
        </Typography>
        <div className="flex items-center gap-2">
          <Button
            aria-pressed={showTips}
            onClick={() => setShowTips((shown) => !shown)}
            size="sm"
            variant="outline"
          >
            <Lightbulb className={cn(showTips && "text-primary")} size={15} />
            {showTips ? "Hide tips" : "Show tips"}
          </Button>
          <Button
            aria-label="Refresh"
            disabled={pending}
            onClick={() => run(query)}
            size="sm"
            title="Refresh"
            variant="outline"
          >
            <RefreshCcw className={cn("hover:text-primary", pending && "animate-spin")} size={15} />
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pb-4">
        {showTips && <CardinalityTips query={query} />}
        {renderContent()}
      </div>
    </RouteContainer>
  )
}

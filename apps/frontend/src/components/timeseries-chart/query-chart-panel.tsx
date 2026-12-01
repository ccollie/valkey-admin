import { ZoomOut } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Button } from "../ui/button"
import { Typography } from "../ui/typography"
import { formatSampleTime } from "../key-browser/key-details/timeseries/format"
import { SeriesChart } from "./series-chart"
import type { ChartOverlay } from "./chart-overlay"
import type { GraphSeries } from "./chart-data"
import type { ResolvedRange } from "@common/src/timeseries-mrange"
import type { GraphDisplayMode, GraphLegendSettings } from "./legend-settings"
import type { TimeWindow } from "./zoom"

// The chart of a page of queries (MRANGE, RANGE) with its empty states.
interface QueryChartPanelProps {
  // The series to draw, and how many the queries returned in all.
  chart: { series: GraphSeries[]; totalSeries: number }
  // Whether any query has run, so an empty chart can say why it is empty.
  hasRuns: boolean
  window: ResolvedRange | null
  // How the series are drawn; lines by default.
  displayMode?: GraphDisplayMode
  // The full legend's settings; without them the chart shows a simple legend.
  legend?: GraphLegendSettings
  onChangeLegend?: (changes: Partial<GraphLegendSettings>) => void
  hidden: ReadonlySet<string>
  onHiddenChange: (hidden: Set<string>) => void
  onShowAllData: () => void
  // A finished zoom or pan on the chart.
  onZoom: (window: TimeWindow) => void
  // Set while the range came from a zoom, so the empty state that replaces the chart offers a way back.
  onResetZoom?: () => void
  // Empty-state wording: before any run, and when the runs returned no series.
  notRunText?: string
  noSeriesText?: string
  // Markers and a band drawn with the series.
  overlay?: ChartOverlay | null
}

export function QueryChartPanel({
  chart,
  hasRuns,
  window,
  displayMode,
  legend,
  onChangeLegend,
  hidden,
  onHiddenChange,
  onShowAllData,
  onZoom,
  onResetZoom,
  notRunText = "Run a query to draw its series here.",
  noSeriesText = "No series matched",
  overlay,
}: QueryChartPanelProps) {
  if (!hasRuns) {
    return <Typography className="py-8 text-center text-muted-foreground" variant="bodySm">{notRunText}</Typography>
  }

  if (!chart.series.some((s) => s.points.length > 0)) {
    const between = window?.domain ? ` between ${formatSampleTime(window.domain[0])} and ${formatSampleTime(window.domain[1])}` : ""
    return (
      <div className="flex flex-col items-center gap-2 py-8 text-center">
        <Typography className="text-muted-foreground" variant="bodySm">
          {chart.series.length === 0 ? noSeriesText : `No samples${between}`}.
        </Typography>
        <div className="flex flex-wrap justify-center gap-2 empty:hidden">
          {window?.domain && <Button onClick={onShowAllData} size="sm" variant="outline">Show all data</Button>}
          {onResetZoom && (
            <Button onClick={onResetZoom} size="sm" variant="outline">
              <ZoomOut />Reset zoom
            </Button>
          )}
        </div>
      </div>
    )
  }

  return (
    <>
      {chart.totalSeries > chart.series.length && (
        <Alert>
          <AlertTitle>Showing limited results</AlertTitle>
          <AlertDescription>
            The queries returned {chart.totalSeries.toLocaleString()} series; only the first {chart.series.length} are graphed.
          </AlertDescription>
        </Alert>
      )}
      <SeriesChart
        displayMode={displayMode}
        domain={window?.domain ?? null}
        hidden={hidden}
        legend={legend}
        onChangeLegend={onChangeLegend}
        onHiddenChange={onHiddenChange}
        onZoom={onZoom}
        overlay={overlay}
        series={chart.series}
      />
    </>
  )
}

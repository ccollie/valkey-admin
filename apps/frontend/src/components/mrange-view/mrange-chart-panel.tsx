import { ZoomOut } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Button } from "../ui/button"
import { Typography } from "../ui/typography"
import { SeriesChart } from "../timeseries-chart/series-chart"
import { formatSampleTime } from "../key-browser/key-details/timeseries/format"
import type { MrangeChart } from "./mrange-chart-data"
import type { ResolvedRange } from "@common/src/timeseries-mrange"
import type { GraphLegendSettings } from "../timeseries-chart/legend-settings"
import type { TimeWindow } from "../timeseries-chart/zoom"

interface MrangeChartPanelProps {
  chart: MrangeChart
  // Whether any query has run, so an empty chart can say why it is empty.
  hasRuns: boolean
  window: ResolvedRange | null
  legend: GraphLegendSettings
  onChangeLegend: (changes: Partial<GraphLegendSettings>) => void
  hidden: ReadonlySet<string>
  onHiddenChange: (hidden: Set<string>) => void
  onShowAllData: () => void
  // A finished zoom or pan on the chart.
  onZoom: (window: TimeWindow) => void
  // Set while the range came from a zoom, so the empty state that replaces the chart offers a way back.
  onResetZoom?: () => void
}

export function MrangeChartPanel({
  chart,
  hasRuns,
  window,
  legend,
  onChangeLegend,
  hidden,
  onHiddenChange,
  onShowAllData,
  onZoom,
  onResetZoom,
}: MrangeChartPanelProps) {
  if (!hasRuns) {
    return <Typography className="py-8 text-center text-muted-foreground" variant="bodySm">Run a query to draw its series here.</Typography>
  }

  if (!chart.series.some((s) => s.points.length > 0)) {
    const between = window?.domain ? ` between ${formatSampleTime(window.domain[0])} and ${formatSampleTime(window.domain[1])}` : ""
    return (
      <div className="flex flex-col items-center gap-2 py-8 text-center">
        <Typography className="text-muted-foreground" variant="bodySm">
          {chart.series.length === 0 ? "No series matched" : `No samples${between}`}.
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
        domain={window?.domain ?? null}
        hidden={hidden}
        legend={legend}
        onChangeLegend={onChangeLegend}
        onHiddenChange={onHiddenChange}
        onZoom={onZoom}
        series={chart.series}
      />
    </>
  )
}

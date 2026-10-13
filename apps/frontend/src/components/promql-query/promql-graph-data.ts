import { formatSeries, parsePromqlValue, type PromqlMatrixSeries } from "@common/src/timeseries-promql"
import { seriesColor, seriesStats, type ChartPoint, type GraphSeries } from "../timeseries-chart/chart-data"

// Beyond this many lines the chart is unreadable and slow; the rest are left out with a notice.
export const MAX_GRAPH_SERIES = 100

export interface GraphData {
  series: GraphSeries[]
  // Series in the result, drawn or not.
  totalSeries: number
}

// A range query's evaluation steps.
export interface StepGrid {
  start: number
  end: number
  step: number
}

// A series' samples with a gap at every step it has no sample for, so its line breaks there.
function onGrid(points: ChartPoint[], grid: StepGrid | undefined): ChartPoint[] {
  if (!grid || grid.step <= 0) return points
  const byTime = new Map(points.map((p) => [p.t, p]))
  const filled: ChartPoint[] = []
  for (let t = grid.start; t <= grid.end; t += grid.step) {
    filled.push(byTime.get(t) ?? { t, v: null })
    byTime.delete(t)
  }
  // Samples off the grid, if any, are kept.
  return byTime.size === 0 ? filled : [...filled, ...byTime.values()].sort((a, b) => a.t - b.t)
}

// A range query's matrix as chart series, all in one legend group named after the expression.
export function buildGraphData(
  matrix: PromqlMatrixSeries[],
  expr: string,
  maxSeries: number = MAX_GRAPH_SERIES,
  grid?: StepGrid,
): GraphData {
  const series = matrix.slice(0, maxSeries).map(({ metric, values }, idx) => {
    const parsed = values.map(([t, raw]) => [t, parsePromqlValue(raw)] as const)
    return {
      key: `s${idx}`,
      name: formatSeries(metric),
      labels: metric,
      color: seriesColor(idx),
      stats: seriesStats(parsed.map(([, v]) => v)),
      // NaN and ±Inf cannot be plotted; they break the line like a missing sample.
      points: onGrid(parsed.map(([t, v]) => ({ t, v: Number.isFinite(v) ? v : null })), grid),
      group: expr,
    }
  })
  return { series, totalSeries: matrix.length }
}

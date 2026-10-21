import { formatSeries, parsePromqlValue, type PromqlMatrixSeries } from "@common/src/timeseries-promql"
import { createColorAssigner, seriesStats, type ChartPoint, type ColorFor, type GraphSeries } from "../timeseries-chart/chart-data"

// Beyond this many lines the rest are left out with a notice; the cap keeps the canvas chart responsive.
export const MAX_GRAPH_SERIES = 1000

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
// A series is keyed by its label set (up{job="x"}, with #2, #3 added to repeats of it), not its
// position, so hidden state and colors follow the series when a new result drops or reorders others.
// Pass one colorFor across results to keep each series' color.
export function buildGraphData(
  matrix: PromqlMatrixSeries[],
  expr: string,
  maxSeries: number = MAX_GRAPH_SERIES,
  grid?: StepGrid,
  colorFor: ColorFor = createColorAssigner(),
): GraphData {
  const seen = new Map<string, number>()
  const series = matrix.slice(0, maxSeries).map(({ metric, values }) => {
    const parsed = values.map(([t, raw]) => [t, parsePromqlValue(raw)] as const)
    const name = formatSeries(metric)
    const count = (seen.get(name) ?? 0) + 1
    seen.set(name, count)
    const key = count === 1 ? name : `${name}#${count}`
    return {
      key,
      name,
      labels: metric,
      color: colorFor(key),
      stats: seriesStats(parsed.map(([, v]) => v)),
      // NaN and ±Inf cannot be plotted; they break the line like a missing sample.
      points: onGrid(parsed.map(([t, v]) => ({ t, v: Number.isFinite(v) ? v : null })), grid),
      group: expr,
    }
  })
  return { series, totalSeries: matrix.length }
}

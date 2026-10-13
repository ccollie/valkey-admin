import { formatSeries, parsePromqlValue, type PromqlMatrixSeries } from "@common/src/timeseries-promql"
import { seriesColor, seriesStats, type GraphSeries } from "../timeseries-chart/chart-data"

// Beyond this many lines the chart is unreadable and slow; the rest are left out with a notice.
export const MAX_GRAPH_SERIES = 100

export interface GraphData {
  series: GraphSeries[]
  // Series in the result, drawn or not.
  totalSeries: number
}

// A range query's matrix as chart series, all in one legend group named after the expression.
export function buildGraphData(matrix: PromqlMatrixSeries[], expr: string, maxSeries: number = MAX_GRAPH_SERIES): GraphData {
  const series = matrix.slice(0, maxSeries).map(({ metric, values }, idx) => {
    const parsed = values.map(([t, raw]) => [t, parsePromqlValue(raw)] as const)
    return {
      key: `s${idx}`,
      name: formatSeries(metric),
      labels: metric,
      color: seriesColor(idx),
      stats: seriesStats(parsed.map(([, v]) => v)),
      // NaN and ±Inf cannot be plotted; they break the line like a missing sample.
      points: parsed.map(([t, v]) => ({ t, v: Number.isFinite(v) ? v : null })),
      group: expr,
    }
  })
  return { series, totalSeries: matrix.length }
}

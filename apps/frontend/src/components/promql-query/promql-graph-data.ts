import { formatSeries, parsePromqlValue, type PromqlLabels, type PromqlMatrixSeries } from "@common/src/timeseries-promql"

// Beyond this many lines the chart is unreadable and slow; the rest are left out with a notice.
export const MAX_GRAPH_SERIES = 100

// Over the series' finite values; null when it has none.
export interface SeriesStats {
  min: number | null
  median: number | null
  max: number | null
  // max - min.
  range: number | null
  // The latest value.
  last: number | null
}

export interface GraphSeries {
  // The row field holding this series' values.
  key: string
  name: string
  labels: PromqlLabels
  color: string
  stats: SeriesStats
}

// One row per timestamp; series without a sample there leave their field unset, drawn as a gap.
export type GraphRow = { t: number } & Record<string, number | null>

export interface GraphData {
  series: GraphSeries[]
  rows: GraphRow[]
  // Series in the result, drawn or not.
  totalSeries: number
}

// The theme's seven chart colors first, then hues spread by the golden angle.
export const seriesColor = (idx: number): string =>
  idx < 7 ? `var(--chart-${idx + 1})` : `hsl(${Math.round((idx * 137.508) % 360)} 65% 55%)`

export function seriesStats(values: number[]): SeriesStats {
  const finite = values.filter(Number.isFinite)
  if (finite.length === 0) return { min: null, median: null, max: null, range: null, last: null }
  const last = finite[finite.length - 1]
  const sorted = finite.sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  const min = sorted[0]
  const max = sorted[sorted.length - 1]
  return { min, median, max, range: max - min, last }
}

export function buildGraphData(matrix: PromqlMatrixSeries[], maxSeries: number = MAX_GRAPH_SERIES): GraphData {
  const shown = matrix.slice(0, maxSeries)
  const byTime = new Map<number, GraphRow>()

  const series = shown.map(({ metric, values }, idx) => {
    const key = `s${idx}`
    const parsed: number[] = []
    for (const [t, raw] of values) {
      const value = parsePromqlValue(raw)
      parsed.push(value)
      let row = byTime.get(t)
      if (!row) {
        row = { t } as GraphRow
        byTime.set(t, row)
      }
      // NaN and ±Inf cannot be plotted; they break the line like a missing sample.
      row[key] = Number.isFinite(value) ? value : null
    }
    return { key, name: formatSeries(metric), labels: metric, color: seriesColor(idx), stats: seriesStats(parsed) }
  })

  return {
    series,
    rows: [...byTime.values()].sort((a, b) => a.t - b.t),
    totalSeries: matrix.length,
  }
}

// Series as the shared chart draws them, for the PromQL page and the MRANGE view alike.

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

// A sample; null where the value is missing, NaN or infinite, which breaks the line.
export interface ChartPoint {
  t: number
  v: number | null
}

export interface GraphSeries {
  // Unique across the chart; also the field name in stacked rows.
  key: string
  // Shown in the tooltip.
  name: string
  labels: Record<string, string>
  color: string
  stats: SeriesStats
  // Sorted by time.
  points: ChartPoint[]
  // The legend group the series belongs to when not grouping by a label: the query.
  group: string
  // Replaces the label listing in the legend, e.g. a name from the query's own template.
  legendName?: string
}

// One row per timestamp; series without a sample there leave their field unset.
export type GraphRow = { t: number } & Record<string, number | null>

// The theme's seven chart colors first, then hues spread by the golden angle.
export const seriesColor = (idx: number): string =>
  idx < 7 ? `var(--chart-${idx + 1})` : `hsl(${Math.round((idx * 137.508) % 360)} 65% 55%)`

// A series' color by its key.
export type ColorFor = (key: string) => string

// The nth distinct key asked about gets seriesColor(n), and a known key keeps its color, so a
// series stays the same color when others come and go between results (a zoom, a new range).
export function createColorAssigner(): ColorFor {
  const assigned = new Map<string, string>()
  return (key) => {
    let color = assigned.get(key)
    if (color === undefined) {
      color = seriesColor(assigned.size)
      assigned.set(key, color)
    }
    return color
  }
}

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

// Every series' values in one row per timestamp, for stacking, which needs them aligned.
export function buildChartRows(series: GraphSeries[]): GraphRow[] {
  const byTime = new Map<number, GraphRow>()
  for (const s of series) {
    for (const { t, v } of s.points) {
      let row = byTime.get(t)
      if (!row) {
        row = { t } as GraphRow
        byTime.set(t, row)
      }
      row[s.key] = v
    }
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t)
}

// Every timestamp any series has a sample at, as rows without values. The chart's hover snaps to
// these, while each line draws from its own points, so series sampled at different times (such
// as queries with different buckets) each stay one unbroken line.
export const chartTimes = (series: GraphSeries[]): { t: number }[] =>
  [...new Set(series.flatMap((s) => s.points.map((p) => p.t)))].sort((a, b) => a - b).map((t) => ({ t }))

// The time spanned by the series' samples; null without any.
export function seriesExtent(series: GraphSeries[]): [number, number] | null {
  let min = Infinity
  let max = -Infinity
  for (const s of series) {
    if (s.points.length === 0) continue
    min = Math.min(min, s.points[0].t)
    max = Math.max(max, s.points[s.points.length - 1].t)
  }
  return min <= max ? [min, max] : null
}

// The median spacing between samples; 0 with fewer than two.
export function typicalStep(points: ChartPoint[]): number {
  if (points.length < 2) return 0
  const gaps = points.slice(1).map((p, i) => p.t - points[i].t).sort((a, b) => a - b)
  return gaps[Math.floor(gaps.length / 2)]
}

// The sample closest to t, if no farther than maxDistance.
export function nearestPoint(points: ChartPoint[], t: number, maxDistance: number): ChartPoint | null {
  let lo = 0
  let hi = points.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (points[mid].t < t) lo = mid + 1
    else hi = mid
  }
  const candidates = [points[lo - 1], points[lo]].filter((p): p is ChartPoint => p !== undefined)
  let best: ChartPoint | null = null
  for (const p of candidates) {
    if (Math.abs(p.t - t) <= maxDistance && (best === null || Math.abs(p.t - t) < Math.abs(best.t - t))) best = p
  }
  return best
}

export interface SeriesPoint {
  series: GraphSeries
  point: { t: number; v: number }
}

// Each series' sample nearest t, within half its usual spacing, leaving out gaps: the values the
// tooltip lists and the hover dots mark. Half a step keeps a series out where it has no sample.
export function pointsAt(series: GraphSeries[], t: number, steps: ReadonlyMap<string, number>): SeriesPoint[] {
  const found: SeriesPoint[] = []
  for (const s of series) {
    const point = nearestPoint(s.points, t, (steps.get(s.key) ?? 0) / 2)
    if (point && point.v !== null) found.push({ series: s, point: { t: point.t, v: point.v } })
  }
  return found
}

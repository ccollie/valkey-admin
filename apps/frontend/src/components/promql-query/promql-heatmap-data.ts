// Adapted from the VictoriaMetrics UI (Apache-2.0), https://github.com/VictoriaMetrics/VictoriaMetrics:
//   app/vmui/packages/vmui/src/utils/metric.ts (isHistogramData) and
//   app/vmui/packages/vmui/src/utils/uplot/heatmap.ts (convertPrometheusToVictoriaMetrics, normalizeData).
// Changed: a result may hold several histograms, one per label set without `le`, where vmui takes
// only one; only classic `le` buckets are read, since valkey-timeseries has no `vmrange` histograms;
// each bucket keeps its count, and the chart works out its share of the step, which vmui rounds to
// whole percents up front; a missing sample leaves its cell empty rather than counting as 0; and
// only empty buckets at either end are dropped, so the rows stay contiguous.
import { formatSeries, parsePromqlValue, type PromqlLabels, type PromqlMatrixSeries } from "@common/src/timeseries-promql"
import type { StepGrid } from "./promql-graph-data"
import type { HeatmapCells } from "../timeseries-chart/heatmap-cells"
import type { GraphDisplayMode } from "../timeseries-chart/legend-settings"
import type { PromqlGraphDisplayMode } from "@/state/valkey-features/promql/promqlSlice"

const LE = "le"

// A histogram's bucket series: everything in a result that shares its labels other than `le`.
export interface HistogramGroup {
  key: string
  // The labels without `le`, written out as a series.
  name: string
  labels: PromqlLabels
  // Ascending by bound, each with its parsed `le`.
  series: { le: number; values: PromqlMatrixSeries["values"] }[]
}

export interface Heatmap extends HeatmapCells {
  key: string
  name: string
  labels: PromqlLabels
  // No bucket has an observation at any step.
  empty: boolean
  // The series still have a `_bucket` name, which rate(), increase() and sum() would have dropped:
  // the counts are totals since the counters started, not observations per step.
  rawCounters: boolean
}

// The histograms a range result is made of, or null when it is anything else: a series without a
// numeric `le`, a histogram with fewer than two buckets, or two buckets with the same bound.
export function groupHistograms(matrix: PromqlMatrixSeries[]): HistogramGroup[] | null {
  if (matrix.length === 0) return null
  const groups = new Map<string, HistogramGroup>()
  for (const { metric, values } of matrix) {
    if (!(LE in metric)) return null
    const le = parsePromqlValue(metric[LE])
    if (Number.isNaN(le)) return null
    const labels = { ...metric }
    delete labels[LE]
    const key = formatSeries(labels)
    let group = groups.get(key)
    if (!group) {
      group = { key, name: key, labels, series: [] }
      groups.set(key, group)
    }
    group.series.push({ le, values })
  }
  for (const group of groups.values()) {
    group.series.sort((a, b) => a.le - b.le)
    if (group.series.length < 2) return null
    if (group.series.some((s, i) => i > 0 && s.le === group.series[i - 1].le)) return null
  }
  return [...groups.values()]
}

// The step's times; without a grid, every time a sample has.
function columnTimes(group: HistogramGroup, grid: StepGrid | undefined): number[] {
  if (grid && grid.step > 0) {
    const times: number[] = []
    for (let t = grid.start; t <= grid.end; t += grid.step) times.push(t)
    return times
  }
  const seen = new Set<number>()
  for (const s of group.series) for (const [t] of s.values) seen.add(t)
  return [...seen].sort((a, b) => a - b)
}

// The most common gap between neighbouring times; 0 for fewer than two.
function typicalGap(times: number[]): number {
  const counts = new Map<number, number>()
  for (let i = 1; i < times.length; i++) {
    const gap = times[i] - times[i - 1]
    counts.set(gap, (counts.get(gap) ?? 0) + 1)
  }
  let best = 0
  let bestCount = 0
  for (const [gap, count] of counts) {
    if (count > bestCount) [best, bestCount] = [gap, count]
  }
  return best
}

const hasObservations = (row: (number | null)[]) => row.some((c) => c !== null && c > 0)

function buildHeatmap(group: HistogramGroup, grid: StepGrid | undefined): Heatmap {
  const times = columnTimes(group, grid)
  const column = new Map(times.map((t, i) => [t, i]))
  // Each bucket's cumulative count at each column; null where it has no finite sample.
  const cumulative = group.series.map(({ values }) => {
    const row = new Array<number | null>(times.length).fill(null)
    for (const [t, raw] of values) {
      const col = column.get(t)
      const v = parsePromqlValue(raw)
      if (col !== undefined && Number.isFinite(v)) row[col] = v
    }
    return row
  })
  // A bucket's own count is its cumulative count less the one below it; noise that puts it below
  // that bucket counts as none.
  let counts = cumulative.map((row, b) =>
    row.map((v, col) => {
      if (v === null) return null
      const below = b === 0 ? 0 : cumulative[b - 1][col]
      return below === null ? null : Math.max(0, v - below)
    }),
  )
  // A classic histogram's lowest bucket starts at 0 when its bound is above 0.
  const firstLe = group.series[0].le
  let buckets = group.series.map(({ le }, b) => ({
    lower: b === 0 ? (firstLe > 0 ? 0 : -Infinity) : group.series[b - 1].le,
    upper: le,
  }))

  const empty = !counts.some(hasObservations)
  if (!empty) {
    let first = 0
    while (!hasObservations(counts[first])) first++
    let last = counts.length - 1
    while (!hasObservations(counts[last])) last--
    counts = counts.slice(first, last + 1)
    buckets = buckets.slice(first, last + 1)
  }

  const totals = times.map((_, col) => {
    let total: number | null = null
    for (const row of counts) if (row[col] !== null) total = (total ?? 0) + (row[col] as number)
    return total
  })

  return {
    key: group.key,
    name: group.name,
    labels: group.labels,
    times,
    step: grid && grid.step > 0 ? grid.step : typicalGap(times),
    buckets,
    counts,
    totals,
    empty,
    rawCounters: group.labels.__name__?.endsWith("_bucket") === true,
  }
}

// One heatmap per histogram, on the query's steps.
export const buildHeatmaps = (groups: HistogramGroup[], grid?: StepGrid): Heatmap[] => groups.map((g) => buildHeatmap(g, grid))

// What a graph draws: a histogram as a heatmap unless lines or a stack were picked, and anything
// else as lines when a heatmap was.
export function graphModeFor(mode: PromqlGraphDisplayMode, histogram: boolean): GraphDisplayMode | "heatmap" {
  if (mode === "auto" || mode === "heatmap") return histogram ? "heatmap" : "lines"
  return mode
}

import { aggregatorToken, type MrangeCommand } from "@common/src/timeseries-mrange"
import { createColorAssigner, seriesStats, type ColorFor, type GraphSeries } from "../timeseries-chart/chart-data"
import { applyLegendFormat } from "../timeseries-chart/legend-data"
import type { MrangeQuery, MrangeRun } from "@/state/valkey-features/mrange/mrangeSlice"
import { filterTextArgs } from "@/lib/ts-filter"

// Beyond this many lines the rest are held back with a notice; the cap keeps the canvas chart responsive.
// It is twice MRANGE.MAX_SERIES_PER_QUERY, so two full queries fit and one cannot hide every later one.
export const MAX_CHART_SERIES = 1000

// A query's command: its filter split into one FILTER argument per line.
export const toMrangeCommand = (query: MrangeQuery): MrangeCommand => ({
  filters: filterTextArgs(query.filter, true),
  aggregation: query.aggregation,
  empty: query.empty,
  groupBy: query.groupBy,
  advanced: query.advanced,
})

// "avg 1m · by host", or "raw" without aggregation or grouping.
export function describeQuery(query: MrangeQuery): string {
  const parts: string[] = []
  const { aggregation, groupBy } = query
  parts.push(aggregation ? `${aggregatorToken(aggregation.aggregator, aggregation.condition)} ${aggregation.bucket.trim()}` : "raw")
  if (groupBy) parts.push(`by ${groupBy.label.trim()} (${aggregatorToken(groupBy.reducer, groupBy.condition)})`)
  return parts.join(" · ")
}

// "12 series", or "100 of 340 series" when the server sent only some.
export const countSeries = (run: Pick<MrangeRun, "series" | "totalSeries">): string =>
  run.series.length === run.totalSeries
    ? `${run.totalSeries.toLocaleString()} series`
    : `${run.series.length.toLocaleString()} of ${run.totalSeries.toLocaleString()} series`

export interface MrangeChart {
  series: GraphSeries[]
  // Series the queries returned to the page, drawn or not.
  totalSeries: number
}

// Every enabled query's latest series on one chart, in row order. Series are keyed by query and
// series name ("A:cpu:1"), so a hidden series stays hidden across runs whatever order the reply
// lists it in; they are grouped by query in the legend, and named by the query's template if any.
// Pass one colorFor across runs to keep each series' color when others come and go.
export function buildMrangeChart(
  queries: MrangeQuery[],
  runs: Record<string, MrangeRun>,
  maxSeries = MAX_CHART_SERIES,
  colorFor: ColorFor = createColorAssigner(),
): MrangeChart {
  const all: GraphSeries[] = []
  for (const query of queries) {
    const run = runs[query.id]
    if (!query.enabled || !run || run.series.length === 0) continue
    const group = `${query.ref} · ${describeQuery(query)} · ${countSeries(run)}`
    for (const s of run.series) {
      const templated = query.legend ? applyLegendFormat(s.labels, query.legend) : ""
      const key = `${query.ref}:${s.name}`
      all.push({
        key,
        name: templated || `${query.ref}: ${s.name}`,
        labels: s.labels,
        color: colorFor(key),
        stats: seriesStats(s.samples.map(([, v]) => v ?? NaN)),
        points: s.samples.map(([t, v]) => ({ t, v })),
        group,
        legendName: templated || undefined,
      })
    }
  }
  return { series: all.slice(0, maxSeries), totalSeries: all.length }
}

import { createColorAssigner, seriesStats, type ColorFor, type GraphSeries } from "../timeseries-chart/chart-data"
import { describeAggregation } from "../timeseries-query/describe"
import type { RangeQuery, RangeRun } from "@/state/valkey-features/range/rangeSlice"

// "avg 1m", or "raw" without aggregation.
export const describeRangeQuery = (query: RangeQuery): string => describeAggregation(query.aggregation)

// "1,440 samples".
export const countSamples = (run: Pick<RangeRun, "samples">): string =>
  `${run.samples.length.toLocaleString()} ${run.samples.length === 1 ? "sample" : "samples"}`

export interface RangeChart {
  series: GraphSeries[]
  totalSeries: number
}

// One line per enabled query that has samples to show, in row order. A key with no samples in
// the window still gets a line with no points, so the chart can say there were no samples. A
// pending re-run keeps the previous run's line until the new samples arrive.
//
// TS.RANGE returns no labels; each series carries its key as a `key` label so the shared legend's
// table view, label format, and grouping have something to show. Series are keyed by query and
// key, so a hidden line stays hidden across runs. Pass one colorFor across runs to keep colours.
export function buildRangeChart(
  queries: RangeQuery[],
  runs: Record<string, RangeRun>,
  colorFor: ColorFor = createColorAssigner(),
): RangeChart {
  const series: GraphSeries[] = []
  for (const query of queries) {
    const run = runs[query.id]
    if (!query.enabled || !run) continue
    const shown = run.status === "fulfilled" || (run.status === "pending" && run.samples.length > 0)
    if (!shown) continue
    const key = `${query.ref}:${query.key}`
    const name = query.legend.trim() || `${query.ref}: ${query.key}`
    series.push({
      key,
      name,
      labels: { key: query.key },
      color: colorFor(key),
      stats: seriesStats(run.samples.map(([, v]) => v ?? NaN)),
      points: run.samples.map(([t, v]) => ({ t, v })),
      group: `${query.ref} · ${describeRangeQuery(query)} · ${countSamples(run)}`,
      legendName: name,
    })
  }
  return { series, totalSeries: series.length }
}

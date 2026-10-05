import type { PromqlLabels } from "@common/src/timeseries-promql"
import type { GraphSeries, SeriesStats } from "./promql-graph-data"

export const STATS_ORDER: (keyof SeriesStats)[] = ["min", "median", "max", "range", "last"]

// A group with more series than this starts collapsed.
export const LEGEND_COLLAPSE_SERIES_LIMIT = 50

export interface LegendGroup {
  // The label matcher shared by the group, or the expression when grouping by query.
  title: string
  series: GraphSeries[]
}

// Fills "{{label}}" placeholders with the series' label values; missing labels become empty.
export const applyLegendFormat = (labels: PromqlLabels, format: string): string =>
  format.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, name: string) => labels[name] ?? "")

// Labels whose value is the same on every series; none when there is only one series.
export function commonLabels(series: GraphSeries[]): string[] {
  if (series.length < 2) return []
  const [first, ...rest] = series
  return Object.keys(first.labels).filter((name) => rest.every((s) => s.labels[name] === first.labels[name]))
}

// Every label name across the series, for choosing what to group by.
export const labelNames = (series: GraphSeries[]): string[] =>
  [...new Set(series.flatMap((s) => Object.keys(s.labels)))].sort()

// Series in groups, each ordered by median with the largest first; series without values go last.
export function groupLegendSeries(series: GraphSeries[], groupBy: string, expr: string): LegendGroup[] {
  const groups = new Map<string, GraphSeries[]>()
  for (const s of series) {
    const title = groupBy ? `${groupBy}="${s.labels[groupBy] ?? ""}"` : expr
    const members = groups.get(title)
    if (members) members.push(s)
    else groups.set(title, [s])
  }
  const byMedian = (a: GraphSeries, b: GraphSeries) =>
    (b.stats.median ?? -Infinity) - (a.stats.median ?? -Infinity)
  return [...groups].map(([title, members]) => ({ title, series: members.sort(byMedian) }))
}

// A click on a hidden series, or on any series while none are hidden, shows only that series;
// a click on a shown series while others are hidden shows them all again.
// With Ctrl or Cmd held, a click hides or shows just that series.
export function nextHiddenSeries(hidden: ReadonlySet<string>, key: string, allKeys: string[], toggleOnly: boolean): Set<string> {
  if (toggleOnly) {
    const next = new Set(hidden)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  }
  if (hidden.size > 0 && !hidden.has(key)) return new Set()
  return new Set(allKeys.filter((k) => k !== key))
}

// Shows a value with about three significant digits within the series' own range, so values that
// differ only past the noise stay apart without printing every digit.
export function formatStat(value: number | null, { min, max }: Pick<SeriesStats, "min" | "max">): string {
  if (value === null) return ""
  const range = Math.abs((max ?? 0) - (min ?? 0))
  if (!range) return Math.abs(value) >= 1000 ? value.toLocaleString("en-US") : String(value)
  const magnitude = Math.max(Math.abs(min ?? 0), Math.abs(max ?? 0))
  const digits = 3 + Math.floor(1 + Math.log10(magnitude) - Math.log10(range))
  return value.toLocaleString("en-US", {
    minimumSignificantDigits: 1,
    maximumSignificantDigits: Math.min(Math.max(digits, 1), 21),
  })
}

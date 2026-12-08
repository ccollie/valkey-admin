import { toReplyEntries } from "./timeseries"

// Cardinality statistics come from TS.LABELSTATS (valkey-timeseries). The command reports
// the top N metric names, label names, and label=value pairs by number of series, optionally
// narrowed by a series selector (FILTER) and focused on one label's values (LABEL).

export const CARDINALITY = {
  DEFAULT_TOP_N: 10,
  // TS.LABELSTATS rejects LIMIT 0, and an unbounded limit would scan every posting list.
  MAX_TOP_N: 1000,
} as const

export interface CardinalityQuery {
  // Series selector, e.g. `{__name__="http_requests_total"}`; empty means every series.
  match: string
  // Label whose values are broken down by series count; empty means none.
  focusLabel: string
  topN: number
  // Only the three totals (TS.LABELSTATS TOTALS), without the ranked lists; `focusLabel` and `topN`
  // are then ignored. In a cluster each shard sends a fixed-size sketch of its label=value pairs
  // instead of every pair, so the pair total is an estimate.
  totals?: boolean
}

export const DEFAULT_CARDINALITY_QUERY: CardinalityQuery = {
  match: "",
  focusLabel: "",
  topN: CARDINALITY.DEFAULT_TOP_N,
}

export interface CardinalityStat {
  name: string
  // Number of series carrying this metric name, label, or label=value pair.
  count: number
}

export interface CardinalityStats {
  totalSeries: number
  totalLabels: number
  totalLabelValuePairs: number
  seriesCountByMetricName: CardinalityStat[]
  seriesCountByLabelName: CardinalityStat[]
  seriesCountByLabelValuePair: CardinalityStat[]
  // Present only when the query names a focus label.
  seriesCountByFocusLabelValue?: CardinalityStat[]
  // TOTALS only: true when totalLabelValuePairs is a cluster estimate (typical error about 1%, never
  // below the largest shard's count or above the sum of the shards'), false when it is exact.
  approximate?: boolean
  // TOTALS only: the caller lacks read access to every key, so the module sent totalSeries alone;
  // totalLabels and totalLabelValuePairs then read 0 and mean nothing.
  labelTotalsWithheld?: boolean
}

export type CardinalitySection =
  | "seriesCountByMetricName"
  | "seriesCountByLabelName"
  | "seriesCountByLabelValuePair"
  | "seriesCountByFocusLabelValue"

export const clampCardinalityTopN = (topN: number): number =>
  Number.isFinite(topN)
    ? Math.min(Math.max(Math.trunc(topN), 1), CARDINALITY.MAX_TOP_N)
    : CARDINALITY.DEFAULT_TOP_N

// FILTER consumes the rest of the arguments, so it has to come last. TOTALS refuses LABEL and LIMIT.
export function buildLabelStatsArgs(query: CardinalityQuery): string[] {
  const args = ["TS.LABELSTATS"]
  if (query.totals) {
    args.push("TOTALS")
  } else {
    if (query.focusLabel) args.push("LABEL", query.focusLabel)
    args.push("LIMIT", String(clampCardinalityTopN(query.topN)))
  }
  if (query.match) args.push("FILTER", query.match)
  return args
}

const toCount = (x: unknown): number => {
  const n = Number(x)
  return Number.isFinite(n) ? n : 0
}

const isNested = (x: unknown) => Array.isArray(x) || x instanceof Map

// RESP3 lists each entry as its own single-entry map (`[[{ key, value }], ...]` from Glide);
// RESP2 sends a flat [name, count, ...] array.
const statEntries = (reply: unknown) =>
  Array.isArray(reply) && reply.length > 0 && reply.every(isNested)
    ? reply.flatMap(toReplyEntries)
    : toReplyEntries(reply)

// The module returns the top N entries in index order, not sorted by count.
const parseStatList = (reply: unknown): CardinalityStat[] =>
  statEntries(reply)
    .map(([name, count]) => ({ name, count: toCount(count) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, undefined, { numeric: true }))

export function parseLabelStats(reply: unknown): CardinalityStats {
  const fields = new Map(toReplyEntries(reply))
  const stats: CardinalityStats = {
    totalSeries: toCount(fields.get("totalSeries")),
    totalLabels: toCount(fields.get("totalLabels")),
    totalLabelValuePairs: toCount(fields.get("totalLabelValuePairs")),
    seriesCountByMetricName: parseStatList(fields.get("seriesCountByMetricName")),
    // Despite its name, `labelValueCountByLabelName` counts the series carrying each label
    // (`__name__` always equals totalSeries), so it is exposed under its real meaning.
    seriesCountByLabelName: parseStatList(fields.get("labelValueCountByLabelName")),
    seriesCountByLabelValuePair: parseStatList(fields.get("seriesCountByLabelValuePair")),
  }
  if (fields.has("seriesCountByFocusLabelValue")) {
    stats.seriesCountByFocusLabelValue = parseStatList(fields.get("seriesCountByFocusLabelValue"))
  }
  // Only a TOTALS reply carries `approximate`: a boolean in RESP3, 1 or 0 in RESP2.
  if (fields.has("approximate")) {
    const approximate = fields.get("approximate")
    stats.approximate = approximate === true || Number(approximate) === 1
    stats.labelTotalsWithheld = !fields.has("totalLabelValuePairs")
  }
  return stats
}

const isMetricSelector = (match: string) => /__name__="[^"]+"/.test(match)

// Which tables are useful for the current query, mirroring the drill-down flow:
// everything → a metric's labels → a label's values.
export function cardinalitySections({ match, focusLabel }: CardinalityQuery): CardinalitySection[] {
  if (focusLabel) return ["seriesCountByMetricName", "seriesCountByFocusLabelValue"]
  if (isMetricSelector(match)) return ["seriesCountByLabelName", "seriesCountByLabelValuePair"]
  if (match) return ["seriesCountByMetricName", "seriesCountByLabelName"]
  return ["seriesCountByMetricName", "seriesCountByLabelName", "seriesCountByLabelValuePair"]
}

const exactMatcher = (label: string, value: string) => `${label}=${JSON.stringify(value)}`
// TS.LABELSTATS needs at least one positive matcher, so "has this label" is a non-empty
// regex rather than `label!=""`.
const nonEmptyMatcher = (label: string) => `${label}=~".+"`

// Adds a matcher to a selector: "" → {m}, {a="b"} → {a="b", m}, metric → metric{m}.
export function addMatcher(match: string, matcher: string): string {
  const selector = match.trim()
  if (!selector) return `{${matcher}}`
  if (!selector.endsWith("}")) return `${selector}{${matcher}}`
  const head = selector.slice(0, -1).trimEnd()
  return head.endsWith("{") ? `${head}${matcher}}` : `${head}, ${matcher}}`
}

const splitPair = (pair: string): [string, string] => {
  const at = pair.indexOf("=")
  return at < 0 ? [pair, ""] : [pair.slice(0, at), pair.slice(at + 1)]
}

// Clicking a row narrows the current query to it.
export function drillDownCardinality(
  section: CardinalitySection,
  name: string,
  query: CardinalityQuery,
): CardinalityQuery {
  switch (section) {
    case "seriesCountByMetricName":
      return { ...query, match: addMatcher(query.match, exactMatcher("__name__", name)), focusLabel: "" }
    case "seriesCountByLabelName":
      return { ...query, match: addMatcher(query.match, nonEmptyMatcher(name)), focusLabel: name }
    case "seriesCountByLabelValuePair": {
      const [label, value] = splitPair(name)
      return { ...query, match: addMatcher(query.match, exactMatcher(label, value)), focusLabel: "" }
    }
    case "seriesCountByFocusLabelValue": {
      const anyValue = nonEmptyMatcher(query.focusLabel)
      const exact = exactMatcher(query.focusLabel, name)
      const match = query.match.includes(anyValue)
        ? query.match.replace(anyValue, exact)
        : addMatcher(query.match, exact)
      return { ...query, match, focusLabel: "" }
    }
  }
}

// Label=value pairs already pinned by the selector would only repeat the total.
export const isPairInSelector = (pair: string, match: string): boolean => {
  const [label, value] = splitPair(pair)
  return match.includes(exactMatcher(label, value))
}

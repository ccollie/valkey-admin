// TimeSeries keys come from the RedisTimeSeries-compatible module (valkey-timeseries).
// Both report TYPE as "TSDB-TYPE". Replies differ between RESP2 (flat arrays / pairs) and
// RESP3 (maps), and Glide may surface maps as `{ key, value }[]` records, so everything here
// normalizes those shapes into one domain shape before the UI sees it.

export const TIMESERIES = {
  TYPE: "TSDB-TYPE",
  // Samples fetched with the key info (newest first via TS.REVRANGE), kept small because
  // the key scan enriches every key it returns.
  RECENT_SAMPLE_LIMIT: 500,
  // Upper bound for an explicit TS.RANGE query from the chart controls.
  RANGE_SAMPLE_LIMIT: 5000,
  AGGREGATORS: [
    "avg", "sum", "min", "max", "range", "count", "first", "last",
    "std.p", "std.s", "var.p", "var.s",
  ],
  DUPLICATE_POLICIES: ["BLOCK", "FIRST", "LAST", "MIN", "MAX", "SUM"],
} as const

export type TimeSeriesAggregator = typeof TIMESERIES.AGGREGATORS[number]
export type TimeSeriesDuplicatePolicy = typeof TIMESERIES.DUPLICATE_POLICIES[number]

export type TimeSeriesSample = [timestamp: number, value: number]

export interface TimeSeriesRule {
  destKey: string
  bucketDuration: number
  aggregator: string
  alignTimestamp: number
}

export interface TimeSeriesInfo {
  totalSamples: number
  memoryUsage: number
  firstTimestamp: number
  lastTimestamp: number
  retentionTime: number
  chunkCount: number
  chunkSize: number
  chunkType: string | null
  // Sample compression: gorilla, chimp or uncompressed. Null when the module does not report it.
  encoding: string | null
  duplicatePolicy: string | null
  labels: Record<string, string>
  sourceKey: string | null
  rules: TimeSeriesRule[]
}

// What the key browser stores in `elements` for a TSDB-TYPE key.
export interface TimeSeriesElements {
  info: TimeSeriesInfo
  // Most recent samples, ascending by timestamp.
  samples: TimeSeriesSample[]
}

export interface TimeSeriesRangeQuery {
  // Milliseconds since epoch; omitted means the series boundary ("-" / "+").
  from?: number
  to?: number
  aggregation?: {
    type: TimeSeriesAggregator
    bucketDuration: number
  }
}

export interface TimeSeriesAlter {
  retention?: number
  duplicatePolicy?: TimeSeriesDuplicatePolicy
  // Replaces the full label set when present.
  labels?: Record<string, string>
}

// Options for a new series; each one left out takes the module's configured default.
export interface TimeSeriesCreate {
  retention?: number
  duplicatePolicy?: TimeSeriesDuplicatePolicy
  labels?: Record<string, string>
}

export const isTimeSeriesType = (type: string | undefined): boolean =>
  type?.toUpperCase() === TIMESERIES.TYPE

type Entry = [string, unknown]

const isRecordEntry = (x: unknown): x is { key: unknown; value: unknown } =>
  typeof x === "object" && x !== null && !Array.isArray(x) && "key" in x && "value" in x

const isPair = (x: unknown): x is [unknown, unknown] => Array.isArray(x) && x.length === 2

// Map-like reply → entries. Accepts a plain object, a Map, Glide `{ key, value }[]` records,
// an array of [k, v] pairs, or a flat [k1, v1, k2, v2] array.
export function toReplyEntries(reply: unknown): Entry[] {
  if (reply == null) return []
  if (reply instanceof Map) return [...reply.entries()].map(([k, v]) => [String(k), v])
  if (Array.isArray(reply)) {
    if (reply.length === 0) return []
    if (reply.every(isRecordEntry)) return reply.map(({ key, value }) => [String(key), value])
    if (reply.every(isPair)) return reply.map(([k, v]) => [String(k), v])
    const entries: Entry[] = []
    for (let i = 0; i + 1 < reply.length; i += 2) entries.push([String(reply[i]), reply[i + 1]])
    return entries
  }
  if (typeof reply === "object") return Object.entries(reply as Record<string, unknown>)
  return []
}

const toNumber = (x: unknown, fallback = 0): number => {
  const n = Number(x)
  return Number.isFinite(n) ? n : fallback
}

const toNullableString = (x: unknown): string | null =>
  x == null || x === "" ? null : String(x)

function parseLabels(reply: unknown): Record<string, string> {
  return Object.fromEntries(
    toReplyEntries(reply).map(([name, value]) => [name, value == null ? "" : String(value)]),
  )
}

// RESP3: { destKey: [bucket, aggregator, align] }. RESP2: [[destKey, bucket, aggregator, align?], ...]
function parseRules(reply: unknown): TimeSeriesRule[] {
  if (reply == null) return []
  const fromTuple = (destKey: unknown, rest: unknown[]): TimeSeriesRule => ({
    destKey: String(destKey),
    bucketDuration: toNumber(rest[0]),
    aggregator: String(rest[1] ?? "").toLowerCase(),
    alignTimestamp: toNumber(rest[2]),
  })

  if (Array.isArray(reply) && reply.every((r) => Array.isArray(r) && r.length >= 3)) {
    return (reply as unknown[][]).map(([destKey, ...rest]) => fromTuple(destKey, rest))
  }
  return toReplyEntries(reply).map(([destKey, rest]) => fromTuple(destKey, Array.isArray(rest) ? rest : []))
}

export function parseTimeSeriesInfo(reply: unknown): TimeSeriesInfo {
  const fields = new Map(toReplyEntries(reply))
  return {
    totalSamples: toNumber(fields.get("totalSamples")),
    memoryUsage: toNumber(fields.get("memoryUsage")),
    firstTimestamp: toNumber(fields.get("firstTimestamp")),
    lastTimestamp: toNumber(fields.get("lastTimestamp")),
    retentionTime: toNumber(fields.get("retentionTime")),
    chunkCount: toNumber(fields.get("chunkCount")),
    chunkSize: toNumber(fields.get("chunkSize")),
    chunkType: toNullableString(fields.get("chunkType")),
    encoding: toNullableString(fields.get("encoding")),
    duplicatePolicy: toNullableString(fields.get("duplicatePolicy")),
    labels: parseLabels(fields.get("labels")),
    sourceKey: toNullableString(fields.get("sourceKey")),
    rules: parseRules(fields.get("rules")),
  }
}

// TS.RANGE / TS.REVRANGE reply → [timestamp, value][]. RESP2 values arrive as strings.
// Rows with extra columns (multi-aggregator queries) keep only the first value.
export function parseTimeSeriesSamples(reply: unknown): TimeSeriesSample[] {
  if (!Array.isArray(reply)) return []
  return reply
    .filter((row): row is unknown[] => Array.isArray(row) && row.length >= 2)
    .map(([ts, value]) => [toNumber(ts), toNumber(value, NaN)] as TimeSeriesSample)
}

// Builds the from/to/AGGREGATION portion of a TS.RANGE call.
export function buildTimeSeriesRangeArgs(key: string, query: TimeSeriesRangeQuery, count: number): string[] {
  const args = [
    "TS.RANGE",
    key,
    query.from == null ? "-" : String(Math.trunc(query.from)),
    query.to == null ? "+" : String(Math.trunc(query.to)),
    "COUNT",
    String(count),
  ]
  if (query.aggregation) {
    args.push("AGGREGATION", query.aggregation.type, String(Math.trunc(query.aggregation.bucketDuration)))
  }
  return args
}

// Arguments for the options that are present. LABELS goes last: it ends the option list.
function seriesOptionArgs(options: TimeSeriesCreate): string[] {
  const args: string[] = []
  if (options.retention != null) args.push("RETENTION", String(Math.trunc(options.retention)))
  if (options.duplicatePolicy) args.push("DUPLICATE_POLICY", options.duplicatePolicy)
  if (options.labels) {
    args.push("LABELS", ...Object.entries(options.labels).flatMap(([name, value]) => [name, value]))
  }
  return args
}

// TS.ALTER arguments for the fields that are present; returns null when nothing changes.
export function buildTimeSeriesAlterArgs(key: string, alter: TimeSeriesAlter): string[] | null {
  const options = seriesOptionArgs(alter)
  return options.length > 0 ? ["TS.ALTER", key, ...options] : null
}

export const buildTimeSeriesCreateArgs = (key: string, options: TimeSeriesCreate): string[] =>
  ["TS.CREATE", key, ...seriesOptionArgs(options)]

// One `name=value` per line. Returns an error message instead of labels when a line is malformed.
export function parseTimeSeriesLabels(text: string): { labels: Record<string, string> } | { error: string } {
  const labels: Record<string, string> = {}
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.trim()
    if (!line) continue
    const eq = line.indexOf("=")
    const name = eq === -1 ? "" : line.slice(0, eq).trim()
    if (!name) return { error: `Line ${i + 1}: expected name=value` }
    labels[name] = line.slice(eq + 1).trim()
  }
  return { labels }
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

// The span the key view charts. "latest" is the samples fetched with the key; the rest are the date range
// picker's ranges, as on the RANGE page: a relative range ends now, and "all" is every sample.
export type TimeSeriesViewRange =
  | { kind: "latest" }
  | { kind: "relative"; durationMs: number }
  | { kind: "absolute"; start: number; end: number }
  | { kind: "all" }

export const TIMESERIES_BUCKETS = [
  SECOND, 10 * SECOND, MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR, 6 * HOUR, DAY, 7 * DAY,
] as const

// Target point count when the bucket is picked automatically.
const AUTO_BUCKET_POINTS = 500

export interface TimeSeriesView {
  range: TimeSeriesViewRange
  aggregator: TimeSeriesAggregator | "raw"
  bucketDuration: number | "auto"
}

export const DEFAULT_TIMESERIES_VIEW: TimeSeriesView = {
  range: { kind: "latest" },
  aggregator: "raw",
  bucketDuration: "auto",
}

// The default view is served from the samples fetched with the key; anything else needs TS.RANGE.
export const isDefaultTimeSeriesView = (view: TimeSeriesView): boolean =>
  view.range.kind === "latest" && view.aggregator === "raw"

export function pickAutoBucket(span: number): number {
  const target = span / AUTO_BUCKET_POINTS
  return TIMESERIES_BUCKETS.find((b) => b >= target) ?? TIMESERIES_BUCKETS[TIMESERIES_BUCKETS.length - 1]
}

// The bounds TS.RANGE takes for `range` at `now`; an omitted bound is the series' own.
function viewBounds(range: TimeSeriesViewRange, samples: TimeSeriesSample[], now: number): { from?: number; to?: number } {
  switch (range.kind) {
    case "latest":
      return samples.length > 0 ? { from: samples[0][0] } : {}
    case "relative":
      return { from: Math.trunc(now - range.durationMs), to: Math.trunc(now) }
    case "absolute":
      return { from: Math.trunc(range.start), to: Math.trunc(range.end) }
    case "all":
      return {}
  }
}

export function buildTimeSeriesQuery(view: TimeSeriesView, elements: TimeSeriesElements, now = Date.now()): TimeSeriesRangeQuery {
  const { info, samples } = elements
  const query: TimeSeriesRangeQuery = viewBounds(view.range, samples, now)

  if (view.aggregator !== "raw") {
    const span = (query.to ?? info.lastTimestamp) - (query.from ?? info.firstTimestamp)
    query.aggregation = {
      type: view.aggregator,
      bucketDuration: view.bucketDuration === "auto" ? pickAutoBucket(span) : view.bucketDuration,
    }
  }
  return query
}

// 90061000 → "1d 1h 1m 1s"; retention 0 means samples never expire.
export function formatTimeSeriesDuration(ms: number): string {
  if (ms <= 0) return "0"
  const units: [number, string][] = [[DAY, "d"], [HOUR, "h"], [MINUTE, "m"], [SECOND, "s"], [1, "ms"]]
  const parts: string[] = []
  let rest = ms
  for (const [size, suffix] of units) {
    const n = Math.floor(rest / size)
    if (n > 0) {
      parts.push(`${n}${suffix}`)
      rest -= n * size
    }
  }
  return parts.join(" ")
}

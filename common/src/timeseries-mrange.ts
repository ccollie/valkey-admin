import { toReplyEntries } from "./timeseries"
import { parsePrometheusDuration } from "./timeseries-duration"

// TS.MRANGE: one query of the MRANGE view. Commands are built here from the view's fields and
// replies normalized here, so the server action and the UI share one definition of both.

export const MRANGE = {
  // The server sends at most this many series per query; the rest are only counted. The cap keeps the websocket payload bounded.
  // The frontend's MAX_CHART_SERIES is twice this, so two full queries still fit on the chart.
  MAX_SERIES_PER_QUERY: 500,
  AGGREGATORS: [
    "avg", "count", "first", "last", "max", "min", "range", "rate", "increase", "irate", "std.p", "std.s", "sum", "var.p", "var.s",
    "countif", "sumif", "share", "all", "any", "none",
  ],
  // Aggregators that only make sense against a condition, e.g. countif>5.
  CONDITION_REQUIRED: ["countif", "sumif", "share", "all", "any", "none"],
  // Aggregators that count or sum only matching samples when given a condition.
  CONDITION_OPTIONAL: ["count", "sum"],
  CONDITION_OPS: ["<", "<=", ">", ">=", "==", "!="],
  BUCKET_TIMESTAMPS: ["start", "end", "mid"],
} as const

export type MrangeAggregator = typeof MRANGE.AGGREGATORS[number]
export type MrangeConditionOp = typeof MRANGE.CONDITION_OPS[number]
export type MrangeBucketTimestamp = typeof MRANGE.BUCKET_TIMESTAMPS[number]

// Reducers are the aggregators without the counter rates, which need one series' samples over time.
const NOT_REDUCERS: readonly string[] = ["rate", "increase", "irate"]
export const MRANGE_REDUCERS: MrangeAggregator[] = MRANGE.AGGREGATORS.filter((a) => !NOT_REDUCERS.includes(a))

export interface MrangeCondition {
  op: MrangeConditionOp
  value: string
}

export interface MrangeAggregation {
  aggregator: MrangeAggregator
  condition: MrangeCondition | null
  // A duration such as "1m" or plain milliseconds.
  bucket: string
}

export interface MrangeGroupBy {
  label: string
  reducer: MrangeAggregator
  condition: MrangeCondition | null
}

// Fields are kept as typed, so a half-entered value survives until it is valid.
export interface MrangeAdvanced {
  filterByValue: { min: string; max: string } | null
  count: string
  latest: boolean
  // "", "start", "end", a timestamp in ms, or a duration.
  align: string
  bucketTimestamp: "" | MrangeBucketTimestamp
  excludeEmpty: boolean
  // Comma-separated hash tags; cluster connections only.
  hashtag: string
}

// What TS.MRANGE needs from a query: its selectors, one per FILTER argument, and its options.
export interface MrangeCommand {
  filters: string[]
  aggregation: MrangeAggregation | null
  // EMPTY: report empty buckets too.
  empty: boolean
  groupBy: MrangeGroupBy | null
  advanced: MrangeAdvanced
}

export const DEFAULT_MRANGE_ADVANCED: MrangeAdvanced = {
  filterByValue: null,
  count: "",
  latest: false,
  align: "",
  bucketTimestamp: "",
  excludeEmpty: false,
  hashtag: "",
}

// ---------- Time range ----------

export type MrangeRange =
  | { kind: "relative"; durationMs: number }
  | { kind: "absolute"; start: number; end: number }
  // Every sample: "-" to "+".
  | { kind: "all" }

export interface MrangeWindow {
  from: string
  to: string
}

export interface ResolvedRange extends MrangeWindow {
  // The chart's time axis; null for "all", where the data decides.
  domain: [number, number] | null
}

export function resolveRange(range: MrangeRange, now: number): ResolvedRange {
  switch (range.kind) {
    case "relative": {
      const end = Math.trunc(now)
      const start = end - range.durationMs
      return { from: String(start), to: String(end), domain: [start, end] }
    }
    case "absolute":
      return { from: String(Math.trunc(range.start)), to: String(Math.trunc(range.end)), domain: [range.start, range.end] }
    case "all":
      return { from: "-", to: "+", domain: null }
  }
}

// ---------- Validation ----------

export type MrangeField =
  | "filter"
  | "bucket"
  | "aggregationCondition"
  | "groupByLabel"
  | "reducerCondition"
  | "filterByValue"
  | "count"
  | "align"

export type MrangeErrors = Partial<Record<MrangeField, string>>

const isNumber = (s: string): boolean => s.trim() !== "" && Number.isFinite(Number(s))
const isInteger = (s: string): boolean => /^-?\d+$/.test(s.trim())
const splitList = (s: string): string[] => s.split(",").map((x) => x.trim()).filter(Boolean)

// "1m" → 60000, "60000" → 60000; null when neither a duration nor milliseconds.
export function parseBucket(text: string): number | null {
  const s = text.trim()
  if (/^\d+$/.test(s)) return Number(s)
  return parsePrometheusDuration(s)
}

// Whether an aggregator needs, accepts, or refuses an inline condition such as >5.
export function conditionRule(aggregator: MrangeAggregator): "required" | "optional" | "none" {
  if ((MRANGE.CONDITION_REQUIRED as readonly string[]).includes(aggregator)) return "required"
  if ((MRANGE.CONDITION_OPTIONAL as readonly string[]).includes(aggregator)) return "optional"
  return "none"
}

// Each field check returns its message, or null when the field is fine. RANGE shares them.

export function validateCondition(aggregator: MrangeAggregator, condition: MrangeCondition | null): string | null {
  const rule = conditionRule(aggregator)
  if (!condition) return rule === "required" ? `${aggregator} needs a condition, e.g. ${aggregator}>5` : null
  if (rule === "none") return `${aggregator} takes no condition`
  return isNumber(condition.value) ? null : "The condition needs a number"
}

export function validateBucket(bucket: string): string | null {
  const ms = parseBucket(bucket)
  return ms === null || ms <= 0 ? "Enter a bucket such as 1m, 30s, or 60000" : null
}

export function validateValueRange(range: { min: string; max: string } | null): string | null {
  if (!range) return null
  const { min, max } = range
  return !isNumber(min) || !isNumber(max) || Number(min) > Number(max) ? "Enter numbers with min ≤ max" : null
}

export function validateCount(count: string): string | null {
  return count.trim() && !(isInteger(count) && Number(count) > 0) ? "Enter a whole number above 0" : null
}

// ALIGN is only sent with an aggregation.
export function validateAlign(alignText: string, hasAggregation: boolean, range: MrangeRange): string | null {
  const align = alignText.trim()
  if (!hasAggregation || !align) return null
  if (range.kind === "all" && (align === "start" || align === "end")) {
    return `Align ${align} needs a fixed ${align} time; pick a time range other than All data`
  }
  if (align !== "start" && align !== "end" && !isInteger(align) && parsePrometheusDuration(align) === null) {
    return "Enter start, end, a timestamp in ms, or a duration"
  }
  return null
}

const setError = <F extends string>(errors: Partial<Record<F, string>>, field: F, message: string | null) => {
  if (message) errors[field] = message
}

export function validateMrangeCommand(command: MrangeCommand, range: MrangeRange): MrangeErrors {
  const errors: MrangeErrors = {}
  const { aggregation, groupBy, advanced } = command

  if (command.filters.length === 0) errors.filter = "Add at least one selector"

  if (aggregation) {
    setError(errors, "bucket", validateBucket(aggregation.bucket))
    setError(errors, "aggregationCondition", validateCondition(aggregation.aggregator, aggregation.condition))
  }

  if (groupBy) {
    if (!groupBy.label.trim()) errors.groupByLabel = "Enter a label to group by"
    setError(errors, "reducerCondition", validateCondition(groupBy.reducer, groupBy.condition))
  }

  setError(errors, "filterByValue", validateValueRange(advanced.filterByValue))
  setError(errors, "count", validateCount(advanced.count))
  setError(errors, "align", validateAlign(advanced.align, aggregation !== null, range))

  return errors
}

// ---------- Command ----------

// countif with >5 → "countif>5": the aggregator and its condition are one argument.
export const aggregatorToken = (aggregator: MrangeAggregator, condition: MrangeCondition | null): string =>
  condition ? `${aggregator}${condition.op}${condition.value.trim()}` : aggregator

// The arguments in the order TS.MRANGE documents. FILTER reads arguments up to GROUPBY or
// EXCLUDEEMPTY, so those two come after it. Expects a command that passed validation.
export function buildMrangeArgs(command: MrangeCommand, window: MrangeWindow, { cluster }: { cluster: boolean }): string[] {
  const { aggregation, groupBy, advanced } = command
  const args = ["TS.MRANGE", window.from, window.to]

  if (advanced.latest) args.push("LATEST")
  if (advanced.filterByValue) args.push("FILTER_BY_VALUE", advanced.filterByValue.min.trim(), advanced.filterByValue.max.trim())
  // The legend, series table, and tooltip all name series by their labels.
  args.push("WITHLABELS")
  if (advanced.count.trim()) args.push("COUNT", advanced.count.trim())
  const hashtags = splitList(advanced.hashtag)
  if (cluster && hashtags.length > 0) args.push("HASHTAG", hashtags.join(","))

  if (aggregation) {
    const bucket = parseBucket(aggregation.bucket)
    if (bucket === null || bucket <= 0) throw new Error(`Invalid bucket: ${aggregation.bucket}`)
    if (advanced.align.trim()) args.push("ALIGN", advanced.align.trim())
    args.push("AGGREGATION", aggregatorToken(aggregation.aggregator, aggregation.condition), String(bucket))
    if (advanced.bucketTimestamp) args.push("BUCKETTIMESTAMP", advanced.bucketTimestamp)
    if (command.empty) args.push("EMPTY")
  }

  args.push("FILTER", ...command.filters)

  // The module rejects EXCLUDEEMPTY together with GROUPBY.
  if (groupBy) args.push("GROUPBY", groupBy.label.trim(), "REDUCE", aggregatorToken(groupBy.reducer, groupBy.condition))
  else if (advanced.excludeEmpty) args.push("EXCLUDEEMPTY")

  return args
}

// ---------- Reply ----------

// [timestamp in ms, value]; NaN and ±Inf travel as null, which JSON can carry.
export type MrangeSample = [timestamp: number, value: number | null]

export interface MrangeSeries {
  // The series key, or the group ("job=api") with GROUPBY.
  name: string
  labels: Record<string, string>
  samples: MrangeSample[]
}

// RESP3 doubles arrive as numbers (Infinity and NaN included); RESP2 sends them as strings
// such as "inf" or "-nan".
export function parseSampleValue(value: string): number {
  const v = value.trim().toLowerCase()
  if (v === "+inf" || v === "inf" || v === "infinity" || v === "+infinity") return Infinity
  if (v === "-inf" || v === "-infinity") return -Infinity
  return v === "" ? NaN : Number(v)
}

export function toSample(row: unknown): MrangeSample | null {
  if (!Array.isArray(row) || row.length < 2) return null
  const t = Number(row[0])
  if (!Number.isFinite(t)) return null
  const value = typeof row[1] === "number" ? row[1] : parseSampleValue(String(row[1]))
  return [t, Number.isFinite(value) ? value : null]
}

// Each series is [labels, …metadata, samples]: RESP3 adds aggregators, or reducers and
// sources with GROUPBY, between them. Labels come first and samples last in every shape.
function parseSeries(name: string, parts: unknown): MrangeSeries {
  const items = Array.isArray(parts) ? parts : []
  const labels = items.length > 1
    ? Object.fromEntries(toReplyEntries(items[0]).map(([k, v]) => [k, v == null ? "" : String(v)]))
    : {}
  const last = items.length > 0 ? items[items.length - 1] : []
  const samples = Array.isArray(last) ? last.map(toSample).filter((s): s is MrangeSample => s !== null) : []
  return { name, labels, samples }
}

// RESP2 is an array of [name, labels, samples]; RESP3 is a map of name → [labels, …, samples],
// which Glide may surface as { key, value }[] records.
export function parseMrangeReply(reply: unknown): MrangeSeries[] {
  if (Array.isArray(reply) && reply.length > 0 && reply.every((e) => Array.isArray(e) && e.length >= 3 && !Array.isArray(e[0]))) {
    return reply.map((e) => parseSeries(String((e as unknown[])[0]), (e as unknown[]).slice(1)))
  }
  return toReplyEntries(reply).map(([name, parts]) => parseSeries(name, parts))
}

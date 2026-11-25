import {
  aggregatorToken,
  parseBucket,
  parseMrangeReply,
  toSample,
  validateAlign,
  validateBucket,
  validateCondition,
  validateCount,
  validateValueRange,
  type MrangeAggregation,
  type MrangeBucketTimestamp,
  type MrangeRange,
  type MrangeSample,
  type MrangeWindow
} from "./timeseries-mrange"

// TS.RANGE: one query of the RANGE view, which charts a single key. It shares MRANGE's time
// range, aggregation, and field rules; only the selection (a key, not a filter) and the options
// that make sense for one series differ.

export const RANGE = {
  // The server sends at most this many samples per query and says when there were more. A key
  // read over "All data" can hold millions of samples; the cap keeps the websocket payload bounded.
  MAX_SAMPLES_PER_QUERY: 100_000,
  // Key completion lists at most this many keys…
  KEY_SUGGESTIONS: 50,
  // …and gives up after examining this many keys, across every primary in a cluster.
  KEY_SCAN_LIMIT: 20_000,
  MAX_FILTER_BY_TS: 128,
  // The key picker lists at most this many series from TS.MGET.
  SERIES_PICKER_LIMIT: 1000,
} as const

// Fields are kept as typed, so a half-entered value survives until it is valid.
export interface RangeAdvanced {
  filterByValue: { min: string; max: string } | null
  // Timestamps in ms, separated by commas or whitespace.
  filterByTs: string
  count: string
  latest: boolean
  // "", "start", "end", a timestamp in ms, or a duration.
  align: string
  bucketTimestamp: "" | MrangeBucketTimestamp
}

export interface RangeCommand {
  // Sent exactly as typed: keys may contain spaces.
  key: string
  aggregation: MrangeAggregation | null
  // EMPTY: report empty buckets too.
  empty: boolean
  advanced: RangeAdvanced
}

export const DEFAULT_RANGE_ADVANCED: RangeAdvanced = {
  filterByValue: null,
  filterByTs: "",
  count: "",
  latest: false,
  align: "",
  bucketTimestamp: "",
}

export type RangeField = "key" | "bucket" | "aggregationCondition" | "filterByValue" | "filterByTs" | "count" | "align"
export type RangeErrors = Partial<Record<RangeField, string>>

export const splitTimestamps = (text: string): string[] => text.split(/[\s,]+/).filter(Boolean)

export function validateRangeCommand(command: RangeCommand, range: MrangeRange): RangeErrors {
  const errors: RangeErrors = {}
  const set = (field: RangeField, message: string | null) => {
    if (message) errors[field] = message
  }
  const { aggregation, advanced } = command

  if (!command.key.trim()) errors.key = "Enter a key"

  if (aggregation) {
    set("bucket", validateBucket(aggregation.bucket))
    set("aggregationCondition", validateCondition(aggregation.aggregator, aggregation.condition))
  }

  const timestamps = splitTimestamps(advanced.filterByTs)
  if (timestamps.length > RANGE.MAX_FILTER_BY_TS || timestamps.some((t) => !/^-?\d+$/.test(t))) {
    errors.filterByTs = `Enter up to ${RANGE.MAX_FILTER_BY_TS} timestamps in ms`
  }

  set("filterByValue", validateValueRange(advanced.filterByValue))
  set("count", validateCount(advanced.count))
  set("align", validateAlign(advanced.align, aggregation !== null, range))
  return errors
}

// The arguments in the order TS.RANGE documents. With `cap` (the default), COUNT is held to one
// past the sample cap, so the server can tell a reply that hit it; Copy as command passes
// cap: false to get only what the user asked for. Expects a command that passed validation.
export function buildRangeArgs(command: RangeCommand, window: MrangeWindow, { cap = true }: { cap?: boolean } = {}): string[] {
  const { aggregation, advanced } = command
  const args = ["TS.RANGE", command.key, window.from, window.to]

  if (advanced.latest) args.push("LATEST")
  const timestamps = splitTimestamps(advanced.filterByTs)
  if (timestamps.length > 0) args.push("FILTER_BY_TS", ...timestamps)
  if (advanced.filterByValue) args.push("FILTER_BY_VALUE", advanced.filterByValue.min.trim(), advanced.filterByValue.max.trim())

  const userCount = advanced.count.trim() ? Number(advanced.count.trim()) : null
  const count = cap ? Math.min(userCount ?? Infinity, RANGE.MAX_SAMPLES_PER_QUERY + 1) : userCount
  if (count !== null) args.push("COUNT", String(count))

  if (aggregation) {
    const bucket = parseBucket(aggregation.bucket)
    if (bucket === null || bucket <= 0) throw new Error(`Invalid bucket: ${aggregation.bucket}`)
    if (advanced.align.trim()) args.push("ALIGN", advanced.align.trim())
    args.push("AGGREGATION", aggregatorToken(aggregation.aggregator, aggregation.condition), String(bucket))
    if (advanced.bucketTimestamp) args.push("BUCKETTIMESTAMP", advanced.bucketTimestamp)
    if (command.empty) args.push("EMPTY")
  }

  return args
}

// An array of [timestamp, value] rows in RESP2 and RESP3 alike; values are strings in RESP2.
export function parseRangeReply(reply: unknown): MrangeSample[] {
  return Array.isArray(reply) ? reply.map(toSample).filter((s): s is MrangeSample => s !== null) : []
}

// The key picker: the series matching a selector, each with its labels, so a key can be chosen by
// what it measures rather than by its name.
export interface RangeSeriesRow {
  key: string
  labels: Record<string, string>
}

// TS.MGET takes the same selectors as TS.QUERYINDEX and also returns each series' labels.
export const buildSeriesPickerArgs = (selector: string): string[] => ["TS.MGET", "WITHLABELS", "FILTER", selector.trim()]

// Natural order, so ts:999 comes before ts:10296. One collator for every comparison: localeCompare
// with options builds a new one each time, which takes seconds over 100,000 keys.
const naturalOrder = new Intl.Collator(undefined, { numeric: true }).compare

// TS.MGET replies like TS.MRANGE (a last sample in place of the samples), so MRANGE's parsing reads
// its keys and labels. Keys sort in natural order.
export function parseSeriesPickerReply(reply: unknown): RangeSeriesRow[] {
  return parseMrangeReply(reply)
    .map(({ name, labels }) => ({ key: name, labels }))
    .sort((a, b) => naturalOrder(a.key, b.key))
}

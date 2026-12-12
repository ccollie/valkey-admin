import { toReplyEntries } from "./timeseries"

// PromQL queries are evaluated by valkey-timeseries: TS.QUERY for instant queries and
// TS.QUERYRANGE for range queries. Both reply with a Prometheus-style `{ resultType, result }`
// map. Metric names, label names, and label values for autocompletion come from
// TS.METRICNAMES, TS.LABELNAMES, and TS.LABELVALUES.

export const PROMQL = {
  // Prometheus refuses range queries above this many points per series; so does the UI,
  // rather than asking the module for more than a chart can show.
  MAX_POINTS_PER_SERIES: 11_000,
  // Names fetched for autocompletion: the most the module's search commands return.
  MAX_NAMES: 1_000,
  // The module aborts a query after this long; it stays under the server's 5s Glide request
  // timeout so a slow query reports as a query error rather than as a lost connection.
  QUERY_TIMEOUT_MS: 4_500,
} as const

export type PromqlLabels = Record<string, string>

// [timestamp in ms, value]. Values travel as strings, as in the Prometheus HTTP API,
// so NaN and ±Inf survive JSON.
export type PromqlSample = [timestamp: number, value: string]

export interface PromqlVectorSeries {
  metric: PromqlLabels
  value: PromqlSample
}

export interface PromqlMatrixSeries {
  metric: PromqlLabels
  values: PromqlSample[]
}

export type PromqlResult =
  | { resultType: "vector"; result: PromqlVectorSeries[] }
  | { resultType: "matrix"; result: PromqlMatrixSeries[] }
  | { resultType: "scalar"; result: PromqlSample }
  | { resultType: "string"; result: PromqlSample }

export type PromqlResultType = PromqlResult["resultType"]

export interface PromqlInstantQuery {
  kind: "instant"
  expr: string
  // Evaluation time in ms; null evaluates at the server's current time.
  time: number | null
}

export interface PromqlRangeQuery {
  kind: "range"
  expr: string
  // All in ms.
  start: number
  end: number
  step: number
}

export type PromqlQuery = PromqlInstantQuery | PromqlRangeQuery

// `search` is the text typed so far. The module matches it as one SEARCH term, case-insensitively,
// and returns the best matches first, so a list cut at the limit still holds the names that start
// with it.
export type PromqlNameLookup =
  | { kind: "metricNames"; search?: string }
  | { kind: "labelNames"; metric?: string; search?: string }
  | { kind: "labelValues"; label: string; metric?: string; search?: string }

// One page of names. hasMore is true when the module had more than the limit to give.
export interface PromqlNamePage {
  names: string[]
  hasMore: boolean
}

// Bare integers are milliseconds for START/END. TIME reads values below 2^32 as seconds,
// which no millisecond timestamp after 1970-02-19 is.
const ms = (n: number) => String(Math.trunc(n))

export function buildPromqlQueryArgs(query: PromqlQuery): string[] {
  if (query.kind === "instant") {
    const args = ["TS.QUERY", query.expr]
    if (query.time !== null) args.push("TIME", ms(query.time))
    return [...args, "TIMEOUT", String(PROMQL.QUERY_TIMEOUT_MS)]
  }

  const { expr, start, end, step } = query
  if (!(step > 0)) throw new Error("Step must be greater than 0")
  if (end < start) throw new Error("End time must be greater than or equal to start time")
  const points = Math.floor((end - start) / step) + 1
  if (points > PROMQL.MAX_POINTS_PER_SERIES) {
    throw new Error(
      `Exceeded maximum resolution of ${PROMQL.MAX_POINTS_PER_SERIES.toLocaleString("en-US")} points per timeseries. ` +
      "Try decreasing the query resolution.",
    )
  }
  return [
    "TS.QUERYRANGE", expr, "START", ms(start), "END", ms(end), "STEP", ms(step),
    "TIMEOUT", String(PROMQL.QUERY_TIMEOUT_MS),
  ]
}

const selectorFor = (metric: string) => `{__name__=${JSON.stringify(metric)}}`

// A SEARCH argument is a boolean expression: a word that spells an operator, or text the expression
// lexer splits, is quoted, with `"` and `\` escaped. Other terms go bare, which a module from before
// expressions also reads as the one term.
const BARE_TERM = /^[A-Za-z0-9_:.-]+$/
const OPERATORS = new Set(["and", "or", "not"])
export const searchTerm = (text: string) =>
  BARE_TERM.test(text) && !OPERATORS.has(text.toLowerCase()) ? text : `"${text.replace(/([\\"])/g, "\\$1")}"`

const searchArgs = (search?: string) =>
  search ? ["SEARCH", searchTerm(search), "IGNORE_CASE", "SORTBY", "score", "DESC"] : []

// FILTER consumes the rest of the arguments, so it has to come last.
export function buildNameLookupArgs(lookup: PromqlNameLookup, limit: number = PROMQL.MAX_NAMES): string[] {
  const filter = (metric?: string) => (metric ? ["FILTER", selectorFor(metric)] : [])
  const options = [...searchArgs(lookup.search), "LIMIT", String(limit)]
  switch (lookup.kind) {
    case "metricNames":
      return ["TS.METRICNAMES", ...options]
    case "labelNames":
      return ["TS.LABELNAMES", ...options, ...filter(lookup.metric)]
    case "labelValues":
      // The module keeps metric names apart from other label values.
      return lookup.label === "__name__"
        ? ["TS.METRICNAMES", ...options, ...filter(lookup.metric)]
        : ["TS.LABELVALUES", lookup.label, ...options, ...filter(lookup.metric)]
  }
}

// ---------- Values ----------

// RESP3 doubles arrive as numbers (Infinity and NaN included); RESP2 sends them as strings
// such as "inf" or "-nan".
export function toPromqlValue(raw: unknown): string {
  const n = typeof raw === "number" ? raw : parsePromqlValue(String(raw))
  if (Number.isNaN(n)) return "NaN"
  if (n === Infinity) return "+Inf"
  if (n === -Infinity) return "-Inf"
  return String(n)
}

export function parsePromqlValue(value: string): number {
  const v = value.trim().toLowerCase()
  if (v === "+inf" || v === "inf" || v === "infinity" || v === "+infinity") return Infinity
  if (v === "-inf" || v === "-infinity") return -Infinity
  return v === "" ? NaN : Number(v)
}

// ---------- Replies ----------

type Entry = [string, unknown]

const entriesOf = (reply: unknown): Entry[] => toReplyEntries(reply).map(([k, v]) => [k.toLowerCase(), v])

const field = (reply: unknown, key: string): unknown => entriesOf(reply).find(([k]) => k === key)?.[1]

const asArray = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])

const isSampleTuple = (x: unknown): x is [unknown, unknown] =>
  Array.isArray(x) && x.length === 2 && !Array.isArray(x[0]) && !Array.isArray(x[1]) && Number.isFinite(Number(x[0]))

function parseSample(x: unknown): PromqlSample | null {
  return isSampleTuple(x) ? [Number(x[0]), toPromqlValue(x[1])] : null
}

function parseStringSample(x: unknown): PromqlSample | null {
  return isSampleTuple(x) ? [Number(x[0]), String(x[1] ?? "")] : null
}

function parseLabels(reply: unknown): PromqlLabels {
  return Object.fromEntries(toReplyEntries(reply).map(([name, value]) => [name, value == null ? "" : String(value)]))
}

function parseVectorSeries(reply: unknown): PromqlVectorSeries | null {
  const value = parseSample(field(reply, "value"))
  return value ? { metric: parseLabels(field(reply, "metric")), value } : null
}

// The module names a range series' samples `value` (one array of samples); RESP2 can also
// repeat `value` once per sample. Prometheus' own `values` is accepted too.
function parseMatrixSeries(reply: unknown): PromqlMatrixSeries {
  const values: PromqlSample[] = []
  for (const [key, val] of entriesOf(reply)) {
    if (key !== "value" && key !== "values") continue
    const single = parseSample(val)
    if (single) values.push(single)
    else asArray(val).forEach((s) => {
      const sample = parseSample(s)
      if (sample) values.push(sample)
    })
  }
  return { metric: parseLabels(field(reply, "metric")), values }
}

export function parsePromqlReply(reply: unknown): PromqlResult {
  const resultType = field(reply, "resulttype")
  if (typeof resultType !== "string") throw new Error("Missing or invalid 'resultType' in the query reply")
  const result = field(reply, "result")

  switch (resultType.toLowerCase()) {
    case "vector":
      return {
        resultType: "vector",
        result: asArray(result).map(parseVectorSeries).filter((s): s is PromqlVectorSeries => s !== null),
      }
    case "matrix":
      return { resultType: "matrix", result: asArray(result).map(parseMatrixSeries) }
    case "scalar": {
      const sample = parseSample(result)
      if (!sample) throw new Error("Invalid 'result' for a scalar query reply")
      return { resultType: "scalar", result: sample }
    }
    case "string": {
      const sample = parseStringSample(result)
      return { resultType: "string", result: sample ?? [0, ""] }
    }
    default:
      throw new Error(`Unexpected 'resultType' in the query reply: ${resultType}`)
  }
}

// TS.METRICNAMES / TS.LABELNAMES / TS.LABELVALUES → names. The reply is a `{ results, has_more }`
// map whose results are names, or records with a `name` field under INCLUDE_METADATA. A page that
// has more also carries next_cursor, which completion does not follow: it narrows with SEARCH instead.
export function parseNameLookupReply(reply: unknown): PromqlNamePage {
  const items = Array.isArray(reply) && reply.every((x) => typeof x === "string")
    ? reply
    : asArray(field(reply, "results"))
  const hasMore = field(reply, "has_more")
  return {
    names: items
      .map((item) => (typeof item === "string" ? item : field(item, "name")))
      .filter((name): name is string => typeof name === "string"),
    hasMore: hasMore === true || hasMore === 1 || hasMore === "1",
  }
}

export const promqlResultCount = (result: PromqlResult): number =>
  result.resultType === "vector" || result.resultType === "matrix" ? result.result.length : 1

// ---------- Formatting ----------

const METRIC_NAME_RE = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/
const LABEL_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/

// Escapes backslashes and double quotes for a double-quoted PromQL string.
export const escapePromqlString = (str: string) => str.replace(/([\\"])/g, "\\$1")

export const metricContainsExtendedCharset = (str: string) => str !== "" && !METRIC_NAME_RE.test(str)

export const maybeQuoteLabelName = (str: string) =>
  LABEL_NAME_RE.test(str) ? str : `"${escapePromqlString(str)}"`

// { __name__: "up", job: "x" } → up{job="x"}; names outside the classic charset move into the braces.
export function formatSeries(labels: PromqlLabels): string {
  const name = labels.__name__ ?? ""
  const matchers = Object.entries(labels)
    .filter(([k]) => k !== "__name__")
    .map(([k, v]) => `${maybeQuoteLabelName(k)}="${escapePromqlString(v)}"`)
  if (metricContainsExtendedCharset(name)) {
    return `{${[`"${escapePromqlString(name)}"`, ...matchers].join(", ")}}`
  }
  return `${name}{${matchers.join(", ")}}`
}

// ---------- Durations ----------

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY
const YEAR = 365 * DAY

const DURATION_RE = /^(([0-9]+)y)?(([0-9]+)w)?(([0-9]+)d)?(([0-9]+)h)?(([0-9]+)m)?(([0-9]+)s)?(([0-9]+)ms)?$/

// "1h30m" → 5400000; null when the text is not a Prometheus duration.
export function parsePrometheusDuration(text: string): number | null {
  const str = text.trim()
  if (str === "") return null
  if (str === "0") return 0
  const m = str.match(DURATION_RE)
  if (!m) return null
  const units: [number, number][] = [[2, YEAR], [4, WEEK], [6, DAY], [8, HOUR], [10, MINUTE], [12, SECOND], [14, 1]]
  return units.reduce((total, [pos, mult]) => total + (m[pos] === undefined ? 0 : parseInt(m[pos], 10) * mult), 0)
}

// 5400000 → "1h30m". Years and weeks are used only when exact: "90d" reads better than "12w6d".
export function formatPrometheusDuration(d: number): string {
  if (d === 0) return "0s"
  let rest = Math.abs(d)
  const parts: string[] = []
  const units: [string, number, boolean][] = [
    ["y", YEAR, true], ["w", WEEK, true], ["d", DAY, false], ["h", HOUR, false],
    ["m", MINUTE, false], ["s", SECOND, false], ["ms", 1, false],
  ]
  for (const [unit, mult, exact] of units) {
    if (exact && rest % mult !== 0) continue
    const v = Math.floor(rest / mult)
    if (v > 0) {
      rest -= v * mult
      parts.push(`${v}${unit}`)
    }
  }
  if (parts.length === 0) parts.push(`${Math.round(rest)}ms`)
  return (d < 0 ? "-" : "") + parts.join("")
}

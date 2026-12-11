import { toReplyEntries } from "./timeseries"

// Metric names, label names, and label values for the series filter editor's autocompletion
// come from TS.METRICNAMES, TS.LABELNAMES, and TS.LABELVALUES.

// Names fetched for autocompletion: the most the module's search commands return.
export const MAX_SERIES_NAMES = 1_000

// `search` is the text typed so far. The module matches it as one SEARCH term, case-insensitively,
// and returns the best matches first, so a list cut at the limit still holds the names that start
// with it.
export type SeriesNameLookup =
  | { kind: "metricNames"; search?: string }
  | { kind: "labelNames"; metric?: string; search?: string }
  | { kind: "labelValues"; label: string; metric?: string; search?: string }

// One page of names. hasMore is true when the module had more than the limit to give.
export interface SeriesNamePage {
  names: string[]
  hasMore: boolean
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
export function buildNameLookupArgs(lookup: SeriesNameLookup, limit: number = MAX_SERIES_NAMES): string[] {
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

const field = (reply: unknown, key: string): unknown =>
  toReplyEntries(reply).find(([k]) => k.toLowerCase() === key)?.[1]

// TS.METRICNAMES / TS.LABELNAMES / TS.LABELVALUES → names. The reply is a `{ results, has_more }`
// map whose results are names, or records with a `name` field under INCLUDE_METADATA. A page that
// has more also carries next_cursor, which completion does not follow: it narrows with SEARCH instead.
export function parseNameLookupReply(reply: unknown): SeriesNamePage {
  const results = field(reply, "results")
  const items = Array.isArray(reply) && reply.every((x) => typeof x === "string")
    ? reply
    : Array.isArray(results) ? results : []
  const hasMore = field(reply, "has_more")
  return {
    names: items
      .map((item) => (typeof item === "string" ? item : field(item, "name")))
      .filter((name): name is string => typeof name === "string"),
    hasMore: hasMore === true || hasMore === 1 || hasMore === "1",
  }
}

// ---------- Label matchers ----------

const LABEL_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/

// Escapes backslashes and double quotes for a double-quoted label value.
export const escapeLabelValue = (str: string) => str.replace(/([\\"])/g, "\\$1")

export const maybeQuoteLabelName = (str: string) =>
  LABEL_NAME_RE.test(str) ? str : `"${escapeLabelValue(str)}"`

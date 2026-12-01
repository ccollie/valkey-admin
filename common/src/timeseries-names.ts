import { toReplyEntries } from "./timeseries"

// Metric names, label names, and label values for the series filter editor's autocompletion
// come from TS.METRICNAMES, TS.LABELNAMES, and TS.LABELVALUES.

// Names fetched for autocompletion: the most the module's search commands return.
export const MAX_SERIES_NAMES = 1_000

export type SeriesNameLookup =
  | { kind: "metricNames" }
  | { kind: "labelNames"; metric?: string }
  | { kind: "labelValues"; label: string; metric?: string }

const selectorFor = (metric: string) => `{__name__=${JSON.stringify(metric)}}`

// FILTER consumes the rest of the arguments, so it has to come last.
export function buildNameLookupArgs(lookup: SeriesNameLookup, limit: number = MAX_SERIES_NAMES): string[] {
  const filter = (metric?: string) => (metric ? ["FILTER", selectorFor(metric)] : [])
  switch (lookup.kind) {
    case "metricNames":
      return ["TS.METRICNAMES", "LIMIT", String(limit)]
    case "labelNames":
      return ["TS.LABELNAMES", "LIMIT", String(limit), ...filter(lookup.metric)]
    case "labelValues":
      // The module keeps metric names apart from other label values.
      return lookup.label === "__name__"
        ? ["TS.METRICNAMES", "LIMIT", String(limit), ...filter(lookup.metric)]
        : ["TS.LABELVALUES", lookup.label, "LIMIT", String(limit), ...filter(lookup.metric)]
  }
}

const field = (reply: unknown, key: string): unknown =>
  toReplyEntries(reply).find(([k]) => k.toLowerCase() === key)?.[1]

// TS.METRICNAMES / TS.LABELNAMES / TS.LABELVALUES → names. The reply is a `{ results, has_more }`
// map whose results are names, or records with a `name` field under INCLUDE_METADATA.
export function parseNameLookupReply(reply: unknown): string[] {
  const results = field(reply, "results")
  const items = Array.isArray(reply) && reply.every((x) => typeof x === "string")
    ? reply
    : Array.isArray(results) ? results : []
  return items
    .map((item) => (typeof item === "string" ? item : field(item, "name")))
    .filter((name): name is string => typeof name === "string")
}

// ---------- Label matchers ----------

const LABEL_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/

// Escapes backslashes and double quotes for a double-quoted label value.
export const escapeLabelValue = (str: string) => str.replace(/([\\"])/g, "\\$1")

export const maybeQuoteLabelName = (str: string) =>
  LABEL_NAME_RE.test(str) ? str : `"${escapeLabelValue(str)}"`

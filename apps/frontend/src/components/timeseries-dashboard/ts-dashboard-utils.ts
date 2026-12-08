import { formatBytes } from "@common/src/bytes-conversion"
import { timeAgo } from "@common/src/time-utils"
import {
  isUnknownCommandError,
  type StringPoolBucketBy,
  type TsConfigParam,
  type TsDbIndexCounts,
  type TsHistogram,
  type TsModuleStats,
  type TsPromqlOutcomes
} from "@common/src/timeseries-dashboard"

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 })

export const formatCount = (n: number) => n.toLocaleString()
export const formatCompact = (n: number) => compact.format(n)

// Axis ticks: at most three significant digits so labels stay on one line ("176 KB", "1.2 MB").
export function formatBytesShort(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"]
  let value = Math.abs(bytes)
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const digits = value >= 100 || unit === 0 ? 0 : value >= 10 ? 1 : 2
  return `${Math.sign(bytes) * Number(value.toFixed(digits))} ${units[unit]}`
}

// Rates under 10/s keep a decimal so a quiet server does not read as idle.
export const formatRate = (perSec: number | null | undefined) =>
  perSec == null ? "—" : `${perSec < 10 && perSec > 0 ? perSec.toFixed(1) : compact.format(perSec)}/s`

export const formatMicros = (usec: number | null | undefined) => {
  if (usec == null) return "—"
  if (usec >= 1_000_000) return `${(usec / 1_000_000).toFixed(2)} s`
  if (usec >= 1000) return `${(usec / 1000).toFixed(2)} ms`
  return `${usec.toFixed(usec < 10 ? 1 : 0)} µs`
}

// Why a database's own figures are missing: INFO ts_index gained one line per database in the
// same valkey-timeseries change that stopped it walking the index on every call.
export const DB_LINES_UNAVAILABLE =
  "This version of valkey-timeseries does not report each database in INFO ts_index, so the figure for one " +
  "database is unknown. Upgrade the module to see it."

// Memory the module holds outside any key: the label index, the string pool, and the PromQL query
// cache (zero on a build without PromQL).
export const moduleHeapBytes = (totals: TsModuleStats) =>
  totals.index.totalBytes + totals.internedStringsBytes + totals.promql.cache.bytes

// The module measures the index in the background, so INFO costs no walk. Null on older builds,
// which measure on every INFO and so are always current.
export function describeMeasuredAt(measuredAt: number | null, now = Date.now()): string | null {
  if (measuredAt == null) return null
  if (measuredAt <= 0) return "Index not measured yet"
  return `Index measured ${timeAgo(Math.min(measuredAt * 1000, now))} ago`
}

// The connection's database's share of the index, from the `bytes` on its ts_index_db line. Null
// when the line lacks it. The module reads 0 until it first measures the database, and again after
// a flush or SWAPDB, so a database holding series at 0 bytes has not been measured yet.
export function describeDbIndexBytes(counts: TsDbIndexCounts | null, indexBytes: number): string | null {
  if (counts?.bytes == null) return null
  if (counts.bytes === 0) return counts.series > 0 ? "not measured yet" : formatBytes(0)
  const share = indexBytes > 0 ? (counts.bytes / indexBytes) * 100 : 0
  return `${formatBytes(counts.bytes)} (${share < 1 && share > 0 ? "< 1" : Math.round(share)}% of the index)`
}

// The PromQL failure reasons that occurred, most frequent first: "4 timed out · 2 overloaded".
const FAILURE_REASONS: [keyof TsPromqlOutcomes, string][] = [
  ["timeout", "timed out"],
  ["overloaded", "overloaded"],
  ["invalid", "invalid"],
  ["samplesLimit", "over the samples limit"],
  ["seriesLimit", "over the series limit"],
  ["replyLimit", "over the reply limit"],
]

export const describeFailureReasons = (outcomes: TsPromqlOutcomes): string =>
  FAILURE_REASONS
    .filter(([key]) => outcomes[key] > 0)
    .sort(([a], [b]) => outcomes[b] - outcomes[a])
    .map(([key, label]) => `${formatCount(outcomes[key])} ${label}`)
    .join(" · ")

export interface MemoryRow {
  id: string
  label: string
  description: string
  bytes: number
  // Percentage of the module heap.
  share: number
}

export function buildMemoryRows(totals: TsModuleStats): MemoryRow[] {
  const heap = moduleHeapBytes(totals)
  const rows: Omit<MemoryRow, "share">[] = [
    {
      id: "postings",
      label: "Postings",
      description: "Compressed bitmaps listing the series that carry each term. Grows with series × labels per series.",
      bytes: totals.index.postingsBytes,
    },
    {
      id: "terms",
      label: "Term dictionary",
      description:
        "One key per label name and per label=value pair. Grows with label cardinality. Excludes tree node overhead, " +
        "so it reads low.",
      bytes: totals.index.termsBytes,
    },
    {
      id: "idToKey",
      label: "Series ID → key",
      description:
        "Maps internal series IDs back to key names. Grows with series count and key length. Excludes map node " +
        "overhead, so it reads low.",
      bytes: totals.index.idToKeyBytes,
    },
    {
      id: "bookkeeping",
      label: "Index bookkeeping",
      description: "The every-series posting list plus tombstones for series deleted but not yet purged.",
      bytes: totals.index.bookkeepingBytes,
    },
    {
      id: "stringPool",
      label: "String pool",
      description:
        "Interned label names and values shared by every series. Each series' MEMORY USAGE already includes " +
        "its share, so do not add this to summed key memory.",
      bytes: totals.internedStringsBytes,
    },
    ...(totals.promql.available
      ? [{
        id: "queryCache",
        label: "PromQL query cache",
        description: "Parsed TS.QUERY and TS.QUERYRANGE expressions kept for reuse. An estimate of what the entries hold.",
        bytes: totals.promql.cache.bytes,
      }]
      : []),
  ]
  return rows.map((row) => ({ ...row, share: heap > 0 ? (row.bytes / heap) * 100 : 0 }))
}

export interface ConfigEntry {
  // As CONFIG GET and CONFIG SET name it: "ts.ts-encoding".
  name: string
  value: string
  // From TS._DEBUG LIST_CONFIGS; null when debug mode is off.
  param: TsConfigParam | null
}

export interface ConfigGroup {
  title: string
  entries: ConfigEntry[]
}

// Grouped on the name without the module's `ts.` namespace.
const bareName = (name: string) => name.replace(/^ts\./, "")

const CONFIG_GROUPS: { title: string; match: (name: string) => boolean }[] = [
  { title: "PromQL", match: (name) => name.startsWith("ts-promql-") },
  { title: "Cluster fan-out", match: (name) => name.startsWith("ts-fanout-") || name.startsWith("ts-cluster-") },
  { title: "Index", match: (name) => name.startsWith("ts-index-") },
  { title: "General", match: () => true },
]

// CONFIG GET values joined with LIST_CONFIGS metadata. Either side alone is enough: LIST_CONFIGS
// still lists values when CONFIG is blocked, and CONFIG GET still works with debug mode off.
export function groupTsConfig(config: Record<string, string>, params: TsConfigParam[] | null = null): ConfigGroup[] {
  const byName = new Map<string, ConfigEntry>()
  for (const param of params ?? []) {
    byName.set(bareName(param.name), { name: `ts.${bareName(param.name)}`, value: param.value, param })
  }
  for (const [name, value] of Object.entries(config)) {
    byName.set(bareName(name), { name, value, param: byName.get(bareName(name))?.param ?? null })
  }
  const groups = CONFIG_GROUPS.map(({ title }) => ({ title, entries: [] as ConfigEntry[] }))
  for (const entry of [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    groups[CONFIG_GROUPS.findIndex(({ match }) => match(bareName(entry.name)))].entries.push(entry)
  }
  // Series defaults first: they shape every new series.
  return [groups[3], groups[0], groups[1], groups[2]].filter((group) => group.entries.length > 0)
}

// Pool limits from config; null when CONFIG was unavailable or the value is not a number.
export function configNumber(config: Record<string, string>, name: string): number | null {
  const raw = config[name]
  if (raw == null || raw === "") return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

const DURATION_MS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }

// "5s", "750ms" or a bare number of milliseconds, as CONFIG GET reports durations.
function durationMs(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/i.exec(text)
  return match ? Number(match[1]) * DURATION_MS[(match[2] ?? "ms").toLowerCase()] : null
}

const asNumber = (text: string) => (text !== "" && Number.isFinite(Number(text)) ? Number(text) : null)

// Defaults and values come back in whatever form the module stores them: LIST_CONFIGS gives a
// duration's default with a unit ("5s") while CONFIG GET gives milliseconds ("5000"). Durations
// and numbers compare by value, the rest without case.
export function isConfigDefault(entry: ConfigEntry): boolean {
  if (!entry.param) return true
  const [value, fallback] = [entry.value.trim(), entry.param.defaultValue.trim()]
  const parse = entry.param.type === "duration" ? durationMs : asNumber
  const [a, b] = [parse(value), parse(fallback)]
  if (a != null && b != null) return a === b
  return value.toLowerCase() === fallback.toLowerCase()
}

export const DEBUG_MODE_HINT =
  "This uses TS._DEBUG, which the module disables by default. Enable it with " +
  "CONFIG SET ts.debug-mode yes (on every node in a cluster)."

const isDebugDisabled = (message: string) => /TS\._DEBUG is disabled/i.test(message)

// Why a TS._DEBUG subcommand was refused, in terms of what to do about it.
export function describeDebugError(message: string, subcommand: string): string {
  if (isDebugDisabled(message)) return DEBUG_MODE_HINT
  if (/NOPERM/i.test(message)) return "TS._DEBUG is in the admin ACL category, which this user is not allowed to run."
  if (isUnknownCommandError(message)) return `This version of valkey-timeseries does not support TS._DEBUG ${subcommand}.`
  return message
}

// --- TS._DEBUG METRICS ---

// Display names for the module's metric sections. A section missing here shows its own name.
const METRIC_SECTION_LABELS: Record<string, string> = {
  blocked_read: "Blocked Reads",
  chunk: "Chunks",
  clustermap: "Cluster Map",
  compaction: "Compaction",
  exec: "Queued Commands",
  fanout: "Cluster Fan-out",
  promql: "PromQL Queries",
  index_reconciliation: "Index Reconciliation",
  rdb: "Replication & Persistence Metrics",
  string_interning: "String Interning",
  task: "Background Tasks",
}

export const metricSectionLabel = (section: string): string => METRIC_SECTION_LABELS[section] ?? section

type MetricUnit = "timestamp" | "seconds" | "bytes" | "count"

// OpenMetrics names carry their unit: "fanout_duration_seconds", "fanout_request_sent_bytes_total".
// A Unix time in seconds is a gauge named for it: "task_retention_trim_last_completed_timestamp_seconds".
export const metricUnit = (name: string): MetricUnit => {
  const base = name.replace(/_total$/, "")
  if (base.endsWith("_timestamp_seconds")) return "timestamp"
  return base.endsWith("_seconds") ? "seconds" : base.endsWith("_bytes") ? "bytes" : "count"
}

// The cluster map ("clustermap_*"), the cluster RPC metrics ("fanout_*"), their worker lane
// ("exec_fanout_*"), and atomic slot migration ("asm_*"). A standalone server has no cluster map,
// never fans out, and owns every slot, so there is nothing to read in them.
export const isClusterOnlyMetric = (name: string) => /^clustermap_|^asm_|(^|_)fanout_/.test(name)

// The TS.MRANGE worker lane ("exec_mrange_*") serves a standalone server's TS.MRANGE reads. In a
// cluster those reads fan out and run on the fan-out lane instead, so this lane stays idle.
export const isStandaloneOnlyMetric = (name: string) => /^exec_mrange_/.test(name)

// Whether a metric can say anything on this topology.
export const metricAppliesTo = (name: string, cluster: boolean) =>
  cluster ? !isStandaloneOnlyMetric(name) : !isClusterOnlyMetric(name)

export function formatMetricValue(name: string, value: number): string {
  switch (metricUnit(name)) {
    // Zero before the event has ever happened.
    case "timestamp": return value > 0 ? `${timeAgo(value * 1000)} ago` : "never"
    // Negative only as a sentinel, such as a cluster map that was never built.
    case "seconds": return value < 0 ? "—" : formatMicros(value * 1_000_000)
    case "bytes": return formatBytes(value)
    default: return formatCount(value)
  }
}

// A counter's rate over the last refresh interval, in the counter's own unit.
export const formatCounterRate = (name: string, perSec: number): string =>
  metricUnit(name) === "bytes" ? `${formatBytes(perSec)}/s` : formatRate(perSec)

export interface GaugeSummary {
  value: number
  // The node holding `value`; null when every node reports it.
  node: string | null
}

// The value a per-node gauge's row leads with: the highest, which is the busiest queue, the
// stalest cluster map or the latest completed run, or the one value every node shares.
export function summarizeGauge(values: Record<string, number>): GaugeSummary | null {
  const entries = Object.entries(values)
  if (entries.length === 0) return null
  const [node, value] = entries.reduce((top, entry) => (entry[1] > top[1] ? entry : top))
  return { value, node: entries.every(([, v]) => v === value) ? null : node }
}

// The bucket bound at or below which the q-th observation falls; Infinity when it falls past the
// last finite bound, null without observations. Bounds double, so this is within a factor of two.
export function histogramQuantile(histogram: TsHistogram, q: number): number | null {
  if (histogram.count <= 0) return null
  const rank = q * histogram.count
  return histogram.buckets.find((bucket) => bucket.count >= rank)?.le ?? Infinity
}

export function formatQuantile(name: string, histogram: TsHistogram, q: number): string {
  const bound = histogramQuantile(histogram, q)
  if (bound == null) return "—"
  if (bound === Infinity) {
    const last = histogram.buckets.at(-1)
    return last ? `> ${formatMetricValue(name, last.le)}` : "—"
  }
  return `≤ ${formatMetricValue(name, bound)}`
}

export interface HistogramRow {
  // Inclusive bounds.
  from: number
  to: number
  label: string
  count: number
  bytes: number
  // Percentage of all strings.
  share: number
}

// STRINGPOOLSTATS keys its histograms by exact refcount or byte size, which can mean thousands of
// rows. Power-of-two ranges (1, 2–3, 4–7, …) keep the table short while preserving the shape.
export function bucketPowersOfTwo(histogram: StringPoolBucketBy[]): HistogramRow[] {
  const buckets = new Map<number, { count: number; bytes: number }>()
  for (const { key, bucket } of histogram) {
    const exp = key < 1 ? 0 : Math.floor(Math.log2(key))
    const acc = buckets.get(exp) ?? { count: 0, bytes: 0 }
    acc.count += bucket.count
    acc.bytes += bucket.bytes
    buckets.set(exp, acc)
  }
  const total = [...buckets.values()].reduce((sum, b) => sum + b.count, 0)
  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([exp, { count, bytes }]) => {
      const from = 2 ** exp
      const to = 2 ** (exp + 1) - 1
      return {
        from,
        to,
        label: from === to ? formatCount(from) : `${formatCount(from)}–${formatCount(to)}`,
        count,
        bytes,
        share: total > 0 ? (count / total) * 100 : 0,
      }
    })
}

export function describePoolError(error: { message: string; unsupported: boolean }): string {
  if (error.unsupported) return "This version of valkey-timeseries does not support TS._DEBUG STRINGPOOLSTATS."
  return describeDebugError(error.message, "STRINGPOOLSTATS")
}

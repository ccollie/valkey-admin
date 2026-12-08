import { toReplyEntries } from "./timeseries"

// Module-wide statistics for the valkey-timeseries dashboard. The module (named `ts`) adds INFO
// sections, each field prefixed `ts_`. The dashboard reads three:
//   ts_index             the label index, which belongs to no key, so no per-key MEMORY USAGE or
//                        TS.INFO memoryUsage can show it. Its byte figures cover every database;
//                        each database holding an index also gets a `ts_index_db<N>` line.
//   ts_string_interning  the label string pool every series shares
//   ts_promql            the TS.QUERY / TS.QUERYRANGE worker pool and its parsed-query cache
// Command throughput comes from the standard `commandstats` section (cmdstat_ts.*).
// Every figure is per node: the server asks each primary and the totals are summed here.

export const TS_DASHBOARD = {
  POLL_INTERVAL_MS: 10_000,
  // Points kept for the trend charts (10 minutes at the default interval).
  HISTORY_LENGTH: 60,
  DEFAULT_STRING_POOL_TOP_K: 20,
  MAX_STRING_POOL_TOP_K: 100,
} as const

// Module sections are emitted only when named, never for a bare INFO. Since valkey-timeseries
// reports the index's bytes from a background measurement, ts_index costs no walk of the index;
// older builds walk every database's term dictionary on each call.
export const TS_DASHBOARD_INFO_ARGS = [
  "INFO", "ts_index", "ts_string_interning", "ts_promql", "commandstats",
]
// Whether the module is loaded at all. Every build fills this section, and on older builds,
// unlike ts_index, it costs no walk of the index.
export const TS_MODULE_PROBE_ARGS = ["INFO", "ts_string_interning"]
// Module configs are namespaced by the module name: `ts.ts-encoding`, `ts.debug-mode`, ...
export const TS_CONFIG_ARGS = ["CONFIG", "GET", "ts.*"]
export const TS_CONFIG = {
  DEBUG_MODE: "ts.debug-mode",
  PROMQL_MAX_CONCURRENT: "ts.ts-promql-max-concurrent-queries",
  PROMQL_MAX_QUEUED: "ts.ts-promql-max-queued-queries",
  // 0 means unlimited.
  PROMQL_MAX_SAMPLES_IN_FLIGHT: "ts.ts-promql-max-samples-in-flight",
  // 0 disables the cache.
  PROMQL_QUERY_CACHE_MAX_ENTRIES: "ts.ts-promql-query-cache-max-entries",
} as const

export const clampStringPoolTopK = (topK: number): number =>
  Number.isFinite(topK)
    ? Math.min(Math.max(Math.trunc(topK), 0), TS_DASHBOARD.MAX_STRING_POOL_TOP_K)
    : TS_DASHBOARD.DEFAULT_STRING_POOL_TOP_K

// The module refuses every TS._DEBUG subcommand unless `ts.debug-mode` is on. Each reads the node
// it runs on; the CLUSTER keyword (an error on a standalone server) fans out and combines nodes.
const clusterArg = (cluster: boolean) => (cluster ? ["CLUSTER"] : [])

// STRINGPOOLSTATS walks the whole pool. With CLUSTER it sums one primary per shard.
export const buildStringPoolStatsArgs = (topK: number, cluster = false): string[] =>
  ["TS._DEBUG", "STRINGPOOLSTATS", String(clampStringPoolTopK(topK)), ...clusterArg(cluster)]

// Counters and histograms are summed over every node, replicas included; gauges come per node.
export const buildDebugMetricsArgs = (cluster: boolean): string[] =>
  ["TS._DEBUG", "METRICS", "VERBOSE", ...clusterArg(cluster)]

export const TS_DEBUG_INFLIGHT_ARGS = ["TS._DEBUG", "INFLIGHT"]
export const TS_DEBUG_LIST_CONFIGS_ARGS = ["TS._DEBUG", "LIST_CONFIGS", "VERBOSE"]

// A command or TS._DEBUG subcommand this server lacks. Glide splits an error reply at its first
// word into a code and a message, so a module reply without an error code ("Unknown subcommand:
// METRICS ...") arrives as "Unknown: subcommand: METRICS ...".
export const isUnknownCommandError = (message: string): boolean =>
  /unknown:?\s+(sub)?command|invalid subcommand/i.test(message)

// String pool target meaning "every primary, summed by the module".
export const STRING_POOL_CLUSTER_TARGET = "cluster"

// Every database's index on the node. The byte figures are estimates; the counts are current.
export interface TsIndexMemory {
  totalBytes: number
  termsBytes: number
  postingsBytes: number
  idToKeyBytes: number
  bookkeepingBytes: number
  // CRoaring's whole heap, counted by its allocator: exact and process-wide, not one of the parts.
  roaringBytes: number
  terms: number
  series: number
  databases: number
  // Unix seconds the last measurement of every database finished, 0 before the first. Null on a
  // build that measures on every INFO instead, whose figures are always current.
  measuredAt: number | null
}

// One database's index, from its `ts_index_db<N>` line: counts read in O(1).
export interface TsDbIndexCounts {
  // Series a read of the database sees: TS.CARD LOCAL on it. Sums exactly over primaries.
  series: number
  // label=value pairs in the database's dictionary. A pair stored on several shards counts once on
  // each, so a sum over primaries overstates the distinct pairs.
  terms: number
  // The database's share of the index bytes, from the same background measurement as the rest of
  // ts_index: an estimate, as old as `measuredAt`. 0 until the database is first measured, and again
  // after a flush or SWAPDB. Sums exactly over primaries. Null on a build whose lines lack it.
  bytes: number | null
}

// How TS.QUERY and TS.QUERYRANGE queries ended, since startup. `failed` includes every reason
// below; a failure without one of them counts only there.
export interface TsPromqlOutcomes {
  succeeded: number
  failed: number
  invalid: number
  timeout: number
  samplesLimit: number
  seriesLimit: number
  replyLimit: number
  overloaded: number
}

export interface TsPromqlQueryCache {
  entries: number
  // Estimated memory charged for the cached parses: module heap outside any key.
  bytes: number
  // Since startup, counted only while the cache is enabled.
  hits: number
  misses: number
  // Since startup: entries dropped to keep the cache within its limits.
  evictions: number
}

export interface TsPromqlPool {
  // False when INFO ts_promql is empty: a build of the module without TS.QUERY / TS.QUERYRANGE.
  // The counts are then zeros that describe nothing.
  available: boolean
  running: number
  queued: number
  // Since startup: queries refused on arrival because the backlog was full.
  rejected: number
  // Since startup: queries abandoned, queued or running, because their client disconnected.
  cancelled: number
  // Charged by running queries and the shard reads served for them against
  // ts-promql-max-samples-in-flight: running totals, not samples resident now.
  samplesInFlight: number
  cache: TsPromqlQueryCache
  outcomes: TsPromqlOutcomes
}

export type TsCommandKind = "ingest" | "write" | "read"

export interface TsCommandStat {
  // Lowercase, as commandstats reports it: "ts.add".
  command: string
  kind: TsCommandKind
  calls: number
  usec: number
  failedCalls: number
  rejectedCalls: number
}

export interface TsModuleStats {
  index: TsIndexMemory
  // Keyed by database number; a database without an index has no entry and no series. Null when
  // the module predates the per-database lines.
  dbIndex: Record<number, TsDbIndexCounts> | null
  internedStrings: number
  // The whole interner. Each series' memoryUsage already carries its share of it, so adding
  // this to the sum of every key's MEMORY USAGE counts it twice.
  internedStringsBytes: number
  promql: TsPromqlPool
  commands: TsCommandStat[]
}

export interface TsNodeStats extends TsModuleStats {
  nodeId: string
}

// Where the module metrics came from: TS._DEBUG METRICS, or the INFO sections that mirror most of
// it when TS._DEBUG is refused (see parseTsInfoMetrics).
export type TsMetricsSource = "debug" | "info"

// The TS._DEBUG reads polled with the INFO sections. Each is null when it was not read: debug
// mode is off, the user lacks the admin ACL category, or the module predates the subcommand.
export interface TsDebugSnapshot {
  // Falls back to INFO when TS._DEBUG METRICS is refused; null only when neither answered.
  metrics: TsMetric[] | null
  metricsSource: TsMetricsSource | null
  // Cluster only: a standalone server never has a request in flight.
  inflight: TsInflightRequest[] | null
  configParams: TsConfigParam[] | null
  // The first refusal, for explaining the missing sections.
  error: string | null
}

export interface TsDashboardSnapshot {
  cluster: boolean
  // The connection's database. Everything else in the snapshot covers every database.
  db: number
  nodes: TsNodeStats[]
  // CONFIG GET ts.* from one node, keyed by the full config name.
  config: Record<string, string>
  debug: TsDebugSnapshot
  takenAt: number
}

// Commands that add samples, so their call rate tracks ingestion.
const INGEST_COMMANDS = new Set(["ts.add", "ts.madd", "ts.incrby", "ts.decrby", "ts.addbulk"])
const WRITE_COMMANDS = new Set([
  "ts.create", "ts.alter", "ts.del", "ts.mdel", "ts.createrule", "ts.deleterule", "ts._restore",
])

export const tsCommandKind = (command: string): TsCommandKind =>
  INGEST_COMMANDS.has(command) ? "ingest" : WRITE_COMMANDS.has(command) ? "write" : "read"

const toCount = (x: unknown): number => {
  const n = Number(x)
  return Number.isFinite(n) ? n : 0
}

// "calls=10,usec=100,usec_per_call=10.00,rejected_calls=0,failed_calls=0"
const parseCommandStatValue = (value: string): Record<string, string> =>
  Object.fromEntries(value.split(",").map((part) => {
    const at = part.indexOf("=")
    return at < 0 ? [part, ""] : [part.slice(0, at), part.slice(at + 1)]
  }))

// Diagnostics (including the dashboard's own string pool analysis), not workload.
const IGNORED_COMMANDS = new Set(["ts._debug"])

function parseCommandStats(fields: Record<string, string>): TsCommandStat[] {
  return Object.entries(fields)
    .filter(([key]) => key.startsWith("cmdstat_ts."))
    .map(([key, value]) => [key.slice("cmdstat_".length), value] as const)
    .filter(([command]) => !IGNORED_COMMANDS.has(command))
    .map(([command, value]) => {
      const stat = parseCommandStatValue(value)
      return {
        command,
        kind: tsCommandKind(command),
        calls: toCount(stat.calls),
        usec: toCount(stat.usec),
        failedCalls: toCount(stat.failed_calls),
        rejectedCalls: toCount(stat.rejected_calls),
      }
    })
    .sort((a, b) => a.command.localeCompare(b.command))
}

// A server without the module answers INFO ts_string_interning with an empty section.
export const hasTsModuleInfo = (fields: Record<string, string>): boolean => "ts_string_interning_strings" in fields

const DB_LINE = /^ts_index_db(\d+)$/
const MEASURED_AT = "ts_index_memory_measured_timestamp_seconds"

// `ts_index_db0:series=121197,terms=6728,bytes=12314582`, one line per database holding an index. The lines came
// with the background measurement, so its timestamp marks a build that writes them; a node with no
// index at all has no line on any build, and so no series in any database.
function parseDbIndex(fields: Record<string, string>): Record<number, TsDbIndexCounts> | null {
  const lines = Object.entries(fields).flatMap(([key, value]) => {
    const db = DB_LINE.exec(key)?.[1]
    return db == null ? [] : [[Number(db), value] as const]
  })
  const supported = lines.length > 0 || MEASURED_AT in fields || fields.ts_index_databases === "0"
  if (!supported) return null
  return Object.fromEntries(lines.map(([db, value]) => {
    const stat = parseCommandStatValue(value)
    return [db, { series: toCount(stat.series), terms: toCount(stat.terms), bytes: "bytes" in stat ? toCount(stat.bytes) : null }]
  }))
}

// One database's counts; null when the module predates the per-database lines. A database with no
// line has no index, and so no series and no bytes.
export const dbIndexCounts = (stats: Pick<TsModuleStats, "dbIndex">, db: number): TsDbIndexCounts | null =>
  stats.dbIndex == null ? null : (stats.dbIndex[db] ?? { series: 0, terms: 0, bytes: 0 })

// Takes the key/value fields of one node's INFO reply (comment and blank lines dropped).
export function parseTsModuleStats(fields: Record<string, string>): TsModuleStats {
  const n = (name: string) => toCount(fields[`ts_${name}`])
  return {
    index: {
      totalBytes: n("index_bytes"),
      termsBytes: n("index_terms_bytes"),
      postingsBytes: n("index_postings_bytes"),
      idToKeyBytes: n("index_id_to_key_bytes"),
      bookkeepingBytes: n("index_bookkeeping_bytes"),
      terms: n("index_terms"),
      series: n("index_series"),
      databases: n("index_databases"),
      roaringBytes: n("index_roaring_bytes"),
      measuredAt: MEASURED_AT in fields ? toCount(fields[MEASURED_AT]) : null,
    },
    dbIndex: parseDbIndex(fields),
    internedStrings: n("string_interning_strings"),
    internedStringsBytes: n("string_interning_bytes"),
    promql: {
      available: Object.keys(fields).some((key) => key.startsWith("ts_promql_")),
      running: n("promql_queries_running"),
      queued: n("promql_queries_queued"),
      rejected: n("promql_queries_rejected_total"),
      cancelled: n("promql_queries_cancelled_total"),
      samplesInFlight: n("promql_samples_in_flight"),
      cache: {
        entries: n("promql_query_cache_entries"),
        bytes: n("promql_query_cache_bytes"),
        hits: n("promql_query_cache_hits_total"),
        misses: n("promql_query_cache_misses_total"),
        evictions: n("promql_query_cache_evictions_total"),
      },
      outcomes: {
        succeeded: n("promql_queries_succeeded_total"),
        failed: n("promql_queries_failed_total"),
        invalid: n("promql_queries_invalid_total"),
        timeout: n("promql_queries_timeout_total"),
        samplesLimit: n("promql_queries_samples_limit_total"),
        seriesLimit: n("promql_queries_series_limit_total"),
        replyLimit: n("promql_queries_reply_limit_total"),
        overloaded: n("promql_queries_overloaded_total"),
      },
    },
    commands: parseCommandStats(fields),
  }
}

export function parseTsConfig(reply: unknown): Record<string, string> {
  return Object.fromEntries(
    toReplyEntries(reply).map(([name, value]) => [name, value == null ? "" : String(value)]),
  )
}

const sumBy = <T>(items: T[], pick: (item: T) => number) =>
  items.reduce((total, item) => total + pick(item), 0)

function mergeCommandStats(perNode: TsCommandStat[][]): TsCommandStat[] {
  const merged = new Map<string, TsCommandStat>()
  for (const stat of perNode.flat()) {
    const prev = merged.get(stat.command)
    merged.set(stat.command, prev
      ? {
        ...prev,
        calls: prev.calls + stat.calls,
        usec: prev.usec + stat.usec,
        failedCalls: prev.failedCalls + stat.failedCalls,
        rejectedCalls: prev.rejectedCalls + stat.rejectedCalls,
      }
      : { ...stat })
  }
  return [...merged.values()].sort((a, b) => a.command.localeCompare(b.command))
}

// Each database's counts summed over the nodes; null unless every node reports them, since a
// missing node's series would go uncounted. A node without the database's line holds none of it,
// but a node whose line lacks `bytes` leaves the database's bytes unknown.
function mergeDbIndex(nodes: TsModuleStats[]): Record<number, TsDbIndexCounts> | null {
  if (nodes.some((node) => node.dbIndex == null)) return null
  const merged: Record<number, TsDbIndexCounts> = {}
  for (const node of nodes) {
    for (const [db, counts] of Object.entries(node.dbIndex!)) {
      const sum = merged[Number(db)] ??= { series: 0, terms: 0, bytes: 0 }
      sum.series += counts.series
      sum.terms += counts.terms
      sum.bytes = sum.bytes == null || counts.bytes == null ? null : sum.bytes + counts.bytes
    }
  }
  return merged
}

// Cluster-wide figures. Each primary indexes and interns only its own slots, so sizes and series
// sum; terms sum too, overstating any term stored on several shards. The same database number spans
// nodes, so `index.databases` counts the union of their database lines, or takes the largest node's
// count on builds without the lines. The memory is as old as the oldest node's measurement.
export function aggregateTsModuleStats(nodes: TsModuleStats[]): TsModuleStats {
  const sumIndex = (pick: (index: TsIndexMemory) => number) => sumBy(nodes, (node) => pick(node.index))
  const sumPromql = (pick: (pool: TsPromqlPool) => number) => sumBy(nodes, (node) => pick(node.promql))
  const sumCache = (pick: (cache: TsPromqlQueryCache) => number) => sumPromql((pool) => pick(pool.cache))
  const sumOutcomes = (pick: (outcomes: TsPromqlOutcomes) => number) => sumPromql((pool) => pick(pool.outcomes))
  const dbIndex = mergeDbIndex(nodes)
  const measured = nodes.flatMap((node) => (node.index.measuredAt == null ? [] : [node.index.measuredAt]))
  return {
    index: {
      totalBytes: sumIndex((i) => i.totalBytes),
      termsBytes: sumIndex((i) => i.termsBytes),
      postingsBytes: sumIndex((i) => i.postingsBytes),
      idToKeyBytes: sumIndex((i) => i.idToKeyBytes),
      bookkeepingBytes: sumIndex((i) => i.bookkeepingBytes),
      terms: sumIndex((i) => i.terms),
      series: sumIndex((i) => i.series),
      databases: dbIndex ? Object.keys(dbIndex).length : Math.max(0, ...nodes.map((node) => node.index.databases)),
      roaringBytes: sumIndex((i) => i.roaringBytes),
      measuredAt: measured.length > 0 ? Math.min(...measured) : null,
    },
    dbIndex,
    internedStrings: sumBy(nodes, (node) => node.internedStrings),
    internedStringsBytes: sumBy(nodes, (node) => node.internedStringsBytes),
    promql: {
      available: nodes.some((node) => node.promql.available),
      running: sumPromql((p) => p.running),
      queued: sumPromql((p) => p.queued),
      rejected: sumPromql((p) => p.rejected),
      cancelled: sumPromql((p) => p.cancelled),
      samplesInFlight: sumPromql((p) => p.samplesInFlight),
      cache: {
        entries: sumCache((c) => c.entries),
        bytes: sumCache((c) => c.bytes),
        hits: sumCache((c) => c.hits),
        misses: sumCache((c) => c.misses),
        evictions: sumCache((c) => c.evictions),
      },
      outcomes: {
        succeeded: sumOutcomes((o) => o.succeeded),
        failed: sumOutcomes((o) => o.failed),
        invalid: sumOutcomes((o) => o.invalid),
        timeout: sumOutcomes((o) => o.timeout),
        samplesLimit: sumOutcomes((o) => o.samplesLimit),
        seriesLimit: sumOutcomes((o) => o.seriesLimit),
        replyLimit: sumOutcomes((o) => o.replyLimit),
        overloaded: sumOutcomes((o) => o.overloaded),
      },
    },
    commands: mergeCommandStats(nodes.map((node) => node.commands)),
  }
}

// --- TS._DEBUG STRINGPOOLSTATS ---------------------------------------------------------------

export interface StringPoolBucket {
  count: number
  bytes: number
  avgSize: number
  allocated: number
  avgAllocated: number
  // Percentage of allocated bytes holding string data.
  utilizationPct: number
}

export interface StringPoolBucketBy {
  // Refcount or size in bytes, depending on the histogram.
  key: number
  bucket: StringPoolBucket
}

export interface StringPoolEntry {
  value: string
  refCount: number
  bytes: number
  allocated: number
}

export interface StringPoolSavings {
  memorySavedBytes: number
  // Against one allocation per reference and nothing else, so it reads near 100% on any label
  // set worth interning; storageSavedPct is the figure to show.
  memorySavedPct: number
  holders: number
  holderSlotBytes: number
  totalStorageBytes: number
  storageSavedPct: number
}

export interface StringPoolStats {
  total: StringPoolBucket
  byRefCount: StringPoolBucketBy[]
  bySize: StringPoolBucketBy[]
  savings: StringPoolSavings
  // Present only when requested with a top-k above zero.
  topByRefCount: StringPoolEntry[]
  topBySize: StringPoolEntry[]
}

export interface StringPoolNodeStats {
  nodeId: string
  stats: StringPoolStats
}

const fieldMap = (reply: unknown) => new Map(toReplyEntries(reply))

function parseBucket(reply: unknown): StringPoolBucket {
  const f = fieldMap(reply)
  return {
    count: toCount(f.get("count")),
    bytes: toCount(f.get("bytes")),
    avgSize: toCount(f.get("avgSize")),
    allocated: toCount(f.get("allocated")),
    avgAllocated: toCount(f.get("avgAllocated")),
    // Named `utilization` before the module settled on a `Pct` suffix for percentages.
    utilizationPct: toCount(f.get("utilizationPct") ?? f.get("utilization")),
  }
}

// [[key, bucket], ...]
const parseHistogram = (reply: unknown): StringPoolBucketBy[] =>
  (Array.isArray(reply) ? reply : [])
    .filter((pair): pair is [unknown, unknown] => Array.isArray(pair) && pair.length === 2)
    .map(([key, bucket]) => ({ key: toCount(key), bucket: parseBucket(bucket) }))
    .sort((a, b) => a.key - b.key)

const parseEntries = (reply: unknown): StringPoolEntry[] =>
  (Array.isArray(reply) ? reply : []).map((entry) => {
    const f = fieldMap(entry)
    return {
      value: String(f.get("value") ?? ""),
      refCount: toCount(f.get("refCount")),
      bytes: toCount(f.get("bytes")),
      allocated: toCount(f.get("allocated")),
    }
  })

function parseSavings(reply: unknown): StringPoolSavings {
  const f = fieldMap(reply)
  return {
    memorySavedBytes: toCount(f.get("memorySavedBytes")),
    memorySavedPct: toCount(f.get("memorySavedPct")),
    holders: toCount(f.get("holders")),
    holderSlotBytes: toCount(f.get("holderSlotBytes")),
    totalStorageBytes: toCount(f.get("totalStorageBytes")),
    storageSavedPct: toCount(f.get("storageSavedPct")),
  }
}

// Positional reply: [total, byRefCount, bySize, savings, topByRefCount?, topBySize?].
export function parseStringPoolStats(reply: unknown): StringPoolStats {
  const parts = Array.isArray(reply) ? reply : []
  return {
    total: parseBucket(parts[0]),
    byRefCount: parseHistogram(parts[1]),
    bySize: parseHistogram(parts[2]),
    savings: parseSavings(parts[3]),
    topByRefCount: parseEntries(parts[4]),
    topBySize: parseEntries(parts[5]),
  }
}

// --- TS._DEBUG METRICS VERBOSE ---------------------------------------------------------------

export type TsMetricKind = "counter" | "gauge" | "histogram"

export interface TsHistogram {
  count: number
  // In the metric's unit: seconds for durations.
  sum: number
  // Finite bounds only, ascending. Counts are cumulative; the +Inf bucket's count is `count`.
  buckets: { le: number; count: number }[]
}

interface TsMetricBase {
  // An OpenMetrics name that starts with its section: "fanout_operations_total".
  name: string
  section: string
  description: string
}

export type TsMetric = TsMetricBase & (
  | { kind: "counter"; value: number }
  // With CLUSTER a gauge holds one value per node address, since summing would hide which node
  // a refresh interval or queue depth describes.
  | { kind: "gauge"; value: number | Record<string, number> }
  | { kind: "histogram"; value: TsHistogram }
)

const isScalar = (x: unknown) => x == null || typeof x === "number" || typeof x === "string" || typeof x === "bigint"

function parseHistogramValue(reply: unknown): TsHistogram {
  const f = fieldMap(reply)
  const buckets = (Array.isArray(f.get("buckets")) ? f.get("buckets") as unknown[] : [])
    .filter((pair): pair is [unknown, unknown] => Array.isArray(pair) && pair.length === 2)
    .map(([le, count]) => ({ le: toCount(le), count: toCount(count) }))
    .sort((a, b) => a.le - b.le)
  return { count: toCount(f.get("count")), sum: toCount(f.get("sum")), buckets }
}

function parseMetric(reply: unknown): TsMetric | null {
  const f = fieldMap(reply)
  const name = String(f.get("name") ?? "")
  if (!name) return null
  const base = { name, section: String(f.get("section") ?? ""), description: String(f.get("description") ?? "") }
  const value = f.get("value")
  switch (String(f.get("kind") ?? "")) {
    case "counter":
      return { ...base, kind: "counter", value: toCount(value) }
    case "histogram":
      return { ...base, kind: "histogram", value: parseHistogramValue(value) }
    default:
      return {
        ...base,
        kind: "gauge",
        value: isScalar(value)
          ? toCount(value)
          : Object.fromEntries(toReplyEntries(value).map(([node, v]) => [node, toCount(v)])),
      }
  }
}

// An array with one map per metric, in the module's order: by section, then by name.
export const parseTsMetrics = (reply: unknown): TsMetric[] =>
  (Array.isArray(reply) ? reply : []).map(parseMetric).filter((m): m is TsMetric => m != null)

// --- INFO fallback for TS._DEBUG METRICS ------------------------------------------------------

// The METRICS sections the module mirrors into INFO, where neither debug mode nor the admin ACL
// category is needed. INFO leaves out the histograms, the descriptions, and the `exec` and
// `clustermap` sections, and its counters run since startup: METRICS RESET doesn't move them.
export const TS_METRICS_INFO_SECTIONS = [
  "asm", "blocked_read", "chunk", "compaction", "fanout", "index_reconciliation", "rdb", "string_interning", "task",
] as const
export const TS_METRICS_INFO_ARGS = ["INFO", ...TS_METRICS_INFO_SECTIONS.map((section) => `ts_${section}`)]
const METRICS_INFO_SECTIONS = new Set<string>(TS_METRICS_INFO_SECTIONS)

interface InfoMetricField {
  section: string
  name: string
  value: number
}

// One node's raw INFO reply. Each field lands under its `# ts_<section>` header and is named as
// METRICS names it, without the `ts_` prefix; the `_human` renderings are display strings. Other
// sections (ts_index, ts_promql) are not metrics sections and are skipped.
function infoMetricFields(text: string): InfoMetricField[] {
  const fields: InfoMetricField[] = []
  let section: string | null = null
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("#")) {
      const name = /^#\s*ts_(\w+)/.exec(line)?.[1]
      section = name && METRICS_INFO_SECTIONS.has(name) ? name : null
      continue
    }
    const at = line.indexOf(":")
    const key = line.slice(0, at)
    if (section == null || at < 0 || !key.startsWith("ts_") || key.endsWith("_human")) continue
    fields.push({ section, name: key.slice("ts_".length), value: toCount(line.slice(at + 1)) })
  }
  return fields
}

// Every node's INFO metrics in the layout of METRICS VERBOSE: counters (named `_total`) summed,
// and in a cluster each gauge's value an `address => value` map, as METRICS CLUSTER gives it.
// The server asks the primaries, so unlike METRICS CLUSTER the replicas are left out.
export function parseTsInfoMetrics(replies: [nodeId: string, info: string][], cluster: boolean): TsMetric[] {
  const merged = new Map<string, TsMetric>()
  const byAddress = [...replies].sort(([a], [b]) => a.localeCompare(b))
  for (const [nodeId, info] of byAddress) {
    for (const { section, name, value } of infoMetricFields(info)) {
      const base = { name, section, description: "" }
      const prev = merged.get(name)
      if (name.endsWith("_total")) {
        merged.set(name, { ...base, kind: "counter", value: (prev?.kind === "counter" ? prev.value : 0) + value })
      } else if (cluster) {
        const perNode = prev?.kind === "gauge" && typeof prev.value === "object" ? prev.value : {}
        merged.set(name, { ...base, kind: "gauge", value: { ...perNode, [nodeId]: value } })
      } else {
        merged.set(name, { ...base, kind: "gauge", value })
      }
    }
  }
  return [...merged.values()].sort((a, b) => a.section.localeCompare(b.section) || a.name.localeCompare(b.name))
}

// --- TS._DEBUG INFLIGHT ----------------------------------------------------------------------

export interface TsInflightRequest {
  // The coordinating node: a request is in flight only there.
  nodeId: string
  // A string, since ids span the full unsigned 64-bit range.
  id: string
  command: string
  // The database the request was issued in, which the peers select to serve it. Null on a build
  // that does not report it.
  db: number | null
  ageMs: number
  remoteTargets: number
  outstanding: number
}

export const parseTsInflight = (nodeId: string, reply: unknown): TsInflightRequest[] =>
  (Array.isArray(reply) ? reply : []).map((entry) => {
    const f = fieldMap(entry)
    return {
      nodeId,
      id: String(f.get("id") ?? ""),
      command: String(f.get("command") ?? ""),
      db: f.has("db") ? toCount(f.get("db")) : null,
      ageMs: toCount(f.get("ageMs")),
      remoteTargets: toCount(f.get("remoteTargets")),
      outstanding: toCount(f.get("outstanding")),
    }
  })

// --- TS._DEBUG LIST_CONFIGS VERBOSE ----------------------------------------------------------

export interface TsConfigParam {
  // Without the `ts.` prefix CONFIG GET and CONFIG SET use: "ts-encoding".
  name: string
  type: string
  defaultValue: string
  // "none" when unbounded.
  min: string
  max: string
  value: string
  description: string
  mutable: boolean
}

const toText = (x: unknown) => (x == null ? "" : String(x))

export const parseTsConfigParams = (reply: unknown): TsConfigParam[] =>
  (Array.isArray(reply) ? reply : [])
    .map((entry) => {
      const f = fieldMap(entry)
      return {
        name: toText(f.get("name")),
        type: toText(f.get("type")),
        defaultValue: toText(f.get("default")),
        min: toText(f.get("min")),
        max: toText(f.get("max")),
        value: toText(f.get("value")),
        description: toText(f.get("description")),
        mutable: /^(yes|true|1)$/i.test(toText(f.get("mutable"))),
      }
    })
    .filter((param) => param.name !== "")

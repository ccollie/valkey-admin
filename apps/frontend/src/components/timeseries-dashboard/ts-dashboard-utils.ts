import type { StringPoolBucketBy, TsModuleStats } from "@common/src/timeseries-dashboard"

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

// Memory the module holds outside any key: the label index plus the string pool.
export const moduleHeapBytes = (totals: TsModuleStats) => totals.index.totalBytes + totals.internedStringsBytes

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
        "so it is a floor.",
      bytes: totals.index.termsBytes,
    },
    {
      id: "idToKey",
      label: "Series ID → key",
      description:
        "Maps internal series IDs back to key names. Grows with series count and key length. Excludes map node " +
        "overhead, so it is a floor.",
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
  ]
  return rows.map((row) => ({ ...row, share: heap > 0 ? (row.bytes / heap) * 100 : 0 }))
}

export interface ConfigGroup {
  title: string
  entries: [name: string, value: string][]
}

// Grouped on the name without the module's `ts.` namespace.
const bareName = (name: string) => name.replace(/^ts\./, "")

const CONFIG_GROUPS: { title: string; match: (name: string) => boolean }[] = [
  { title: "PromQL", match: (name) => name.startsWith("ts-promql-") },
  { title: "Cluster fan-out", match: (name) => name.startsWith("ts-fanout-") || name.startsWith("ts-cluster-") },
  { title: "Index", match: (name) => name.startsWith("ts-index-") },
  { title: "General", match: () => true },
]

export function groupTsConfig(config: Record<string, string>): ConfigGroup[] {
  const groups = CONFIG_GROUPS.map(({ title }) => ({ title, entries: [] as [string, string][] }))
  for (const entry of Object.entries(config).sort(([a], [b]) => a.localeCompare(b))) {
    groups[CONFIG_GROUPS.findIndex(({ match }) => match(bareName(entry[0])))].entries.push(entry)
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

export const DEBUG_MODE_HINT =
  "String pool analysis uses TS._DEBUG, which the module disables by default. Enable it with " +
  "CONFIG SET ts.debug-mode yes (on every primary in a cluster)."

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
  if (/TS\._DEBUG is disabled/i.test(error.message)) return DEBUG_MODE_HINT
  if (/NOPERM/i.test(error.message)) {
    return "TS._DEBUG is in the admin ACL category, which this user is not allowed to run."
  }
  return error.message
}

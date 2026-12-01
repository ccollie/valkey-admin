import { toReplyEntries } from "./timeseries"
import { type MrangeWindow } from "./timeseries-mrange"
import { parsePromqlValue } from "./timeseries-promql"

// TS.OUTLIERS: one query of the ANOMALIES view, which scores every sample of a single key. Commands
// are built here from the view's fields and replies normalized here, so the server action and the
// UI share one definition of both.

export const OUTLIERS = {
  METHODS: ["zscore", "modified-zscore", "iqr", "esd"] as const,
  DIRECTIONS: ["both", "positive", "negative"] as const,
  // What the module applies when THRESHOLD is left out; shown as the field's placeholder.
  DEFAULT_THRESHOLD: { zscore: 3, "modified-zscore": 3.5, iqr: 1.5 } as const,
  DEFAULT_ALPHA: 0.05,
  MAX_ESD_OUTLIERS: 1000,
  // The payload carries at most this many points of the line; a longer series is decimated. The cap
  // keeps the websocket payload bounded.
  MAX_LINE_POINTS: 100_000,
  // Every anomaly is drawn as a marker, so they are capped on their own; the rest are only counted.
  MAX_ANOMALIES: 10_000,
} as const

export type OutlierMethod = typeof OUTLIERS.METHODS[number]
export type OutlierDirection = typeof OUTLIERS.DIRECTIONS[number]

// Fields are kept as typed, so a half-entered value survives until it is valid. A blank field is
// not sent, so the module's default applies.
export interface OutlierParams {
  // zscore, modified-zscore and iqr.
  threshold: string
  // esd only.
  alpha: string
  maxOutliers: string
  esdVariant: "hybrid" | "classic"
}

export const DEFAULT_OUTLIER_PARAMS: OutlierParams = {
  threshold: "",
  alpha: "",
  maxOutliers: "",
  esdVariant: "hybrid",
}

export interface OutliersCommand {
  // Sent exactly as typed: keys may contain spaces.
  key: string
  method: OutlierMethod
  params: OutlierParams
  direction: OutlierDirection
}

// ---------- Validation ----------

export type OutliersField = "key" | "threshold" | "alpha" | "maxOutliers"
export type OutliersErrors = Partial<Record<OutliersField, string>>

const isNumber = (s: string): boolean => s.trim() !== "" && Number.isFinite(Number(s))

export function validateOutliersCommand(command: OutliersCommand): OutliersErrors {
  const errors: OutliersErrors = {}
  const { method, params } = command

  if (!command.key.trim()) errors.key = "Enter a key"

  // THRESHOLD belongs to the other methods; ALPHA and MAX_OUTLIERS to ESD.
  if (method === "esd") {
    const alpha = params.alpha.trim()
    if (alpha && !(isNumber(alpha) && Number(alpha) > 0 && Number(alpha) < 1)) errors.alpha = "Enter a value between 0 and 1"
    const max = params.maxOutliers.trim()
    if (max && !(/^\d+$/.test(max) && Number(max) >= 1 && Number(max) <= OUTLIERS.MAX_ESD_OUTLIERS)) {
      errors.maxOutliers = `Enter a whole number from 1 to ${OUTLIERS.MAX_ESD_OUTLIERS}`
    }
  } else {
    const threshold = params.threshold.trim()
    if (threshold && !(isNumber(threshold) && Number(threshold) > 0)) errors.threshold = "Enter a number greater than 0"
  }

  return errors
}

// ---------- Command ----------

// TS.OUTLIERS key from to METHOD <method> [options] DIRECTION <direction> OUTPUT FULL. FULL returns
// every sample with its score and signal, plus the method's fences. Expects a command that passed validation.
export function buildOutliersArgs(command: OutliersCommand, window: MrangeWindow): string[] {
  const { method, params } = command
  const args = ["TS.OUTLIERS", command.key, window.from, window.to, "METHOD", method.toUpperCase()]

  if (method === "esd") {
    if (params.alpha.trim()) args.push("ALPHA", params.alpha.trim())
    if (params.maxOutliers.trim()) args.push("MAX_OUTLIERS", params.maxOutliers.trim())
    args.push(params.esdVariant.toUpperCase())
  } else if (params.threshold.trim()) {
    args.push("THRESHOLD", params.threshold.trim())
  }

  args.push("DIRECTION", command.direction.toUpperCase(), "OUTPUT", "FULL")
  return args
}

// ---------- Reply ----------

// signal is 1 for a positive anomaly, -1 for a negative one, and 0 for a sample the module does not
// flag. The module zeroes the signal of a sample that falls outside the requested DIRECTION but still
// reports its raw score, so a score past the method's boundary (0.5) is not enough to call a sample
// an anomaly: only a non-zero signal is. value and score are null for a NaN or ±Inf sample, which JSON cannot carry.
export interface OutlierSample {
  t: number
  value: number | null
  score: number | null
  signal: -1 | 0 | 1
}

// The normal band of a fence method: the lower and upper fence around the center line. ESD has none.
export interface OutlierFences {
  lower: number | null
  upper: number | null
  center: number | null
}

export interface OutliersResult {
  method: string
  direction: string
  samples: OutlierSample[]
  // What the module applied, as strings. Flags such as hybrid appear as "1".
  parameters: Record<string, string>
  fences: OutlierFences | null
}

// Map keys are lowercased so a lookup does not depend on the module's casing.
const toLowerEntries = (reply: unknown): Map<string, unknown> =>
  new Map(toReplyEntries(reply).map(([k, v]) => [k.toLowerCase(), v]))

// RESP3 doubles arrive as numbers (NaN included); RESP2 sends strings such as "nan".
const toFinite = (x: unknown): number | null => {
  const n = typeof x === "number" ? x : parsePromqlValue(String(x))
  return Number.isFinite(n) ? n : null
}

// [timestamp, value, score, signal]: score comes before signal, the reverse of OUTPUT SIMPLE.
function toOutlierSample(row: unknown): OutlierSample | null {
  if (!Array.isArray(row) || row.length < 4) return null
  const t = Number(row[0])
  if (!Number.isFinite(t)) return null
  const signal = Number(row[3])
  return { t, value: toFinite(row[1]), score: toFinite(row[2]), signal: signal > 0 ? 1 : signal < 0 ? -1 : 0 }
}

function toFences(methodInfo: unknown): OutlierFences | null {
  const info = toLowerEntries(methodInfo)
  if (!info.has("lower_fence") && !info.has("upper_fence")) return null
  const read = (name: string): number | null => (info.has(name) ? toFinite(info.get(name)) : null)
  return { lower: read("lower_fence"), upper: read("upper_fence"), center: read("center_line") }
}

// RESP2 is a flat [key, value, …] array; RESP3 a map, which Glide may surface as an object, a Map,
// or { key, value }[] records.
export function parseOutliersFullReply(reply: unknown): OutliersResult {
  const fields = toLowerEntries(reply)
  const rawSamples = fields.get("samples")
  return {
    method: String(fields.get("method") ?? "").toLowerCase(),
    direction: String(fields.get("direction") ?? "").toLowerCase(),
    samples: Array.isArray(rawSamples) ? rawSamples.map(toOutlierSample).filter((s): s is OutlierSample => s !== null) : [],
    parameters: Object.fromEntries([...toLowerEntries(fields.get("parameters"))].map(([k, v]) => [k, v == null ? "" : String(v)])),
    fences: toFences(fields.get("method_info")),
  }
}

// ---------- Payload ----------

// An anomaly is a sample the module flagged in the chosen DIRECTION, which is what a non-zero signal
// means. The score is not the test: under POSITIVE a sample below normal can score high with signal 0.
export const isAnomaly = (s: OutlierSample): s is OutlierSample & { score: number; signal: -1 | 1 } =>
  s.signal !== 0 && s.score !== null

// Thins a series to about maxPoints without losing its shape: the samples are split into equal
// buckets and each keeps its first, lowest, highest, and last sample (four per bucket). Only finite
// values count for the lowest and highest. A series within maxPoints is returned as is.
export function decimateMinMax(samples: OutlierSample[], maxPoints: number): OutlierSample[] {
  if (samples.length <= maxPoints) return samples

  const buckets = Math.max(1, Math.floor(maxPoints / 4))
  const size = Math.ceil(samples.length / buckets)
  const kept: OutlierSample[] = []

  for (let start = 0; start < samples.length; start += size) {
    const end = Math.min(start + size, samples.length) - 1
    let min = -1
    let max = -1
    for (let i = start; i <= end; i++) {
      const value = samples[i].value
      if (value === null) continue
      if (min < 0 || value < (samples[min].value as number)) min = i
      if (max < 0 || value > (samples[max].value as number)) max = i
    }
    // A set drops the duplicates (a bucket's first can also be its lowest); sorting restores time order.
    const indices = [...new Set([start, min, max, end].filter((i) => i >= 0))].sort((a, b) => a - b)
    for (const i of indices) kept.push(samples[i])
  }
  return kept
}

export interface Anomaly {
  t: number
  value: number
  score: number
  signal: -1 | 1
}

// What the server sends to the page: the line, the anomalies marked on it, and the counts that say
// what was left out.
export interface OutliersPayload {
  method: string
  direction: string
  parameters: Record<string, string>
  fences: OutlierFences | null
  // The line, possibly decimated.
  points: [t: number, v: number | null][]
  // In time order, at most MAX_ANOMALIES.
  anomalies: Anomaly[]
  // Before any cap.
  sampleCount: number
  anomalyCount: number
  decimated: boolean
  anomaliesTruncated: boolean
}

// Anomalies are taken from every sample, not from the decimated line, so none is lost to decimation.
export function toOutliersPayload(result: OutliersResult): OutliersPayload {
  const { samples } = result
  const anomalies: Anomaly[] = []
  let anomalyCount = 0
  for (const s of samples) {
    if (!isAnomaly(s) || s.value === null) continue
    anomalyCount++
    if (anomalies.length < OUTLIERS.MAX_ANOMALIES) anomalies.push({ t: s.t, value: s.value, score: s.score, signal: s.signal })
  }

  return {
    method: result.method,
    direction: result.direction,
    parameters: result.parameters,
    fences: result.fences,
    points: decimateMinMax(samples, OUTLIERS.MAX_LINE_POINTS).map((s) => [s.t, s.value]),
    anomalies,
    sampleCount: samples.length,
    anomalyCount,
    decimated: samples.length > OUTLIERS.MAX_LINE_POINTS,
    anomaliesTruncated: anomalyCount > OUTLIERS.MAX_ANOMALIES,
  }
}

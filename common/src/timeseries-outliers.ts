import { toReplyEntries } from "./timeseries"
import { type MrangeWindow } from "./timeseries-mrange"
import { parsePromqlValue } from "./timeseries-promql"

// TS.OUTLIERS: one query of the ANOMALIES view, which scores every sample of a single key. Commands
// are built here from the view's fields and replies normalized here, so the server action and the
// UI share one definition of both.

export const OUTLIERS = {
  METHODS: [
    "zscore", "modified-zscore", "smoothed-zscore", "iqr", "mad", "double-mad", "esd", "ewma", "cusum", "rcf",
  ] as const,
  DIRECTIONS: ["both", "positive", "negative"] as const,
  // What the module applies when an option is left out; shown as the field's placeholder. These are
  // the module's code defaults, which for SMOOTHED-ZSCORE differ from its command docs.
  DEFAULT_THRESHOLD: {
    zscore: 3, "modified-zscore": 3.5, "smoothed-zscore": 3.5, iqr: 1.5, mad: 3, "double-mad": 3, rcf: 3,
  } as const,
  DEFAULT_ESD_ALPHA: 0.05,
  DEFAULT_EWMA_ALPHA: 0.3,
  DEFAULT_SMOOTHED_LAG: 10,
  DEFAULT_SMOOTHED_INFLUENCE: 0,
  // The quantile estimators MAD and DOUBLE-MAD accept (ESTIMATOR); the module defaults to invariant.
  ESTIMATORS: ["invariant", "simple", "harrell-davis"] as const,
  MAX_ESD_OUTLIERS: 1000,
  // RCF's resource options, with the bounds the module enforces. It also caps their product, since the
  // forest's memory grows with it.
  RCF: {
    NUM_TREES: { min: 1, max: 512, default: 100 },
    SAMPLE_SIZE: { min: 2, max: 4096, default: 256 },
    SHINGLE_SIZE: { min: 1, max: 128, default: 1 },
    MAX_BUDGET: 16 * 1024 * 1024,
    MAX_CONTAMINATION: 0.5,
  },
  // The payload carries at most this many points of the line; a longer series is decimated. The cap
  // keeps the websocket payload bounded.
  MAX_LINE_POINTS: 100_000,
  // Every anomaly is drawn as a marker, so they are capped on their own; the rest are only counted.
  MAX_ANOMALIES: 10_000,
} as const

export type OutlierMethod = typeof OUTLIERS.METHODS[number]
export type OutlierDirection = typeof OUTLIERS.DIRECTIONS[number]
export type OutlierEstimator = typeof OUTLIERS.ESTIMATORS[number]
// The methods that take a THRESHOLD. RCF takes one too, unless it is given CONTAMINATION instead.
export type OutlierThresholdMethod = keyof typeof OUTLIERS.DEFAULT_THRESHOLD
// How RCF turns its scores into anomalies: past a number of standard deviations, or the top fraction.
export type RcfCutoff = "threshold" | "contamination"

// Fields are kept as typed, so a half-entered value survives until it is valid. A blank field is
// not sent, so the module's default applies.
export interface OutlierParams {
  // zscore, modified-zscore, smoothed-zscore, iqr, mad, double-mad, and rcf under the threshold cutoff.
  threshold: string
  // esd and ewma, with a different default and range for each.
  alpha: string
  // esd only.
  maxOutliers: string
  // mad and double-mad only. Always sent, since a select always has a value.
  estimator: OutlierEstimator
  // smoothed-zscore only.
  lag: string
  influence: string
  // rcf only. The cutoff picks whether threshold or contamination is sent; it is not sent itself.
  numTrees: string
  sampleSize: string
  rcfCutoff: RcfCutoff
  contamination: string
  shingleSize: string
  outputAfter: string
  decay: string
}

export const DEFAULT_OUTLIER_PARAMS: OutlierParams = {
  threshold: "",
  alpha: "",
  maxOutliers: "",
  estimator: "invariant",
  lag: "",
  influence: "",
  numTrees: "",
  sampleSize: "",
  rcfCutoff: "threshold",
  contamination: "",
  shingleSize: "",
  outputAfter: "",
  decay: "",
}

// CUSUM takes no options.
export const hasThreshold = (method: OutlierMethod): method is OutlierThresholdMethod =>
  method in OUTLIERS.DEFAULT_THRESHOLD

export interface OutliersCommand {
  // Sent exactly as typed: keys may contain spaces.
  key: string
  method: OutlierMethod
  params: OutlierParams
  direction: OutlierDirection
}

// ---------- Validation ----------

export type OutliersField =
  | "key" | "threshold" | "alpha" | "maxOutliers" | "lag" | "influence"
  | "numTrees" | "sampleSize" | "contamination" | "shingleSize" | "outputAfter" | "decay"
export type OutliersErrors = Partial<Record<OutliersField, string>>

const isNumber = (s: string): boolean => s.trim() !== "" && Number.isFinite(Number(s))
const isWhole = (s: string, min: number, max = Number.MAX_SAFE_INTEGER): boolean =>
  /^\d+$/.test(s) && Number(s) >= min && Number(s) <= max

// The checks shared by the threshold methods: blank, or a number above 0.
function checkThreshold(params: OutlierParams, errors: OutliersErrors) {
  const threshold = params.threshold.trim()
  if (threshold && !(isNumber(threshold) && Number(threshold) > 0)) errors.threshold = "Enter a number greater than 0"
}

function checkRcf(params: OutlierParams, errors: OutliersErrors) {
  const { NUM_TREES, SAMPLE_SIZE, SHINGLE_SIZE, MAX_BUDGET, MAX_CONTAMINATION } = OUTLIERS.RCF
  const whole = (field: "numTrees" | "sampleSize" | "shingleSize", bounds: { min: number; max: number }) => {
    const value = params[field].trim()
    if (value && !isWhole(value, bounds.min, bounds.max)) errors[field] = `Enter a whole number from ${bounds.min} to ${bounds.max}`
  }
  whole("numTrees", NUM_TREES)
  whole("sampleSize", SAMPLE_SIZE)
  whole("shingleSize", SHINGLE_SIZE)

  // The module rejects a forest whose trees × sample size × shingle size is over its budget. Only the
  // shingle size can take it there, so the message goes on that field.
  if (!errors.numTrees && !errors.sampleSize && !errors.shingleSize) {
    const size = (field: "numTrees" | "sampleSize" | "shingleSize", fallback: number) =>
      params[field].trim() ? Number(params[field]) : fallback
    const budget = size("numTrees", NUM_TREES.default) * size("sampleSize", SAMPLE_SIZE.default) * size("shingleSize", SHINGLE_SIZE.default)
    if (budget > MAX_BUDGET) {
      errors.shingleSize = `Too large: trees × sample size × shingle size must be at most ${MAX_BUDGET.toLocaleString("en-US")}`
    }
  }

  if (params.rcfCutoff === "contamination") {
    const contamination = params.contamination.trim()
    if (!contamination) errors.contamination = "Enter the share of samples expected to be anomalies"
    else if (!(isNumber(contamination) && Number(contamination) > 0 && Number(contamination) <= MAX_CONTAMINATION)) {
      errors.contamination = `Enter a value above 0, up to ${MAX_CONTAMINATION}`
    }
  } else {
    checkThreshold(params, errors)
  }

  const outputAfter = params.outputAfter.trim()
  if (outputAfter && !isWhole(outputAfter, 1)) errors.outputAfter = "Enter a whole number of 1 or more"
  const decay = params.decay.trim()
  if (decay && !(isNumber(decay) && Number(decay) >= 0 && Number(decay) <= 1)) errors.decay = "Enter a value from 0 to 1"
}

export function validateOutliersCommand(command: OutliersCommand): OutliersErrors {
  const errors: OutliersErrors = {}
  const { method, params } = command

  if (!command.key.trim()) errors.key = "Enter a key"

  // ALPHA and MAX_OUTLIERS belong to ESD, ALPHA alone to EWMA, nothing to CUSUM, and THRESHOLD to
  // the other methods, along with LAG and INFLUENCE for SMOOTHED-ZSCORE and RCF's own options.
  if (method === "esd") {
    const alpha = params.alpha.trim()
    if (alpha && !(isNumber(alpha) && Number(alpha) > 0 && Number(alpha) < 1)) errors.alpha = "Enter a value between 0 and 1"
    const max = params.maxOutliers.trim()
    if (max && !(/^\d+$/.test(max) && Number(max) >= 1 && Number(max) <= OUTLIERS.MAX_ESD_OUTLIERS)) {
      errors.maxOutliers = `Enter a whole number from 1 to ${OUTLIERS.MAX_ESD_OUTLIERS}`
    }
  } else if (method === "ewma") {
    // Unlike ESD's, EWMA's alpha may be 1.
    const alpha = params.alpha.trim()
    if (alpha && !(isNumber(alpha) && Number(alpha) > 0 && Number(alpha) <= 1)) errors.alpha = "Enter a value above 0, up to 1"
  } else if (method === "rcf") {
    checkRcf(params, errors)
  } else if (method !== "cusum") {
    checkThreshold(params, errors)
    if (method === "smoothed-zscore") {
      const lag = params.lag.trim()
      if (lag && !isWhole(lag, 1)) errors.lag = "Enter a whole number of 1 or more"
      // Unlike ALPHA, INFLUENCE may be 0: the anomalies then leave the moving average untouched.
      const influence = params.influence.trim()
      if (influence && !(isNumber(influence) && Number(influence) >= 0 && Number(influence) <= 1)) {
        errors.influence = "Enter a value from 0 to 1"
      }
    }
  }

  return errors
}

// ---------- Command ----------

// TS.OUTLIERS key from to METHOD <method> [options] DIRECTION <direction> OUTPUT FULL. FULL returns
// every sample with its score and signal, plus the method's fences or control limits. Expects a command
// that passed validation.
export function buildOutliersArgs(command: OutliersCommand, window: MrangeWindow): string[] {
  const { method, params } = command
  const args = ["TS.OUTLIERS", command.key, window.from, window.to, "METHOD", method.toUpperCase()]

  if (method === "esd") {
    if (params.alpha.trim()) args.push("ALPHA", params.alpha.trim())
    if (params.maxOutliers.trim()) args.push("MAX_OUTLIERS", params.maxOutliers.trim())
  } else if (method === "ewma") {
    if (params.alpha.trim()) args.push("ALPHA", params.alpha.trim())
  } else if (method === "rcf") {
    // The order of the module's docs. THRESHOLD and CONTAMINATION are alternatives; the cutoff picks one.
    const push = (option: string, value: string) => {
      if (value.trim()) args.push(option, value.trim())
    }
    push("NUM_TREES", params.numTrees)
    push("SAMPLE_SIZE", params.sampleSize)
    if (params.rcfCutoff === "contamination") push("CONTAMINATION", params.contamination)
    else push("THRESHOLD", params.threshold)
    push("SHINGLE_SIZE", params.shingleSize)
    push("OUTPUT_AFTER", params.outputAfter)
    push("DECAY", params.decay)
  } else if (method !== "cusum") {
    // The module's order: ESTIMATOR, then THRESHOLD, then LAG and INFLUENCE.
    if (method === "mad" || method === "double-mad") args.push("ESTIMATOR", params.estimator.toUpperCase())
    if (params.threshold.trim()) args.push("THRESHOLD", params.threshold.trim())
    if (method === "smoothed-zscore") {
      if (params.lag.trim()) args.push("LAG", params.lag.trim())
      if (params.influence.trim()) args.push("INFLUENCE", params.influence.trim())
    }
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

// The normal band of a fence method: the lower and upper fence around the center line. ESD, EWMA,
// CUSUM, SMOOTHED-ZSCORE and RCF have none.
export interface OutlierFences {
  lower: number | null
  upper: number | null
  center: number | null
}

// EWMA's and CUSUM's control limits around the center line. They bound the method's statistic, not
// the raw samples, which routinely sit outside them without being flagged, so they are not a band to
// draw around the line. CUSUM reports them as offsets (±decision interval) from the center line.
export interface OutlierControlLimits {
  lower: number | null
  upper: number | null
  center: number | null
}

export interface OutliersResult {
  method: string
  direction: string
  samples: OutlierSample[]
  // What the module applied, as strings. Flags appear as "1".
  parameters: Record<string, string>
  fences: OutlierFences | null
  // EWMA and CUSUM only.
  controlLimits: OutlierControlLimits | null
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

// control_limits is a two-element [lower, upper] array, of strings in RESP2 and numbers in RESP3.
function toControlLimits(methodInfo: unknown): OutlierControlLimits | null {
  const info = toLowerEntries(methodInfo)
  if (!info.has("control_limits")) return null
  const limits = info.get("control_limits")
  const at = (i: number): number | null => (Array.isArray(limits) && i < limits.length ? toFinite(limits[i]) : null)
  return { lower: at(0), upper: at(1), center: info.has("center_line") ? toFinite(info.get("center_line")) : null }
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
    controlLimits: toControlLimits(fields.get("method_info")),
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
  controlLimits: OutlierControlLimits | null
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
    controlLimits: result.controlLimits,
    points: decimateMinMax(samples, OUTLIERS.MAX_LINE_POINTS).map((s) => [s.t, s.value]),
    anomalies,
    sampleCount: samples.length,
    anomalyCount,
    decimated: samples.length > OUTLIERS.MAX_LINE_POINTS,
    anomaliesTruncated: anomalyCount > OUTLIERS.MAX_ANOMALIES,
  }
}

import { describe, it } from "node:test"
import assert from "node:assert"
import {
  DEFAULT_OUTLIER_PARAMS,
  OUTLIERS,
  buildOutliersArgs,
  decimateMinMax,
  isAnomaly,
  parseOutliersFullReply,
  toOutliersPayload,
  validateOutliersCommand,
  type OutlierSample,
  type OutliersCommand,
  type OutliersResult
} from "../timeseries-outliers"

const cmd = (over: Partial<OutliersCommand> = {}): OutliersCommand =>
  ({ key: "cpu:1", method: "zscore", params: DEFAULT_OUTLIER_PARAMS, direction: "both", ...over })
const W = { from: "1000", to: "2000" }

describe("OUTLIERS", () => {
  it("lists the methods in the Method select's order, with their defaults", () => {
    assert.deepStrictEqual(OUTLIERS.METHODS,
      ["zscore", "modified-zscore", "smoothed-zscore", "iqr", "mad", "double-mad", "esd", "ewma", "cusum", "rcf"])
    assert.deepStrictEqual(OUTLIERS.DEFAULT_THRESHOLD,
      { zscore: 3, "modified-zscore": 3.5, "smoothed-zscore": 3.5, iqr: 1.5, mad: 3, "double-mad": 3, rcf: 3 })
    assert.strictEqual(OUTLIERS.DEFAULT_SMOOTHED_LAG, 10)
    assert.strictEqual(OUTLIERS.DEFAULT_SMOOTHED_INFLUENCE, 0)
    assert.strictEqual(OUTLIERS.DEFAULT_ESD_ALPHA, 0.05)
    assert.strictEqual(OUTLIERS.DEFAULT_EWMA_ALPHA, 0.3)
    assert.deepStrictEqual(OUTLIERS.ESTIMATORS, ["invariant", "simple", "harrell-davis"])
    assert.strictEqual(DEFAULT_OUTLIER_PARAMS.estimator, "invariant")
  })
})

describe("buildOutliersArgs", () => {
  it("builds the default ZSCORE command with FULL output", () =>
    assert.deepStrictEqual(buildOutliersArgs(cmd(), W),
      ["TS.OUTLIERS", "cpu:1", "1000", "2000", "METHOD", "ZSCORE", "DIRECTION", "BOTH", "OUTPUT", "FULL"]))

  it("sends THRESHOLD only when typed", () => {
    assert.deepStrictEqual(
      buildOutliersArgs(cmd({ method: "iqr", params: { ...DEFAULT_OUTLIER_PARAMS, threshold: " 2 " } }), W).slice(4, 8),
      ["METHOD", "IQR", "THRESHOLD", "2"])
    assert.deepStrictEqual(buildOutliersArgs(cmd({ method: "iqr" }), W).slice(4, 8),
      ["METHOD", "IQR", "DIRECTION", "BOTH"])
  })

  it("uses MODIFIED-ZSCORE as the method token", () =>
    assert.deepStrictEqual(buildOutliersArgs(cmd({ method: "modified-zscore" }), W).slice(4, 6),
      ["METHOD", "MODIFIED-ZSCORE"]))

  it("builds ESD with ALPHA and MAX_OUTLIERS", () => {
    // The threshold is ignored for ESD.
    const params = { ...DEFAULT_OUTLIER_PARAMS, threshold: "9", alpha: "0.01", maxOutliers: "5" }
    assert.deepStrictEqual(buildOutliersArgs(cmd({ method: "esd", params }), W).slice(4, 11),
      ["METHOD", "ESD", "ALPHA", "0.01", "MAX_OUTLIERS", "5", "DIRECTION"])
  })

  it("sends no ESD options when none is typed, and no HYBRID or CLASSIC", () =>
    assert.deepStrictEqual(buildOutliersArgs(cmd({ method: "esd" }), W),
      ["TS.OUTLIERS", "cpu:1", "1000", "2000", "METHOD", "ESD", "DIRECTION", "BOTH", "OUTPUT", "FULL"]))

  it("ignores ESD fields for the other methods", () =>
    assert.deepStrictEqual(
      buildOutliersArgs(cmd({ params: { ...DEFAULT_OUTLIER_PARAMS, alpha: "0.01", maxOutliers: "5" } }), W),
      ["TS.OUTLIERS", "cpu:1", "1000", "2000", "METHOD", "ZSCORE", "DIRECTION", "BOTH", "OUTPUT", "FULL"]))

  for (const [method, token] of [["mad", "MAD"], ["double-mad", "DOUBLE-MAD"]] as const) {
    it(`builds ${token} with ESTIMATOR, then THRESHOLD when typed`, () => {
      const params = { ...DEFAULT_OUTLIER_PARAMS, threshold: " 2.5 ", estimator: "harrell-davis" } as const
      assert.deepStrictEqual(buildOutliersArgs(cmd({ method, params }), W),
        ["TS.OUTLIERS", "cpu:1", "1000", "2000", "METHOD", token, "ESTIMATOR", "HARRELL-DAVIS", "THRESHOLD", "2.5",
          "DIRECTION", "BOTH", "OUTPUT", "FULL"])
    })

    it(`always sends the estimator for ${token}, and no THRESHOLD when blank`, () =>
      assert.deepStrictEqual(buildOutliersArgs(cmd({ method }), W),
        ["TS.OUTLIERS", "cpu:1", "1000", "2000", "METHOD", token, "ESTIMATOR", "INVARIANT", "DIRECTION", "BOTH", "OUTPUT", "FULL"]))
  }

  it("builds EWMA with ALPHA when typed, and ignores the other methods' fields", () => {
    const params = { ...DEFAULT_OUTLIER_PARAMS, threshold: "9", alpha: " 0.5 ", maxOutliers: "5", estimator: "simple" } as const
    assert.deepStrictEqual(buildOutliersArgs(cmd({ method: "ewma", params }), W),
      ["TS.OUTLIERS", "cpu:1", "1000", "2000", "METHOD", "EWMA", "ALPHA", "0.5", "DIRECTION", "BOTH", "OUTPUT", "FULL"])
    assert.deepStrictEqual(buildOutliersArgs(cmd({ method: "ewma" }), W),
      ["TS.OUTLIERS", "cpu:1", "1000", "2000", "METHOD", "EWMA", "DIRECTION", "BOTH", "OUTPUT", "FULL"])
  })

  it("sends no ESTIMATOR for the methods that do not take one", () => {
    const params = { ...DEFAULT_OUTLIER_PARAMS, estimator: "simple" } as const
    for (const method of ["zscore", "modified-zscore", "smoothed-zscore", "iqr", "esd", "ewma", "cusum", "rcf"] as const) {
      assert.ok(!buildOutliersArgs(cmd({ method, params }), W).includes("ESTIMATOR"), method)
    }
  })

  it("builds CUSUM with no options, whatever is typed", () => {
    const params = { ...DEFAULT_OUTLIER_PARAMS, threshold: "9", alpha: "0.5", lag: "3", numTrees: "50" }
    assert.deepStrictEqual(buildOutliersArgs(cmd({ method: "cusum", params }), W),
      ["TS.OUTLIERS", "cpu:1", "1000", "2000", "METHOD", "CUSUM", "DIRECTION", "BOTH", "OUTPUT", "FULL"])
  })

  it("builds SMOOTHED-ZSCORE with THRESHOLD, LAG and INFLUENCE when typed", () => {
    const params = { ...DEFAULT_OUTLIER_PARAMS, threshold: " 3 ", lag: " 20 ", influence: "0", alpha: "0.5" }
    assert.deepStrictEqual(buildOutliersArgs(cmd({ method: "smoothed-zscore", params }), W),
      ["TS.OUTLIERS", "cpu:1", "1000", "2000", "METHOD", "SMOOTHED-ZSCORE", "THRESHOLD", "3", "LAG", "20", "INFLUENCE", "0",
        "DIRECTION", "BOTH", "OUTPUT", "FULL"])
    assert.deepStrictEqual(buildOutliersArgs(cmd({ method: "smoothed-zscore" }), W).slice(4, 8),
      ["METHOD", "SMOOTHED-ZSCORE", "DIRECTION", "BOTH"])
  })

  it("sends LAG and INFLUENCE only for SMOOTHED-ZSCORE", () => {
    const params = { ...DEFAULT_OUTLIER_PARAMS, lag: "20", influence: "0.5" }
    for (const method of ["zscore", "modified-zscore", "iqr", "mad"] as const) {
      const args = buildOutliersArgs(cmd({ method, params }), W)
      assert.ok(!args.includes("LAG") && !args.includes("INFLUENCE"), method)
    }
  })

  it("builds RCF with its options in the module's order", () => {
    const params = {
      ...DEFAULT_OUTLIER_PARAMS,
      numTrees: "150", sampleSize: "512", threshold: "2.5", shingleSize: "8", outputAfter: "64", decay: "0.01", contamination: "0.1",
    }
    assert.deepStrictEqual(buildOutliersArgs(cmd({ method: "rcf", params }), W),
      ["TS.OUTLIERS", "cpu:1", "1000", "2000", "METHOD", "RCF", "NUM_TREES", "150", "SAMPLE_SIZE", "512", "THRESHOLD", "2.5",
        "SHINGLE_SIZE", "8", "OUTPUT_AFTER", "64", "DECAY", "0.01", "DIRECTION", "BOTH", "OUTPUT", "FULL"])
  })

  it("sends CONTAMINATION in place of THRESHOLD under the contamination cutoff", () => {
    const params = { ...DEFAULT_OUTLIER_PARAMS, rcfCutoff: "contamination", contamination: " 0.05 ", threshold: "3" } as const
    assert.deepStrictEqual(buildOutliersArgs(cmd({ method: "rcf", params }), W).slice(4, 8),
      ["METHOD", "RCF", "CONTAMINATION", "0.05"])
  })

  it("sends no RCF options when none is typed", () =>
    assert.deepStrictEqual(buildOutliersArgs(cmd({ method: "rcf" }), W),
      ["TS.OUTLIERS", "cpu:1", "1000", "2000", "METHOD", "RCF", "DIRECTION", "BOTH", "OUTPUT", "FULL"]))

  it("sends the direction in uppercase", () =>
    assert.deepStrictEqual(buildOutliersArgs(cmd({ direction: "negative" }), W).slice(6, 8), ["DIRECTION", "NEGATIVE"]))

  it("passes the key exactly as typed, spaces included", () =>
    assert.strictEqual(buildOutliersArgs(cmd({ key: " my key " }), W)[1], " my key "))

  it("keeps - and + for All data", () =>
    assert.deepStrictEqual(buildOutliersArgs(cmd(), { from: "-", to: "+" }).slice(2, 4), ["-", "+"]))
})

describe("validateOutliersCommand", () => {
  const withParams = (method: OutliersCommand["method"], params: Partial<OutliersCommand["params"]>) =>
    cmd({ method, params: { ...DEFAULT_OUTLIER_PARAMS, ...params } })

  it("accepts the defaults", () => assert.deepStrictEqual(validateOutliersCommand(cmd()), {}))

  it("requires a key", () => assert.strictEqual(validateOutliersCommand(cmd({ key: " " })).key, "Enter a key"))

  it("rejects a threshold that is not a number above 0", () => {
    for (const threshold of ["0", "-1", "abc"]) {
      assert.strictEqual(validateOutliersCommand(withParams("zscore", { threshold })).threshold, "Enter a number greater than 0", threshold)
    }
    for (const threshold of ["", "2.5", " 3 "]) {
      assert.strictEqual(validateOutliersCommand(withParams("iqr", { threshold })).threshold, undefined, threshold)
    }
  })

  it("checks the threshold of MAD and Double MAD the same way", () => {
    for (const method of ["mad", "double-mad"] as const) {
      for (const threshold of ["0", "-1", "abc"]) {
        assert.strictEqual(validateOutliersCommand(withParams(method, { threshold })).threshold, "Enter a number greater than 0", threshold)
      }
      for (const threshold of ["", "2.5", " 3 "]) {
        assert.strictEqual(validateOutliersCommand(withParams(method, { threshold })).threshold, undefined, threshold)
      }
    }
  })

  it("rejects an EWMA alpha outside (0, 1], and accepts 1", () => {
    for (const alpha of ["0", "1.5", "-0.1", "abc"]) {
      assert.strictEqual(validateOutliersCommand(withParams("ewma", { alpha })).alpha, "Enter a value above 0, up to 1", alpha)
    }
    for (const alpha of ["", "0.3", "1", " 1 "]) {
      assert.strictEqual(validateOutliersCommand(withParams("ewma", { alpha })).alpha, undefined, alpha)
    }
  })

  it("ignores the threshold and ESD fields for EWMA, and the EWMA alpha for the others", () => {
    assert.deepStrictEqual(validateOutliersCommand(withParams("ewma", { threshold: "-1", maxOutliers: "0" })), {})
    assert.deepStrictEqual(validateOutliersCommand(withParams("mad", { alpha: "5" })), {})
  })

  it("rejects alpha outside (0, 1)", () => {
    for (const alpha of ["0", "1", "1.5", "-0.1", "abc"]) {
      assert.strictEqual(validateOutliersCommand(withParams("esd", { alpha })).alpha, "Enter a value between 0 and 1", alpha)
    }
    for (const alpha of ["", "0.05", "0.999"]) {
      assert.strictEqual(validateOutliersCommand(withParams("esd", { alpha })).alpha, undefined, alpha)
    }
  })

  it("rejects max outliers outside 1–1000 or not whole", () => {
    for (const maxOutliers of ["0", "1001", "2.5", "-3", "abc"]) {
      assert.strictEqual(
        validateOutliersCommand(withParams("esd", { maxOutliers })).maxOutliers, "Enter a whole number from 1 to 1000", maxOutliers)
    }
    for (const maxOutliers of ["", "1", "1000"]) {
      assert.strictEqual(validateOutliersCommand(withParams("esd", { maxOutliers })).maxOutliers, undefined, maxOutliers)
    }
  })

  it("ignores ESD fields when the method is not ESD, and the threshold when it is", () => {
    assert.deepStrictEqual(validateOutliersCommand(withParams("zscore", { alpha: "5", maxOutliers: "0" })), {})
    assert.deepStrictEqual(validateOutliersCommand(withParams("esd", { threshold: "-1" })), {})
  })

  it("checks nothing but the key for CUSUM", () =>
    assert.deepStrictEqual(validateOutliersCommand(withParams("cusum", { threshold: "-1", alpha: "5", lag: "0", numTrees: "0" })), {}))

  it("checks the smoothed Z-score's threshold, lag and influence", () => {
    assert.strictEqual(validateOutliersCommand(withParams("smoothed-zscore", { threshold: "0" })).threshold, "Enter a number greater than 0")
    for (const lag of ["0", "2.5", "-1", "abc"]) {
      assert.strictEqual(validateOutliersCommand(withParams("smoothed-zscore", { lag })).lag, "Enter a whole number of 1 or more", lag)
    }
    for (const influence of ["-0.1", "1.5", "abc"]) {
      assert.strictEqual(validateOutliersCommand(withParams("smoothed-zscore", { influence })).influence, "Enter a value from 0 to 1", influence)
    }
    assert.deepStrictEqual(validateOutliersCommand(withParams("smoothed-zscore", { lag: " 30 ", influence: "0" })), {})
    assert.deepStrictEqual(validateOutliersCommand(withParams("smoothed-zscore", { influence: "1" })), {})
    // Lag and influence belong to the smoothed Z-score alone.
    assert.deepStrictEqual(validateOutliersCommand(withParams("zscore", { lag: "0", influence: "5" })), {})
  })

  it("checks RCF's resource options against the module's bounds", () => {
    const rcf = (params: Partial<OutliersCommand["params"]>) => validateOutliersCommand(withParams("rcf", params))
    for (const numTrees of ["0", "513", "1.5", "abc"]) {
      assert.strictEqual(rcf({ numTrees }).numTrees, "Enter a whole number from 1 to 512", numTrees)
    }
    for (const sampleSize of ["1", "4097", "abc"]) {
      assert.strictEqual(rcf({ sampleSize }).sampleSize, "Enter a whole number from 2 to 4096", sampleSize)
    }
    for (const shingleSize of ["0", "129", "abc"]) {
      assert.strictEqual(rcf({ shingleSize }).shingleSize, "Enter a whole number from 1 to 128", shingleSize)
    }
    assert.deepStrictEqual(rcf({ numTrees: "512", sampleSize: "2", shingleSize: "128" }), {})
  })

  it("rejects an RCF forest over the module's budget, counting blanks at their defaults", () => {
    const rcf = (params: Partial<OutliersCommand["params"]>) => validateOutliersCommand(withParams("rcf", params))
    const tooLarge = "Too large: trees × sample size × shingle size must be at most 16,777,216"
    // 100 × 256 × 128 = 3,276,800 is within the budget; 512 × 4096 × 9 is not.
    assert.deepStrictEqual(rcf({ shingleSize: "128" }), {})
    assert.strictEqual(rcf({ numTrees: "512", sampleSize: "4096", shingleSize: "9" }).shingleSize, tooLarge)
    assert.deepStrictEqual(rcf({ numTrees: "512", sampleSize: "4096", shingleSize: "8" }), {})
  })

  it("checks RCF's threshold or contamination, by the cutoff", () => {
    const rcf = (params: Partial<OutliersCommand["params"]>) => validateOutliersCommand(withParams("rcf", params))
    assert.strictEqual(rcf({ threshold: "0" }).threshold, "Enter a number greater than 0")
    // The contamination is required under its cutoff, since a blank would send THRESHOLD's default.
    assert.strictEqual(rcf({ rcfCutoff: "contamination" }).contamination, "Enter the share of samples expected to be anomalies")
    for (const contamination of ["0", "0.6", "-0.1", "abc"]) {
      assert.strictEqual(rcf({ rcfCutoff: "contamination", contamination }).contamination, "Enter a value above 0, up to 0.5", contamination)
    }
    assert.deepStrictEqual(rcf({ rcfCutoff: "contamination", contamination: "0.5", threshold: "-1" }), {})
    assert.deepStrictEqual(rcf({ contamination: "9" }), {})
  })

  it("checks RCF's warm-up and decay", () => {
    const rcf = (params: Partial<OutliersCommand["params"]>) => validateOutliersCommand(withParams("rcf", params))
    for (const outputAfter of ["0", "1.5", "abc"]) {
      assert.strictEqual(rcf({ outputAfter }).outputAfter, "Enter a whole number of 1 or more", outputAfter)
    }
    for (const decay of ["-0.1", "1.5", "abc"]) assert.strictEqual(rcf({ decay }).decay, "Enter a value from 0 to 1", decay)
    assert.deepStrictEqual(rcf({ outputAfter: "32", decay: "0" }), {})
  })
})

describe("parseOutliersFullReply", () => {
  const RESP2 = [
    "method", "iqr",
    "direction", "both",
    "samples", [[1000, "98", "0.28", 0], [2000, "250", "0.97", 1]],
    "parameters", ["threshold", "1.5"],
    "method_info", ["lower_fence", "-50.3", "upper_fence", "250.7", "center_line", "100.2"],
  ]
  const EXPECTED_SAMPLES = [
    { t: 1000, value: 98, score: 0.28, signal: 0 },
    { t: 2000, value: 250, score: 0.97, signal: 1 },
  ]
  const EXPECTED_FENCES = { lower: -50.3, upper: 250.7, center: 100.2 }

  it("parses a RESP2 FULL reply", () => {
    const result = parseOutliersFullReply(RESP2)
    assert.strictEqual(result.method, "iqr")
    assert.strictEqual(result.direction, "both")
    assert.deepStrictEqual(result.samples, EXPECTED_SAMPLES)
    assert.deepStrictEqual(result.samples[1], { t: 2000, value: 250, score: 0.97, signal: 1 })
    assert.deepStrictEqual(result.fences, EXPECTED_FENCES)
    assert.deepStrictEqual(result.parameters, { threshold: "1.5" })
  })

  it("parses a RESP3 FULL reply", () => {
    const samples = [[1000, 98, 0.28, 0], [2000, 250, 0.97, 1]]
    const asObject = {
      method: "iqr",
      direction: "both",
      samples,
      parameters: { threshold: 1.5 },
      method_info: { lower_fence: -50.3, upper_fence: 250.7, center_line: 100.2 },
    }
    const asMap = new Map<string, unknown>([
      ["method", "iqr"],
      ["direction", "both"],
      ["samples", samples],
      ["parameters", new Map([["threshold", 1.5]])],
      ["method_info", new Map([["lower_fence", -50.3], ["upper_fence", 250.7], ["center_line", 100.2]])],
    ])
    for (const reply of [asObject, asMap]) {
      const result = parseOutliersFullReply(reply)
      assert.strictEqual(result.method, "iqr")
      assert.strictEqual(result.direction, "both")
      assert.deepStrictEqual(result.samples, EXPECTED_SAMPLES)
      assert.deepStrictEqual(result.fences, EXPECTED_FENCES)
      assert.deepStrictEqual(result.parameters, { threshold: "1.5" })
    }
  })

  it("lowercases the method and direction", () => {
    const result = parseOutliersFullReply(["method", "IQR", "direction", "Positive", "samples", []])
    assert.strictEqual(result.method, "iqr")
    assert.strictEqual(result.direction, "positive")
  })

  it("reads a nan score as null with signal 0", () => {
    const result = parseOutliersFullReply(["method", "zscore", "direction", "both", "samples", [[3000, "nan", "nan", 0]], "parameters", []])
    assert.deepStrictEqual(result.samples, [{ t: 3000, value: null, score: null, signal: 0 }])
  })

  it("reads an infinite value as null and a NaN double as null", () => {
    const samples = [[1, "inf", "nan", 0], [2, -Infinity, NaN, 0], [3, "-inf", "nan", 0]]
    const result = parseOutliersFullReply({ method: "zscore", direction: "both", samples })
    assert.deepStrictEqual(result.samples.map((s) => [s.value, s.score]), [[null, null], [null, null], [null, null]])
  })

  it("keeps a negative signal", () => {
    const result = parseOutliersFullReply({ method: "zscore", direction: "both", samples: [[1, "-90", "1.2", -1]] })
    assert.deepStrictEqual(result.samples, [{ t: 1, value: -90, score: 1.2, signal: -1 }])
  })

  it("skips a sample row without a usable timestamp", () => {
    const result = parseOutliersFullReply({ method: "zscore", direction: "both", samples: [["x", "1", "0.1", 0], [5, "2", "0.2", 0], "bad"] })
    assert.deepStrictEqual(result.samples, [{ t: 5, value: 2, score: 0.2, signal: 0 }])
  })

  it("has no fences for ESD", () => {
    const result = parseOutliersFullReply(["method", "esd", "direction", "both", "samples", [], "parameters", ["alpha", "0.05"]])
    assert.strictEqual(result.fences, null)
    assert.strictEqual(result.controlLimits, null)
  })

  it("has fences and no center line for MAD, and no control limits", () => {
    const result = parseOutliersFullReply([
      "method", "mad", "direction", "both", "samples", [],
      "parameters", ["threshold", "3", "estimator", "Invariant"],
      "method_info", ["lower_fence", "10.5", "upper_fence", "90.25"],
    ])
    assert.deepStrictEqual(result.fences, { lower: 10.5, upper: 90.25, center: null })
    assert.strictEqual(result.controlLimits, null)
    assert.deepStrictEqual(result.parameters, { threshold: "3", estimator: "Invariant" })
  })

  it("has fences and a center line for Double MAD", () => {
    const result = parseOutliersFullReply({
      method: "double-mad", direction: "both", samples: [],
      method_info: { lower_fence: 8, upper_fence: 95.5, center_line: 50 },
    })
    assert.deepStrictEqual(result.fences, { lower: 8, upper: 95.5, center: 50 })
    assert.strictEqual(result.controlLimits, null)
  })

  it("reads EWMA's control limits and center line, with no fences, from RESP2", () => {
    const result = parseOutliersFullReply([
      "method", "ewma", "direction", "both", "samples", [],
      "parameters", ["alpha", "0.3"],
      "method_info", ["control_limits", ["202.5", "339.25"], "center_line", "270.75"],
    ])
    assert.strictEqual(result.method, "ewma")
    assert.strictEqual(result.fences, null)
    assert.deepStrictEqual(result.controlLimits, { lower: 202.5, upper: 339.25, center: 270.75 })
    assert.deepStrictEqual(result.parameters, { alpha: "0.3" })
  })

  it("reads EWMA's control limits from RESP3", () => {
    const asObject = { method: "ewma", direction: "both", samples: [], method_info: { control_limits: [202.5, 339.25], center_line: 270.75 } }
    const asMap = new Map<string, unknown>([
      ["method", "ewma"],
      ["direction", "both"],
      ["samples", []],
      ["method_info", new Map<string, unknown>([["control_limits", [202.5, 339.25]], ["center_line", 270.75]])],
    ])
    for (const reply of [asObject, asMap]) {
      const result = parseOutliersFullReply(reply)
      assert.strictEqual(result.fences, null)
      assert.deepStrictEqual(result.controlLimits, { lower: 202.5, upper: 339.25, center: 270.75 })
    }
  })

  it("reads a non-finite or missing control limit as null", () => {
    const result = parseOutliersFullReply({ method: "ewma", direction: "both", samples: [], method_info: { control_limits: ["-inf"] } })
    assert.deepStrictEqual(result.controlLimits, { lower: null, upper: null, center: null })
  })

  it("stringifies parameters, flags included", () => {
    const parameters = ["alpha", "0.01", "hybrid", 1, "max_outliers", 5]
    const result = parseOutliersFullReply(["method", "esd", "direction", "both", "samples", [], "parameters", parameters])
    assert.deepStrictEqual(result.parameters, { alpha: "0.01", hybrid: "1", max_outliers: "5" })
  })

  it("returns an empty result for an unrecognised reply", () => {
    assert.deepStrictEqual(parseOutliersFullReply(null),
      { method: "", direction: "", samples: [], parameters: {}, fences: null, controlLimits: null })
  })
})

describe("isAnomaly", () => {
  const sample = (score: number | null, signal: -1 | 0 | 1): OutlierSample => ({ t: 0, value: 1, score, signal })

  it("flags a sample the module signalled, whatever its score", () => {
    assert.strictEqual(isAnomaly(sample(0.9, 1)), true)
    assert.strictEqual(isAnomaly(sample(0.9, -1)), true)
    assert.strictEqual(isAnomaly(sample(0.2, 1)), true)
  })

  it("does not flag a sample scoring above 0.5 with signal 0", () => {
    // The module zeroes the signal of a sample outside the chosen DIRECTION but keeps its score.
    assert.strictEqual(isAnomaly(sample(0.9, 0)), false)
    assert.strictEqual(isAnomaly(sample(0.5000001, 0)), false)
    assert.strictEqual(isAnomaly(sample(0.1, 0)), false)
  })

  it("does not flag a signalled sample without a score", () => {
    assert.strictEqual(isAnomaly(sample(null, 1)), false)
    assert.strictEqual(isAnomaly(sample(null, 0)), false)
  })
})

describe("decimateMinMax", () => {
  const series = (n: number, value: (i: number) => number | null = (i) => i % 7): OutlierSample[] =>
    Array.from({ length: n }, (_, i) => ({ t: i * 10, value: value(i), score: 0, signal: 0 }))

  it("leaves a short series as is", () => {
    const samples = series(10)
    assert.strictEqual(decimateMinMax(samples, 100), samples)
  })

  it("keeps each bucket's first, min, max and last", () => {
    // A spike and a dip that a plain stride would skip over.
    const samples = series(1000, (i) => (i === 503 ? 1000 : i === 777 ? -1000 : i % 7))
    const out = decimateMinMax(samples, 100)
    assert.ok(out.length <= 100, `kept ${out.length}`)
    assert.ok(out.some((s) => s.value === 1000))
    assert.ok(out.some((s) => s.value === -1000))
    assert.strictEqual(out[0], samples[0])
    assert.strictEqual(out[out.length - 1], samples[999])
    assert.ok(out.every((s, i) => i === 0 || s.t > out[i - 1].t), "ascending t, no duplicates")
  })

  it("counts only finite values for min and max", () => {
    const samples = series(200, (i) => (i % 2 === 0 ? null : i))
    const out = decimateMinMax(samples, 40)
    assert.ok(out.length <= 40)
    assert.ok(out.some((s) => s.value === 1))
    assert.ok(out.some((s) => s.value === 199))
  })

  it("handles a bucket with no finite values", () => {
    const out = decimateMinMax(series(100, () => null), 20)
    assert.ok(out.length <= 20)
    assert.strictEqual(out[0].t, 0)
    assert.strictEqual(out[out.length - 1].t, 990)
  })
})

describe("toOutliersPayload", () => {
  const result = (samples: OutlierSample[]): OutliersResult => ({
    method: "zscore", direction: "both", parameters: { threshold: "3" }, fences: null, controlLimits: null, samples,
  })
  const plain = (n: number): OutlierSample[] =>
    Array.from({ length: n }, (_, i) => ({ t: i, value: i % 5, score: 0.1, signal: 0 }))

  it("carries the metadata, line and anomalies of a small result", () => {
    const samples: OutlierSample[] = [
      { t: 1, value: 10, score: 0.1, signal: 0 },
      { t: 2, value: 99, score: 0.9, signal: 1 },
      { t: 3, value: null, score: null, signal: 0 },
      { t: 4, value: -80, score: 0.8, signal: -1 },
    ]
    const payload = toOutliersPayload(result(samples))
    assert.deepStrictEqual(payload, {
      method: "zscore",
      direction: "both",
      parameters: { threshold: "3" },
      fences: null,
      controlLimits: null,
      points: [[1, 10], [2, 99], [3, null], [4, -80]],
      anomalies: [{ t: 2, value: 99, score: 0.9, signal: 1 }, { t: 4, value: -80, score: 0.8, signal: -1 }],
      sampleCount: 4,
      anomalyCount: 2,
      decimated: false,
      anomaliesTruncated: false,
    })
  })

  it("carries EWMA's control limits", () => {
    const controlLimits = { lower: 202.5, upper: 339.25, center: 270.75 }
    const payload = toOutliersPayload({ ...result(plain(3)), method: "ewma", controlLimits })
    assert.deepStrictEqual(payload.controlLimits, controlLimits)
    assert.strictEqual(payload.fences, null)
  })

  it("leaves out a high-scoring sample the module did not signal under DIRECTION POSITIVE", () => {
    const samples: OutlierSample[] = [
      { t: 1, value: 10, score: 0.1, signal: 0 },
      { t: 2, value: 99, score: 0.9, signal: 1 },
      // Below normal: scores past 0.5, but POSITIVE zeroes its signal.
      { t: 3, value: -80, score: 0.8, signal: 0 },
      { t: 4, value: -90, score: 1.4, signal: 0 },
    ]
    const payload = toOutliersPayload({ ...result(samples), direction: "positive" })
    assert.strictEqual(payload.direction, "positive")
    assert.strictEqual(payload.anomalyCount, 1)
    assert.deepStrictEqual(payload.anomalies, [{ t: 2, value: 99, score: 0.9, signal: 1 }])
    // The line still carries every sample.
    assert.deepStrictEqual(payload.points, [[1, 10], [2, 99], [3, -80], [4, -90]])
  })

  it("keeps the signal of a negative anomaly", () => {
    const payload = toOutliersPayload({ ...result([{ t: 1, value: -80, score: 0.3, signal: -1 }]), direction: "negative" })
    assert.deepStrictEqual(payload.anomalies, [{ t: 1, value: -80, score: 0.3, signal: -1 }])
    assert.strictEqual(payload.anomalyCount, 1)
  })

  it("builds the payload from every anomaly even when the line is decimated", () => {
    const samples = plain(250_000)
    for (const i of [10, 120_000, 249_999]) samples[i] = { t: i, value: 1e6, score: 5, signal: 1 }
    const payload = toOutliersPayload(result(samples))
    assert.ok(payload.points.length <= OUTLIERS.MAX_LINE_POINTS)
    assert.strictEqual(payload.decimated, true)
    assert.deepStrictEqual(payload.anomalies.map((a) => a.t), [10, 120_000, 249_999])
    assert.strictEqual(payload.anomalyCount, 3)
    assert.strictEqual(payload.sampleCount, 250_000)
    assert.strictEqual(payload.anomaliesTruncated, false)
  })

  it("caps anomalies at MAX_ANOMALIES and says so", () => {
    const total = OUTLIERS.MAX_ANOMALIES + 25
    const samples: OutlierSample[] = Array.from({ length: total }, (_, i) => ({ t: i, value: 100, score: 2, signal: 1 }))
    const payload = toOutliersPayload(result(samples))
    assert.strictEqual(payload.anomalies.length, OUTLIERS.MAX_ANOMALIES)
    assert.strictEqual(payload.anomalyCount, total)
    assert.strictEqual(payload.anomaliesTruncated, true)
    assert.strictEqual(payload.anomalies[0].t, 0)
    assert.strictEqual(payload.decimated, false)
  })
})

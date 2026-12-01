import { describe, expect, it } from "vitest"
import { DEFAULT_OUTLIER_PARAMS, type OutliersCommand, type OutliersPayload } from "@common/src/timeseries-outliers"
import { buildAnomaliesChart } from "./anomalies-chart-data"
import type { AnomaliesRun } from "@/state/valkey-features/anomalies/anomaliesSlice"

const FENCES = { lower: -1.2, upper: 8.4, center: 3.6 }

const payload = (changes: Partial<OutliersPayload> = {}): OutliersPayload => ({
  method: "zscore",
  direction: "both",
  parameters: {},
  fences: FENCES,
  controlLimits: null,
  points: [[1, 1], [2, 9], [3, null], [4, -4]],
  anomalies: [{ t: 2, value: 9, score: 4.2, signal: 1 }, { t: 4, value: -4, score: 3.1, signal: -1 }],
  sampleCount: 4,
  anomalyCount: 2,
  decimated: false,
  anomaliesTruncated: false,
  ...changes,
})

const command: OutliersCommand = { key: "cpu:1", method: "zscore", params: DEFAULT_OUTLIER_PARAMS, direction: "both" }

const run = (changes: Partial<AnomaliesRun> = {}): AnomaliesRun => ({
  command,
  requestId: "r1",
  status: "fulfilled",
  commandKey: "k",
  result: payload(),
  resultCommand: command,
  elapsedMs: 12,
  error: null,
  reason: null,
  ...changes,
})

describe("buildAnomaliesChart", () => {
  it("draws one series named after the run's key", () => {
    const { chart } = buildAnomaliesChart(run(), true, "red")
    expect(chart.totalSeries).toBe(1)
    expect(chart.series).toHaveLength(1)
    expect(chart.series[0]).toMatchObject({ key: "cpu:1", name: "cpu:1", legendName: "cpu:1", labels: { key: "cpu:1" }, color: "red" })
    expect(chart.series[0].points).toEqual([{ t: 1, v: 1 }, { t: 2, v: 9 }, { t: 3, v: null }, { t: 4, v: -4 }])
    expect(chart.series[0].stats).toMatchObject({ min: -4, max: 9, last: -4 })
  })

  it("turns anomalies into markers with their direction", () => {
    const { overlay } = buildAnomaliesChart(run(), true, "red")
    expect(overlay?.markers).toEqual([{ t: 2, v: 9, direction: 1 }, { t: 4, v: -4, direction: -1 }])
  })

  it("adds the band only for fence methods with Fences on", () => {
    expect(buildAnomaliesChart(run(), true, "red").overlay?.band).toEqual(FENCES)
    expect(buildAnomaliesChart(run(), false, "red").overlay?.band).toBeNull()
    const esd = run({ result: payload({ method: "esd", fences: null }) })
    expect(buildAnomaliesChart(esd, true, "red").overlay).toMatchObject({ band: null, markers: expect.any(Array) })
  })

  it("adds the band, center line included, for Double MAD and MAD", () => {
    const doubleMad = run({ result: payload({ method: "double-mad", fences: { lower: 8, upper: 95.5, center: 50 } }) })
    expect(buildAnomaliesChart(doubleMad, true, "red").overlay?.band).toEqual({ lower: 8, upper: 95.5, center: 50 })
    const mad = run({ result: payload({ method: "mad", fences: { lower: 10, upper: 90, center: null } }) })
    expect(buildAnomaliesChart(mad, true, "red").overlay?.band).toEqual({ lower: 10, upper: 90, center: null })
  })

  it("draws no band for EWMA, whose control limits bound the smoothed value", () => {
    const ewma = run({ result: payload({ method: "ewma", fences: null, controlLimits: { lower: 2, upper: 6, center: 4 } }) })
    expect(buildAnomaliesChart(ewma, true, "red").overlay).toMatchObject({ band: null, markers: expect.any(Array) })
  })

  it("keeps the previous result while a re-run is pending", () => {
    const { chart, overlay } = buildAnomaliesChart(run({ status: "pending", elapsedMs: null }), true, "red")
    expect(chart.series.map((s) => s.name)).toEqual(["cpu:1"])
    expect(overlay?.markers).toHaveLength(2)
  })

  it("labels the old result with its own key while a re-run with a new key is pending", () => {
    const pending = run({
      status: "pending",
      elapsedMs: null,
      command: { ...command, key: "cpu:2", method: "iqr" },
      resultCommand: command,
    })
    const { chart } = buildAnomaliesChart(pending, true, "red")
    expect(chart.series[0]).toMatchObject({
      key: "cpu:1", name: "cpu:1", legendName: "cpu:1", labels: { key: "cpu:1" }, group: "cpu:1 · zscore",
    })
  })

  it("draws nothing without a result command", () => {
    expect(buildAnomaliesChart(run({ resultCommand: null }), true, "red").chart.series).toEqual([])
  })

  it("draws nothing for a missing key", () => {
    const missing = run({ status: "failed", result: null, resultCommand: null, error: "No time series named cpu:9", reason: "missingKey" })
    expect(buildAnomaliesChart(missing, true, "red")).toEqual({ chart: { series: [], totalSeries: 0 }, overlay: null })
    expect(buildAnomaliesChart(null, true, "red")).toEqual({ chart: { series: [], totalSeries: 0 }, overlay: null })
  })
})

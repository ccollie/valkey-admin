import { describe, it, expect } from "vitest"
import { DEFAULT_OUTLIER_PARAMS, type OutliersCommand, type OutliersPayload } from "@common/src/timeseries-outliers"
import reducer, {
  anomaliesCommandKey,
  displayModeChanged,
  pageOpened,
  queryChanged,
  queryFailed,
  queryFulfilled,
  queryRequested,
  rangeChanged,
  showFencesChanged,
  toOutliersCommand,
  type AnomaliesQuery
} from "./anomaliesSlice"

const C = "c1"
const command: OutliersCommand = { key: "cpu:1", method: "zscore", params: DEFAULT_OUTLIER_PARAMS, direction: "both" }
const window = { from: "1", to: "2", domain: [1, 2] as [number, number] }
const payload = (anomalies = 1): OutliersPayload => ({
  method: "zscore",
  direction: "both",
  parameters: {},
  fences: null,
  points: [[1, 1], [2, 9]],
  anomalies: anomalies ? [{ t: 2, value: 9, score: 4, signal: 1 }] : [],
  sampleCount: 2,
  anomalyCount: anomalies,
  decimated: false,
  anomaliesTruncated: false,
})

type State = ReturnType<typeof reducer>
const opened = () => reducer(undefined, pageOpened({ connectionId: C }))
const entryOf = (state: State) => state.connections[C]

const request = (state: State) => {
  const action = queryRequested({ connectionId: C, command, window, commandKey: "k" })
  return { state: reducer(state, action), requestId: action.payload.requestId }
}
const fulfil = (state: State, requestId: string, result = payload()) =>
  reducer(state, queryFulfilled({ connectionId: C, requestId, result, elapsedMs: 3 }))
const fail = (state: State, requestId: string, changes: Partial<ReturnType<typeof queryFailed>["payload"]> = {}) =>
  reducer(state, queryFailed({
    connectionId: C, requestId, error: "x", reason: null, unsupported: false, missingCommand: null, ...changes,
  }))

describe("anomaliesSlice", () => {
  it("opens a connection once with the default query", () => {
    const state = opened()
    expect(entryOf(state)).toEqual({
      query: { key: "", method: "zscore", params: DEFAULT_OUTLIER_PARAMS, direction: "both" },
      range: { kind: "relative", durationMs: 3_600_000 },
      zoomOrigin: null,
      displayMode: "lines",
      showFences: true,
      run: null,
      window: null,
      lastRunAt: null,
      unsupported: false,
      missingCommand: null,
    })
    expect(entryOf(reducer(state, pageOpened({ connectionId: C })))).toBe(entryOf(state))
  })

  it("applies query changes", () => {
    const params = { ...DEFAULT_OUTLIER_PARAMS, threshold: "2" }
    const state = reducer(opened(), queryChanged({ connectionId: C, changes: { key: "cpu:1", direction: "positive", params } }))
    expect(entryOf(state).query).toEqual({ key: "cpu:1", method: "zscore", params, direction: "positive" })
  })

  it("clears the threshold and alpha when the method changes, and keeps the selects", () => {
    let state = reducer(opened(), queryChanged({
      connectionId: C,
      changes: { params: { ...DEFAULT_OUTLIER_PARAMS, threshold: "2", alpha: "0.1", esdVariant: "classic", estimator: "simple" } },
    }))
    state = reducer(state, queryChanged({ connectionId: C, changes: { method: "zscore" } }))
    expect(entryOf(state).query.params).toMatchObject({ threshold: "2", alpha: "0.1" })
    state = reducer(state, queryChanged({ connectionId: C, changes: { method: "iqr" } }))
    expect(entryOf(state).query).toMatchObject({
      method: "iqr", params: { threshold: "", alpha: "", esdVariant: "classic", estimator: "simple" },
    })
  })

  it("does not carry ESD's alpha over to EWMA", () => {
    // ESD and EWMA give alpha a different default and range.
    let state = reducer(opened(), queryChanged({ connectionId: C, changes: { method: "esd" } }))
    state = reducer(state, queryChanged({ connectionId: C, changes: { params: { ...entryOf(state).query.params, alpha: "0.01" } } }))
    state = reducer(state, queryChanged({ connectionId: C, changes: { method: "ewma" } }))
    expect(entryOf(state).query).toMatchObject({ method: "ewma", params: { alpha: "" } })
  })

  it("marks a run stale when a command field changes", () => {
    const query: AnomaliesQuery = { key: "a", method: "zscore", params: DEFAULT_OUTLIER_PARAMS, direction: "both" }
    const key = anomaliesCommandKey(query)
    expect(anomaliesCommandKey({ ...query, key: "b" })).not.toBe(key)
    expect(anomaliesCommandKey({ ...query, method: "iqr" })).not.toBe(key)
    expect(anomaliesCommandKey({ ...query, direction: "negative" })).not.toBe(key)
    expect(anomaliesCommandKey({ ...query, params: { ...DEFAULT_OUTLIER_PARAMS, threshold: "2" } })).not.toBe(key)
    expect(anomaliesCommandKey({ ...query })).toBe(key)
    expect(toOutliersCommand(query)).toEqual({ key: "a", method: "zscore", params: DEFAULT_OUTLIER_PARAMS, direction: "both" })
  })

  it("keeps a run current when an edit leaves the command as it was", () => {
    const zscore: AnomaliesQuery = { key: "a", method: "zscore", params: DEFAULT_OUTLIER_PARAMS, direction: "both" }
    const key = anomaliesCommandKey(zscore)

    // Z-score to ESD with Alpha typed, and back: Alpha is cleared and the command ends up identical.
    let state = reducer(opened(), queryChanged({ connectionId: C, changes: zscore }))
    state = reducer(state, queryChanged({ connectionId: C, changes: { method: "esd" } }))
    const { params } = entryOf(state).query
    state = reducer(state, queryChanged({ connectionId: C, changes: { params: { ...params, alpha: "0.1" } } }))
    const esd = anomaliesCommandKey(entryOf(state).query)
    expect(esd).not.toBe(key)
    state = reducer(state, queryChanged({ connectionId: C, changes: { method: "zscore" } }))
    expect(entryOf(state).query.params.alpha).toBe("")
    expect(anomaliesCommandKey(entryOf(state).query)).toBe(key)

    // Fields the method does not send do not count, a field it does send does.
    const withAlpha = { ...zscore, params: { ...DEFAULT_OUTLIER_PARAMS, alpha: "0.1", maxOutliers: "5", esdVariant: "classic" as const } }
    expect(anomaliesCommandKey(withAlpha)).toBe(key)
    const esdQuery: AnomaliesQuery = { ...zscore, method: "esd" }
    const esdKey = anomaliesCommandKey(esdQuery)
    const withParams = (params: Partial<AnomaliesQuery["params"]>) =>
      anomaliesCommandKey({ ...esdQuery, params: { ...DEFAULT_OUTLIER_PARAMS, ...params } })
    expect(withParams({ threshold: "2" })).toBe(esdKey)
    expect(withParams({ alpha: "0.1" })).not.toBe(esdKey)
    expect(withParams({ maxOutliers: "5" })).not.toBe(esdKey)
    expect(withParams({ esdVariant: "classic" })).not.toBe(esdKey)
    // A value is sent trimmed.
    expect(anomaliesCommandKey({ ...zscore, params: { ...DEFAULT_OUTLIER_PARAMS, threshold: " 2 " } }))
      .toBe(anomaliesCommandKey({ ...zscore, params: { ...DEFAULT_OUTLIER_PARAMS, threshold: "2" } }))
  })

  it("builds the key from a query that has not been validated", () => {
    const query: AnomaliesQuery = { key: "", method: "esd", params: { ...DEFAULT_OUTLIER_PARAMS, alpha: "abc" }, direction: "both" }
    expect(() => anomaliesCommandKey(query)).not.toThrow()
  })

  it("records the run and its window while pending", () => {
    const { state, requestId } = request(opened())
    expect(entryOf(state).run).toEqual({
      command, requestId, status: "pending", commandKey: "k", result: null, resultCommand: null, elapsedMs: null, error: null, reason: null,
    })
    expect(entryOf(state).window).toEqual(window)
    expect(entryOf(state).lastRunAt).toEqual(expect.any(Number))
  })

  it("keeps the previous result on the chart while a re-run is pending", () => {
    const first = request(opened())
    const state = request(fulfil(first.state, first.requestId, payload(2))).state
    expect(entryOf(state).run).toMatchObject({ status: "pending", result: payload(2), elapsedMs: null })
  })

  it("keeps the command that produced the result while a re-run with another command is pending", () => {
    const other: OutliersCommand = { ...command, key: "cpu:2" }
    const first = request(opened())
    const done = fulfil(first.state, first.requestId)
    expect(entryOf(done).run).toMatchObject({ command, resultCommand: command })

    const rerun = queryRequested({ connectionId: C, command: other, window, commandKey: "k2" })
    const pending = reducer(done, rerun)
    expect(entryOf(pending).run).toMatchObject({ status: "pending", command: other, resultCommand: command, result: payload() })

    // The new result brings its own command along.
    const next = fulfil(pending, rerun.payload.requestId)
    expect(entryOf(next).run).toMatchObject({ status: "fulfilled", command: other, resultCommand: other })
  })

  it("has no result command without a result", () => {
    const first = request(opened())
    const failed = fail(first.state, first.requestId)
    expect(entryOf(failed).run).toMatchObject({ result: null, resultCommand: null })
    // A re-run after a failure has nothing to keep.
    expect(entryOf(request(failed).state).run).toMatchObject({ status: "pending", result: null, resultCommand: null })
    // A failed re-run drops the old result and its command.
    const done = fulfil(first.state, first.requestId)
    const again = request(done)
    expect(entryOf(fail(again.state, again.requestId)).run).toMatchObject({ result: null, resultCommand: null })
  })

  it("stores a fulfilled result", () => {
    const { state, requestId } = request(opened())
    expect(entryOf(fulfil(state, requestId)).run).toMatchObject({
      status: "fulfilled", result: payload(), resultCommand: command, elapsedMs: 3, error: null, reason: null, command,
    })
  })

  it("drops a reply to a superseded request", () => {
    const a = request(opened())
    const b = request(a.state)
    let state = fulfil(b.state, a.requestId)
    expect(entryOf(state).run).toMatchObject({ requestId: b.requestId, status: "pending", result: null })
    state = fail(state, a.requestId, { unsupported: true })
    expect(entryOf(state).run?.status).toBe("pending")
    expect(entryOf(state).unsupported).toBe(false)
    state = fulfil(state, b.requestId)
    expect(entryOf(state).run?.status).toBe("fulfilled")
  })

  it("drops a reply when nothing was requested", () => {
    expect(entryOf(fulfil(opened(), "r1")).run).toBeNull()
    expect(entryOf(fail(opened(), "r1")).run).toBeNull()
  })

  it("records the failure reason", () => {
    const first = request(opened())
    const { state, requestId } = request(fulfil(first.state, first.requestId))
    const failed = fail(state, requestId, { error: "No time series named cpu:1", reason: "missingKey" })
    expect(entryOf(failed).run).toMatchObject({
      status: "failed", error: "No time series named cpu:1", reason: "missingKey", result: null, elapsedMs: null,
    })
    expect(entryOf(failed)).toMatchObject({ unsupported: false, missingCommand: null })
  })

  it("clears the reason on a re-run", () => {
    const first = request(opened())
    const failed = fail(first.state, first.requestId, { reason: "tooFewSamples" })
    expect(entryOf(request(failed).state).run).toMatchObject({ status: "pending", error: null, reason: null })
  })

  it("marks the module missing only when no command is named", () => {
    const a = request(opened())
    let state = fail(a.state, a.requestId, { unsupported: true, missingCommand: "TS.OUTLIERS" })
    expect(entryOf(state)).toMatchObject({ unsupported: false, missingCommand: "TS.OUTLIERS" })
    expect(entryOf(state).run).toMatchObject({ status: "failed", result: null })
    const b = request(state)
    state = fail(b.state, b.requestId, { unsupported: true })
    expect(entryOf(state)).toMatchObject({ unsupported: true, missingCommand: "TS.OUTLIERS" })
  })

  it("clears a missing command or module once a run succeeds", () => {
    const a = request(opened())
    let state = fail(a.state, a.requestId, { missingCommand: "TS.OUTLIERS" })
    const b = request(state)
    state = fail(b.state, b.requestId, { unsupported: true })
    expect(entryOf(state)).toMatchObject({ unsupported: true, missingCommand: "TS.OUTLIERS" })
    const c = request(state)
    state = fulfil(c.state, c.requestId)
    expect(entryOf(state)).toMatchObject({ unsupported: false, missingCommand: null })
  })

  it("stores and clears zoomOrigin", () => {
    const hour = { kind: "relative" as const, durationMs: 3_600_000 }
    let state = reducer(opened(), rangeChanged({ connectionId: C, range: { kind: "absolute", start: 1, end: 2 }, zoomOrigin: hour }))
    expect(entryOf(state).zoomOrigin).toEqual(hour)
    state = reducer(state, rangeChanged({ connectionId: C, range: { kind: "all" } }))
    expect(entryOf(state)).toMatchObject({ range: { kind: "all" }, zoomOrigin: null })
  })

  it("draws lines by default and switches to areas and back", () => {
    let state = opened()
    expect(entryOf(state).displayMode).toBe("lines")
    state = reducer(state, displayModeChanged({ connectionId: C, displayMode: "area" }))
    expect(entryOf(state).displayMode).toBe("area")
    state = reducer(state, displayModeChanged({ connectionId: C, displayMode: "lines" }))
    expect(entryOf(state).displayMode).toBe("lines")
  })

  it("shows fences by default and toggles them", () => {
    let state = opened()
    expect(entryOf(state).showFences).toBe(true)
    state = reducer(state, showFencesChanged({ connectionId: C, showFences: false }))
    expect(entryOf(state).showFences).toBe(false)
  })
})

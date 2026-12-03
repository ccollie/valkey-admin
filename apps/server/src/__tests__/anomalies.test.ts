/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, mock } from "node:test"
import assert from "node:assert"
import { ConnectionError, TimeoutError } from "@valkey/valkey-glide"
import { DEFAULT_OUTLIER_PARAMS, VALKEY, buildOutliersArgs, type OutliersCommand } from "valkey-common"
import { anomaliesQueryRequested, classifyOutliersError, runOutliersQuery } from "../actions/anomalies"

function createMockWs() {
  const messages: string[] = []
  const mockWs = {
    // OPEN readyState so safeSend delivers.
    readyState: 1,
    OPEN: 1,
    send: mock.fn((msg: string) => messages.push(msg)),
  }
  return { mockWs, messages }
}

function createMockClient(responses: Record<string, any>) {
  return {
    customCommand: mock.fn(async (cmd: string[]) => {
      const reply = responses[cmd[0]]
      if (reply instanceof Error) throw reply
      return reply ?? null
    }),
  }
}

const parse = (messages: string[]) => messages.map((msg) => JSON.parse(msg))

const command: OutliersCommand = { key: "cpu:1", method: "zscore", params: DEFAULT_OUTLIER_PARAMS, direction: "both" }
const window = { from: "-", to: "+" }
const payload = { connectionId: "c1", requestId: "r1", command, window }

// A RESP2 FULL reply: three samples, the last of them an anomaly.
const reply = [
  "method", "zscore",
  "direction", "both",
  "samples", [[1000, "1", "0.1", 0], [2000, "2", "0.2", 0], [3000, "90", "0.99", 1]],
  "parameters", ["threshold", "3"],
]

// What INFO answers on a server where valkey-timeseries is loaded.
const MODULE_INFO = ["# ts_string_interning", "ts_string_interning_bytes:256", "ts_string_interning_strings:12", ""].join("\r\n")

describe("runOutliersQuery", () => {
  it("sends TS.OUTLIERS built from the fields and replies with the payload", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.OUTLIERS": reply })

    await runOutliersQuery(client as any, mockWs as any, payload)

    assert.deepStrictEqual(client.customCommand.mock.calls[0].arguments[0], buildOutliersArgs(command, window))
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.ANOMALIES.queryFulfilled)
    assert.strictEqual(msg.payload.connectionId, "c1")
    assert.strictEqual(msg.payload.requestId, "r1")
    assert.strictEqual(msg.payload.result.method, "zscore")
    assert.strictEqual(msg.payload.result.sampleCount, 3)
    assert.strictEqual(msg.payload.result.anomalies.length, 1)
    assert.deepStrictEqual(msg.payload.result.anomalies[0], { t: 3000, value: 90, score: 0.99, signal: 1 })
    assert.strictEqual(Number.isInteger(msg.payload.elapsedMs), true)
  })

  it("sends MAD with the Harrell-Davis estimator through to Valkey", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.OUTLIERS": reply })
    const mad: OutliersCommand = { ...command, method: "mad", params: { ...DEFAULT_OUTLIER_PARAMS, estimator: "harrell-davis" } }

    await runOutliersQuery(client as any, mockWs as any, { ...payload, command: mad })

    assert.deepStrictEqual(client.customCommand.mock.calls[0].arguments[0],
      ["TS.OUTLIERS", "cpu:1", "-", "+", "METHOD", "MAD", "ESTIMATOR", "HARRELL-DAVIS", "DIRECTION", "BOTH", "OUTPUT", "FULL"])
    assert.strictEqual(parse(messages)[0].type, VALKEY.ANOMALIES.queryFulfilled)
  })

  it("sends RCF with CONTAMINATION in place of THRESHOLD through to Valkey", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.OUTLIERS": reply })
    const rcf: OutliersCommand = {
      ...command,
      method: "rcf",
      params: { ...DEFAULT_OUTLIER_PARAMS, threshold: "4", rcfCutoff: "contamination", contamination: "0.05", shingleSize: "8" },
    }

    await runOutliersQuery(client as any, mockWs as any, { ...payload, command: rcf })

    assert.deepStrictEqual(client.customCommand.mock.calls[0].arguments[0],
      ["TS.OUTLIERS", "cpu:1", "-", "+", "METHOD", "RCF", "CONTAMINATION", "0.05", "SHINGLE_SIZE", "8", "DIRECTION", "BOTH", "OUTPUT", "FULL"])
    assert.strictEqual(parse(messages)[0].type, VALKEY.ANOMALIES.queryFulfilled)
  })

  it("reports a missing key as missingKey", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.OUTLIERS": new Error("TSDB: the key does not exist") })

    await runOutliersQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.ANOMALIES.queryFailed)
    assert.strictEqual(msg.payload.requestId, "r1")
    assert.strictEqual(msg.payload.error, "TSDB: the key does not exist")
    assert.strictEqual(msg.payload.reason, "missingKey")
    assert.strictEqual(msg.payload.unsupported, false)
    assert.strictEqual(msg.payload.missingCommand, null)
  })

  it("reports too few samples as tooFewSamples", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.OUTLIERS": new Error("TSDB: At least 3 data points required") })

    await runOutliersQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.ANOMALIES.queryFailed)
    assert.strictEqual(msg.payload.error, "TSDB: At least 3 data points required")
    assert.strictEqual(msg.payload.reason, "tooFewSamples")
    assert.strictEqual(msg.payload.unsupported, false)
  })

  it("reports a WRONGTYPE key with its own error and no reason", async () => {
    const { mockWs, messages } = createMockWs()
    const error = "WRONGTYPE Operation against a key holding the wrong kind of value"
    const client = createMockClient({ "TS.OUTLIERS": new Error(error) })

    await runOutliersQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.ANOMALIES.queryFailed)
    assert.strictEqual(msg.payload.error, error)
    assert.strictEqual(msg.payload.reason, null)
    assert.strictEqual(msg.payload.unsupported, false)
  })

  it("flags a server without the module as unsupported", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.OUTLIERS": new Error("ERR unknown command 'TS.OUTLIERS'"), INFO: "" })

    await runOutliersQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.payload.unsupported, true)
    assert.strictEqual(msg.payload.missingCommand, null)
  })

  it("names TS.OUTLIERS when the module lacks it", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({
      "TS.OUTLIERS": new Error("ERR unknown command 'TS.OUTLIERS', with args beginning with: 'cpu:1'"),
      INFO: MODULE_INFO,
    })

    await runOutliersQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.ANOMALIES.queryFailed)
    assert.strictEqual(msg.payload.unsupported, true)
    assert.strictEqual(msg.payload.missingCommand, "TS.OUTLIERS")
    assert.strictEqual(msg.payload.reason, null)
  })

  it("says the detection timed out on a TimeoutError", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.OUTLIERS": new TimeoutError("timed out") })

    await runOutliersQuery(client as any, mockWs as any, payload)

    const msgs = parse(messages)
    // A slow detection is that query's problem, so the connection is not rejected.
    assert.strictEqual(msgs.length, 1)
    assert.strictEqual(msgs[0].type, VALKEY.ANOMALIES.queryFailed)
    assert.strictEqual(msgs[0].payload.error, "The detection timed out: shorten the range")
    assert.strictEqual(msgs[0].payload.reason, null)
    assert.strictEqual(msgs[0].payload.unsupported, false)
    assert.strictEqual(msgs[0].payload.missingCommand, null)
  })

  it("also rejects the connection on a ConnectionError", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.OUTLIERS": new ConnectionError("down") })

    await runOutliersQuery(client as any, mockWs as any, payload)

    const msgs = parse(messages)
    assert.ok(msgs.some((m) => m.type === VALKEY.ANOMALIES.queryFailed))
    const rejected = msgs.find((m) => m.type === VALKEY.CONNECTION.connectRejected)
    assert.strictEqual(rejected?.payload.errorMessage, "Error running TS.OUTLIERS - Valkey instance could be down")
  })

  it("refuses an invalid query without calling Valkey", async () => {
    const refused: [string, OutliersCommand][] = [
      ["method", { ...command, method: "prophet" as any }],
      ["direction", { ...command, direction: "sideways" as any }],
      ["estimator not in the list", { ...command, method: "mad", params: { ...DEFAULT_OUTLIER_PARAMS, estimator: "foo" as any } }],
      ["empty key", { ...command, key: "  " }],
      ["threshold", { ...command, params: { ...DEFAULT_OUTLIER_PARAMS, threshold: "-1" } }],
      ["alpha", { ...command, method: "esd", params: { ...DEFAULT_OUTLIER_PARAMS, alpha: "2" } }],
      ["rcf cutoff", { ...command, method: "rcf", params: { ...DEFAULT_OUTLIER_PARAMS, rcfCutoff: "top" as any } }],
      ["rcf without a contamination", { ...command, method: "rcf", params: { ...DEFAULT_OUTLIER_PARAMS, rcfCutoff: "contamination" } }],
      ["rcf options that are not text", { ...command, method: "rcf", params: { ...DEFAULT_OUTLIER_PARAMS, numTrees: 100 as any } }],
      ["smoothed influence", { ...command, method: "smoothed-zscore", params: { ...DEFAULT_OUTLIER_PARAMS, influence: "2" } }],
      ["params that are not text", { ...command, params: { ...DEFAULT_OUTLIER_PARAMS, threshold: 3 as any } }],
      ["missing params", { ...command, params: undefined as any }],
    ]
    for (const [label, bad] of refused) {
      const { mockWs, messages } = createMockWs()
      const client = createMockClient({ "TS.OUTLIERS": reply })

      await runOutliersQuery(client as any, mockWs as any, { ...payload, command: bad })

      assert.strictEqual(client.customCommand.mock.callCount(), 0, label)
      const [msg] = parse(messages)
      assert.strictEqual(msg.type, VALKEY.ANOMALIES.queryFailed, label)
      assert.strictEqual(msg.payload.connectionId, "c1", label)
      assert.strictEqual(msg.payload.requestId, "r1", label)
      assert.strictEqual(msg.payload.error, "Invalid query", label)
      assert.strictEqual(msg.payload.reason, null, label)
      assert.strictEqual(msg.payload.unsupported, false, label)
      assert.strictEqual(msg.payload.missingCommand, null, label)
    }
  })

  it("fails with Invalid connection Id for an unknown connection", async () => {
    const { mockWs, messages } = createMockWs()
    await anomaliesQueryRequested({ ws: mockWs, clients: new Map(), connectionId: "c1" } as any)({
      type: VALKEY.ANOMALIES.queryRequested,
      payload,
    } as any)
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.ANOMALIES.queryFailed)
    assert.strictEqual(msg.payload.error, "Invalid connection Id")
    assert.strictEqual(msg.payload.connectionId, "c1")
    assert.strictEqual(msg.payload.requestId, "r1")
    assert.strictEqual(msg.payload.reason, null)
    assert.strictEqual(msg.payload.unsupported, false)
    assert.strictEqual(msg.payload.missingCommand, null)
  })

  it("runs the query on the client of a known connection", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.OUTLIERS": reply })
    await anomaliesQueryRequested({ ws: mockWs, clients: new Map([["c1", { client }]]), connectionId: "c1" } as any)({
      type: VALKEY.ANOMALIES.queryRequested,
      payload,
    } as any)
    assert.strictEqual(parse(messages)[0].type, VALKEY.ANOMALIES.queryFulfilled)
  })
})

describe("classifyOutliersError", () => {
  it("recognizes a missing key and too few samples", () => {
    assert.strictEqual(classifyOutliersError("TSDB: the key does not exist"), "missingKey")
    assert.strictEqual(classifyOutliersError("TSDB: At least 3 data points required"), "tooFewSamples")
    assert.strictEqual(classifyOutliersError("WRONGTYPE Operation against a key holding the wrong kind of value"), null)
  })
})

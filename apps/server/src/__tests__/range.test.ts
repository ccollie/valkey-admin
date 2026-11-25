/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, mock } from "node:test"
import assert from "node:assert"
import { ConnectionError, GlideClusterClient, TimeoutError } from "@valkey/valkey-glide"
import { DEFAULT_RANGE_ADVANCED, RANGE, VALKEY, buildRangeArgs, buildSeriesPickerArgs, type RangeCommand } from "valkey-common"
import {
  findRangeKeys,
  findRangeSeries,
  rangeKeysRequested,
  rangeQueryRequested,
  rangeSeriesRequested,
  runRangeQuery
} from "../actions/range"
import { buildScanCommandArgs } from "../valkey-client-commands"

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

function createMockClient(reply: (cmd: string[]) => any) {
  return {
    customCommand: mock.fn(async (cmd: string[]) => {
      const result = reply(cmd)
      if (result instanceof Error) throw result
      return result
    }),
  }
}

const parse = (messages: string[]) => messages.map((msg) => JSON.parse(msg))

const T = 1_791_345_510_651
const command: RangeCommand = { key: "cpu:1", aggregation: null, empty: false, advanced: DEFAULT_RANGE_ADVANCED }
const window = { from: "-", to: "+" }
const payload = { connectionId: "c1", queryId: "q1", requestId: "r1", command, window }

describe("buildScanCommandArgs", () => {
  it("adds TYPE only when given", () => {
    assert.deepStrictEqual(buildScanCommandArgs({ cursor: "0", pattern: "*", count: 10 }), ["SCAN", "0", "MATCH", "*", "COUNT", "10"])
    assert.deepStrictEqual(
      buildScanCommandArgs({ cursor: "0", pattern: "*", count: 10, type: "TSDB-TYPE" }),
      ["SCAN", "0", "MATCH", "*", "COUNT", "10", "TYPE", "TSDB-TYPE"],
    )
  })
})

describe("runRangeQuery", () => {
  it("runs TS.RANGE on the key and sends the samples", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient(() => [[T, "1"]])

    await runRangeQuery(client as any, mockWs as any, payload)

    assert.deepStrictEqual(client.customCommand.mock.calls[0].arguments[0], buildRangeArgs(command, window))
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.RANGE.queryFulfilled)
    assert.strictEqual(msg.payload.queryId, "q1")
    assert.strictEqual(msg.payload.requestId, "r1")
    assert.deepStrictEqual(msg.payload.samples, [[T, 1]])
    assert.strictEqual(msg.payload.truncated, false)
    assert.strictEqual(typeof msg.payload.elapsedMs, "number")
  })

  it("keeps MAX samples and marks truncated when the reply has MAX+1", async () => {
    const { mockWs, messages } = createMockWs()
    const rows = Array.from({ length: RANGE.MAX_SAMPLES_PER_QUERY + 1 }, (_, i) => [i, i])
    const client = createMockClient(() => rows)

    await runRangeQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.payload.samples.length, RANGE.MAX_SAMPLES_PER_QUERY)
    assert.strictEqual(msg.payload.truncated, true)
  })

  it("reports a timeout as a query error", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient(() => new TimeoutError("timed out"))

    await runRangeQuery(client as any, mockWs as any, payload)

    const msgs = parse(messages)
    assert.strictEqual(msgs.length, 1)
    assert.strictEqual(msgs[0].type, VALKEY.RANGE.queryFailed)
    assert.strictEqual(msgs[0].payload.error, "The query timed out: shorten the range or aggregate")
    assert.strictEqual(msgs[0].payload.unsupported, false)
  })

  it("reports a command error", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient(() => new Error("TSDB: the key does not exist"))

    await runRangeQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.RANGE.queryFailed)
    assert.strictEqual(msg.payload.error, "TSDB: the key does not exist")
    assert.strictEqual(msg.payload.unsupported, false)
    assert.strictEqual(msg.payload.missingCommand, null)
  })

  it("also rejects the connection on a ConnectionError", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient(() => new ConnectionError("down"))

    await runRangeQuery(client as any, mockWs as any, payload)

    const types = parse(messages).map((m) => m.type)
    assert.ok(types.includes(VALKEY.RANGE.queryFailed))
    assert.ok(types.includes(VALKEY.CONNECTION.connectRejected))
  })

  it("fails an unknown connection", async () => {
    const { mockWs, messages } = createMockWs()
    await rangeQueryRequested({ ws: mockWs, clients: new Map(), connectionId: "c1" } as any)({
      type: VALKEY.RANGE.queryRequested,
      payload,
    } as any)
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.RANGE.queryFailed)
    assert.strictEqual(msg.payload.error, "Invalid connection Id")
    assert.strictEqual(msg.payload.queryId, "q1")
  })
})

describe("findRangeKeys", () => {
  const keysPayload = { connectionId: "c1", requestId: "k1", prefix: "up" }

  it("scans standalone keys of type TSDB-TYPE with the Key Browser pattern", async () => {
    const { mockWs, messages } = createMockWs()
    let call = 0
    // Every page holds 30 keys and points at another page, so only the 50-key limit stops the loop.
    const client = createMockClient(() => {
      call++
      return [String(call), Array.from({ length: 30 }, (_, i) => `k${call}-${String(i).padStart(2, "0")}`)]
    })

    await findRangeKeys(client as any, mockWs as any, keysPayload)

    assert.deepStrictEqual(client.customCommand.mock.calls[0].arguments[0], ["SCAN", "0", "MATCH", "*up*", "COUNT", "1000", "TYPE", "TSDB-TYPE"])
    assert.strictEqual(client.customCommand.mock.calls[1].arguments[0][1], "1")
    assert.strictEqual(client.customCommand.mock.callCount(), 2)
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.RANGE.keysFulfilled)
    assert.strictEqual(msg.payload.requestId, "k1")
    assert.strictEqual(msg.payload.keys.length, RANGE.KEY_SUGGESTIONS)
    assert.deepStrictEqual(msg.payload.keys, [...msg.payload.keys].sort())
  })

  it("stops when the cursor returns to 0", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient(() => ["0", ["b", "a", "a"]])

    await findRangeKeys(client as any, mockWs as any, keysPayload)

    assert.strictEqual(client.customCommand.mock.callCount(), 1)
    assert.deepStrictEqual(parse(messages)[0].payload.keys, ["a", "b"])
  })

  it("stops scanning a cluster after KEY_SCAN_LIMIT keys in total", async () => {
    const { mockWs, messages } = createMockWs()
    const client = Object.create(GlideClusterClient.prototype)
    // Three primaries whose scans never finish and never match.
    client.customCommand = mock.fn(async (_cmd: string[], options?: any) =>
      options?.route === "allPrimaries"
        ? ["10.0.0.1:6379", "10.0.0.2:6379", "10.0.0.3:6379"].map((key) => ({ key, value: ["1", []] }))
        : ["1", []])

    await findRangeKeys(client, mockWs as any, keysPayload)

    const calls = client.customCommand.mock.calls
    assert.strictEqual(calls[0].arguments[1].route, "allPrimaries")
    assert.strictEqual(calls[1].arguments[1].route.type, "routeByAddress")
    // The first call scans every primary: 3,000 keys examined; each later call examines 1,000 more.
    assert.strictEqual(calls.length, 1 + (RANGE.KEY_SCAN_LIMIT - 3000) / 1000)
    assert.deepStrictEqual(parse(messages)[0].payload.keys, [])
  })

  it("scans cluster primaries in turn, so a busy first node cannot use up the limit", async () => {
    const { mockWs, messages } = createMockWs()
    const client = Object.create(GlideClusterClient.prototype)
    // Node 1 never finishes and never matches; node 3's second page holds the key.
    client.customCommand = mock.fn(async (cmd: string[], options?: any) => {
      if (options?.route === "allPrimaries") {
        return ["10.0.0.1:6379", "10.0.0.2:6379", "10.0.0.3:6379"].map((key) => ({ key, value: ["1", []] }))
      }
      const host = options.route.host
      if (host === "10.0.0.2") return ["0", []]
      if (host === "10.0.0.3") return ["0", ["up:on-node-3"]]
      return [String(Number(cmd[1]) + 1), []]
    })

    await findRangeKeys(client, mockWs as any, keysPayload)

    assert.deepStrictEqual(parse(messages)[0].payload.keys, ["up:on-node-3"])
  })

  it("reports a scan error", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient(() => new Error("ERR unknown type"))

    await findRangeKeys(client as any, mockWs as any, keysPayload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.RANGE.keysFailed)
    assert.strictEqual(msg.payload.error, "ERR unknown type")
    assert.strictEqual(msg.payload.requestId, "k1")
  })

  it("fails an unknown connection", async () => {
    const { mockWs, messages } = createMockWs()
    await rangeKeysRequested({ ws: mockWs, clients: new Map(), connectionId: "c1" } as any)({
      type: VALKEY.RANGE.keysRequested,
      payload: keysPayload,
    } as any)
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.RANGE.keysFailed)
    assert.strictEqual(msg.payload.error, "Invalid connection Id")
  })
})

describe("findRangeSeries", () => {
  const seriesPayload = { connectionId: "c1", requestId: "s1", selector: " cpu " }
  const row = (key: string, pod: string) => [key, [["__name__", "cpu"], ["pod", pod]], [T, "1"]]

  it("runs TS.MGET WITHLABELS on the selector and sends sorted rows", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient(() => [row("k:10", "b"), row("k:9", "a")])

    await findRangeSeries(client as any, mockWs as any, seriesPayload)

    assert.deepStrictEqual(client.customCommand.mock.calls[0].arguments[0], buildSeriesPickerArgs(" cpu "))
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.RANGE.seriesFulfilled)
    assert.strictEqual(msg.payload.requestId, "s1")
    assert.deepStrictEqual(msg.payload.rows, [
      { key: "k:9", labels: { __name__: "cpu", pod: "a" } },
      { key: "k:10", labels: { __name__: "cpu", pod: "b" } },
    ])
    assert.strictEqual(msg.payload.total, 2)
  })

  it("caps the rows and reports the total", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient(() => Array.from({ length: RANGE.SERIES_PICKER_LIMIT + 1 }, (_, i) => row(`k:${i}`, String(i))))

    await findRangeSeries(client as any, mockWs as any, seriesPayload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.payload.rows.length, 1000)
    assert.strictEqual(msg.payload.total, 1001)
  })

  it("reports a module error as failed", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient(() => new Error("TSDB: please provide at least one matcher"))

    await findRangeSeries(client as any, mockWs as any, seriesPayload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.RANGE.seriesFailed)
    assert.strictEqual(msg.payload.error, "TSDB: please provide at least one matcher")
    assert.strictEqual(msg.payload.unsupported, false)
    assert.strictEqual(msg.payload.requestId, "s1")
  })

  it("reports a timeout", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient(() => new TimeoutError("t"))

    await findRangeSeries(client as any, mockWs as any, seriesPayload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.RANGE.seriesFailed)
    assert.strictEqual(msg.payload.error, "The search timed out: narrow the selector")
  })

  it("fails an unknown connection", async () => {
    const { mockWs, messages } = createMockWs()
    await rangeSeriesRequested({ ws: mockWs, clients: new Map(), connectionId: "c1" } as any)({
      type: VALKEY.RANGE.seriesRequested,
      payload: seriesPayload,
    } as any)
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.RANGE.seriesFailed)
    assert.strictEqual(msg.payload.error, "Invalid connection Id")
  })
})

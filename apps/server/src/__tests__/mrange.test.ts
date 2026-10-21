/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, mock } from "node:test"
import assert from "node:assert"
import { ConnectionError, TimeoutError } from "@valkey/valkey-glide"
import { DEFAULT_MRANGE_ADVANCED, MRANGE, VALKEY, type MrangeCommand } from "valkey-common"
import { runMrangeQuery } from "../actions/mrange"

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

const T = 1_791_345_510_651
const command: MrangeCommand = {
  filters: ["__name__=go_goroutines"],
  aggregation: null,
  empty: false,
  groupBy: null,
  advanced: DEFAULT_MRANGE_ADVANCED,
}
const payload = { connectionId: "c1", queryId: "q1", requestId: "r1", command, window: { from: "-", to: "+" } }

const series = (name: string) => ({ key: name, value: [[{ key: "job", value: "api" }], [{ key: "aggregators", value: [] }], [[T, 1]]] })

describe("runMrangeQuery", () => {
  it("runs TS.MRANGE built from the command and sends the parsed series", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.MRANGE": [series("a")] })

    await runMrangeQuery(client as any, mockWs as any, payload)

    assert.deepStrictEqual(client.customCommand.mock.calls[0].arguments[0], [
      "TS.MRANGE", "-", "+", "WITHLABELS", "FILTER", "__name__=go_goroutines",
    ])
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.MRANGE.queryFulfilled)
    assert.strictEqual(msg.payload.queryId, "q1")
    assert.strictEqual(msg.payload.requestId, "r1")
    assert.deepStrictEqual(msg.payload.series, [{ name: "a", labels: { job: "api" }, samples: [[T, 1]] }])
    assert.strictEqual(msg.payload.totalSeries, 1)
    assert.strictEqual(typeof msg.payload.elapsedMs, "number")
  })

  it("sends at most the per-query limit of series and counts them all", async () => {
    const { mockWs, messages } = createMockWs()
    const reply = Array.from({ length: MRANGE.MAX_SERIES_PER_QUERY + 5 }, (_, i) => series(`s${i}`))
    const client = createMockClient({ "TS.MRANGE": reply })

    await runMrangeQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.payload.series.length, MRANGE.MAX_SERIES_PER_QUERY)
    assert.strictEqual(msg.payload.totalSeries, MRANGE.MAX_SERIES_PER_QUERY + 5)
  })

  it("sends a reply of 500 series in full", async () => {
    const { mockWs, messages } = createMockWs()
    const reply = Array.from({ length: 500 }, (_, i) => series(`s${i}`))
    const client = createMockClient({ "TS.MRANGE": reply })

    await runMrangeQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.payload.series.length, 500)
    assert.strictEqual(msg.payload.totalSeries, 500)
  })

  it("reports a command error without flagging the module as missing", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.MRANGE": new Error("ERR 1:15: parse error: unexpected \".29\"") })

    await runMrangeQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.MRANGE.queryFailed)
    assert.strictEqual(msg.payload.queryId, "q1")
    assert.match(msg.payload.error, /parse error/)
    assert.strictEqual(msg.payload.unsupported, false)
  })

  it("flags a server without the module as unsupported", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.MRANGE": new Error("ERR unknown command 'TS.MRANGE'"), INFO: "" })

    await runMrangeQuery(client as any, mockWs as any, payload)

    const [msg] = parse(messages)
    assert.strictEqual(msg.payload.unsupported, true)
    assert.strictEqual(msg.payload.missingCommand, null)
  })

  it("reports a refused command without calling the server", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({})
    const bad = { ...command, aggregation: { aggregator: "avg" as const, condition: null, bucket: "soon" } }

    await runMrangeQuery(client as any, mockWs as any, { ...payload, command: bad })

    assert.strictEqual(client.customCommand.mock.callCount(), 0)
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.MRANGE.queryFailed)
    assert.match(msg.payload.error, /Invalid bucket/)
  })

  it("reports a slow query as a timeout without dropping the connection", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.MRANGE": new TimeoutError("timed out") })

    await runMrangeQuery(client as any, mockWs as any, payload)

    const sent = parse(messages)
    assert.deepStrictEqual(sent.map((m) => m.type), [VALKEY.MRANGE.queryFailed])
    assert.match(sent[0].payload.error, /timed out/)
  })

  it("also reports a lost connection", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.MRANGE": new ConnectionError("closed") })

    await runMrangeQuery(client as any, mockWs as any, payload)

    assert.deepStrictEqual(parse(messages).map((m) => m.type), [VALKEY.MRANGE.queryFailed, VALKEY.CONNECTION.connectRejected])
  })
})

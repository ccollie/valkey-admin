/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, mock } from "node:test"
import assert from "node:assert"
import { ConnectionError } from "@valkey/valkey-glide"
import { VALKEY, DEFAULT_CARDINALITY_QUERY } from "valkey-common"
import { getCardinality, getLabelStats } from "../actions/cardinality"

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

const labelStatsReply = [
  "totalSeries", 3,
  "totalLabels", 2,
  "totalLabelValuePairs", 4,
  "seriesCountByMetricName", ["cpu", 3],
  "labelValueCountByLabelName", ["host", 3],
  "seriesCountByLabelValuePair", ["host=a", 2, "host=b", 1],
]

describe("getCardinality", () => {
  it("sends parsed stats and uses totalSeries as the overall total without a selector", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.LABELSTATS": labelStatsReply })

    await getCardinality(client as any, mockWs as any, { connectionId: "c1", query: DEFAULT_CARDINALITY_QUERY })

    assert.strictEqual(client.customCommand.mock.callCount(), 1)
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.CARDINALITY.cardinalityFulfilled)
    assert.strictEqual(msg.payload.connectionId, "c1")
    assert.deepStrictEqual(msg.payload.query, DEFAULT_CARDINALITY_QUERY)
    assert.strictEqual(msg.payload.totalSeriesAll, 3)
    assert.deepStrictEqual(msg.payload.stats.seriesCountByLabelName, [{ name: "host", count: 3 }])
  })

  it("queries the unfiltered total with TS.CARD when a selector is applied", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.LABELSTATS": labelStatsReply, "TS.CARD": 54 })
    const query = { ...DEFAULT_CARDINALITY_QUERY, match: "{__name__=\"cpu\"}", focusLabel: "host" }

    await getCardinality(client as any, mockWs as any, { connectionId: "c1", query })

    const commands = client.customCommand.mock.calls.map((c: any) => c.arguments[0])
    assert.deepStrictEqual(commands[0], [
      "TS.LABELSTATS", "LABEL", "host", "LIMIT", "10", "FILTER", "{__name__=\"cpu\"}",
    ])
    assert.deepStrictEqual(commands[1], ["TS.CARD"])
    assert.strictEqual(parse(messages)[0].payload.totalSeriesAll, 54)
  })

  it("flags a missing timeseries module as unsupported", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({
      "TS.LABELSTATS": new Error("unknown command 'TS.LABELSTATS', with args beginning with: "),
    })

    await getCardinality(client as any, mockWs as any, { connectionId: "c1", query: DEFAULT_CARDINALITY_QUERY })

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.CARDINALITY.cardinalityFailed)
    assert.strictEqual(msg.payload.unsupported, true)
  })

  it("reports selector errors without marking them unsupported", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.LABELSTATS": new Error("TSDB: please provide at least one matcher") })

    await getCardinality(client as any, mockWs as any, { connectionId: "c1", query: DEFAULT_CARDINALITY_QUERY })

    const [msg] = parse(messages)
    assert.strictEqual(msg.payload.unsupported, false)
    assert.strictEqual(msg.payload.error, "TSDB: please provide at least one matcher")
  })

  it("also reports a connection rejection on connection errors", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.LABELSTATS": new ConnectionError("down") })

    await getCardinality(client as any, mockWs as any, { connectionId: "c1", query: DEFAULT_CARDINALITY_QUERY })

    assert.deepStrictEqual(parse(messages).map((m) => m.type), [
      VALKEY.CARDINALITY.cardinalityFailed,
      VALKEY.CONNECTION.connectRejected,
    ])
  })
})

describe("getLabelStats", () => {
  const request = {
    connectionId: "c1",
    requestId: "r1",
    query: { match: "{__name__=\"cpu\"}", focusLabel: "host", topN: 1000 },
  }

  it("replies with the parsed stats and the request id, without TS.CARD", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.LABELSTATS": labelStatsReply })

    await getLabelStats(client as any, mockWs as any, request)

    assert.deepStrictEqual(client.customCommand.mock.calls.map((c: any) => c.arguments[0]), [
      ["TS.LABELSTATS", "LABEL", "host", "LIMIT", "1000", "FILTER", "{__name__=\"cpu\"}"],
    ])
    const [reply] = parse(messages)
    assert.strictEqual(reply.type, VALKEY.CARDINALITY.labelStatsFulfilled)
    assert.strictEqual(reply.payload.connectionId, "c1")
    assert.strictEqual(reply.payload.requestId, "r1")
    assert.strictEqual(reply.payload.stats.totalSeries, 3)
  })

  it("marks unknown command errors as unsupported", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({
      "TS.LABELSTATS": new Error("unknown command 'TS.LABELSTATS', with args beginning with: "),
    })

    await getLabelStats(client as any, mockWs as any, request)

    const [reply] = parse(messages)
    assert.strictEqual(reply.type, VALKEY.CARDINALITY.labelStatsFailed)
    assert.strictEqual(reply.payload.requestId, "r1")
    assert.strictEqual(reply.payload.unsupported, true)
  })

  it("reports a server error with unsupported false", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.LABELSTATS": new Error("TSDB: please provide at least one matcher") })

    await getLabelStats(client as any, mockWs as any, request)

    const [reply] = parse(messages)
    assert.strictEqual(reply.type, VALKEY.CARDINALITY.labelStatsFailed)
    assert.strictEqual(reply.payload.requestId, "r1")
    assert.strictEqual(reply.payload.error, "TSDB: please provide at least one matcher")
    assert.strictEqual(reply.payload.unsupported, false)
  })

  it("also signals connectRejected on a ConnectionError", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.LABELSTATS": new ConnectionError("down") })

    await getLabelStats(client as any, mockWs as any, request)

    assert.deepStrictEqual(parse(messages).map((m) => m.type), [
      VALKEY.CARDINALITY.labelStatsFailed,
      VALKEY.CONNECTION.connectRejected,
    ])
  })
})

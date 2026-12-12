/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, mock } from "node:test"
import assert from "node:assert"
import { ConnectionError } from "@valkey/valkey-glide"
import { PROMQL, VALKEY } from "valkey-common"
import { lookupPromqlNames, runPromqlQuery } from "../actions/promql"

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

const T = 1_786_072_988_000

describe("runPromqlQuery", () => {
  it("runs an instant query with TS.QUERY and sends the parsed result", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({
      "TS.QUERY": ["resultType", "vector", "result", [["metric", ["__name__", "up"], "value", [T, 1]]]],
    })

    await runPromqlQuery(client as any, mockWs as any, {
      connectionId: "c1",
      requestId: "r1",
      query: { kind: "instant", expr: "up", time: T },
    })

    assert.deepStrictEqual(client.customCommand.mock.calls[0].arguments[0], [
      "TS.QUERY", "up", "TIME", String(T), "TIMEOUT", String(PROMQL.QUERY_TIMEOUT_MS),
    ])
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.PROMQL.queryFulfilled)
    assert.strictEqual(msg.payload.requestId, "r1")
    assert.deepStrictEqual(msg.payload.result, {
      resultType: "vector",
      result: [{ metric: { __name__: "up" }, value: [T, "1"] }],
    })
    assert.strictEqual(typeof msg.payload.elapsedMs, "number")
  })

  it("reports an invalid range without calling the server", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({})

    await runPromqlQuery(client as any, mockWs as any, {
      connectionId: "c1",
      requestId: "r2",
      query: { kind: "range", expr: "up", start: T, end: T - 1, step: 1000 },
    })

    assert.strictEqual(client.customCommand.mock.callCount(), 0)
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.PROMQL.queryFailed)
    assert.match(msg.payload.error, /End time/)
    assert.strictEqual(msg.payload.unsupported, false)
  })

  it("flags a server without the module as unsupported", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.QUERYRANGE": new Error("ERR unknown command 'TS.QUERYRANGE'") })

    await runPromqlQuery(client as any, mockWs as any, {
      connectionId: "c1",
      requestId: "r3",
      query: { kind: "range", expr: "up", start: T - 60_000, end: T, step: 15_000 },
    })

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.PROMQL.queryFailed)
    assert.strictEqual(msg.payload.unsupported, true)
    assert.strictEqual(msg.payload.missingCommand, null)
  })

  it("names the missing command when the module is loaded without PromQL", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({
      "TS.QUERY": new Error("ERR unknown command 'TS.QUERY', with args beginning with: 'up'"),
      INFO: "# ts_string_interning\r\nts_string_interning_strings:3\r\n",
    })

    await runPromqlQuery(client as any, mockWs as any, {
      connectionId: "c1",
      requestId: "r5",
      query: { kind: "instant", expr: "up", time: null },
    })

    assert.deepStrictEqual(client.customCommand.mock.calls[1].arguments[0], ["INFO", "ts_string_interning"])
    const [msg] = parse(messages)
    assert.strictEqual(msg.payload.unsupported, true)
    assert.strictEqual(msg.payload.missingCommand, "TS.QUERY")
  })

  it("also reports a connection error so the client can reconnect", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.QUERY": new ConnectionError("connection lost") })

    await runPromqlQuery(client as any, mockWs as any, {
      connectionId: "c1",
      requestId: "r4",
      query: { kind: "instant", expr: "up", time: null },
    })

    const types = parse(messages).map((m) => m.type)
    assert.deepStrictEqual(types, [VALKEY.PROMQL.queryFailed, VALKEY.CONNECTION.connectRejected])
  })
})

describe("lookupPromqlNames", () => {
  it("returns metric names from TS.METRICNAMES", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.METRICNAMES": ["results", ["cpu", "up"], "has_more", 0] })
    const lookup = { kind: "metricNames" } as const

    await lookupPromqlNames(client as any, mockWs as any, { connectionId: "c1", requestId: "n1", lookup })

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.PROMQL.namesFulfilled)
    assert.deepStrictEqual(msg.payload.lookup, lookup)
    assert.deepStrictEqual(msg.payload.names, ["cpu", "up"])
    assert.strictEqual(msg.payload.hasMore, false)
  })

  it("searches for the typed text and says when the module had more", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.LABELVALUES": ["results", ["api"], "has_more", 1, "next_cursor", "c"] })

    await lookupPromqlNames(client as any, mockWs as any, {
      connectionId: "c1",
      requestId: "n2",
      lookup: { kind: "labelValues", label: "job", search: "a" },
    })

    const [msg] = parse(messages)
    assert.deepStrictEqual(msg.payload.names, ["api"])
    assert.strictEqual(msg.payload.hasMore, true)
    assert.deepStrictEqual(
      client.customCommand.mock.calls.at(-1)?.arguments[0],
      ["TS.LABELVALUES", "job", "SEARCH", "a", "IGNORE_CASE", "SORTBY", "score", "DESC", "LIMIT", "1000"],
    )
  })
})

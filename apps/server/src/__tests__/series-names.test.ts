/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, mock } from "node:test"
import assert from "node:assert"
import { ConnectionError } from "@valkey/valkey-glide"
import { VALKEY } from "valkey-common"
import { lookupSeriesNames } from "../actions/series-names"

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

describe("lookupSeriesNames", () => {
  it("returns metric names from TS.METRICNAMES", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.METRICNAMES": ["results", ["cpu", "up"], "has_more", 0] })
    const lookup = { kind: "metricNames" } as const

    await lookupSeriesNames(client as any, mockWs as any, { connectionId: "c1", requestId: "n1", lookup })

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.SERIES_NAMES.namesFulfilled)
    assert.strictEqual(msg.payload.requestId, "n1")
    assert.deepStrictEqual(msg.payload.lookup, lookup)
    assert.deepStrictEqual(msg.payload.names, ["cpu", "up"])
  })

  it("flags a server without the module as unsupported", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.LABELNAMES": new Error("ERR unknown command 'TS.LABELNAMES'") })

    await lookupSeriesNames(client as any, mockWs as any, {
      connectionId: "c1",
      requestId: "n2",
      lookup: { kind: "labelNames" },
    })

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.SERIES_NAMES.namesFailed)
    assert.strictEqual(msg.payload.unsupported, true)
    assert.strictEqual(msg.payload.missingCommand, null)
  })

  it("also reports a connection error so the client can reconnect", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS.LABELVALUES": new ConnectionError("connection lost") })

    await lookupSeriesNames(client as any, mockWs as any, {
      connectionId: "c1",
      requestId: "n3",
      lookup: { kind: "labelValues", label: "job" },
    })

    const types = parse(messages).map((m) => m.type)
    assert.deepStrictEqual(types, [VALKEY.SERIES_NAMES.namesFailed, VALKEY.CONNECTION.connectRejected])
  })
})

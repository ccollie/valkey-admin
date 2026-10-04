/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, mock } from "node:test"
import assert from "node:assert"
import { GlideClusterClient } from "@valkey/valkey-glide"
import { VALKEY } from "valkey-common"
import { getTimeSeriesDashboardStats, getTimeSeriesStringPool } from "../actions/timeseriesDashboard"

function createMockWs() {
  const messages: string[] = []
  const mockWs = {
    readyState: 1,
    OPEN: 1,
    send: mock.fn((msg: string) => messages.push(msg)),
  }
  return { mockWs, messages }
}

const reply = (responses: Record<string, any>) => async (cmd: string[]) => {
  const value = responses[cmd[0] === "CONFIG" ? "CONFIG" : cmd.slice(0, 2).join(" ")] ?? responses[cmd[0]]
  if (value instanceof Error) throw value
  return value ?? null
}

function createMockClient(responses: Record<string, any>) {
  return { customCommand: mock.fn(reply(responses)) }
}

// Passes the `instanceof GlideClusterClient` check without a live connection.
function createMockClusterClient(responses: Record<string, any>) {
  const client = Object.create(GlideClusterClient.prototype)
  client.customCommand = mock.fn(reply(responses))
  return client
}

const parse = (messages: string[]) => messages.map((msg) => JSON.parse(msg))

const info = (series: number) => [
  "# ts_memory",
  `ts_index_series:${series}`,
  "ts_index_total_bytes:1000",
  "ts_interned_strings_bytes:256",
  "# ts_promql",
  "ts_queries_rejected:0",
  "# Commandstats",
  "cmdstat_ts.add:calls=3,usec=30,usec_per_call=10.00,rejected_calls=0,failed_calls=0",
  "",
].join("\r\n")

describe("getTimeSeriesDashboardStats", () => {
  it("sends a single-node snapshot for a standalone server", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ INFO: info(4), CONFIG: ["ts.ts-encoding", "compressed"] })

    await getTimeSeriesDashboardStats(client as any, mockWs as any, { connectionId: "c1" })

    const commands = client.customCommand.mock.calls.map((c: any) => c.arguments[0])
    assert.deepStrictEqual(commands[0], ["INFO", "ts_memory", "ts_promql", "commandstats"])
    assert.deepStrictEqual(commands[1], ["CONFIG", "GET", "ts.*"])
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.TIMESERIES_DASHBOARD.statsFulfilled)
    assert.strictEqual(msg.payload.snapshot.nodes.length, 1)
    assert.strictEqual(msg.payload.snapshot.nodes[0].nodeId, "c1")
    assert.strictEqual(msg.payload.snapshot.nodes[0].index.series, 4)
    assert.strictEqual(msg.payload.snapshot.nodes[0].commands[0].command, "ts.add")
    assert.deepStrictEqual(msg.payload.snapshot.config, { "ts.ts-encoding": "compressed" })
  })

  it("asks every primary in a cluster", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClusterClient({
      INFO: [{ key: "10.0.0.1:6379", value: info(4) }, { key: "10.0.0.2:6379", value: info(6) }],
      CONFIG: [],
    })

    await getTimeSeriesDashboardStats(client, mockWs as any, { connectionId: "c1" })

    const infoCall = client.customCommand.mock.calls.find((c: any) => c.arguments[0][0] === "INFO")
    assert.deepStrictEqual(infoCall.arguments[1], { route: "allPrimaries" })
    const nodes = parse(messages)[0].payload.snapshot.nodes
    assert.deepStrictEqual(nodes.map((n: any) => [n.nodeId, n.index.series]), [["10.0.0.1:6379", 4], ["10.0.0.2:6379", 6]])
  })

  it("still reports stats when CONFIG is unavailable", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ INFO: info(1), CONFIG: new Error("unknown command 'CONFIG'") })

    await getTimeSeriesDashboardStats(client as any, mockWs as any, { connectionId: "c1" })

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.TIMESERIES_DASHBOARD.statsFulfilled)
    assert.deepStrictEqual(msg.payload.snapshot.config, {})
  })

  it("flags a server without the module as unsupported", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ INFO: "# Commandstats\r\ncmdstat_get:calls=1,usec=1\r\n", CONFIG: [] })

    await getTimeSeriesDashboardStats(client as any, mockWs as any, { connectionId: "c1" })

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.TIMESERIES_DASHBOARD.statsFailed)
    assert.strictEqual(msg.payload.unsupported, true)
  })
})

describe("getTimeSeriesStringPool", () => {
  const poolReply = [
    ["count", 2, "bytes", 8, "avgSize", 4, "allocated", 16, "avgAllocated", 8, "utilization", 50],
    [],
    [],
    ["memorySavedBytes", 1, "memorySavedPct", 99, "holders", 4, "holderSlotBytes", 32, "totalStorageBytes", 48, "storageSavedPct", 25],
    [],
    [],
  ]

  it("sends the clamped top-k and per-node stats", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS._DEBUG STRINGPOOLSTATS": poolReply })

    await getTimeSeriesStringPool(client as any, mockWs as any, { connectionId: "c1", topK: 5000 })

    assert.deepStrictEqual(client.customCommand.mock.calls[0].arguments[0], ["TS._DEBUG", "STRINGPOOLSTATS", "100"])
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.TIMESERIES_DASHBOARD.stringPoolFulfilled)
    assert.strictEqual(msg.payload.topK, 100)
    assert.strictEqual(msg.payload.nodes[0].stats.savings.storageSavedPct, 25)
  })

  it("reports failures with the requested top-k", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ "TS._DEBUG STRINGPOOLSTATS": new Error("NOPERM this user has no permissions") })

    await getTimeSeriesStringPool(client as any, mockWs as any, { connectionId: "c1", topK: 10 })

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.TIMESERIES_DASHBOARD.stringPoolFailed)
    assert.strictEqual(msg.payload.topK, 10)
    assert.strictEqual(msg.payload.unsupported, false)
  })
})

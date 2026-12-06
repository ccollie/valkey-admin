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
  const value = responses[cmd.join(" ")] ??
    responses[cmd[0] === "CONFIG" ? "CONFIG" : cmd.slice(0, 2).join(" ")] ?? responses[cmd[0]]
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
  "# ts_index",
  `ts_index_series:${series}`,
  "ts_index_bytes:1000",
  "# ts_string_interning",
  "ts_string_interning_bytes:256",
  "ts_string_interning_strings:12",
  "# ts_promql",
  "ts_promql_queries_rejected_total:0",
  "# ts_compaction",
  "ts_compaction_failures_total:2",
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
    assert.deepStrictEqual(commands[0], ["INFO", "ts_index", "ts_string_interning", "ts_promql", "ts_compaction", "commandstats"])
    assert.deepStrictEqual(commands[1], ["CONFIG", "GET", "ts.*"])
    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.TIMESERIES_DASHBOARD.statsFulfilled)
    assert.strictEqual(msg.payload.snapshot.nodes.length, 1)
    assert.strictEqual(msg.payload.snapshot.nodes[0].nodeId, "c1")
    assert.strictEqual(msg.payload.snapshot.nodes[0].index.series, 4)
    assert.strictEqual(msg.payload.snapshot.nodes[0].commands[0].command, "ts.add")
    assert.deepStrictEqual(msg.payload.snapshot.config, { "ts.ts-encoding": "compressed" })
    assert.strictEqual(msg.payload.snapshot.cluster, false)
    assert.strictEqual(msg.payload.snapshot.db, 0)
  })

  it("names the connection's database in the snapshot", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ INFO: info(4), CONFIG: [] })

    await getTimeSeriesDashboardStats(client as any, mockWs as any, { connectionId: "127-0-0-1-6379-db3" })

    assert.strictEqual(parse(messages)[0].payload.snapshot.db, 3)
  })

  it("adds the INFO compaction counters that TS._DEBUG METRICS lacks", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({
      INFO: info(1),
      CONFIG: ["ts.debug-mode", "yes"],
      "TS._DEBUG METRICS": [["name", "rdb_loads_total", "section", "rdb", "kind", "counter", "value", 7, "description", ""]],
      "TS._DEBUG LIST_CONFIGS": [],
    })

    await getTimeSeriesDashboardStats(client as any, mockWs as any, { connectionId: "c1" })

    const { metrics, metricsSource } = parse(messages)[0].payload.snapshot.debug
    assert.strictEqual(metricsSource, "debug")
    assert.deepStrictEqual(metrics.map((m: any) => [m.name, m.value]), [
      ["rdb_loads_total", 7],
      ["compaction_failures_total", 2],
    ])
  })

  it("adds TS._DEBUG metrics and config metadata, without CLUSTER on a standalone server", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({
      INFO: info(1),
      CONFIG: ["ts.debug-mode", "yes"],
      "TS._DEBUG METRICS": [["name", "rdb_loads_total", "section", "rdb", "kind", "counter", "value", 7, "description", ""]],
      "TS._DEBUG LIST_CONFIGS": [["name", "debug-mode", "type", "boolean", "default", "no", "value", "yes", "mutable", "yes"]],
    })

    await getTimeSeriesDashboardStats(client as any, mockWs as any, { connectionId: "c1" })

    const commands = client.customCommand.mock.calls.map((c: any) => c.arguments[0].join(" "))
    assert.ok(commands.includes("TS._DEBUG METRICS VERBOSE"))
    assert.ok(!commands.some((c: string) => c.includes("INFLIGHT")))
    const { debug } = parse(messages)[0].payload.snapshot
    assert.deepStrictEqual(debug.metrics.map((m: any) => [m.name, m.value]), [
      ["rdb_loads_total", 7],
      ["compaction_failures_total", 2],
    ])
    assert.strictEqual(debug.metricsSource, "debug")
    assert.ok(!commands.some((c: string) => c.startsWith("INFO ts_asm")))
    assert.strictEqual(debug.configParams[0].name, "debug-mode")
    assert.strictEqual(debug.inflight, null)
    assert.strictEqual(debug.error, null)
  })

  it("skips TS._DEBUG when debug mode is off and reads the metrics from INFO", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({
      INFO: info(1),
      "INFO ts_asm": "# ts_rdb\r\nts_rdb_loads_total:2\r\n# ts_task\r\nts_task_retention_trim_running:0\r\n",
      CONFIG: ["ts.debug-mode", "no"],
    })

    await getTimeSeriesDashboardStats(client as any, mockWs as any, { connectionId: "c1" })

    const commands = client.customCommand.mock.calls.map((c: any) => c.arguments[0])
    assert.ok(!commands.some((c: string[]) => c[0] === "TS._DEBUG"))
    assert.ok(commands.some((c: string[]) => c.join(" ").startsWith("INFO ts_asm ts_blocked_read")))
    const { debug } = parse(messages)[0].payload.snapshot
    assert.strictEqual(debug.metricsSource, "info")
    assert.deepStrictEqual(debug.metrics.map((m: any) => [m.name, m.kind, m.value]), [
      ["rdb_loads_total", "counter", 2],
      ["task_retention_trim_running", "gauge", 0],
    ])
    assert.match(debug.error, /disabled/)
  })

  it("has no metrics when INFO mirrors none of them either", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ INFO: info(1), "INFO ts_asm": "", CONFIG: ["ts.debug-mode", "no"] })

    await getTimeSeriesDashboardStats(client as any, mockWs as any, { connectionId: "c1" })

    const { debug } = parse(messages)[0].payload.snapshot
    assert.strictEqual(debug.metrics, null)
    assert.strictEqual(debug.metricsSource, null)
  })

  it("reports a TS._DEBUG refusal without failing the snapshot, with the metrics from INFO", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({ INFO: info(1), CONFIG: [], "TS._DEBUG": new Error("NOPERM no permissions") })

    await getTimeSeriesDashboardStats(client as any, mockWs as any, { connectionId: "c1" })

    const [msg] = parse(messages)
    assert.strictEqual(msg.type, VALKEY.TIMESERIES_DASHBOARD.statsFulfilled)
    const { debug } = msg.payload.snapshot
    assert.strictEqual(debug.metricsSource, "info")
    assert.deepStrictEqual(debug.metrics.map((m: any) => m.name), [
      "compaction_failures_total",
      "string_interning_bytes",
      "string_interning_strings",
    ])
    assert.match(debug.error, /NOPERM/)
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

  it("reads cluster-wide metrics and every node's in-flight requests", async () => {
    const { mockWs, messages } = createMockWs()
    const inflight = (age: number) => [["id", String(age), "command", "mrange", "ageMs", age, "remoteTargets", 2, "outstanding", 1]]
    const client = createMockClusterClient({
      INFO: [{ key: "10.0.0.1:6379", value: info(1) }],
      CONFIG: [],
      "TS._DEBUG METRICS": [],
      "TS._DEBUG INFLIGHT": [{ key: "10.0.0.1:6379", value: inflight(5) }, { key: "10.0.0.2:6379", value: inflight(50) }],
      "TS._DEBUG LIST_CONFIGS": [],
    })

    await getTimeSeriesDashboardStats(client, mockWs as any, { connectionId: "c1" })

    const calls = client.customCommand.mock.calls.map((c: any) => [c.arguments[0].join(" "), c.arguments[1]])
    assert.deepStrictEqual(calls.find(([cmd]: any) => cmd.startsWith("TS._DEBUG METRICS")), [
      "TS._DEBUG METRICS VERBOSE CLUSTER", { route: "randomNode" },
    ])
    assert.deepStrictEqual(calls.find(([cmd]: any) => cmd === "TS._DEBUG INFLIGHT")[1], { route: "allNodes" })
    assert.deepStrictEqual(calls.find(([cmd]: any) => cmd === "INFO ts_compaction")[1], { route: "allNodes" })
    const { snapshot } = parse(messages)[0].payload
    assert.strictEqual(snapshot.cluster, true)
    // Oldest first, across nodes.
    assert.deepStrictEqual(snapshot.debug.inflight.map((r: any) => [r.nodeId, r.ageMs]), [["10.0.0.2:6379", 50], ["10.0.0.1:6379", 5]])
  })

  it("in a cluster, sums the compaction counters over every node, as METRICS CLUSTER sums the rest", async () => {
    const compaction = (failures: number) => `# ts_compaction\r\nts_compaction_failures_total:${failures}\r\n`
    const metricsReply = [["name", "rdb_loads_total", "section", "rdb", "kind", "counter", "value", 7, "description", ""]]
    const respond = (compactionReply: any) => ({
      INFO: [{ key: "10.0.0.1:6379", value: info(1) }],
      "INFO ts_compaction": compactionReply,
      CONFIG: [],
      "TS._DEBUG METRICS": metricsReply,
      "TS._DEBUG INFLIGHT": [],
      "TS._DEBUG LIST_CONFIGS": [],
    })
    const failuresFrom = async (compactionReply: any) => {
      const { mockWs, messages } = createMockWs()
      await getTimeSeriesDashboardStats(createMockClusterClient(respond(compactionReply)), mockWs as any, { connectionId: "c1" })
      return parse(messages)[0].payload.snapshot.debug.metrics.find((m: any) => m.name === "compaction_failures_total").value
    }

    // A primary and its replica.
    assert.strictEqual(await failuresFrom([
      { key: "10.0.0.1:6379", value: compaction(2) },
      { key: "10.0.0.9:6379", value: compaction(3) },
    ]), 5)
    // The primaries' INFO when the all-nodes read fails.
    assert.strictEqual(await failuresFrom(new Error("connection lost")), 2)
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
    ["count", 2, "bytes", 8, "avgSize", 4, "allocated", 16, "avgAllocated", 8, "utilizationPct", 50],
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

  it("sums a cluster with CLUSTER, or reads one primary by address", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClusterClient({ "TS._DEBUG STRINGPOOLSTATS": poolReply })

    await getTimeSeriesStringPool(client, mockWs as any, { connectionId: "c1", topK: 10, target: "cluster" })
    await getTimeSeriesStringPool(client, mockWs as any, { connectionId: "c1", topK: 10, target: "::1:7001" })

    const calls = client.customCommand.mock.calls.map((c: any) => c.arguments)
    assert.deepStrictEqual(calls[0], [["TS._DEBUG", "STRINGPOOLSTATS", "10", "CLUSTER"], { route: "randomNode" }])
    assert.deepStrictEqual(calls[1], [
      ["TS._DEBUG", "STRINGPOOLSTATS", "10"],
      { route: { type: "routeByAddress", host: "::1", port: 7001 } },
    ])
    assert.deepStrictEqual(parse(messages).map((m) => m.payload.nodes[0].nodeId), ["cluster", "::1:7001"])
  })

  it("flags a module without the subcommand as unsupported", async () => {
    const { mockWs, messages } = createMockWs()
    const client = createMockClient({
      "TS._DEBUG STRINGPOOLSTATS": new Error("Unknown: subcommand: STRINGPOOLSTATS try HELP subcommand"),
    })

    await getTimeSeriesStringPool(client as any, mockWs as any, { connectionId: "c1", topK: 10 })

    assert.strictEqual(parse(messages)[0].payload.unsupported, true)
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

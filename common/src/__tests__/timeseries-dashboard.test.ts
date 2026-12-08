import { describe, it } from "node:test"
import assert from "node:assert"
import {
  TS_DASHBOARD,
  TS_METRICS_INFO_ARGS,
  aggregateTsModuleStats,
  dbIndexCounts,
  buildDebugMetricsArgs,
  buildStringPoolStatsArgs,
  hasTsModuleInfo,
  parseStringPoolStats,
  parseTsConfig,
  parseTsConfigParams,
  parseTsInflight,
  parseTsInfoMetrics,
  parseTsMetrics,
  parseTsModuleStats,
  tsCommandKind
} from "../timeseries-dashboard"

const infoFields = (overrides: Record<string, string> = {}): Record<string, string> => ({
  ts_index_bytes: "1000",
  ts_index_bytes_human: "1000B",
  ts_index_terms_bytes: "400",
  ts_index_postings_bytes: "300",
  ts_index_id_to_key_bytes: "200",
  ts_index_bookkeeping_bytes: "100",
  ts_index_terms: "12",
  ts_index_series: "5",
  ts_index_databases: "1",
  ts_index_roaring_bytes: "250",
  ts_index_memory_measured_timestamp_seconds: "1796539584",
  ts_index_db0: "series=5,terms=12,bytes=600",
  ts_string_interning_bytes: "2048",
  ts_string_interning_bytes_human: "2.00K",
  ts_string_interning_strings: "30",
  ts_promql_queries_running: "1",
  ts_promql_queries_queued: "2",
  ts_promql_queries_rejected_total: "3",
  ts_promql_queries_cancelled_total: "4",
  ts_promql_queries_succeeded_total: "40",
  ts_promql_queries_failed_total: "9",
  ts_promql_queries_invalid_total: "1",
  ts_promql_queries_timeout_total: "2",
  ts_promql_queries_samples_limit_total: "3",
  ts_promql_queries_series_limit_total: "0",
  ts_promql_queries_reply_limit_total: "1",
  ts_promql_queries_overloaded_total: "1",
  ts_promql_samples_in_flight: "500",
  ts_promql_query_cache_entries: "6",
  ts_promql_query_cache_bytes: "4096",
  ts_promql_query_cache_bytes_human: "4.00K",
  ts_promql_query_cache_hits_total: "70",
  ts_promql_query_cache_misses_total: "30",
  ts_promql_query_cache_evictions_total: "2",
  "cmdstat_ts.madd": "calls=4,usec=40,usec_per_call=10.00,rejected_calls=0,failed_calls=1",
  "cmdstat_ts.add": "calls=10,usec=100,usec_per_call=10.00,rejected_calls=2,failed_calls=0",
  "cmdstat_ts._debug": "calls=1,usec=5,usec_per_call=5.00,rejected_calls=0,failed_calls=1",
  cmdstat_get: "calls=99,usec=99,usec_per_call=1.00,rejected_calls=0,failed_calls=0",
  used_memory: "123456",
  ...overrides,
})

describe("parseTsModuleStats", () => {
  it("reads the ts_index, ts_string_interning and ts_promql fields", () => {
    const stats = parseTsModuleStats(infoFields())
    assert.deepStrictEqual(stats.index, {
      totalBytes: 1000,
      termsBytes: 400,
      postingsBytes: 300,
      idToKeyBytes: 200,
      bookkeepingBytes: 100,
      terms: 12,
      series: 5,
      databases: 1,
      roaringBytes: 250,
      measuredAt: 1796539584,
    })
    assert.deepStrictEqual(stats.dbIndex, { 0: { series: 5, terms: 12, bytes: 600 } })
    assert.strictEqual(stats.internedStrings, 30)
    assert.strictEqual(stats.internedStringsBytes, 2048)
    assert.deepStrictEqual(stats.promql, {
      available: true,
      running: 1,
      queued: 2,
      rejected: 3,
      cancelled: 4,
      samplesInFlight: 500,
      cache: { entries: 6, bytes: 4096, hits: 70, misses: 30, evictions: 2 },
      outcomes: {
        succeeded: 40, failed: 9, invalid: 1, timeout: 2, samplesLimit: 3, seriesLimit: 0, replyLimit: 1, overloaded: 1,
      },
    })
  })

  it("reads every database line, and none for a database without an index", () => {
    const stats = parseTsModuleStats(infoFields({ ts_index_db3: "series=7,terms=2,bytes=0", ts_index_databases: "2" }))
    assert.deepStrictEqual(stats.dbIndex, { 0: { series: 5, terms: 12, bytes: 600 }, 3: { series: 7, terms: 2, bytes: 0 } })
  })

  it("leaves a database's bytes unknown on a build whose lines lack them", () => {
    const stats = parseTsModuleStats(infoFields({ ts_index_db0: "series=5,terms=12" }))
    assert.deepStrictEqual(stats.dbIndex, { 0: { series: 5, terms: 12, bytes: null } })
  })

  it("leaves the database lines unknown for a build that predates them", () => {
    const fields = infoFields()
    delete fields.ts_index_db0
    delete fields.ts_index_memory_measured_timestamp_seconds
    const stats = parseTsModuleStats(fields)
    assert.strictEqual(stats.dbIndex, null)
    assert.strictEqual(stats.index.measuredAt, null)
  })

  it("knows every database is empty when no index exists, whatever the build", () => {
    const fields = infoFields({ ts_index_databases: "0", ts_index_series: "0" })
    delete fields.ts_index_db0
    delete fields.ts_index_memory_measured_timestamp_seconds
    assert.deepStrictEqual(parseTsModuleStats(fields).dbIndex, {})
  })

  it("marks the PromQL pool unavailable for a build without ts_promql", () => {
    const fields = Object.fromEntries(Object.entries(infoFields()).filter(([key]) => !key.startsWith("ts_promql_")))
    assert.strictEqual(parseTsModuleStats(fields).promql.available, false)
  })

  it("keeps only ts.* workload commandstats, sorted and classified", () => {
    const { commands } = parseTsModuleStats(infoFields())
    assert.deepStrictEqual(commands, [
      { command: "ts.add", kind: "ingest", calls: 10, usec: 100, failedCalls: 0, rejectedCalls: 2 },
      { command: "ts.madd", kind: "ingest", calls: 4, usec: 40, failedCalls: 1, rejectedCalls: 0 },
    ])
  })

  it("reads missing fields as zero", () => {
    const stats = parseTsModuleStats({})
    assert.strictEqual(stats.index.series, 0)
    assert.deepStrictEqual(stats.commands, [])
  })
})

describe("hasTsModuleInfo", () => {
  it("detects the module section", () => {
    assert.strictEqual(hasTsModuleInfo(infoFields()), true)
    assert.strictEqual(hasTsModuleInfo({ used_memory: "1" }), false)
  })
})

describe("tsCommandKind", () => {
  it("separates ingestion, other writes, and reads", () => {
    assert.strictEqual(tsCommandKind("ts.incrby"), "ingest")
    assert.strictEqual(tsCommandKind("ts.createrule"), "write")
    assert.strictEqual(tsCommandKind("ts.mrange"), "read")
  })
})

describe("aggregateTsModuleStats", () => {
  it("sums nodes and merges commands", () => {
    const a = parseTsModuleStats(infoFields())
    const fieldsB = infoFields({
      ts_index_series: "7",
      ts_index_databases: "3",
      "cmdstat_ts.add": "calls=1,usec=5,usec_per_call=5.00,rejected_calls=0,failed_calls=0",
      "cmdstat_ts.range": "calls=2,usec=8,usec_per_call=4.00,rejected_calls=0,failed_calls=0",
    })
    delete fieldsB["cmdstat_ts.madd"]
    const b = parseTsModuleStats(fieldsB)
    const total = aggregateTsModuleStats([a, b])
    assert.strictEqual(total.index.series, 12)
    // Both primaries list only db0.
    assert.strictEqual(total.index.databases, 1)
    assert.strictEqual(total.internedStringsBytes, 4096)
    assert.deepStrictEqual(total.promql, {
      available: true,
      running: 2,
      queued: 4,
      rejected: 6,
      cancelled: 8,
      samplesInFlight: 1000,
      cache: { entries: 12, bytes: 8192, hits: 140, misses: 60, evictions: 4 },
      outcomes: {
        succeeded: 80, failed: 18, invalid: 2, timeout: 4, samplesLimit: 6, seriesLimit: 0, replyLimit: 2, overloaded: 2,
      },
    })
    assert.deepStrictEqual(
      total.commands.map(({ command, calls, usec }) => [command, calls, usec]),
      [["ts.add", 11, 105], ["ts.madd", 4, 40], ["ts.range", 2, 8]],
    )
  })

  it("returns zeros for no nodes", () => {
    assert.strictEqual(aggregateTsModuleStats([]).index.databases, 0)
  })

  it("sums each database's lines and counts the databases in their union", () => {
    const a = parseTsModuleStats(infoFields({ ts_index_db2: "series=1,terms=4,bytes=50", ts_index_databases: "2" }))
    const b = parseTsModuleStats(infoFields({ ts_index_db0: "series=3,terms=10,bytes=400", ts_index_databases: "1" }))
    const total = aggregateTsModuleStats([a, b])
    assert.deepStrictEqual(total.dbIndex, {
      0: { series: 8, terms: 22, bytes: 1000 },
      2: { series: 1, terms: 4, bytes: 50 },
    })
    assert.strictEqual(total.index.databases, 2)
  })

  it("leaves a database's bytes unknown when any primary's line lacks them", () => {
    const a = parseTsModuleStats(infoFields())
    const b = parseTsModuleStats(infoFields({ ts_index_db0: "series=3,terms=10" }))
    assert.deepStrictEqual(aggregateTsModuleStats([a, b]).dbIndex, { 0: { series: 8, terms: 22, bytes: null } })
  })

  it("leaves the database lines unknown when any primary lacks them", () => {
    const old = infoFields()
    delete old.ts_index_db0
    delete old.ts_index_memory_measured_timestamp_seconds
    const total = aggregateTsModuleStats([parseTsModuleStats(infoFields()), parseTsModuleStats(old)])
    assert.strictEqual(total.dbIndex, null)
    assert.strictEqual(total.index.measuredAt, 1796539584)
  })

  it("dates the memory by the oldest primary's measurement", () => {
    const a = parseTsModuleStats(infoFields({ ts_index_memory_measured_timestamp_seconds: "200" }))
    const b = parseTsModuleStats(infoFields({ ts_index_memory_measured_timestamp_seconds: "100" }))
    assert.strictEqual(aggregateTsModuleStats([a, b]).index.measuredAt, 100)
  })
})

describe("dbIndexCounts", () => {
  it("reads one database, zero when it has no index", () => {
    const stats = parseTsModuleStats(infoFields())
    assert.deepStrictEqual(dbIndexCounts(stats, 0), { series: 5, terms: 12, bytes: 600 })
    assert.deepStrictEqual(dbIndexCounts(stats, 1), { series: 0, terms: 0, bytes: 0 })
  })

  it("is null when the build predates the database lines", () => {
    const fields = infoFields()
    delete fields.ts_index_db0
    delete fields.ts_index_memory_measured_timestamp_seconds
    assert.strictEqual(dbIndexCounts(parseTsModuleStats(fields), 0), null)
  })
})

describe("parseTsConfig", () => {
  it("reads flat and map replies", () => {
    assert.deepStrictEqual(parseTsConfig(["ts.ts-encoding", "compressed", "ts.debug-mode", "no"]), {
      "ts.ts-encoding": "compressed",
      "ts.debug-mode": "no",
    })
    assert.deepStrictEqual(parseTsConfig([{ key: "ts.ts-retention-policy", value: "0" }]), { "ts.ts-retention-policy": "0" })
  })
})

describe("buildStringPoolStatsArgs", () => {
  it("clamps top-k", () => {
    assert.deepStrictEqual(buildStringPoolStatsArgs(5), ["TS._DEBUG", "STRINGPOOLSTATS", "5"])
    assert.deepStrictEqual(buildStringPoolStatsArgs(-1), ["TS._DEBUG", "STRINGPOOLSTATS", "0"])
    assert.strictEqual(buildStringPoolStatsArgs(1e9)[2], String(TS_DASHBOARD.MAX_STRING_POOL_TOP_K))
    assert.strictEqual(buildStringPoolStatsArgs(NaN)[2], String(TS_DASHBOARD.DEFAULT_STRING_POOL_TOP_K))
  })

  it("adds CLUSTER only for a cluster", () => {
    assert.deepStrictEqual(buildStringPoolStatsArgs(5, true), ["TS._DEBUG", "STRINGPOOLSTATS", "5", "CLUSTER"])
    assert.deepStrictEqual(buildDebugMetricsArgs(false), ["TS._DEBUG", "METRICS", "VERBOSE"])
  })
})

const bucket = (count: number) => [
  "count", count, "bytes", count * 10, "avgSize", 10, "allocated", count * 16, "avgAllocated", 16, "utilizationPct", 62,
]
const entry = (value: string, refCount: number) => ["value", value, "refCount", refCount, "bytes", 4, "allocated", 8]

describe("parseStringPoolStats", () => {
  const reply = [
    bucket(30),
    [[5, bucket(10)], [1, bucket(20)]],
    [[8, bucket(30)]],
    [
      "memorySavedBytes", 900, "memorySavedPct", 99.5, "holders", 120,
      "holderSlotBytes", 960, "totalStorageBytes", 1500, "storageSavedPct", 37.5,
    ],
    [entry("host", 5)],
    [entry("a-very-long-label-value", 1)],
  ]

  it("reads the positional sections", () => {
    const stats = parseStringPoolStats(reply)
    assert.deepStrictEqual(stats.total, {
      count: 30, bytes: 300, avgSize: 10, allocated: 480, avgAllocated: 16, utilizationPct: 62,
    })
    assert.deepStrictEqual(stats.byRefCount.map((b) => [b.key, b.bucket.count]), [[1, 20], [5, 10]])
    assert.deepStrictEqual(stats.bySize.map((b) => b.key), [8])
    assert.strictEqual(stats.savings.storageSavedPct, 37.5)
    assert.strictEqual(stats.savings.holders, 120)
    assert.deepStrictEqual(stats.topByRefCount, [{ value: "host", refCount: 5, bytes: 4, allocated: 8 }])
    assert.strictEqual(stats.topBySize[0].value, "a-very-long-label-value")
  })

  it("reads utilization from modules that predate the Pct suffix", () => {
    const old = parseStringPoolStats([["count", 1, "utilization", 40], [], [], []])
    assert.strictEqual(old.total.utilizationPct, 40)
  })

  it("leaves top-k lists empty when not requested", () => {
    const stats = parseStringPoolStats(reply.slice(0, 4))
    assert.deepStrictEqual(stats.topByRefCount, [])
    assert.deepStrictEqual(stats.topBySize, [])
  })
})

describe("parseTsMetrics", () => {
  // RESP2: each metric a flat field list, doubles as bulk strings.
  const resp2 = [
    ["name", "clustermap_age_seconds", "section", "clustermap", "kind", "gauge", "value", "0.1", "description", "Age"],
    [
      "name", "fanout_duration_seconds", "section", "fanout", "kind", "histogram",
      "value", ["count", 3, "sum", "4.2e-4", "buckets", [["0.000002", 1], ["0.000001", 0]]],
      "description", "Per operation",
    ],
    // A byte metric carries a display rendering after its value.
    [
      "name", "fanout_request_sent_bytes_total", "section", "fanout", "kind", "counter",
      "value", 1843, "valueHuman", "1.80K", "description", "Bytes",
    ],
  ]

  it("reads counters, gauges and histograms", () => {
    const [gauge, histogram, counter] = parseTsMetrics(resp2)
    assert.deepStrictEqual(gauge, {
      name: "clustermap_age_seconds", section: "clustermap", description: "Age", kind: "gauge", value: 0.1,
    })
    assert.deepStrictEqual(histogram.value, {
      count: 3,
      sum: 4.2e-4,
      buckets: [{ le: 0.000001, count: 0 }, { le: 0.000002, count: 1 }],
    })
    assert.deepStrictEqual(counter, {
      name: "fanout_request_sent_bytes_total", section: "fanout", description: "Bytes", kind: "counter", value: 1843,
    })
  })

  it("keeps a CLUSTER gauge's value per node", () => {
    // RESP3 maps, as Glide decodes them.
    const [gauge] = parseTsMetrics([{
      name: "exec_fanout_queued",
      section: "exec",
      kind: "gauge",
      value: [{ key: "10.0.0.1:6379", value: 2 }, { key: "10.0.0.2:6379", value: 0 }],
      description: "",
    }])
    assert.deepStrictEqual(gauge.value, { "10.0.0.1:6379": 2, "10.0.0.2:6379": 0 })
  })
})

describe("parseTsInfoMetrics", () => {
  const info = (loads: number, blocked: number) => [
    "# ts_rdb",
    `ts_rdb_loads_total:${loads}`,
    "# ts_blocked_read",
    `ts_blocked_read_blocked_clients:${blocked}`,
    "# ts_string_interning",
    "ts_string_interning_bytes:2048",
    "ts_string_interning_bytes_human:2.00K",
    "",
  ].join("\r\n")

  it("asks for the sections that mirror METRICS", () => {
    assert.deepStrictEqual(TS_METRICS_INFO_ARGS.slice(0, 3), ["INFO", "ts_asm", "ts_blocked_read"])
    assert.ok(TS_METRICS_INFO_ARGS.includes("ts_task"))
  })

  it("names fields as METRICS does, by section, without the _human renderings", () => {
    const metrics = parseTsInfoMetrics([["c1", info(3, 1)]], false)
    assert.deepStrictEqual(metrics, [
      { name: "blocked_read_blocked_clients", section: "blocked_read", description: "", kind: "gauge", value: 1 },
      { name: "rdb_loads_total", section: "rdb", description: "", kind: "counter", value: 3 },
      { name: "string_interning_bytes", section: "string_interning", description: "", kind: "gauge", value: 2048 },
    ])
  })

  it("sums counters over the primaries and lists gauges per primary in a cluster", () => {
    const metrics = parseTsInfoMetrics([["10.0.0.2:6379", info(4, 0)], ["10.0.0.1:6379", info(3, 2)]], true)
    const byName = new Map(metrics.map((metric) => [metric.name, metric.value]))
    assert.strictEqual(byName.get("rdb_loads_total"), 7)
    assert.deepStrictEqual(byName.get("blocked_read_blocked_clients"), { "10.0.0.1:6379": 2, "10.0.0.2:6379": 0 })
  })

  it("reads the chunk and compaction sections", () => {
    assert.ok(TS_METRICS_INFO_ARGS.includes("ts_chunk"))
    assert.ok(TS_METRICS_INFO_ARGS.includes("ts_compaction"))
  })

  it("ignores sections that do not mirror METRICS", () => {
    const other = "# Server\r\nredis_version:8.0.0\r\n# ts_index\r\nts_index_series:5\r\n# ts_promql\r\nts_promql_queries_running:1\r\n"
    assert.deepStrictEqual(parseTsInfoMetrics([["c1", other]], false), [])
  })
})

describe("parseTsInflight", () => {
  it("tags each request with its coordinator and reads its database", () => {
    const requests = parseTsInflight("10.0.0.1:6379", [
      ["id", "18446744073709551615", "command", "mrange", "db", 2, "ageMs", 120, "remoteTargets", 3, "outstanding", 1],
    ])
    assert.deepStrictEqual(requests, [{
      nodeId: "10.0.0.1:6379",
      id: "18446744073709551615",
      command: "mrange",
      db: 2,
      ageMs: 120,
      remoteTargets: 3,
      outstanding: 1,
    }])
  })

  it("leaves the database unknown on a build that does not report it", () => {
    const [request] = parseTsInflight("10.0.0.1:6379", [
      ["id", "1", "command", "mrange", "ageMs", 120, "remoteTargets", 3, "outstanding", 1],
    ])
    assert.strictEqual(request.db, null)
  })
})

describe("parseTsConfigParams", () => {
  it("reads the verbose listing", () => {
    const [param] = parseTsConfigParams([[
      "name", "ts-chunk-size-bytes", "type", "integer", "default", 4096, "min", 48, "max", "none",
      "value", 8192, "description", "Chunk size", "mutable", "yes",
    ]])
    assert.deepStrictEqual(param, {
      name: "ts-chunk-size-bytes", type: "integer", defaultValue: "4096", min: "48", max: "none",
      value: "8192", description: "Chunk size", mutable: true,
    })
  })
})

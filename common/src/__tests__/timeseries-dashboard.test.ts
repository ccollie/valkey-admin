import { describe, it } from "node:test"
import assert from "node:assert"
import {
  TS_DASHBOARD,
  aggregateTsModuleStats,
  buildStringPoolStatsArgs,
  hasTsModuleInfo,
  parseStringPoolStats,
  parseTsConfig,
  parseTsModuleStats,
  tsCommandKind
} from "../timeseries-dashboard"

const infoFields = (overrides: Record<string, string> = {}): Record<string, string> => ({
  ts_index_total_bytes: "1000",
  ts_index_terms_bytes: "400",
  ts_index_postings_bytes: "300",
  ts_index_id_to_key_bytes: "200",
  ts_index_bookkeeping_bytes: "100",
  ts_index_terms: "12",
  ts_index_series: "5",
  ts_index_databases: "1",
  ts_interned_strings: "30",
  ts_interned_strings_bytes: "2048",
  ts_queries_running: "1",
  ts_queries_queued: "2",
  ts_queries_rejected: "3",
  "cmdstat_ts.madd": "calls=4,usec=40,usec_per_call=10.00,rejected_calls=0,failed_calls=1",
  "cmdstat_ts.add": "calls=10,usec=100,usec_per_call=10.00,rejected_calls=2,failed_calls=0",
  "cmdstat_ts._debug": "calls=1,usec=5,usec_per_call=5.00,rejected_calls=0,failed_calls=1",
  cmdstat_get: "calls=99,usec=99,usec_per_call=1.00,rejected_calls=0,failed_calls=0",
  used_memory: "123456",
  ...overrides,
})

describe("parseTsModuleStats", () => {
  it("reads the ts_memory and ts_promql fields", () => {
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
    })
    assert.strictEqual(stats.internedStrings, 30)
    assert.strictEqual(stats.internedStringsBytes, 2048)
    assert.deepStrictEqual(stats.promql, { running: 1, queued: 2, rejected: 3 })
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
  it("sums nodes, merges commands, and takes the max database count", () => {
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
    assert.strictEqual(total.index.databases, 3)
    assert.strictEqual(total.internedStringsBytes, 4096)
    assert.deepStrictEqual(total.promql, { running: 2, queued: 4, rejected: 6 })
    assert.deepStrictEqual(
      total.commands.map(({ command, calls, usec }) => [command, calls, usec]),
      [["ts.add", 11, 105], ["ts.madd", 4, 40], ["ts.range", 2, 8]],
    )
  })

  it("returns zeros for no nodes", () => {
    assert.strictEqual(aggregateTsModuleStats([]).index.databases, 0)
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
})

const bucket = (count: number) => [
  "count", count, "bytes", count * 10, "avgSize", 10, "allocated", count * 16, "avgAllocated", 16, "utilization", 62,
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
      count: 30, bytes: 300, avgSize: 10, allocated: 480, avgAllocated: 16, utilization: 62,
    })
    assert.deepStrictEqual(stats.byRefCount.map((b) => [b.key, b.bucket.count]), [[1, 20], [5, 10]])
    assert.deepStrictEqual(stats.bySize.map((b) => b.key), [8])
    assert.strictEqual(stats.savings.storageSavedPct, 37.5)
    assert.strictEqual(stats.savings.holders, 120)
    assert.deepStrictEqual(stats.topByRefCount, [{ value: "host", refCount: 5, bytes: 4, allocated: 8 }])
    assert.strictEqual(stats.topBySize[0].value, "a-very-long-label-value")
  })

  it("leaves top-k lists empty when not requested", () => {
    const stats = parseStringPoolStats(reply.slice(0, 4))
    assert.deepStrictEqual(stats.topByRefCount, [])
    assert.deepStrictEqual(stats.topBySize, [])
  })
})

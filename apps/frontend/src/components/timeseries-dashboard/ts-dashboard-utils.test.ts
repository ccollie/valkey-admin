import { describe, it, expect } from "vitest"
import { parseTsModuleStats, type StringPoolBucket, type TsConfigParam } from "@common/src/timeseries-dashboard"
import {
  bucketPowersOfTwo,
  buildMemoryRows,
  configNumber,
  describeDebugError,
  describePoolError,
  formatBytesShort,
  formatMetricValue,
  formatMicros,
  formatQuantile,
  formatRate,
  groupTsConfig,
  histogramQuantile,
  isConfigDefault,
  metricUnit,
  moduleHeapBytes
} from "./ts-dashboard-utils"

const totals = parseTsModuleStats({
  ts_index_total_bytes: "600",
  ts_index_terms_bytes: "100",
  ts_index_postings_bytes: "300",
  ts_index_id_to_key_bytes: "150",
  ts_index_bookkeeping_bytes: "50",
  ts_interned_strings_bytes: "400",
})

const bucket = (count: number, bytes = count): StringPoolBucket =>
  ({ count, bytes, avgSize: 0, allocated: 0, avgAllocated: 0, utilizationPct: 0 })

describe("buildMemoryRows", () => {
  it("splits the module heap into index components and the string pool", () => {
    expect(moduleHeapBytes(totals)).toBe(1000)
    const rows = buildMemoryRows(totals)
    expect(rows.map((r) => [r.id, r.bytes, r.share])).toEqual([
      ["postings", 300, 30],
      ["terms", 100, 10],
      ["idToKey", 150, 15],
      ["bookkeeping", 50, 5],
      ["stringPool", 400, 40],
    ])
  })

  it("has zero shares for an empty heap", () => {
    expect(buildMemoryRows(parseTsModuleStats({})).every((r) => r.share === 0)).toBe(true)
  })
})

describe("groupTsConfig", () => {
  it("groups by prefix with series defaults first and drops empty groups", () => {
    const groups = groupTsConfig({
      "ts.ts-promql-max-concurrent-queries": "4",
      "ts.ts-encoding": "compressed",
      "ts.debug-mode": "no",
      "ts.ts-fanout-command-timeout": "5000",
    })
    expect(groups.map((g) => g.title)).toEqual(["General", "PromQL", "Cluster fan-out"])
    expect(groups[0].entries.map((e) => [e.name, e.value])).toEqual([["ts.debug-mode", "no"], ["ts.ts-encoding", "compressed"]])
  })

  const param = (name: string, value: string, defaultValue: string): TsConfigParam => ({
    name, type: "integer", defaultValue, min: "none", max: "none", value, description: "", mutable: true,
  })

  it("joins LIST_CONFIGS metadata on the name without the ts. prefix", () => {
    const groups = groupTsConfig(
      { "ts.ts-chunk-size-bytes": "8192" },
      [param("ts-chunk-size-bytes", "8192", "4096"), param("ts-num-threads", "8", "8")],
    )
    const entries = groups[0].entries
    expect(entries.map((e) => [e.name, e.value, e.param?.defaultValue])).toEqual([
      ["ts.ts-chunk-size-bytes", "8192", "4096"],
      // Listed from LIST_CONFIGS alone when CONFIG GET left it out.
      ["ts.ts-num-threads", "8", "8"],
    ])
    expect(entries.map(isConfigDefault)).toEqual([false, true])
  })

  it("compares defaults as numbers or without case", () => {
    const entry = (value: string, defaultValue: string) =>
      ({ name: "x", value, param: param("x", value, defaultValue) })
    expect(isConfigDefault(entry("0.0", "0"))).toBe(true)
    expect(isConfigDefault(entry("block", "BLOCK"))).toBe(true)
    expect(isConfigDefault(entry("last", "BLOCK"))).toBe(false)
    expect(isConfigDefault({ name: "x", value: "anything", param: null })).toBe(true)
  })

  it("compares durations in milliseconds whatever their unit", () => {
    const duration = (value: string, defaultValue: string) =>
      ({ name: "x", value, param: { ...param("x", value, defaultValue), type: "duration" } })
    expect(isConfigDefault(duration("5000", "5s"))).toBe(true)
    expect(isConfigDefault(duration("750", "750ms"))).toBe(true)
    expect(isConfigDefault(duration("0", "0ms"))).toBe(true)
    expect(isConfigDefault(duration("60000", "1m"))).toBe(true)
    expect(isConfigDefault(duration("1000", "5s"))).toBe(false)
  })
})

describe("configNumber", () => {
  it("reads numbers and rejects missing or non-numeric values", () => {
    expect(configNumber({ a: "8" }, "a")).toBe(8)
    expect(configNumber({ a: "" }, "a")).toBeNull()
    expect(configNumber({ a: "auto" }, "a")).toBeNull()
    expect(configNumber({}, "a")).toBeNull()
  })
})

describe("bucketPowersOfTwo", () => {
  it("folds exact keys into power-of-two ranges", () => {
    const rows = bucketPowersOfTwo([
      { key: 1, bucket: bucket(50) },
      { key: 2, bucket: bucket(10) },
      { key: 3, bucket: bucket(10) },
      { key: 9, bucket: bucket(30, 90) },
    ])
    expect(rows.map((r) => [r.label, r.count, r.bytes, r.share])).toEqual([
      ["1", 50, 50, 50],
      ["2–3", 20, 20, 20],
      ["8–15", 30, 90, 30],
    ])
  })
})

describe("formatting", () => {
  it("formats rates and latencies", () => {
    expect(formatRate(null)).toBe("—")
    expect(formatRate(2.345)).toBe("2.3/s")
    expect(formatRate(0)).toBe("0/s")
    expect(formatMicros(5)).toBe("5.0 µs")
    expect(formatMicros(1500)).toBe("1.50 ms")
    expect(formatMicros(2_500_000)).toBe("2.50 s")
    expect(formatMicros(null)).toBe("—")
    expect(formatBytesShort(0)).toBe("0 B")
    expect(formatBytesShort(180_000)).toBe("176 KB")
    expect(formatBytesShort(1_300_000)).toBe("1.24 MB")
    expect(formatBytesShort(15 * 1024 * 1024)).toBe("15 MB")
  })
})

describe("describePoolError", () => {
  it("explains permission and support failures", () => {
    expect(describePoolError({ message: "NOPERM ...", unsupported: false })).toMatch(/admin ACL category/)
    expect(describePoolError({ message: "unknown command", unsupported: true })).toMatch(/does not support/)
    expect(describePoolError({ message: "boom", unsupported: false })).toBe("boom")
    expect(describePoolError({
      message: "TSDB: TS._DEBUG is disabled. Set the 'ts.debug-mode' configuration parameter to yes to enable it",
      unsupported: false,
    })).toMatch(/CONFIG SET ts.debug-mode yes/)
  })
})

describe("describeDebugError", () => {
  it("names the subcommand an older module lacks", () => {
    expect(describeDebugError("ERR unknown subcommand 'INFLIGHT'", "INFLIGHT")).toMatch(/does not support TS._DEBUG INFLIGHT/)
    // As Glide reports a module reply without an error code.
    expect(describeDebugError("Unknown: subcommand: STATS try HELP subcommand", "STATS"))
      .toBe("This version of valkey-timeseries does not support TS._DEBUG STATS.")
  })
})

describe("TS._DEBUG STATS formatting", () => {
  const histogram = {
    count: 100,
    sum: 0.01,
    buckets: [{ le: 0.000001, count: 40 }, { le: 0.000002, count: 90 }, { le: 0.000004, count: 98 }],
  }

  it("reads the unit from the metric name", () => {
    expect(metricUnit("fanout_duration_seconds")).toBe("seconds")
    expect(metricUnit("fanout_request_sent_bytes_total")).toBe("bytes")
    expect(metricUnit("fanout_operations_total")).toBe("count")
    expect(formatMetricValue("cron_interval_seconds", 0.1)).toBe("100.00 ms")
    expect(formatMetricValue("clustermap_age_seconds", -1)).toBe("—")
  })

  it("estimates quantiles from cumulative buckets", () => {
    expect(histogramQuantile(histogram, 0.5)).toBe(0.000002)
    expect(histogramQuantile(histogram, 0.4)).toBe(0.000001)
    expect(histogramQuantile(histogram, 0.99)).toBe(Infinity)
    expect(histogramQuantile({ ...histogram, count: 0 }, 0.5)).toBeNull()
    expect(formatQuantile("fanout_duration_seconds", histogram, 0.5)).toBe("≤ 2.0 µs")
    expect(formatQuantile("fanout_duration_seconds", histogram, 0.99)).toBe("> 4.0 µs")
  })
})

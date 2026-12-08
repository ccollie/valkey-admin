import { afterEach, beforeEach, describe, it, expect, vi } from "vitest"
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
  metricAppliesTo,
  describeFailureReasons,
  describeDbIndexBytes,
  describeMeasuredAt,
  metricSectionLabel,
  metricUnit,
  moduleHeapBytes
} from "./ts-dashboard-utils"

const totals = parseTsModuleStats({
  ts_index_bytes: "600",
  ts_index_terms_bytes: "100",
  ts_index_postings_bytes: "300",
  ts_index_id_to_key_bytes: "150",
  ts_index_bookkeeping_bytes: "50",
  ts_string_interning_bytes: "400",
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

  it("adds the PromQL query cache on a build with PromQL", () => {
    const withCache = parseTsModuleStats({
      ts_index_bytes: "600",
      ts_index_postings_bytes: "600",
      ts_string_interning_bytes: "200",
      ts_promql_queries_running: "0",
      ts_promql_query_cache_bytes: "200",
    })
    expect(moduleHeapBytes(withCache)).toBe(1000)
    expect(buildMemoryRows(withCache).at(-1)).toMatchObject({ id: "queryCache", bytes: 200, share: 20 })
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
    expect(describeDebugError("Unknown: subcommand: METRICS try HELP subcommand", "METRICS"))
      .toBe("This version of valkey-timeseries does not support TS._DEBUG METRICS.")
  })
})

describe("metricAppliesTo", () => {
  it("lists cluster-only metrics in a cluster and the TS.MRANGE lane on a standalone server", () => {
    const names = ["clustermap_age_seconds", "asm_keys_published_total", "fanout_operations_total", "exec_fanout_queued",
      "exec_mrange_queued", "exec_analysis_queued", "task_retention_trim_running"]
    expect(names.filter((name) => metricAppliesTo(name, true))).toEqual([
      "clustermap_age_seconds", "asm_keys_published_total", "fanout_operations_total", "exec_fanout_queued",
      "exec_analysis_queued", "task_retention_trim_running",
    ])
    expect(names.filter((name) => metricAppliesTo(name, false))).toEqual([
      "exec_mrange_queued", "exec_analysis_queued", "task_retention_trim_running",
    ])
  })
})

describe("describeMeasuredAt", () => {
  it("says how long ago the index was measured, or nothing on a build that measures on every INFO", () => {
    expect(describeMeasuredAt(null)).toBeNull()
    expect(describeMeasuredAt(0)).toBe("Index not measured yet")
    expect(describeMeasuredAt(100, 130_000)).toMatch(/^Index measured .+ ago$/)
  })
})

describe("describeDbIndexBytes", () => {
  it("gives the database's bytes and share of the index", () => {
    expect(describeDbIndexBytes({ series: 5, terms: 2, bytes: 250 }, 1000)).toBe("250 B (25% of the index)")
    expect(describeDbIndexBytes({ series: 5, terms: 2, bytes: 1 }, 1000)).toBe("1 B (< 1% of the index)")
  })

  it("tells an unmeasured database from an empty one", () => {
    expect(describeDbIndexBytes({ series: 5, terms: 2, bytes: 0 }, 1000)).toBe("not measured yet")
    expect(describeDbIndexBytes({ series: 0, terms: 0, bytes: 0 }, 1000)).toBe("0 B")
  })

  it("is null when the module does not report the database's bytes", () => {
    expect(describeDbIndexBytes(null, 1000)).toBeNull()
    expect(describeDbIndexBytes({ series: 5, terms: 2, bytes: null }, 1000)).toBeNull()
  })
})

describe("describeFailureReasons", () => {
  const none = { succeeded: 5, failed: 0, invalid: 0, timeout: 0, samplesLimit: 0, seriesLimit: 0, replyLimit: 0, overloaded: 0 }

  it("lists the reasons that occurred, most frequent first", () => {
    expect(describeFailureReasons({ ...none, failed: 6, invalid: 1, replyLimit: 5 })).toBe("5 over the reply limit · 1 invalid")
  })

  it("is empty when no failure had a reason", () => {
    expect(describeFailureReasons(none)).toBe("")
  })
})

describe("metricSectionLabel", () => {
  it("gives known sections a display name and leaves the rest as they are", () => {
    expect(metricSectionLabel("task")).toBe("Background Tasks")
    expect(metricSectionLabel("string_interning")).toBe("String Interning")
    expect(metricSectionLabel("blocked_read")).toBe("Blocked Reads")
    expect(metricSectionLabel("exec")).toBe("Queued Commands")
    expect(metricSectionLabel("fanout")).toBe("Cluster Fan-out")
    expect(metricSectionLabel("index_reconciliation")).toBe("Index Reconciliation")
    expect(metricSectionLabel("rdb")).toBe("Replication & Persistence Metrics")
    expect(metricSectionLabel("chunk")).toBe("Chunks")
    expect(metricSectionLabel("clustermap")).toBe("Cluster Map")
    expect(metricSectionLabel("compaction")).toBe("Compaction")
    expect(metricSectionLabel("promql")).toBe("PromQL Queries")
    expect(metricSectionLabel("asm")).toBe("asm")
  })
})

describe("TS._DEBUG METRICS formatting", () => {
  const histogram = {
    count: 100,
    sum: 0.01,
    buckets: [{ le: 0.000001, count: 40 }, { le: 0.000002, count: 90 }, { le: 0.000004, count: 98 }],
  }

  it("reads the unit from the metric name", () => {
    expect(metricUnit("fanout_duration_seconds")).toBe("seconds")
    expect(metricUnit("fanout_request_sent_bytes_total")).toBe("bytes")
    expect(metricUnit("fanout_operations_total")).toBe("count")
    expect(metricUnit("task_retention_trim_last_completed_timestamp_seconds")).toBe("timestamp")
    expect(formatMetricValue("clustermap_refresh_interval_seconds", 0.1)).toBe("100.00 ms")
    expect(formatMetricValue("clustermap_age_seconds", -1)).toBe("—")
  })

  describe("timestamps", () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date("2026-10-25T12:00:00Z"))
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it("shows a Unix time in seconds as how long ago it was", () => {
      const now = Date.now() / 1000
      expect(formatMetricValue("task_retention_trim_last_completed_timestamp_seconds", now - 90)).toBe("1m 30s ago")
      expect(formatMetricValue("index_reconciliation_last_completed_timestamp_seconds", 0)).toBe("never")
    })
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

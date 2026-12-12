import { describe, expect, it, vi } from "vitest"
import { SeriesNameClient } from "./series-name-client"
import type { PromqlNameLookup, PromqlNamePage } from "@common/src/timeseries-promql"

const page = (names: string[], hasMore = false): PromqlNamePage => ({ names, hasMore })

describe("SeriesNameClient", () => {
  it("narrows a full list itself, asking the server once", async () => {
    const lookup = vi.fn(async () => page(["cpu", "mem"]))
    const client = new SeriesNameClient(lookup)

    expect(await client.metricNames("c")).toEqual(page(["cpu", "mem"]))
    expect(await client.metricNames("cp")).toEqual(page(["cpu", "mem"]))
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(lookup).toHaveBeenCalledWith({ kind: "metricNames" })
  })

  it("searches the server when it had more names than it sent", async () => {
    const lookup = vi.fn(async (l: PromqlNameLookup) => (l.search ? page([`${l.search}_found`]) : page(["a"], true)))
    const client = new SeriesNameClient(lookup)

    expect(await client.labelValues("job", "up")).toEqual(page(["a"], true))
    expect(await client.labelValues("job", "up", "ap")).toEqual(page(["ap_found"]))
    expect(await client.labelValues("job", "up", "ap")).toEqual(page(["ap_found"]))
    expect(lookup.mock.calls.map(([l]) => l)).toEqual([
      { kind: "labelValues", label: "job", metric: "up" },
      { kind: "labelValues", label: "job", metric: "up", search: "ap" },
    ])
  })

  it("falls back to the first page when a search fails, and retries a failed lookup", async () => {
    const lookup = vi.fn(async (l: PromqlNameLookup) => {
      if (l.search) throw new Error("TSDB: search expression: bad")
      return page(["env"], true)
    })
    const client = new SeriesNameClient(lookup)
    expect(await client.labelNames(undefined, "e")).toEqual(page(["env"], true))

    const failing = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue(page(["up"]))
    const retrying = new SeriesNameClient(failing)
    expect(await retrying.metricNames()).toEqual(page([]))
    expect(await retrying.metricNames()).toEqual(page(["up"]))
  })
})

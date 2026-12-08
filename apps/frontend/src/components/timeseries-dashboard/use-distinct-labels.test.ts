import { act, renderHook, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { describeDistinctError, useDistinctLabels } from "./use-distinct-labels"
import type { CardinalityStats } from "@common/src/timeseries-cardinality"
import { LabelStatsError } from "@/state/valkey-features/cardinality/cardinalityRequests"

const stats = (pairs: number, labels: number): CardinalityStats => ({
  totalSeries: 10,
  totalLabels: labels,
  totalLabelValuePairs: pairs,
  seriesCountByMetricName: [],
  seriesCountByLabelName: [],
  seriesCountByLabelValuePair: [],
})

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

describe("useDistinctLabels", () => {
  it("counts on request and keeps the time it counted", async () => {
    const fetchStats = vi.fn(() => Promise.resolve(stats(12, 3)))
    const { result } = renderHook(() => useDistinctLabels("c1", fetchStats, () => 1234))
    expect(result.current.state).toEqual({ status: "idle" })
    expect(fetchStats).not.toHaveBeenCalled()

    act(() => result.current.count())
    expect(result.current.state).toEqual({ status: "pending" })
    await waitFor(() => expect(result.current.state).toEqual({
      status: "done", pairs: 12, labels: 3, approximate: false, at: 1234,
    }))
  })

  it("keeps whether the pair count is a cluster estimate", async () => {
    const fetchStats = vi.fn(() => Promise.resolve({ ...stats(12, 3), approximate: true, labelTotalsWithheld: false }))
    const { result } = renderHook(() => useDistinctLabels("c1", fetchStats, () => 1234))

    act(() => result.current.count())
    await waitFor(() => expect(result.current.state).toMatchObject({ status: "done", pairs: 12, approximate: true }))
  })

  it("explains totals withheld for a user without read access to every key", async () => {
    const fetchStats = vi.fn(() => Promise.resolve({ ...stats(0, 0), approximate: false, labelTotalsWithheld: true }))
    const { result } = renderHook(() => useDistinctLabels("c1", fetchStats))

    act(() => result.current.count())
    await waitFor(() => expect(result.current.state).toEqual({
      status: "error",
      message: "Counting needs read permission on every key.",
    }))
  })

  it("explains a refusal", async () => {
    const fetchStats = vi.fn(() => Promise.reject(new LabelStatsError("NOPERM no permissions", false)))
    const { result } = renderHook(() => useDistinctLabels("c1", fetchStats))

    act(() => result.current.count())
    await waitFor(() => expect(result.current.state).toEqual({
      status: "error",
      message: "Counting needs read permission on every key.",
    }))
  })

  it("forgets the count for another connection and drops its late reply", async () => {
    const reply = deferred<CardinalityStats>()
    const fetchStats = vi.fn(() => reply.promise)
    const { result, rerender } = renderHook(({ id }) => useDistinctLabels(id, fetchStats), { initialProps: { id: "c1" } })

    act(() => result.current.count())
    rerender({ id: "c2" })
    expect(result.current.state).toEqual({ status: "idle" })
    await act(async () => reply.resolve(stats(12, 3)))
    expect(result.current.state).toEqual({ status: "idle" })
  })
})

describe("describeDistinctError", () => {
  it("names a module without TS.LABELSTATS, and passes other errors through", () => {
    expect(describeDistinctError(new LabelStatsError("ERR unknown command", true))).toMatch(/no TS.LABELSTATS/)
    expect(describeDistinctError(new Error("timeout"))).toBe("timeout")
  })
})

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { TsKpis } from "./ts-kpis"
import type { DistinctLabels } from "./use-distinct-labels"
import type { TsModuleStats } from "@common/src/timeseries-dashboard"

const dbLines: TsModuleStats["dbIndex"] = { 0: { series: 10, terms: 20, bytes: 700 }, 1: { series: 3, terms: 4, bytes: 300 } }

const totals = (dbIndex: TsModuleStats["dbIndex"] = dbLines): TsModuleStats => ({
  index: {
    totalBytes: 1024,
    termsBytes: 1,
    postingsBytes: 1,
    idToKeyBytes: 1,
    bookkeepingBytes: 1,
    roaringBytes: 1,
    terms: 24,
    series: 13,
    databases: 2,
    measuredAt: 1,
  },
  dbIndex,
  internedStrings: 6722,
  internedStringsBytes: 2048,
  promql: {
    available: true,
    running: 0,
    queued: 0,
    rejected: 0,
    cancelled: 0,
    samplesInFlight: 0,
    cache: { entries: 0, bytes: 0, hits: 0, misses: 0, evictions: 0 },
    outcomes: { succeeded: 0, failed: 0, invalid: 0, timeout: 0, samplesLimit: 0, seriesLimit: 0, replyLimit: 0, overloaded: 0 },
  },
  commands: [],
})

describe("TsKpis", () => {
  it("shows the connection's database, not the whole server", () => {
    render(<TsKpis cluster={false} db={1} nodeCount={1} totals={totals()} />)

    expect(screen.getByText("Series in db 1")).toBeInTheDocument()
    expect(screen.getByText("3")).toBeInTheDocument()
    expect(screen.getByText("Label=value pairs in db 1")).toBeInTheDocument()
    expect(screen.getByText("4")).toBeInTheDocument()
    expect(screen.queryByText("13")).not.toBeInTheDocument()
  })

  it("shows zero for a database without an index", () => {
    render(<TsKpis cluster={false} db={5} nodeCount={1} totals={totals()} />)

    expect(screen.getAllByText("0")).toHaveLength(2)
  })

  it("marks a cluster's label pairs as an upper bound", () => {
    render(<TsKpis cluster db={0} nodeCount={3} totals={totals()} />)

    expect(screen.getByText("≤ 20")).toBeInTheDocument()
  })

  describe("distinct count in a cluster", () => {
    const renderCluster = (state: DistinctLabels, count = vi.fn()) => {
      render(<TsKpis cluster db={0} distinct={{ state, count }} nodeCount={3} totals={totals()} />)
      return count
    }

    it("offers to count the distinct pairs", () => {
      const count = renderCluster({ status: "idle" })

      fireEvent.click(screen.getByRole("button", { name: "Count distinct" }))
      expect(count).toHaveBeenCalledOnce()
      expect(screen.getByText("≤ 20")).toBeInTheDocument()
    })

    it("says it is counting", () => {
      renderCluster({ status: "pending" })

      expect(screen.getByRole("button", { name: "Counting…" })).toBeDisabled()
    })

    it("shows an exact count with the label names, the time and the live bound", () => {
      renderCluster({
        status: "done", pairs: 12, labels: 3, approximate: false, at: new Date(2026, 11, 6, 9, 5, 7).getTime(),
      })

      expect(screen.getByText("12")).toBeInTheDocument()
      expect(screen.queryByText("≤ 20")).not.toBeInTheDocument()
      expect(screen.getByText(/3 label names · counted at .*9:05:07.* · ≤ 20 now/)).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Recount" })).toBeInTheDocument()
    })

    it("marks a sketch estimate as approximate", () => {
      renderCluster({
        status: "done", pairs: 12, labels: 3, approximate: true, at: new Date(2026, 11, 6, 9, 5, 7).getTime(),
      })

      expect(screen.getByText("≈ 12")).toBeInTheDocument()
      expect(screen.getByText(/3 label names · estimated at .*9:05:07.* · ≤ 20 now/)).toBeInTheDocument()
    })

    it("explains a failure and offers to retry", () => {
      const count = renderCluster({ status: "error", message: "Counting needs read permission on every key." })

      expect(screen.getByText("Counting needs read permission on every key.")).toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: "Retry" }))
      expect(count).toHaveBeenCalledOnce()
    })

    it("is not offered on a standalone server, whose count is already exact", () => {
      render(<TsKpis cluster={false} db={0} distinct={{ state: { status: "idle" }, count: vi.fn() }} nodeCount={1} totals={totals()} />)

      expect(screen.queryByRole("button", { name: "Count distinct" })).not.toBeInTheDocument()
    })
  })

  it("shows the database figures as unknown on a module without the database lines", () => {
    render(<TsKpis cluster={false} db={0} nodeCount={1} totals={totals(null)} />)

    expect(screen.getAllByText("—")).toHaveLength(2)
  })

  it("labels the module heap as covering every database", () => {
    render(<TsKpis cluster={false} db={0} nodeCount={1} totals={totals()} />)

    expect(screen.getByText("Module heap, all databases")).toBeInTheDocument()
  })

  it("leaves the PromQL queue and interned strings to their own sections", () => {
    render(<TsKpis cluster={false} db={0} nodeCount={1} totals={totals()} />)

    expect(screen.queryByText("PromQL queued")).not.toBeInTheDocument()
    expect(screen.queryByText("Interned strings")).not.toBeInTheDocument()
  })
})

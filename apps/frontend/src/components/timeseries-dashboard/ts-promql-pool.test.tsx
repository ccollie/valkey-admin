import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { TsPromqlPool } from "./ts-promql-pool"
import type { TsPromqlPool as Pool } from "@common/src/timeseries-dashboard"

const pool: Pool = {
  available: true,
  running: 1,
  queued: 0,
  rejected: 0,
  cancelled: 3,
  samplesInFlight: 250,
  cache: { entries: 6, bytes: 2048, hits: 75, misses: 25, evictions: 2 },
}

const config = {
  "ts.ts-promql-max-concurrent-queries": "4",
  "ts.ts-promql-max-queued-queries": "16",
  "ts.ts-promql-max-samples-in-flight": "1000",
  "ts.ts-promql-query-cache-max-entries": "1024",
}

const renderPool = (overrides: Record<string, string> = {}, nodeCount = 1) =>
  render(
    <TsPromqlPool
      cancelledPerSec={0.5}
      config={{ ...config, ...overrides }}
      nodeCount={nodeCount}
      pool={pool}
      rejectedPerSec={0}
    />,
  )

describe("TsPromqlPool", () => {
  it("meters samples in flight against the limit times the primaries", () => {
    renderPool({}, 2)

    expect(screen.getByRole("meter", { name: "Samples in flight: 250 of 2000" })).toBeInTheDocument()
    expect(screen.getByText(/3 since startup/)).toBeInTheDocument()
  })

  it("has no samples meter when the limit is 0 (unlimited)", () => {
    renderPool({ "ts.ts-promql-max-samples-in-flight": "0" })

    expect(screen.queryByRole("meter", { name: /Samples in flight/ })).not.toBeInTheDocument()
    expect(screen.getByText("Samples in flight")).toBeInTheDocument()
  })

  it("shows the query cache's hit ratio, evictions and memory", () => {
    renderPool()

    expect(screen.getByRole("meter", { name: "Entries: 6 of 1024" })).toBeInTheDocument()
    expect(screen.getByText(/75\.0% · 100 lookups/)).toBeInTheDocument()
    expect(screen.getByText("2 since startup")).toBeInTheDocument()
    expect(screen.getByText("2 KB")).toBeInTheDocument()
  })

  it("says when the query cache is disabled", () => {
    renderPool({ "ts.ts-promql-query-cache-max-entries": "0" })

    expect(screen.getByText(/Disabled/)).toBeInTheDocument()
    expect(screen.queryByText("Hit ratio")).not.toBeInTheDocument()
  })
})

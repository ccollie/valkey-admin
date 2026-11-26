import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { TsKpis } from "./ts-kpis"
import type { TsModuleStats } from "@common/src/timeseries-dashboard"

const totals: TsModuleStats = {
  index: { totalBytes: 1024, termsBytes: 1, postingsBytes: 1, idToKeyBytes: 1, bookkeepingBytes: 1, terms: 20, series: 10, databases: 1 },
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
  },
  commands: [],
}

describe("TsKpis", () => {
  it("shows the series, index, and memory figures", () => {
    render(<TsKpis nodeCount={1} totals={totals} />)

    for (const label of ["Series", "Label terms", "Module heap"]) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    expect(screen.queryByText("Ingest calls")).not.toBeInTheDocument()
  })

  it("leaves the PromQL queue to the PromQL query pool section", () => {
    render(<TsKpis nodeCount={1} totals={totals} />)

    expect(screen.queryByText("PromQL queued")).not.toBeInTheDocument()
  })

  it("leaves the interned strings to the String interning section", () => {
    render(<TsKpis nodeCount={1} totals={totals} />)

    expect(screen.queryByText("Interned strings")).not.toBeInTheDocument()
  })
})

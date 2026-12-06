import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { TsKpis } from "./ts-kpis"
import type { TsModuleStats } from "@common/src/timeseries-dashboard"

const totals = (dbIndex: TsModuleStats["dbIndex"] = { 0: { series: 10, terms: 20 }, 1: { series: 3, terms: 4 } }): TsModuleStats => ({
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

  it("shows the database figures as unknown on a module without the database lines", () => {
    render(<TsKpis cluster={false} db={0} nodeCount={1} totals={totals(null)} />)

    expect(screen.getAllByText("—")).toHaveLength(2)
  })

  it("labels the module heap as covering every database", () => {
    render(<TsKpis cluster={false} db={0} nodeCount={1} totals={totals()} />)

    expect(screen.getByText("Module heap, all databases")).toBeInTheDocument()
  })

  it("leaves the interned strings to the String interning section", () => {
    render(<TsKpis cluster={false} db={0} nodeCount={1} totals={totals()} />)

    expect(screen.queryByText("Interned strings")).not.toBeInTheDocument()
  })
})

import { describe, expect, it } from "vitest"
import { promqlExplorerTarget } from "./promql-explorer-target"

const at = (doc: string, from: number, to?: number) => promqlExplorerTarget(doc, from, to)

describe("promqlExplorerTarget", () => {
  it("targets the vector selector under the cursor", () => {
    const doc = "rate(foo{a=\"b\"}[5m]) + bar offset 1m"
    expect(at(doc, 7)).toEqual({ from: 5, to: 15, text: "foo{a=\"b\"}" })
    // Touching either end counts.
    expect(at(doc, 15)).toEqual({ from: 5, to: 15, text: "foo{a=\"b\"}" })
    expect(at(doc, 26)).toEqual({ from: 23, to: 26, text: "bar" })
  })

  it("targets a selector with a quoted metric name", () => {
    expect(at("{\"my.metric\", a=\"b\"}", 3).text).toBe("{\"my.metric\", a=\"b\"}")
  })

  it("inserts at a cursor that is on no selector", () => {
    expect(at("sum()", 4)).toEqual({ from: 4, to: 4, text: "" })
    expect(at("", 0)).toEqual({ from: 0, to: 0, text: "" })
  })

  it("passes over a selector the parser had to repair", () => {
    expect(at("foo{", 4)).toEqual({ from: 4, to: 4, text: "" })
  })

  it("targets the selection when there is one", () => {
    expect(at("up + down", 0, 9)).toEqual({ from: 0, to: 9, text: "up + down" })
  })
})

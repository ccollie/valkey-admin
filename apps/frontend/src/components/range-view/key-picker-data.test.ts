import { describe, expect, it } from "vitest"
import { matchesSearch, splitLabels } from "./key-picker-data"
import type { RangeSeriesRow } from "@common/src/timeseries-range"

const row = (key: string, labels: Record<string, string>): RangeSeriesRow => ({ key, labels })

describe("splitLabels", () => {
  it("shares labels every row has with one value, and keeps the rest distinct", () => {
    const rows = [
      row("k:1", { pod: "a", env: "prod", __name__: "cpu" }),
      row("k:2", { __name__: "cpu", env: "prod", pod: "b" }),
      // Lacking pod makes pod distinct, not shared.
      row("k:3", { __name__: "cpu", env: "prod" }),
    ]
    expect(splitLabels(rows)).toEqual({ common: [["__name__", "cpu"], ["env", "prod"]], distinct: ["pod"] })
  })

  it("treats a label with one value missing from some rows as distinct", () => {
    const rows = [row("k:1", { zone: "a" }), row("k:2", {})]
    expect(splitLabels(rows)).toEqual({ common: [], distinct: ["zone"] })
  })

  it("shares every label of a single row", () => {
    expect(splitLabels([row("k:1", { pod: "a", __name__: "cpu" })])).toEqual({
      common: [["__name__", "cpu"], ["pod", "a"]],
      distinct: [],
    })
  })

  it("returns nothing for no rows", () => {
    expect(splitLabels([])).toEqual({ common: [], distinct: [] })
  })
})

describe("matchesSearch", () => {
  const r = row("k8s:go_threads:ts:10296", { pod: "CoreDNS-94lv", env: "prod" })

  it("matches the key", () => expect(matchesSearch(r, "10296")).toBe(true))
  it("matches a label value ignoring case", () => expect(matchesSearch(r, "coredns")).toBe(true))
  it("does not match a label name", () => expect(matchesSearch(r, "env")).toBe(false))
  it("matches empty or blank text", () => {
    expect(matchesSearch(r, "")).toBe(true)
    expect(matchesSearch(r, "  ")).toBe(true)
  })
})

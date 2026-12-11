import { describe, expect, it } from "vitest"
import { parser } from "@prometheus-io/lezer-promql"
import { unsupportedSyntax } from "./unsupported"

const check = (src: string) => unsupportedSyntax(parser.parse(src), src)

describe("unsupportedSyntax", () => {
  it("reports every unquoted colon in a grouping label and every duration expression", () => {
    const src = "sum by (a:b, c) (rate(foo[5m+1m])) / on(d:e) bar[1h:step()]"
    expect(check(src).map(({ from, to }) => src.slice(from, to))).toEqual(["a:b", "5m+1m", "d:e", "step()"])
  })

  it("passes plain and signed durations and quoted names", () => {
    expect(check("sum by (\"a:b\") (rate(foo[5m] offset -1h)) + bar[1h:] offset +30s")).toEqual([])
  })
})

import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { PromqlCode } from "./promql-code"

describe("PromqlCode", () => {
  // lezer-promql colors these from 0.317.0 on; valkey-timeseries runs them all.
  it.each(["first_over_time", "histogram_stddev", "histogram_stdvar"])("colors %s as a function", (fn) => {
    render(<PromqlCode code={`${fn}(foo[5m])`} />)
    expect(screen.getByText(fn).className).toContain("--promql-keyword")
  })

  it("colors count_values and the fill modifiers as keywords", () => {
    render(<PromqlCode code={"count_values(\"v\", a + fill_left(0) fill_right(1) b)"} />)
    for (const word of ["count_values", "fill_left", "fill_right"]) {
      expect(screen.getByText(word).className).toContain("--promql-keyword")
    }
  })
})

import { describe, expect, it } from "vitest"
import { formatAxisTicks, formatAxisValue } from "./format"

// Pinned to en-US, as the formatters follow the runtime's locale.
const en = (s: string) => s

describe("formatAxisValue", () => {
  it("keeps small values instead of rounding them to 0", () => {
    // A GC pause in seconds, which compact notation with two decimals printed as 0.
    expect(formatAxisValue(0.00012)).toBe(en("0.00012"))
    expect(formatAxisValue(0.000135)).toBe(en("0.000135"))
    expect(formatAxisValue(-0.000135)).toBe(en("-0.000135"))
    expect(formatAxisValue(0.123456)).toBe(en("0.123"))
    expect(formatAxisValue(0.5)).toBe(en("0.5"))
  })

  it("still shortens large values", () => {
    expect(formatAxisValue(1_250_000)).toBe(en("1.25M"))
    expect(formatAxisValue(340)).toBe(en("340"))
    expect(formatAxisValue(1.234)).toBe(en("1.23"))
    expect(formatAxisValue(0)).toBe(en("0"))
  })
})

describe("formatAxisTicks", () => {
  it("formats each tick on its own when the labels stay apart", () => {
    expect(formatAxisTicks([0.0001, 0.00012, 0.00014, 0.00016])).toEqual(["0.0001", "0.00012", "0.00014", "0.00016"])
    expect(formatAxisTicks([0, 500_000, 1_000_000])).toEqual(["0", "500K", "1M"])
  })

  it("writes the ticks in full when formatting them alone would make neighbours read the same", () => {
    // 0.1 apart near a million: compact notation would read 1M for each.
    expect(formatAxisTicks([1_000_000, 1_000_000.1, 1_000_000.2])).toEqual(["1,000,000.0", "1,000,000.1", "1,000,000.2"])
    // A gap of 0.25 needs two decimals, even with floating-point noise in the ticks.
    expect(formatAxisTicks([1000, 1000.25, 1000.5000000000001])).toEqual(["1,000.00", "1,000.25", "1,000.50"])
  })

  it("leaves a single tick, or ticks with no gap, as they are", () => {
    expect(formatAxisTicks([0.00012])).toEqual(["0.00012"])
    expect(formatAxisTicks([])).toEqual([])
  })
})

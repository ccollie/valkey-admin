import { describe, expect, it } from "vitest"
import {
  boundLabel,
  boundSplits,
  bucketRangeText,
  cellAt,
  cellValue,
  formatCellValue,
  heatmapRamp,
  rampIndex,
  valueRange,
  type HeatmapCells
} from "./heatmap-cells"

const cells: HeatmapCells = {
  times: [100, 110, 120],
  step: 10,
  buckets: [
    { lower: 0, upper: 0.5 },
    { lower: 0.5, upper: Infinity },
  ],
  counts: [
    [1, 0, null],
    [3, 0, 4],
  ],
  totals: [4, 0, 4],
}

describe("cellValue", () => {
  it("is the count, or its share of the column", () => {
    expect(cellValue(cells, "count", 1, 0)).toBe(3)
    expect(cellValue(cells, "percent", 1, 0)).toBe(75)
    expect(cellValue(cells, "percent", 0, 2)).toBeNull()
    // A column without observations is 0% everywhere.
    expect(cellValue(cells, "percent", 0, 1)).toBe(0)
  })
})

describe("valueRange", () => {
  it("spans the values above 0", () => {
    expect(valueRange(cells, "count")).toEqual([1, 4])
    expect(valueRange(cells, "percent")).toEqual([25, 100])
    expect(valueRange({ ...cells, counts: [[0, 0, null], [0, 0, 0]] }, "count")).toBeNull()
  })
})

describe("rampIndex", () => {
  it("splits the range into equal steps, leaving out nothing and 0", () => {
    expect(rampIndex(1, [1, 4], 13)).toBe(0)
    expect(rampIndex(4, [1, 4], 13)).toBe(12)
    expect(rampIndex(2.5, [1, 4], 13)).toBe(6)
    expect(rampIndex(0, [1, 4], 13)).toBe(-1)
    expect(rampIndex(null, [1, 4], 13)).toBe(-1)
    expect(rampIndex(3, [3, 3], 13)).toBe(6)
  })
})

describe("heatmapRamp", () => {
  it("runs light to dark, and the other way round on a dark page", () => {
    const light = heatmapRamp(false)
    expect(heatmapRamp(true)).toEqual([...light].reverse())
  })
})

describe("cellAt", () => {
  it("finds the column whose step holds the time, and the row under the position", () => {
    expect(cellAt(cells, 100, 0.5)).toEqual({ row: 0, col: 0 })
    expect(cellAt(cells, 95, 1.2)).toEqual({ row: 1, col: 0 })
    expect(cellAt(cells, 100.5, 0)).toEqual({ row: 0, col: 1 })
    expect(cellAt(cells, 120, 1.99)).toEqual({ row: 1, col: 2 })
  })

  it("is null off the cells", () => {
    expect(cellAt(cells, 90, 0)).toBeNull()
    expect(cellAt(cells, 121, 0)).toBeNull()
    expect(cellAt(cells, 100, 2)).toBeNull()
    expect(cellAt(cells, 100, -0.1)).toBeNull()
  })
})

describe("boundSplits", () => {
  it("labels every boundary that fits, else a round stride of them", () => {
    expect(boundSplits(3, 200)).toEqual([0, 1, 2, 3])
    expect(boundSplits(30, 200)).toEqual([0, 5, 10, 15, 20, 25, 30])
  })
})

describe("labels", () => {
  it("names bounds and ranges", () => {
    expect(boundLabel(cells.buckets, 0)).toBe("0")
    expect(boundLabel(cells.buckets, 1)).toBe("0.5")
    expect(boundLabel(cells.buckets, 2)).toBe("+Inf")
    // Close bounds stay apart, and large ones stay short.
    const close = [{ lower: 0, upper: 0.005 }, { lower: 0.005, upper: 0.01 }, { lower: 0.01, upper: 0.025 }, { lower: 0.025, upper: 2500 }]
    expect([1, 2, 3, 4].map((k) => boundLabel(close, k))).toEqual(["0.005", "0.01", "0.025", "2.5K"])
    expect(bucketRangeText(cells.buckets[1])).toBe("(0.5, +Inf]")
    expect(bucketRangeText({ lower: -Infinity, upper: -1 })).toBe("(-Inf, -1]")
    expect(formatCellValue(33.3333, "percent")).toBe("33.3%")
    expect(formatCellValue(0.001234, "percent")).toBe("0.00123%")
  })
})

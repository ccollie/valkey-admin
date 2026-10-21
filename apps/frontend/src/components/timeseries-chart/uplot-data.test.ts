import { describe, it, expect } from "vitest"
import { MAX_TABLE_CELLS, buildUplotData, stackData } from "./uplot-data"
import type { ChartPoint, GraphSeries } from "./chart-data"

const series = (key: string, points: ChartPoint[]): GraphSeries => ({
  key,
  name: key,
  labels: {},
  color: "red",
  stats: { min: null, median: null, max: null, range: null, last: null },
  points,
  group: "q",
})

// One sample per time, each with the given value.
const samples = (times: number[], v: number | null = 1): ChartPoint[] => times.map((t) => ({ t, v }))

describe("buildUplotData", () => {
  it("has a default budget of four million cells", () => {
    expect(MAX_TABLE_CELLS).toBe(4_000_000)
  })

  it("joins series that share timestamps", () => {
    const { data, snapStep } = buildUplotData([
      series("a", [{ t: 1000, v: 1 }, { t: 2000, v: 2 }]),
      series("b", [{ t: 1000, v: 3 }, { t: 2000, v: 4 }]),
    ])
    expect(data).toEqual([[1000, 2000], [1, 2], [3, 4]])
    expect(snapStep).toBeNull()
  })

  it("uses undefined where a series has no sample and null where its sample is a gap", () => {
    const { data } = buildUplotData([
      series("a", [{ t: 1000, v: 1 }, { t: 2000, v: 2 }]),
      series("b", [{ t: 2000, v: 5 }, { t: 3000, v: null }]),
    ])
    expect(data).toEqual([[1000, 2000, 3000], [1, 2, undefined], [undefined, 5, null]])
    // toEqual treats undefined like a missing entry, so check the distinction directly.
    expect(data[1]![2]).toBeUndefined()
    expect(data[2]![0]).toBeUndefined()
    expect(data[2]![2]).toBeNull()
  })

  it("sorts samples and lets the last duplicate timestamp win", () => {
    const { data, series: drawn } = buildUplotData([
      series("a", [{ t: 2000, v: 2 }, { t: 1000, v: 1 }, { t: 1000, v: 9 }]),
    ])
    expect(data[0]).toEqual([1000, 2000])
    expect(data[1]).toEqual([9, 2])
    expect(drawn[0].points).toEqual([{ t: 1000, v: 9 }, { t: 2000, v: 2 }])
  })

  it("keeps a lone sample and an all-null series", () => {
    const { data } = buildUplotData([
      series("lone", [{ t: 5000, v: 7 }]),
      series("gaps", [{ t: 1000, v: null }, { t: 2000, v: null }]),
    ])
    expect(data).toEqual([[1000, 2000, 5000], [undefined, undefined, 7], [null, null, undefined]])
    expect(data[1]![0]).toBeUndefined()
    expect(data[2]![2]).toBeUndefined()
  })

  it("keeps a series with no samples as an empty column", () => {
    const { data } = buildUplotData([series("a", [{ t: 1000, v: 1 }]), series("empty", [])])
    expect(data).toEqual([[1000], [1], [undefined]])
  })

  it("returns only the x array for no series", () => {
    const table = buildUplotData([])
    expect(table.data).toEqual([[]])
    expect(table.series).toEqual([])
    expect(table.snapStep).toBeNull()
  })

  it("drops samples whose time is not a number", () => {
    const { data } = buildUplotData([series("a", [{ t: 1000, v: 1 }, { t: NaN, v: 5 }, { t: 2000, v: 2 }])])
    expect(data).toEqual([[1000, 2000], [1, 2]])
  })

  it("reuses a series whose samples are already ascending, and leaves the input untouched", () => {
    const clean = series("a", [{ t: 1000, v: 1 }, { t: 2000, v: 2 }])
    const messy = series("b", [{ t: 2000, v: 2 }, { t: 1000, v: 1 }])
    const messyPoints = [...messy.points]
    const { series: drawn } = buildUplotData([clean, messy])
    expect(drawn[0]).toBe(clean)
    expect(drawn[1]).not.toBe(messy)
    expect(drawn[1].points).toEqual([{ t: 1000, v: 1 }, { t: 2000, v: 2 }])
    expect(drawn[1]).toMatchObject({ key: "b", name: "b", color: "red", group: "q" })
    expect(messy.points).toEqual(messyPoints)
  })

  it("does not snap a table that fits the budget exactly", () => {
    const input = [
      series("a", samples([0, 1000, 2000, 3000])),
      series("b", samples([100, 1100, 2100, 3100])),
      series("c", samples([200, 1200, 2200, 3200])),
    ]
    const { data, snapStep, series: drawn } = buildUplotData(input, 36)
    expect(snapStep).toBeNull()
    expect(data[0]).toHaveLength(12)
    expect(drawn[0]).toBe(input[0])
  })

  describe("when the table would exceed the budget", () => {
    const input = () => [
      series("a", [0, 1000, 2000, 3000].map((t, i) => ({ t, v: i }))),
      series("b", [100, 1100, 2100, 3100].map((t, i) => ({ t, v: 10 + i }))),
      series("c", [200, 1200, 2200, 3200].map((t, i) => ({ t, v: 20 + i }))),
    ]

    it("snaps to the typical step", () => {
      const { data, snapStep, series: drawn } = buildUplotData(input(), 12)
      expect(snapStep).toBe(1000)
      expect(data[0]).toEqual([0, 1000, 2000, 3000])
      expect(data[1]).toEqual([0, 1, 2, 3])
      expect(data[2]).toEqual([10, 11, 12, 13])
      expect(data[3]).toEqual([20, 21, 22, 23])
      expect(drawn[0].points.map((p) => p.t)).toEqual([0, 1000, 2000, 3000])
      expect(drawn[1].points).toEqual([{ t: 0, v: 10 }, { t: 1000, v: 11 }, { t: 2000, v: 12 }, { t: 3000, v: 13 }])
      expect(drawn[2].points.map((p) => p.t)).toEqual([0, 1000, 2000, 3000])
    })

    it("doubles the step until the table fits", () => {
      const { data, snapStep, series: drawn } = buildUplotData(input(), 6)
      expect(snapStep).toBe(2000)
      expect(data[0]).toEqual([0, 2000])
      // The last sample in a bucket wins.
      expect(data[1]).toEqual([1, 3])
      expect(data[2]).toEqual([11, 13])
      expect(data[3]).toEqual([21, 23])
      expect(drawn[0].points).toEqual([{ t: 0, v: 1 }, { t: 2000, v: 3 }])
    })

    it("keeps every other series field and does not touch the input", () => {
      const original = input()
      const before = original.map((s) => [...s.points])
      const { series: drawn } = buildUplotData(original, 12)
      expect(drawn[1]).toMatchObject({ key: "b", name: "b", color: "red", group: "q", labels: {} })
      expect(drawn[1].stats).toBe(original[1].stats)
      expect(original.map((s) => s.points)).toEqual(before)
    })

    it("reuses a series whose samples already sit on the grid", () => {
      const onGrid = series("grid", samples([0, 1000, 2000, 3000]))
      const input2 = [onGrid, series("off", samples([100, 1100, 2100, 3100]))]
      const { series: drawn, snapStep } = buildUplotData(input2, 8)
      expect(snapStep).toBe(1000)
      expect(drawn[0]).toBe(onGrid)
      expect(drawn[1]).not.toBe(input2[1])
    })
  })

  it("lets a gap that is last in its bucket make the bucket a gap", () => {
    const { data, snapStep } = buildUplotData(
      [series("a", [{ t: 0, v: 1 }, { t: 400, v: null }, { t: 1000, v: 2 }, { t: 1400, v: 3 }])],
      2,
    )
    expect(snapStep).toBe(800)
    expect(data).toEqual([[0, 800], [null, 3]])
    expect(data[1]![0]).toBeNull()
  })

  it("starts at 1000 ms when no series has two samples", () => {
    const { data, snapStep } = buildUplotData([series("a", [{ t: 0, v: 1 }]), series("b", [{ t: 1500, v: 2 }])], 2)
    // 1000 still leaves two columns (0 and 1000); 2000 puts both samples in one.
    expect(snapStep).toBe(2000)
    expect(data).toEqual([[0], [1], [2]])
  })

  it("starts from the median of the series' typical steps", () => {
    const { snapStep } = buildUplotData(
      [
        series("fine", samples([0, 100, 200, 300, 400, 500])),
        series("mid", samples([0, 1000, 2000, 3000, 4000, 5000])),
        series("coarse", samples([0, 10_000, 20_000, 30_000, 40_000, 50_000])),
      ],
      // Unsnapped that is 3 x 16 cells. A 1000 ms grid leaves 11 columns (33 cells), so it fits at once;
      // starting at the finest step (100, which ends on 800) or the coarsest (10000) would end elsewhere.
      33,
    )
    expect(snapStep).toBe(1000)
  })

  it("stops snapping once everything is in one column, even if still over budget", () => {
    const { data, snapStep } = buildUplotData(
      [
        series("a", samples([0, 1000, 2000, 3000])),
        series("b", samples([100, 1100, 2100, 3100])),
        series("c", samples([200, 1200, 2200, 3200])),
      ],
      1,
    )
    expect(snapStep).not.toBeNull()
    expect(data[0]).toHaveLength(1)
    expect(data).toHaveLength(4)
  })
})

describe("stackData", () => {
  it("adds each series onto those below it, counting undefined and null as zero", () => {
    const stacked = stackData([[1, 2, 3], [1, 2, 3], [10, undefined, null]])
    expect(stacked).toEqual([[1, 2, 3], [1, 2, 3], [11, 2, 3]])
  })

  it("keeps the x array and does not change its input", () => {
    const xs = [1000, 2000]
    const a = [1, 2]
    const b = [3, null]
    const input = [xs, a, b] as [number[], number[], (number | null)[]]
    const stacked = stackData(input)
    expect(stacked[0]).toBe(xs)
    expect(stacked[2]).toEqual([4, 2])
    expect(a).toEqual([1, 2])
    expect(b).toEqual([3, null])
  })

  it("stacks typed arrays", () => {
    const stacked = stackData([new Float64Array([1, 2]), new Float64Array([5, 6]), new Float64Array([1, 1])])
    expect(Array.from(stacked[2]!)).toEqual([6, 7])
  })

  it("passes through data without any series", () => {
    expect(stackData([[1, 2]])).toEqual([[1, 2]])
    expect(stackData([[]])).toEqual([[]])
  })
})

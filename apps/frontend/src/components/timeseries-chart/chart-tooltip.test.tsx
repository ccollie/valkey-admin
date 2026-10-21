import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { formatSampleTime, formatSampleValue } from "../key-browser/key-details/timeseries/format"
import { GraphTooltip, TOOLTIP_GAP, tooltipPosition } from "./chart-tooltip"
import type { SeriesPoint } from "./chart-data"

describe("tooltipPosition", () => {
  const tooltip = { width: 100, height: 60 }
  const bounds = { width: 400, height: 300 }

  it("places the tooltip right of and below the cursor", () => {
    expect(tooltipPosition({ left: 50, top: 40 }, tooltip, bounds, 10)).toEqual({ left: 60, top: 50 })
  })

  it("keeps a gap of its own by default", () => {
    expect(tooltipPosition({ left: 50, top: 40 }, tooltip, bounds)).toEqual({ left: 50 + TOOLTIP_GAP, top: 40 + TOOLTIP_GAP })
  })

  it("stays on the right while it still fits", () => {
    // 280 + 10 + 100 reaches the edge exactly.
    expect(tooltipPosition({ left: 290, top: 40 }, tooltip, bounds, 10)).toEqual({ left: 300, top: 50 })
  })

  it("flips to the left of the cursor at the right edge", () => {
    expect(tooltipPosition({ left: 320, top: 40 }, tooltip, bounds, 10)).toEqual({ left: 210, top: 50 })
  })

  it("flips above the cursor at the bottom edge", () => {
    expect(tooltipPosition({ left: 50, top: 250 }, tooltip, bounds, 10)).toEqual({ left: 60, top: 180 })
  })

  it("flips both ways in the bottom right corner", () => {
    expect(tooltipPosition({ left: 390, top: 290 }, tooltip, bounds, 10)).toEqual({ left: 280, top: 220 })
  })

  it("never goes negative", () => {
    // Flipped, it would start at 30 - 10 - 100 = -80 across and 5 - 10 - 60 = -65 down.
    expect(tooltipPosition({ left: 30, top: 5 }, tooltip, { width: 120, height: 50 }, 10)).toEqual({ left: 0, top: 0 })
  })
})

describe("GraphTooltip", () => {
  const entry = (i: number, v: number, t = 1000): SeriesPoint => ({
    series: {
      key: `s${i}`,
      name: `s${i}`,
      labels: {},
      color: `rgb(${i}, 0, 0)`,
      stats: { min: null, median: null, max: null, range: null, last: null },
      points: [],
      group: "q",
    },
    point: { t, v },
  })

  it("lists the 10 highest values first and counts the rest", () => {
    // 12 series whose values are their numbers, in an order that is not sorted.
    const order = [3, 11, 0, 7, 5, 9, 1, 10, 4, 8, 2, 6]
    render(<GraphTooltip entries={order.map((i) => entry(i, i))} time={1000} />)
    const names = screen.getAllByText(/^s\d+$/).map((el) => el.textContent)
    expect(names).toEqual(["s11", "s10", "s9", "s8", "s7", "s6", "s5", "s4", "s3", "s2"])
    expect(screen.getByText("and 2 more")).toBeInTheDocument()
  })

  it("does not say more when everything fits", () => {
    render(<GraphTooltip entries={Array.from({ length: 10 }, (_, i) => entry(i, i))} time={1000} />)
    expect(screen.getAllByText(/^s\d+$/)).toHaveLength(10)
    expect(screen.queryByText(/more/)).not.toBeInTheDocument()
  })

  it("shows the time, each series' color, name and value", () => {
    const { container } = render(<GraphTooltip entries={[entry(2, 1234.5)]} time={5000} />)
    expect(screen.getByText(formatSampleTime(5000))).toBeInTheDocument()
    expect(screen.getByText("s2")).toBeInTheDocument()
    expect(screen.getByText(formatSampleValue(1234.5))).toBeInTheDocument()
    expect(container.querySelector("[aria-hidden]")).toHaveStyle({ backgroundColor: "rgb(2, 0, 0)" })
  })

  it("leaves the entries as given", () => {
    const entries = [entry(0, 1), entry(1, 2)]
    render(<GraphTooltip entries={entries} time={1000} />)
    expect(entries.map((e) => e.series.key)).toEqual(["s0", "s1"])
  })

  it("renders nothing without entries", () => {
    const { container } = render(<GraphTooltip entries={[]} time={1000} />)
    expect(container).toBeEmptyDOMElement()
  })
})

import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { GraphLegend } from "./graph-legend"
import { DEFAULT_LEGEND_SETTINGS } from "./legend-settings"
import type { GraphSeries } from "./chart-data"

const series = (instance: string, idx: number): GraphSeries => ({
  key: `up:${instance}`,
  name: `up{instance="${instance}"}`,
  labels: { __name__: "up", instance },
  color: `var(--chart-${idx + 1})`,
  stats: { min: 0, median: 1, max: 1, range: 1, last: 1 },
  points: [{ t: 1, v: 1 }],
  group: "up",
})

const renderLegend = (view: "lines" | "table", onFocusSeries = vi.fn()) =>
  render(
    <GraphLegend
      hidden={new Set()}
      onChangeSettings={vi.fn()}
      onClickSeries={vi.fn()}
      onFocusSeries={onFocusSeries}
      onShowAll={vi.fn()}
      series={[series("a:8080", 0), series("b:8080", 1)]}
      settings={{ ...DEFAULT_LEGEND_SETTINGS, view }}
    />,
  )

// The first ancestor that can scroll, going by the `overflow-*` classes layout is built from.
const nearestScroller = (el: HTMLElement): HTMLElement | null => {
  let node = el.parentElement
  while (node && !/(^|\s)overflow-/.test(node.className)) node = node.parentElement
  return node
}

describe("GraphLegend table view", () => {
  it("pins every column header to the top of the legend", () => {
    renderLegend("table")

    const headers = screen.getAllByRole("columnheader")
    expect(headers.length).toBeGreaterThan(0)
    for (const header of headers) {
      expect(header).toHaveClass("sticky", "top-0")
    }
  })

  it("lets the headers stick to the box that scrolls the rows vertically", () => {
    renderLegend("table")

    // A header sticks to its nearest scrolling ancestor. A wrapper that only scrolls sideways is one too, but it is
    // as tall as the table, so it would never scroll and the headers would go up with the rows.
    for (const header of screen.getAllByRole("columnheader")) {
      expect(nearestScroller(header)).toHaveClass("max-h-[50vh]")
    }
  })
})

describe("GraphLegend focus", () => {
  it.each<"lines" | "table">(["lines", "table"])("reports the series under the pointer in the %s view", async (view) => {
    const onFocusSeries = vi.fn()
    renderLegend(view, onFocusSeries)
    const user = userEvent.setup()
    const entry = screen.getAllByTitle(/^Click to show only this series/)[1]

    await user.hover(entry)
    expect(onFocusSeries).toHaveBeenLastCalledWith("up:b:8080")
    await user.unhover(entry)
    expect(onFocusSeries).toHaveBeenLastCalledWith(null)
  })

  it("reports the series the keyboard is on", async () => {
    const onFocusSeries = vi.fn()
    renderLegend("lines", onFocusSeries)
    const [first, second] = screen.getAllByTitle(/^Click to show only this series/)

    first.focus()
    expect(onFocusSeries).toHaveBeenLastCalledWith("up:a:8080")
    second.focus()
    expect(onFocusSeries).toHaveBeenLastCalledWith("up:b:8080")
    second.blur()
    expect(onFocusSeries).toHaveBeenLastCalledWith(null)
  })
})

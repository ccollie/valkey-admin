import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { SimpleLegend } from "./simple-legend"
import type { GraphSeries } from "./chart-data"

const series = (key: string, idx: number): GraphSeries => ({
  key: `A:${key}`,
  name: `A: ${key}`,
  labels: { key },
  color: `var(--chart-${idx + 1})`,
  stats: { min: 0, median: 1, max: 1, range: 1, last: 1 },
  points: [{ t: 1, v: 1 }],
  group: "A · raw · 1 sample",
})

const renderLegend = (hidden: ReadonlySet<string> = new Set()) => {
  const onClickSeries = vi.fn()
  const onFocusSeries = vi.fn()
  render(
    <SimpleLegend
      hidden={hidden}
      onClickSeries={onClickSeries}
      onFocusSeries={onFocusSeries}
      series={[series("cpu:1", 0), series("cpu:2", 1)]}
    />,
  )
  return { onClickSeries, onFocusSeries }
}

describe("SimpleLegend", () => {
  it("lists each series by name with its color, and nothing else", () => {
    renderLegend()

    const entries = screen.getAllByRole("button")
    expect(entries.map((b) => b.textContent)).toEqual(["A: cpu:1", "A: cpu:2"])
    expect(entries[1].querySelector("[aria-hidden]")).toHaveStyle({ backgroundColor: "var(--chart-2)" })
    expect(screen.queryByRole("switch")).not.toBeInTheDocument()
    expect(screen.queryByText(/median/)).not.toBeInTheDocument()
  })

  it("isolates a series on click and toggles it with Ctrl or Cmd", async () => {
    const user = userEvent.setup()
    const { onClickSeries } = renderLegend()

    await user.click(screen.getByRole("button", { name: "A: cpu:1" }))
    await user.keyboard("{Control>}")
    await user.click(screen.getByRole("button", { name: "A: cpu:2" }))
    await user.keyboard("{/Control}")

    expect(onClickSeries.mock.calls).toEqual([["A:cpu:1", false], ["A:cpu:2", true]])
  })

  it("focuses a series while the pointer or keyboard is on it", async () => {
    const user = userEvent.setup()
    const { onFocusSeries } = renderLegend()

    await user.hover(screen.getByRole("button", { name: "A: cpu:2" }))
    await user.unhover(screen.getByRole("button", { name: "A: cpu:2" }))
    await user.tab()

    expect(onFocusSeries.mock.calls).toEqual([["A:cpu:2"], [null], ["A:cpu:1"]])
  })

  it("strikes out a hidden series", () => {
    renderLegend(new Set(["A:cpu:2"]))

    expect(screen.getByRole("button", { name: "A: cpu:2" })).toHaveClass("line-through")
    expect(screen.getByRole("button", { name: "A: cpu:1" })).not.toHaveClass("line-through")
  })
})

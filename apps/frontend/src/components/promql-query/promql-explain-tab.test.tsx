import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { PromqlExplainTab } from "./promql-explain-tab"
import { parsePromql } from "@/lib/promql/parse"

describe("PromqlExplainTab", () => {
  it("explains how to use it, offering to show the tree", async () => {
    const showTree = vi.fn()
    render(<PromqlExplainTab node={null} showTree={showTree} treeShown={false} />)
    expect(screen.getByText("How to use the Explain tab")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "show the tree view" }))
    expect(showTree).toHaveBeenCalled()
  })

  it("shows the Prometheus documentation of a function call, linked to its section", async () => {
    render(<PromqlExplainTab node={parsePromql("max_over_time(up[5m])")} showTree={vi.fn()} treeShown />)
    expect(screen.getByText("Function call")).toBeInTheDocument()
    expect(await screen.findByText(/allow aggregating each series of a given range vector/)).toBeInTheDocument()
    // Several functions share that section, under the section's own anchor.
    expect(screen.getByRole("link", { name: "max_over_time()" })).toHaveAttribute(
      "href",
      "https://prometheus.io/docs/prometheus/latest/querying/functions/#aggregation_over_time",
    )
    expect(screen.getByText(/From the Prometheus documentation \(v3\.17\.0\)/)).toBeInTheDocument()
  })

  it("names other kinds of node and points to function calls", () => {
    render(<PromqlExplainTab node={parsePromql("sum by (job) (up)")} showTree={vi.fn()} treeShown />)
    expect(screen.getByText("The selected node is an aggregation:")).toBeInTheDocument()
    expect(screen.getByText(/documents function calls/)).toBeInTheDocument()
  })
})

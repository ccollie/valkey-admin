import { describe, it, expect, vi, beforeEach } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { PromqlTree } from "./promql-tree"
import type { PromqlQuery } from "@common/src/timeseries-promql"

const { requestPromqlQuery, dispatch } = vi.hoisted(() => ({ requestPromqlQuery: vi.fn(), dispatch: vi.fn() }))

// Stable like the real dispatch: the query effect depends on it.
vi.mock("@/hooks/hooks", () => ({ useAppDispatch: () => dispatch }))
vi.mock("@/state/valkey-features/promql/promqlRequests", () => ({
  requestPromqlQuery: (_dispatch: unknown, _connectionId: string, query: PromqlQuery) => requestPromqlQuery(query),
}))

const vector = (...metrics: Record<string, string>[]) => ({
  result: { resultType: "vector", result: metrics.map((metric) => ({ metric, value: [0, "1"] })) },
  elapsedMs: 3,
})

const renderTree = (expr: string, onSelect = vi.fn()) =>
  render(<PromqlTree connectionId="c1" expr={expr} onClose={vi.fn()} onSelect={onSelect} selectedPath={null} time={null} />)

describe("PromqlTree", () => {
  // Braced: a function returned from beforeEach would run as a cleanup hook.
  beforeEach(() => {
    requestPromqlQuery.mockReset()
  })

  it("queries each node after its children, and shows the series and labels it returns", async () => {
    requestPromqlQuery.mockImplementation(async (query: PromqlQuery) =>
      query.expr.startsWith("sum") ? vector({}) : vector({ job: "a" }, { job: "b" }))

    renderTree("sum(rate(foo[5m]))")

    await waitFor(() => expect(requestPromqlQuery).toHaveBeenCalledTimes(3))
    // A range selector runs as last_over_time() of itself.
    expect(requestPromqlQuery.mock.calls.map(([q]) => q.expr)).toEqual([
      "last_over_time(foo[5m])",
      "rate(foo[5m])",
      "sum(rate(foo[5m]))",
    ])
    expect(await screen.findAllByText(/2 results/)).toHaveLength(2)
    expect(screen.getByText(/1 result –/)).toBeInTheDocument()
    expect(screen.getAllByText("job")).toHaveLength(2)
  })

  it("blocks a parent on a child's error", async () => {
    requestPromqlQuery.mockRejectedValue(new Error("boom"))

    renderTree("rate(foo[5m])")

    expect(await screen.findByText(/boom/)).toBeInTheDocument()
    // The parent reaches this state a commit after the child shows its error.
    expect(await screen.findByText("Blocked on child query error")).toBeInTheDocument()
    expect(requestPromqlQuery).toHaveBeenCalledTimes(1)
  })

  it("reports an expression that does not parse", () => {
    renderTree("sum(")
    expect(screen.getByText("1:5: parse error: unexpected end of input")).toBeInTheDocument()
    expect(requestPromqlQuery).not.toHaveBeenCalled()
  })

  it("selects a subexpression, and the root clears the selection", async () => {
    requestPromqlQuery.mockResolvedValue(vector())
    const onSelect = vi.fn()
    const { container } = renderTree("a + b", onSelect)

    const labels = [...container.querySelectorAll("code")].map((c) => c.textContent)
    expect(labels).toEqual(["a", "… + …", "b"])

    fireEvent.click(screen.getByText("a"))
    expect(onSelect).toHaveBeenLastCalledWith({ path: "0.0", node: expect.objectContaining({ name: "a" }) })
    fireEvent.click(screen.getByText("… + …"))
    expect(onSelect).toHaveBeenLastCalledWith(null)
  })
})

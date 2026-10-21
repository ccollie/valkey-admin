import { describe, expect, it, vi } from "vitest"
import { combineReducers, configureStore } from "@reduxjs/toolkit"
import { Provider } from "react-redux"
import { MemoryRouter, Route, Routes } from "react-router"
import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { VALKEY } from "@common/src/constants"
import { MrangeView } from "./MrangeView"
import mrangeReducer from "@/state/valkey-features/mrange/mrangeSlice"

// The filter editor is covered by its own tests; a textarea stands in for it here.
vi.mock("@uiw/react-codemirror", () => ({
  default: ({ value, onChange, "aria-label": label }: { value: string; onChange: (v: string) => void; "aria-label": string }) =>
    <textarea aria-label={label} onChange={(e) => onChange(e.currentTarget.value)} value={value} />,
}))

// The header reads the connection's details, which these tests do not set up.
vi.mock("../ui/app-header", () => ({ AppHeader: ({ title }: { title: string }) => <h1>{title}</h1> }))

// The chart needs a laid-out DOM; what it is given is covered by mrange-chart-data.test.ts.
vi.mock("../timeseries-chart/series-chart", () => ({ SeriesChart: () => <div>chart</div> }))

const reducer = combineReducers({ [VALKEY.MRANGE.name]: mrangeReducer })

const renderView = (preloaded?: ReturnType<typeof reducer>) => {
  const store = configureStore({ reducer, preloadedState: preloaded })
  render(
    <Provider store={store}>
      <MemoryRouter initialEntries={["/c1/mrange"]}>
        <Routes>
          <Route element={<MrangeView />} path="/:id/mrange" />
        </Routes>
      </MemoryRouter>
    </Provider>,
  )
  return { store, user: userEvent.setup() }
}

const runs = (store: ReturnType<typeof renderView>["store"]) => {
  const entry = store.getState()[VALKEY.MRANGE.name].connections.c1
  return entry.queries.filter((q) => entry.runs[q.id]).map((q) => q.ref)
}

describe("MrangeView", () => {
  it("starts with query A and prompts to run it", () => {
    renderView()
    expect(screen.getByRole("region", { name: "Query A" })).toBeInTheDocument()
    expect(screen.getByText("Run a query to draw its series here.")).toBeInTheDocument()
  })

  it("runs every enabled, valid query with Run all", async () => {
    const { store, user } = renderView()
    fireEvent.change(screen.getByRole("textbox", { name: "Filter for query A" }), { target: { value: "region=us" } })
    await user.click(screen.getByRole("button", { name: "Add query" }))
    // B has no filter, so it is skipped.
    await user.click(screen.getByRole("button", { name: "Add query" }))
    fireEvent.change(screen.getByRole("textbox", { name: "Filter for query C" }), { target: { value: "region=eu" } })
    await user.click(screen.getByRole("button", { name: "Hide query C" }))

    await user.click(screen.getByRole("button", { name: "Run all" }))

    expect(runs(store)).toEqual(["A"])
  })

  it("explains a server without the module", () => {
    renderView({
      [VALKEY.MRANGE.name]: {
        connections: {
          c1: {
            queries: [],
            refCount: 0,
            range: { kind: "all" },
            zoomOrigin: null,
            legend: { view: "lines", hideCommonLabels: false, hideStats: false, format: "", groupBy: "" },
            runs: {},
            window: null,
            lastRunAt: null,
            unsupported: true,
          },
        },
      },
    })
    expect(screen.getByText("TimeSeries module not available")).toBeInTheDocument()
  })
})

import { describe, it, expect } from "vitest"
import { DEFAULT_CARDINALITY_QUERY, type CardinalityStats } from "@common/src/timeseries-cardinality"
import { ERROR, FULFILLED, PENDING } from "@common/src/constants"
import cardinalityReducer, {
  buildCardinalitySections,
  cardinalityFailed,
  cardinalityFulfilled,
  cardinalityRequested
} from "./cardinalitySlice"

const stats: CardinalityStats = {
  totalSeries: 4,
  totalLabels: 2,
  totalLabelValuePairs: 3,
  seriesCountByMetricName: [{ name: "cpu", count: 4 }],
  seriesCountByLabelName: [{ name: "host", count: 2 }],
  seriesCountByLabelValuePair: [{ name: "__name__=cpu", count: 4 }, { name: "host=a", count: 1 }],
}

const metricQuery = { ...DEFAULT_CARDINALITY_QUERY, match: "{__name__=\"cpu\"}" }

const requested = (query = DEFAULT_CARDINALITY_QUERY) =>
  cardinalityReducer({}, cardinalityRequested({ connectionId: "c1", query }))

describe("cardinalitySlice", () => {
  it("stores the query and marks the request pending", () => {
    expect(requested()["c1"]).toMatchObject({ query: DEFAULT_CARDINALITY_QUERY, status: PENDING, error: null })
  })

  it("computes totals and sections when the reply matches the current query", () => {
    const state = cardinalityReducer(
      requested(),
      cardinalityFulfilled({ connectionId: "c1", query: DEFAULT_CARDINALITY_QUERY, stats, totalSeriesAll: 4 }),
    )
    const entry = state["c1"]
    expect(entry.status).toBe(FULFILLED)
    expect(entry.totals).toEqual({ totalSeries: 4, totalSeriesAll: 4, totalLabels: 2, totalLabelValuePairs: 3 })
    expect(entry.sections.map((s) => s.id)).toEqual([
      "seriesCountByMetricName", "seriesCountByLabelName", "seriesCountByLabelValuePair",
    ])
    expect(entry.sections[1].rows).toEqual([{ name: "host", count: 2, share: 50 }])
    expect(entry.lastUpdatedAt).not.toBeNull()
  })

  it("drops replies for a replaced query", () => {
    const state = cardinalityReducer(
      requested(metricQuery),
      cardinalityFulfilled({ connectionId: "c1", query: DEFAULT_CARDINALITY_QUERY, stats, totalSeriesAll: 4 }),
    )
    expect(state["c1"].status).toBe(PENDING)
  })

  it("keeps previous results visible while a new query is pending", () => {
    const loaded = cardinalityReducer(
      requested(),
      cardinalityFulfilled({ connectionId: "c1", query: DEFAULT_CARDINALITY_QUERY, stats, totalSeriesAll: 4 }),
    )
    const state = cardinalityReducer(loaded, cardinalityRequested({ connectionId: "c1", query: metricQuery }))
    expect(state["c1"].sections).toBe(loaded["c1"].sections)
    expect(state["c1"].query).toEqual(metricQuery)
  })

  it("records failures and clears stale results", () => {
    const state = cardinalityReducer(
      requested(),
      cardinalityFailed({ connectionId: "c1", query: DEFAULT_CARDINALITY_QUERY, error: "unknown command", unsupported: true }),
    )
    expect(state["c1"]).toMatchObject({
      status: ERROR,
      totals: null,
      sections: [],
      error: { message: "unknown command", unsupported: true },
    })
  })
})

describe("buildCardinalitySections", () => {
  it("hides label=value pairs already pinned by the selector", () => {
    const sections = buildCardinalitySections(metricQuery, stats)
    const pairs = sections.find((s) => s.id === "seriesCountByLabelValuePair")
    expect(pairs?.rows.map((r) => r.name)).toEqual(["host=a"])
  })

  it("treats a missing focus list as empty", () => {
    const sections = buildCardinalitySections({ ...DEFAULT_CARDINALITY_QUERY, focusLabel: "host" }, stats)
    expect(sections.find((s) => s.id === "seriesCountByFocusLabelValue")?.rows).toEqual([])
  })
})

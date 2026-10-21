import { configureStore } from "@reduxjs/toolkit"
import { render, screen, within } from "@testing-library/react"
import { Provider } from "react-redux"
import { MemoryRouter } from "react-router"
import { describe, expect, it } from "vitest"
import { VALKEY } from "@common/src/constants"
import { TsStringPool } from "./ts-string-pool"
import type { StringPoolStats } from "@common/src/timeseries-dashboard"
import timeSeriesDashboardReducer, {
  stringPoolFulfilled,
  stringPoolRequested
} from "@/state/valkey-features/timeseries-dashboard/timeSeriesDashboardSlice"

const CONNECTION_ID = "localhost-6379"
const TOP_K = 20

const bucket = { count: 10, bytes: 100, avgSize: 10, allocated: 128, avgAllocated: 12.8, utilizationPct: 78 }
const stats: StringPoolStats = {
  total: bucket,
  byRefCount: [{ key: 2, bucket }],
  bySize: [{ key: 8, bucket }],
  savings: {
    memorySavedBytes: 1,
    memorySavedPct: 50,
    holders: 20,
    holderSlotBytes: 8,
    totalStorageBytes: 136,
    storageSavedPct: 40,
  },
  topByRefCount: [],
  topBySize: [],
}

interface RenderOptions {
  // From ts.debug-mode.
  debugMode?: boolean | null
  analyzed?: boolean
}

function renderPool({ debugMode = null, analyzed = false }: RenderOptions = {}) {
  const store = configureStore({ reducer: { [VALKEY.TIMESERIES_DASHBOARD.name]: timeSeriesDashboardReducer } })
  if (analyzed) {
    store.dispatch(stringPoolRequested({ connectionId: CONNECTION_ID, topK: TOP_K, target: null }))
    store.dispatch(stringPoolFulfilled({
      connectionId: CONNECTION_ID,
      topK: TOP_K,
      nodes: [{ nodeId: "localhost:6379", stats }],
    }))
  }
  render(
    <Provider store={store}>
      <MemoryRouter>
        <TsStringPool
          cluster={false}
          connectionId={CONNECTION_ID}
          debugMode={debugMode}
          internedStrings={6722}
          internedStringsBytes={2048}
          primaries={[]}
        />
      </MemoryRouter>
    </Provider>,
  )
}

describe("TsStringPool", () => {
  it("shows the interned strings first in the row of the analysis figures", () => {
    renderPool({ analyzed: true })

    const card = screen.getByText("Interned strings").closest<HTMLElement>("[data-slot='stat-card']")!
    expect(within(card).getByText("6,722")).toBeInTheDocument()
    const row = card.parentElement!
    expect(row.firstElementChild).toBe(card)
    for (const label of ["Storage saved", "Bytes saved", "Total string storage", "Label occurrences"]) {
      expect(within(row).getByText(label)).toBeInTheDocument()
    }
  })

  it.each([null, false])("waits for the analysis, as the figures do, with debug mode %s", (debugMode) => {
    renderPool({ debugMode })

    expect(screen.queryByText("Interned strings")).not.toBeInTheDocument()
    expect(screen.queryByText("Storage saved")).not.toBeInTheDocument()
  })
})

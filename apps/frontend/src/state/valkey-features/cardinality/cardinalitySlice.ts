import { createAction, createSlice, nanoid, type PayloadAction } from "@reduxjs/toolkit"
import * as R from "ramda"
import { ERROR, FULFILLED, PENDING, VALKEY } from "@common/src/constants.ts"
import {
  DEFAULT_CARDINALITY_QUERY,
  cardinalitySections,
  isPairInSelector,
  type CardinalityQuery,
  type CardinalitySection,
  type CardinalityStat,
  type CardinalityStats
} from "@common/src/timeseries-cardinality"
import type { RootState } from "@/store.ts"

type CardinalityStatus = typeof PENDING | typeof FULFILLED | typeof ERROR

export interface CardinalityRow extends CardinalityStat {
  // Percentage of the series matched by the query.
  share: number
}

export interface CardinalitySectionView {
  id: CardinalitySection
  rows: CardinalityRow[]
}

export interface CardinalityTotals {
  totalSeries: number
  // Series in the database regardless of the selector.
  totalSeriesAll: number
  totalLabels: number
  totalLabelValuePairs: number
}

export interface CardinalityError {
  message: string
  // The server has no valkey-timeseries module.
  unsupported: boolean
}

interface CardinalityEntry {
  query: CardinalityQuery
  status: CardinalityStatus
  totals: CardinalityTotals | null
  sections: CardinalitySectionView[]
  error: CardinalityError | null
  lastUpdatedAt: number | null
}

// Keyed by connectionId: statistics are per logical database.
type CardinalityState = Record<string, CardinalityEntry>

const NO_SECTIONS: CardinalitySectionView[] = []

export const selectCardinalityQuery = (connectionId: string) => (state: RootState) =>
  R.pathOr<CardinalityQuery>(DEFAULT_CARDINALITY_QUERY, [VALKEY.CARDINALITY.name, connectionId, "query"], state)

export const selectCardinalityStatus = (connectionId: string) => (state: RootState) =>
  R.path<CardinalityStatus>([VALKEY.CARDINALITY.name, connectionId, "status"], state)

export const selectCardinalityTotals = (connectionId: string) => (state: RootState) =>
  R.pathOr<CardinalityTotals | null>(null, [VALKEY.CARDINALITY.name, connectionId, "totals"], state)

export const selectCardinalitySections = (connectionId: string) => (state: RootState) =>
  R.pathOr<CardinalitySectionView[]>(NO_SECTIONS, [VALKEY.CARDINALITY.name, connectionId, "sections"], state)

export const selectCardinalityError = (connectionId: string) => (state: RootState) =>
  R.pathOr<CardinalityError | null>(null, [VALKEY.CARDINALITY.name, connectionId, "error"], state)

export const selectCardinalityLastUpdatedAt = (connectionId: string) => (state: RootState) =>
  R.pathOr<number | null>(null, [VALKEY.CARDINALITY.name, connectionId, "lastUpdatedAt"], state)

const toRows = (stats: CardinalityStat[], totalSeries: number): CardinalityRow[] =>
  stats.map((stat) => ({ ...stat, share: totalSeries > 0 ? (stat.count / totalSeries) * 100 : 0 }))

// Compute step: the tables for the query, with shares precomputed for render.
export function buildCardinalitySections(query: CardinalityQuery, stats: CardinalityStats): CardinalitySectionView[] {
  return cardinalitySections(query).map((id) => {
    const source = id === "seriesCountByLabelValuePair"
      ? stats.seriesCountByLabelValuePair.filter(({ name }) => !isPairInSelector(name, query.match))
      : stats[id] ?? []
    return { id, rows: toRows(source, stats.totalSeries) }
  })
}

// One-off lookups for the metrics explorer. The reply is awaited off the action stream (see
// cardinalityRequests.ts) rather than stored, so these change no state.
export const labelStatsRequested = createAction(
  `${VALKEY.CARDINALITY.name}/labelStatsRequested`,
  (payload: { connectionId: string; query: CardinalityQuery }) => ({ payload: { ...payload, requestId: nanoid() } }),
)
export const labelStatsFulfilled = createAction<{
  connectionId: string
  requestId: string
  stats: CardinalityStats
}>(`${VALKEY.CARDINALITY.name}/labelStatsFulfilled`)
export const labelStatsFailed = createAction<{
  connectionId: string
  requestId: string
  error: string
  unsupported: boolean
}>(`${VALKEY.CARDINALITY.name}/labelStatsFailed`)

const cardinalitySlice = createSlice({
  name: VALKEY.CARDINALITY.name,
  initialState: {} as CardinalityState,
  reducers: {
    cardinalityRequested: (
      state,
      action: PayloadAction<{ connectionId: string; query: CardinalityQuery }>,
    ) => {
      const { connectionId, query } = action.payload
      const entry = state[connectionId]
      // Previous results stay visible (dimmed) until the new ones arrive.
      state[connectionId] = {
        query,
        status: PENDING,
        totals: entry?.totals ?? null,
        sections: entry?.sections ?? [],
        error: null,
        lastUpdatedAt: entry?.lastUpdatedAt ?? null,
      }
    },
    cardinalityFulfilled: (
      state,
      action: PayloadAction<{
        connectionId: string
        query: CardinalityQuery
        stats: CardinalityStats
        totalSeriesAll: number
      }>,
    ) => {
      const { connectionId, query, stats, totalSeriesAll } = action.payload
      const entry = state[connectionId]
      // A reply for a query the user has since replaced is dropped.
      if (!entry || !R.equals(entry.query, query)) return
      entry.status = FULFILLED
      entry.totals = {
        totalSeries: stats.totalSeries,
        totalSeriesAll,
        totalLabels: stats.totalLabels,
        totalLabelValuePairs: stats.totalLabelValuePairs,
      }
      entry.sections = buildCardinalitySections(query, stats)
      entry.error = null
      entry.lastUpdatedAt = Date.now()
    },
    cardinalityFailed: (
      state,
      action: PayloadAction<{
        connectionId: string
        query: CardinalityQuery
        error: string
        unsupported: boolean
      }>,
    ) => {
      const { connectionId, query, error, unsupported } = action.payload
      const entry = state[connectionId]
      if (!entry || !R.equals(entry.query, query)) return
      entry.status = ERROR
      entry.totals = null
      entry.sections = []
      entry.error = { message: error, unsupported }
    },
  },
})

export default cardinalitySlice.reducer
export const {
  cardinalityRequested,
  cardinalityFulfilled,
  cardinalityFailed,
} = cardinalitySlice.actions

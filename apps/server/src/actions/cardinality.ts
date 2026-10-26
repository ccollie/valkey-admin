import { type WebSocket } from "ws"
import {
  ClosingError,
  ConnectionError,
  TimeoutError,
  type GlideClient,
  type GlideClusterClient
} from "@valkey/valkey-glide"
import {
  VALKEY,
  buildLabelStatsArgs,
  parseLabelStats,
  type CardinalityQuery
} from "valkey-common"
import { type Deps, runIndexCommand, safeSend, withDeps } from "./utils"

type CardinalityPayload = {
  connectionId: string
  query: CardinalityQuery
}

export async function getCardinality(
  client: GlideClient | GlideClusterClient,
  ws: WebSocket,
  { connectionId, query }: CardinalityPayload,
) {
  try {
    // With a selector applied, an unfiltered TS.CARD gives the share of all series.
    const [statsReply, totalReply] = await Promise.all([
      runIndexCommand(client, buildLabelStatsArgs(query)),
      query.match ? runIndexCommand(client, ["TS.CARD"]) : Promise.resolve(null),
    ])
    const stats = parseLabelStats(statsReply)

    safeSend(ws, JSON.stringify({
      type: VALKEY.CARDINALITY.cardinalityFulfilled,
      payload: {
        connectionId,
        query,
        stats,
        totalSeriesAll: totalReply == null ? stats.totalSeries : Number(totalReply),
      },
    }))
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.CARDINALITY.cardinalityFailed,
      payload: {
        connectionId,
        query,
        error,
        // Servers without valkey-timeseries are expected; the UI explains instead of erroring.
        unsupported: /unknown command/i.test(error),
      },
    }))

    if (err instanceof ConnectionError || err instanceof TimeoutError || err instanceof ClosingError) {
      console.error(`Valkey connection error for ${connectionId}:`, err)
      safeSend(ws, JSON.stringify({
        type: VALKEY.CONNECTION.connectRejected,
        payload: {
          connectionId,
          errorMessage: "Error querying cardinality - Valkey instance could be down",
          shouldRetry: true,
        },
      }))
    }
  }
}

export const cardinalityRequested = withDeps<Deps, void>(
  async ({ ws, clients, connectionId, action }) => {
    const payload = action.payload as unknown as CardinalityPayload
    const connection = clients.get(connectionId)
    if (connection) {
      await getCardinality(connection.client, ws, payload)
    } else {
      console.warn("No client found for connectionId:", connectionId)
      safeSend(ws, JSON.stringify({
        type: VALKEY.CARDINALITY.cardinalityFailed,
        payload: {
          connectionId,
          query: payload.query,
          error: "Invalid connection Id",
          unsupported: false,
        },
      }))
    }
  },
)

type LabelStatsPayload = CardinalityPayload & {
  requestId: string
}

// One-off TS.LABELSTATS keyed by requestId, so concurrent callers can correlate replies.
export async function getLabelStats(
  client: GlideClient | GlideClusterClient,
  ws: WebSocket,
  { connectionId, requestId, query }: LabelStatsPayload,
) {
  try {
    const stats = parseLabelStats(await runIndexCommand(client, buildLabelStatsArgs(query)))

    safeSend(ws, JSON.stringify({
      type: VALKEY.CARDINALITY.labelStatsFulfilled,
      payload: { connectionId, requestId, stats },
    }))
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.CARDINALITY.labelStatsFailed,
      payload: {
        connectionId,
        requestId,
        error,
        // Servers without valkey-timeseries are expected; the UI explains instead of erroring.
        unsupported: /unknown command/i.test(error),
      },
    }))

    if (err instanceof ConnectionError || err instanceof TimeoutError || err instanceof ClosingError) {
      console.error(`Valkey connection error for ${connectionId}:`, err)
      safeSend(ws, JSON.stringify({
        type: VALKEY.CONNECTION.connectRejected,
        payload: {
          connectionId,
          errorMessage: "Error querying label stats - Valkey instance could be down",
          shouldRetry: true,
        },
      }))
    }
  }
}

export const labelStatsRequested = withDeps<Deps, void>(
  async ({ ws, clients, connectionId, action }) => {
    const payload = action.payload as unknown as LabelStatsPayload
    const connection = clients.get(connectionId)
    if (connection) {
      await getLabelStats(connection.client, ws, payload)
    } else {
      console.warn("No client found for connectionId:", connectionId)
      safeSend(ws, JSON.stringify({
        type: VALKEY.CARDINALITY.labelStatsFailed,
        payload: {
          connectionId,
          requestId: payload.requestId,
          error: "Invalid connection Id",
          unsupported: false,
        },
      }))
    }
  },
)

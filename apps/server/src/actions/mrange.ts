import { type WebSocket } from "ws"
import { GlideClusterClient, TimeoutError, type GlideClient } from "@valkey/valkey-glide"
import {
  MRANGE,
  VALKEY,
  buildMrangeArgs,
  parseMrangeReply,
  type MrangeCommand,
  type MrangeWindow
} from "valkey-common"
import { type Deps, runIndexCommand, safeSend, withDeps } from "./utils"
import { classifyError, errorMessage, reportConnectionError } from "./timeseries-errors"

// One query of the MRANGE view. queryId names the row and requestId the run, so the view can
// drop a reply to a run it has since replaced. The command is built here from the query's
// fields, rather than accepted as raw arguments, so this action only ever runs TS.MRANGE.
type MrangePayload = {
  connectionId: string
  queryId: string
  requestId: string
  command: MrangeCommand
  window: MrangeWindow
}

const CONNECTION_ERROR = "Error running TS.MRANGE - Valkey instance could be down"
const TIMEOUT_ERROR = "The query timed out: narrow the filter, shorten the range, or aggregate"

export async function runMrangeQuery(
  client: GlideClient | GlideClusterClient,
  ws: WebSocket,
  { connectionId, queryId, requestId, command, window }: MrangePayload,
) {
  const startedAt = performance.now()
  try {
    const args = buildMrangeArgs(command, window, { cluster: client instanceof GlideClusterClient })
    const series = parseMrangeReply(await runIndexCommand(client, args))
    safeSend(ws, JSON.stringify({
      type: VALKEY.MRANGE.queryFulfilled,
      payload: {
        connectionId,
        queryId,
        requestId,
        // A selector can match thousands of series; only the first few are sent and drawn.
        series: series.slice(0, MRANGE.MAX_SERIES_PER_QUERY),
        totalSeries: series.length,
        elapsedMs: Math.round(performance.now() - startedAt),
      },
    }))
  } catch (err) {
    // A slow query (a broad filter over all data) is that query's problem, not a lost connection.
    if (err instanceof TimeoutError) {
      safeSend(ws, JSON.stringify({
        type: VALKEY.MRANGE.queryFailed,
        payload: { connectionId, queryId, requestId, error: TIMEOUT_ERROR, unsupported: false, missingCommand: null },
      }))
      return
    }
    const error = errorMessage(err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.MRANGE.queryFailed,
      payload: { connectionId, queryId, requestId, error, ...await classifyError(client, error) },
    }))
    reportConnectionError(ws, connectionId, err, CONNECTION_ERROR)
  }
}

export const mrangeQueryRequested = withDeps<Deps, void>(
  async ({ ws, clients, connectionId, action }) => {
    const payload = action.payload as unknown as MrangePayload
    const connection = clients.get(connectionId)
    if (connection) {
      await runMrangeQuery(connection.client, ws, payload)
    } else {
      console.warn("No client found for connectionId:", connectionId)
      safeSend(ws, JSON.stringify({
        type: VALKEY.MRANGE.queryFailed,
        payload: {
          connectionId,
          queryId: payload.queryId,
          requestId: payload.requestId,
          error: "Invalid connection Id",
          unsupported: false,
          missingCommand: null,
        },
      }))
    }
  },
)

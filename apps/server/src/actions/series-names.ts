import { type WebSocket } from "ws"
import { type GlideClient, type GlideClusterClient } from "@valkey/valkey-glide"
import { VALKEY, buildNameLookupArgs, parseNameLookupReply, type SeriesNameLookup } from "valkey-common"
import { type Deps, runIndexCommand, safeSend, withDeps } from "./utils"
import { classifyError, errorMessage, reportConnectionError } from "./timeseries-errors"

// Metric names, label names, and label values for the series filter editor's autocompletion.
// Every request carries an id chosen by the client, echoed in the reply so the editor can match
// the answer to its lookup.
type SeriesNamesPayload = {
  connectionId: string
  requestId: string
  lookup: SeriesNameLookup
}

const CONNECTION_ERROR = "Error looking up series names - Valkey instance could be down"

export async function lookupSeriesNames(
  client: GlideClient | GlideClusterClient,
  ws: WebSocket,
  { connectionId, requestId, lookup }: SeriesNamesPayload,
) {
  try {
    const reply = await runIndexCommand(client, buildNameLookupArgs(lookup))
    safeSend(ws, JSON.stringify({
      type: VALKEY.SERIES_NAMES.namesFulfilled,
      payload: { connectionId, requestId, lookup, names: parseNameLookupReply(reply) },
    }))
  } catch (err) {
    const error = errorMessage(err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.SERIES_NAMES.namesFailed,
      payload: { connectionId, requestId, lookup, error, ...await classifyError(client, error) },
    }))
    reportConnectionError(ws, connectionId, err, CONNECTION_ERROR)
  }
}

export const seriesNamesRequested = withDeps<Deps, void>(
  async ({ ws, clients, connectionId, action }) => {
    const payload = action.payload as unknown as SeriesNamesPayload
    const connection = clients.get(connectionId)
    if (connection) {
      await lookupSeriesNames(connection.client, ws, payload)
    } else {
      console.warn("No client found for connectionId:", connectionId)
      safeSend(ws, JSON.stringify({
        type: VALKEY.SERIES_NAMES.namesFailed,
        payload: {
          connectionId,
          requestId: payload.requestId,
          lookup: payload.lookup,
          error: "Invalid connection Id",
          unsupported: false,
          missingCommand: null,
        },
      }))
    }
  },
)

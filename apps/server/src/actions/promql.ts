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
  buildNameLookupArgs,
  buildPromqlQueryArgs,
  parseNameLookupReply,
  parsePromqlReply,
  type PromqlNameLookup,
  type PromqlQuery
} from "valkey-common"
import { type Deps, runIndexCommand, safeSend, withDeps } from "./utils"

// Every request carries an id chosen by the client, echoed in the reply so a panel can tell
// its latest query's answer from an older one still in flight.
type PromqlQueryPayload = {
  connectionId: string
  requestId: string
  query: PromqlQuery
}

type PromqlNamesPayload = {
  connectionId: string
  requestId: string
  lookup: PromqlNameLookup
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err))

// Servers without valkey-timeseries are expected; the UI explains instead of erroring.
const isUnsupported = (error: string) => /unknown command/i.test(error)

function reportConnectionError(ws: WebSocket, connectionId: string, err: unknown) {
  if (err instanceof ConnectionError || err instanceof TimeoutError || err instanceof ClosingError) {
    console.error(`Valkey connection error for ${connectionId}:`, err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.CONNECTION.connectRejected,
      payload: {
        connectionId,
        errorMessage: "Error running PromQL query - Valkey instance could be down",
        shouldRetry: true,
      },
    }))
  }
}

export async function runPromqlQuery(
  client: GlideClient | GlideClusterClient,
  ws: WebSocket,
  { connectionId, requestId, query }: PromqlQueryPayload,
) {
  const startedAt = performance.now()
  try {
    const reply = await runIndexCommand(client, buildPromqlQueryArgs(query))
    safeSend(ws, JSON.stringify({
      type: VALKEY.PROMQL.queryFulfilled,
      payload: {
        connectionId,
        requestId,
        result: parsePromqlReply(reply),
        elapsedMs: Math.round(performance.now() - startedAt),
      },
    }))
  } catch (err) {
    const error = errorMessage(err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.PROMQL.queryFailed,
      payload: { connectionId, requestId, error, unsupported: isUnsupported(error) },
    }))
    reportConnectionError(ws, connectionId, err)
  }
}

export async function lookupPromqlNames(
  client: GlideClient | GlideClusterClient,
  ws: WebSocket,
  { connectionId, requestId, lookup }: PromqlNamesPayload,
) {
  try {
    const reply = await runIndexCommand(client, buildNameLookupArgs(lookup))
    safeSend(ws, JSON.stringify({
      type: VALKEY.PROMQL.namesFulfilled,
      payload: { connectionId, requestId, lookup, names: parseNameLookupReply(reply) },
    }))
  } catch (err) {
    const error = errorMessage(err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.PROMQL.namesFailed,
      payload: { connectionId, requestId, lookup, error, unsupported: isUnsupported(error) },
    }))
    reportConnectionError(ws, connectionId, err)
  }
}

const missingClient = (ws: WebSocket, type: string, payload: object) => {
  safeSend(ws, JSON.stringify({ type, payload: { ...payload, error: "Invalid connection Id", unsupported: false } }))
}

export const promqlQueryRequested = withDeps<Deps, void>(
  async ({ ws, clients, connectionId, action }) => {
    const payload = action.payload as unknown as PromqlQueryPayload
    const connection = clients.get(connectionId)
    if (connection) {
      await runPromqlQuery(connection.client, ws, payload)
    } else {
      console.warn("No client found for connectionId:", connectionId)
      missingClient(ws, VALKEY.PROMQL.queryFailed, { connectionId, requestId: payload.requestId })
    }
  },
)

export const promqlNamesRequested = withDeps<Deps, void>(
  async ({ ws, clients, connectionId, action }) => {
    const payload = action.payload as unknown as PromqlNamesPayload
    const connection = clients.get(connectionId)
    if (connection) {
      await lookupPromqlNames(connection.client, ws, payload)
    } else {
      console.warn("No client found for connectionId:", connectionId)
      missingClient(ws, VALKEY.PROMQL.namesFailed, { connectionId, requestId: payload.requestId, lookup: payload.lookup })
    }
  },
)

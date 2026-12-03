import { type WebSocket } from "ws"
import { TimeoutError, type GlideClient, type GlideClusterClient } from "@valkey/valkey-glide"
import {
  OUTLIERS,
  VALKEY,
  buildOutliersArgs,
  parseOutliersFullReply,
  toOutliersPayload,
  validateOutliersCommand,
  type MrangeWindow,
  type OutliersCommand
} from "valkey-common"
import { type Deps, safeSend, withDeps } from "./utils"
import { classifyError, errorMessage, reportConnectionError } from "./timeseries-errors"

// One query of the ANOMALIES view, which scores every sample of a single key. requestId names the
// run, so the view can drop a reply to a run it has since replaced. The command is built here from
// the query's fields, rather than accepted as raw arguments, so this action only runs TS.OUTLIERS.
type AnomaliesPayload = {
  connectionId: string
  requestId: string
  command: OutliersCommand
  window: MrangeWindow
}

// Why a query that reached the module found nothing to score, when the view can say so plainly.
type FailureReason = "missingKey" | "tooFewSamples"

const CONNECTION_ERROR = "Error running TS.OUTLIERS - Valkey instance could be down"
const TIMEOUT_ERROR = "The detection timed out: shorten the range"
const INVALID_QUERY_ERROR = "Invalid query"

// Matches the module's wording for a key that is not there and a series too short to score.
export const classifyOutliersError = (error: string): FailureReason | null => {
  if (/does not exist/i.test(error)) return "missingKey"
  if (/at least 3/i.test(error)) return "tooFewSamples"
  return null
}

const failure = (
  connectionId: string,
  requestId: string,
  error: string,
  rest: { reason?: FailureReason | null; unsupported?: boolean; missingCommand?: string | null } = {},
) => JSON.stringify({
  type: VALKEY.ANOMALIES.queryFailed,
  payload: { connectionId, requestId, error, reason: null, unsupported: false, missingCommand: null, ...rest },
})

// The payload comes off the websocket, so nothing about it is taken on trust. A field of the wrong
// type makes validation throw, which also counts as invalid.
function isValidQuery(command: OutliersCommand): boolean {
  try {
    const { method, direction, params } = command
    return OUTLIERS.METHODS.includes(method)
      && OUTLIERS.DIRECTIONS.includes(direction)
      && OUTLIERS.ESTIMATORS.includes(params.estimator)
      && (params.rcfCutoff === "threshold" || params.rcfCutoff === "contamination")
      && Object.keys(validateOutliersCommand(command)).length === 0
  } catch {
    return false
  }
}

export async function runOutliersQuery(
  client: GlideClient | GlideClusterClient,
  ws: WebSocket,
  { connectionId, requestId, command, window }: AnomaliesPayload,
) {
  if (!isValidQuery(command)) {
    safeSend(ws, failure(connectionId, requestId, INVALID_QUERY_ERROR))
    return
  }

  const startedAt = performance.now()
  try {
    // TS.OUTLIERS names its key, so the client routes it to the slot owner in a cluster.
    const reply = await client.customCommand(buildOutliersArgs(command, window))
    safeSend(ws, JSON.stringify({
      type: VALKEY.ANOMALIES.queryFulfilled,
      payload: {
        connectionId,
        requestId,
        result: toOutliersPayload(parseOutliersFullReply(reply)),
        elapsedMs: Math.round(performance.now() - startedAt),
      },
    }))
  } catch (err) {
    // A slow detection (a long range of raw samples) is that query's problem, not a lost connection.
    if (err instanceof TimeoutError) {
      safeSend(ws, failure(connectionId, requestId, TIMEOUT_ERROR))
      return
    }
    const error = errorMessage(err)
    safeSend(ws, failure(connectionId, requestId, error, { reason: classifyOutliersError(error), ...await classifyError(client, error) }))
    reportConnectionError(ws, connectionId, err, CONNECTION_ERROR)
  }
}

export const anomaliesQueryRequested = withDeps<Deps, void>(
  async ({ ws, clients, connectionId, action }) => {
    const payload = action.payload as unknown as AnomaliesPayload
    const connection = clients.get(connectionId)
    if (connection) {
      await runOutliersQuery(connection.client, ws, payload)
    } else {
      console.warn("No client found for connectionId:", connectionId)
      safeSend(ws, failure(connectionId, payload.requestId, "Invalid connection Id"))
    }
  },
)

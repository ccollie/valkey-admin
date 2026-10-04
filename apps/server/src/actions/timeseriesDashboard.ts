import { type WebSocket } from "ws"
import {
  ClosingError,
  ConnectionError,
  GlideClusterClient,
  TimeoutError,
  type GlideClient
} from "@valkey/valkey-glide"
import {
  VALKEY,
  TS_CONFIG_ARGS,
  TS_DASHBOARD_INFO_ARGS,
  buildStringPoolStatsArgs,
  clampStringPoolTopK,
  hasTsModuleInfo,
  parseStringPoolStats,
  parseTsConfig,
  parseTsModuleStats,
  toReplyEntries,
  type TsDashboardSnapshot
} from "valkey-common"
import { parseInfo } from "../utils"
import { type Deps, safeSend, withDeps } from "./utils"

type Client = GlideClient | GlideClusterClient

type StatsPayload = { connectionId: string }
type StringPoolPayload = { connectionId: string; topK: number }

const MODULE_MISSING = "The valkey-timeseries module is not loaded on this server"

// The INFO sections and the string pool are local to each node, so a cluster asks every primary.
// Standalone servers answer as a single node named after the connection.
async function perPrimary(client: Client, connectionId: string, args: string[]): Promise<[string, unknown][]> {
  if (!(client instanceof GlideClusterClient)) {
    return [[connectionId, await client.customCommand(args)]]
  }
  // Keyed by node address, as a record or `{ key, value }[]` depending on the decoder.
  return toReplyEntries(await client.customCommand(args, { route: "allPrimaries" }))
}

// CONFIG can be renamed or blocked on managed services; the rest of the dashboard still works.
async function readConfig(client: Client): Promise<Record<string, string>> {
  try {
    const reply = client instanceof GlideClusterClient
      ? await client.customCommand(TS_CONFIG_ARGS, { route: "randomNode" })
      : await client.customCommand(TS_CONFIG_ARGS)
    return parseTsConfig(reply)
  } catch {
    return {}
  }
}

const isUnsupported = (error: string) => error === MODULE_MISSING || /unknown command/i.test(error)

function reportConnectionError(ws: WebSocket, connectionId: string, err: unknown) {
  if (err instanceof ConnectionError || err instanceof TimeoutError || err instanceof ClosingError) {
    console.error(`Valkey connection error for ${connectionId}:`, err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.CONNECTION.connectRejected,
      payload: {
        connectionId,
        errorMessage: "Error querying timeseries statistics - Valkey instance could be down",
        shouldRetry: true,
      },
    }))
  }
}

export async function getTimeSeriesDashboardStats(client: Client, ws: WebSocket, { connectionId }: StatsPayload) {
  try {
    const [infoReplies, config] = await Promise.all([
      perPrimary(client, connectionId, TS_DASHBOARD_INFO_ARGS),
      readConfig(client),
    ])
    const parsed = infoReplies.map(([nodeId, reply]) => [nodeId, parseInfo(String(reply ?? ""))] as const)
    if (!parsed.some(([, fields]) => hasTsModuleInfo(fields))) throw new Error(MODULE_MISSING)

    const snapshot: TsDashboardSnapshot = {
      nodes: parsed.map(([nodeId, fields]) => ({ nodeId, ...parseTsModuleStats(fields) })),
      config,
      takenAt: Date.now(),
    }
    safeSend(ws, JSON.stringify({
      type: VALKEY.TIMESERIES_DASHBOARD.statsFulfilled,
      payload: { connectionId, snapshot },
    }))
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.TIMESERIES_DASHBOARD.statsFailed,
      payload: { connectionId, error, unsupported: isUnsupported(error) },
    }))
    reportConnectionError(ws, connectionId, err)
  }
}

export async function getTimeSeriesStringPool(client: Client, ws: WebSocket, { connectionId, topK }: StringPoolPayload) {
  const k = clampStringPoolTopK(topK)
  try {
    const replies = await perPrimary(client, connectionId, buildStringPoolStatsArgs(k))
    safeSend(ws, JSON.stringify({
      type: VALKEY.TIMESERIES_DASHBOARD.stringPoolFulfilled,
      payload: {
        connectionId,
        topK: k,
        nodes: replies.map(([nodeId, reply]) => ({ nodeId, stats: parseStringPoolStats(reply) })),
      },
    }))
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.TIMESERIES_DASHBOARD.stringPoolFailed,
      payload: { connectionId, topK: k, error, unsupported: isUnsupported(error) },
    }))
    reportConnectionError(ws, connectionId, err)
  }
}

const withClient = <P extends { connectionId: string }>(
  run: (client: Client, ws: WebSocket, payload: P) => Promise<void>,
  failedType: string,
) => withDeps<Deps, void>(async ({ ws, clients, connectionId, action }) => {
  const payload = action.payload as unknown as P
  const connection = clients.get(connectionId)
  if (connection) {
    await run(connection.client, ws, payload)
  } else {
    console.warn("No client found for connectionId:", connectionId)
    safeSend(ws, JSON.stringify({
      type: failedType,
      payload: { ...payload, connectionId, error: "Invalid connection Id", unsupported: false },
    }))
  }
})

export const timeSeriesDashboardStatsRequested = withClient(
  getTimeSeriesDashboardStats,
  VALKEY.TIMESERIES_DASHBOARD.statsFailed,
)

export const timeSeriesStringPoolRequested = withClient(
  getTimeSeriesStringPool,
  VALKEY.TIMESERIES_DASHBOARD.stringPoolFailed,
)

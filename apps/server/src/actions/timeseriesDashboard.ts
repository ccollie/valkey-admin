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
  STRING_POOL_CLUSTER_TARGET,
  TS_CONFIG,
  TS_CONFIG_ARGS,
  TS_DASHBOARD_INFO_ARGS,
  TS_DEBUG_INFLIGHT_ARGS,
  TS_DEBUG_LIST_CONFIGS_ARGS,
  TS_METRICS_INFO_ARGS,
  buildDebugMetricsArgs,
  buildStringPoolStatsArgs,
  clampStringPoolTopK,
  compactionInfoMetrics,
  databaseIndexOf,
  hasTsModuleInfo,
  isUnknownCommandError,
  parseStringPoolStats,
  parseTsConfig,
  parseTsConfigParams,
  parseTsInflight,
  parseTsInfoMetrics,
  parseTsMetrics,
  parseTsModuleStats,
  toReplyEntries,
  type TsDashboardSnapshot,
  type TsDebugSnapshot
} from "valkey-common"
import { parseInfo } from "../utils"
import { type Deps, safeSend, withDeps } from "./utils"

type Client = GlideClient | GlideClusterClient

type StatsPayload = { connectionId: string }
// target: STRING_POOL_CLUSTER_TARGET, a primary's "host:port", or null for the connected node.
type StringPoolPayload = { connectionId: string; topK: number; target?: string | null }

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

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err))

// Run on one node; in a cluster any node will do, since the CLUSTER keyword fans out from there.
const onAnyNode = (client: Client, args: string[]) =>
  client instanceof GlideClusterClient
    ? client.customCommand(args, { route: "randomNode" })
    : client.customCommand(args)

// TS._DEBUG reads for the snapshot. Each fails on its own (debug mode off, no admin ACL, an older
// module), and none of them fails the rest of the dashboard.
async function readDebug(client: Client, config: Record<string, string>): Promise<TsDebugSnapshot> {
  const empty: TsDebugSnapshot = { metrics: null, metricsSource: null, inflight: null, configParams: null, error: null }
  // Skip the round trips when CONFIG says the module would refuse them all.
  if (config[TS_CONFIG.DEBUG_MODE] === "no") {
    return { ...empty, error: "TS._DEBUG is disabled (ts.debug-mode is no)" }
  }
  const cluster = client instanceof GlideClusterClient
  const errors: string[] = []
  const attempt = async <T>(read: () => Promise<T>): Promise<T | null> => {
    try {
      return await read()
    } catch (err) {
      errors.push(errorMessage(err))
      return null
    }
  }
  const [metrics, inflight, configParams] = await Promise.all([
    attempt(async () => parseTsMetrics(await onAnyNode(client, buildDebugMetricsArgs(cluster)))),
    // Any node can coordinate a fan-out, replicas included.
    cluster
      ? attempt(async () => toReplyEntries(await client.customCommand(TS_DEBUG_INFLIGHT_ARGS, { route: "allNodes" }))
        .flatMap(([nodeId, reply]) => parseTsInflight(nodeId, reply))
        .sort((a, b) => b.ageMs - a.ageMs))
      : Promise.resolve(null),
    attempt(async () => parseTsConfigParams(await onAnyNode(client, TS_DEBUG_LIST_CONFIGS_ARGS))),
  ])
  return { metrics, metricsSource: metrics && "debug", inflight, configParams, error: errors[0] ?? null }
}

// Without TS._DEBUG METRICS, the INFO sections that mirror most of it, which need neither debug
// mode nor the admin ACL category. `error` still says why METRICS was refused.
async function withInfoMetrics(client: Client, connectionId: string, debug: TsDebugSnapshot): Promise<TsDebugSnapshot> {
  if (debug.metrics) return debug
  try {
    const replies = await perPrimary(client, connectionId, TS_METRICS_INFO_ARGS)
    const metrics = parseTsInfoMetrics(
      replies.map(([nodeId, reply]) => [nodeId, String(reply ?? "")]),
      client instanceof GlideClusterClient,
    )
    return metrics.length > 0 ? { ...debug, metrics, metricsSource: "info" } : debug
  } catch {
    return debug
  }
}

const TS_COMPACTION_INFO_ARGS = ["INFO", "ts_compaction"]

// TS._DEBUG METRICS has no compaction section yet, so its counters come from INFO ts_compaction.
// A METRICS reply that gains the section keeps its own. On a standalone server that is the INFO
// the snapshot already read. In a cluster, METRICS CLUSTER sums every node, replicas included, and
// replicas apply compaction rules as they replay writes, so the counters are read from every node
// too; the primaries' INFO stands in only if that read fails.
async function withCompactionMetrics(
  client: Client,
  debug: TsDebugSnapshot,
  primariesInfo: [string, string][],
): Promise<TsDebugSnapshot> {
  if (debug.metricsSource !== "debug" || !debug.metrics) return debug
  if (debug.metrics.some((metric) => metric.section === "compaction")) return debug
  const cluster = client instanceof GlideClusterClient
  let replies = primariesInfo
  if (cluster) {
    try {
      replies = toReplyEntries(await client.customCommand(TS_COMPACTION_INFO_ARGS, { route: "allNodes" }))
        .map(([nodeId, reply]) => [nodeId, String(reply ?? "")])
    } catch {
      // Keep the primaries' counters.
    }
  }
  return { ...debug, metrics: [...debug.metrics, ...compactionInfoMetrics(replies, cluster)] }
}

const isUnsupported = (error: string) => error === MODULE_MISSING || isUnknownCommandError(error)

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
    const cluster = client instanceof GlideClusterClient
    const infoText = infoReplies.map(([nodeId, reply]) => [nodeId, String(reply ?? "")] as [string, string])
    const parsed = infoText.map(([nodeId, text]) => [nodeId, parseInfo(text)] as const)
    if (!parsed.some(([, fields]) => hasTsModuleInfo(fields))) throw new Error(MODULE_MISSING)
    const debug = await withCompactionMetrics(
      client,
      await withInfoMetrics(client, connectionId, await readDebug(client, config)),
      infoText,
    )

    const snapshot: TsDashboardSnapshot = {
      cluster,
      // The client already selected it; the INFO sections cover every database regardless.
      db: databaseIndexOf(connectionId),
      nodes: parsed.map(([nodeId, fields]) => ({ nodeId, ...parseTsModuleStats(fields) })),
      config,
      debug,
      takenAt: Date.now(),
    }
    safeSend(ws, JSON.stringify({
      type: VALKEY.TIMESERIES_DASHBOARD.statsFulfilled,
      payload: { connectionId, snapshot },
    }))
  } catch (err) {
    const error = errorMessage(err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.TIMESERIES_DASHBOARD.statsFailed,
      payload: { connectionId, error, unsupported: isUnsupported(error) },
    }))
    reportConnectionError(ws, connectionId, err)
  }
}

// "host:port", where an IPv6 host keeps its own colons.
function parseAddress(address: string): { host: string; port: number } | null {
  const at = address.lastIndexOf(":")
  const port = Number(address.slice(at + 1))
  return at > 0 && Number.isInteger(port) && port > 0 ? { host: address.slice(0, at), port } : null
}

// One walk of the pool per request: the whole cluster summed by the module, or a single node.
async function readStringPool(client: Client, connectionId: string, k: number, target: string | null) {
  if (!(client instanceof GlideClusterClient)) {
    return { nodeId: connectionId, reply: await client.customCommand(buildStringPoolStatsArgs(k)) }
  }
  if (target == null || target === STRING_POOL_CLUSTER_TARGET) {
    return {
      nodeId: STRING_POOL_CLUSTER_TARGET,
      reply: await client.customCommand(buildStringPoolStatsArgs(k, true), { route: "randomNode" }),
    }
  }
  const address = parseAddress(target)
  if (!address) throw new Error(`Invalid node address: ${target}`)
  return {
    nodeId: target,
    reply: await client.customCommand(buildStringPoolStatsArgs(k), { route: { type: "routeByAddress", ...address } }),
  }
}

export async function getTimeSeriesStringPool(
  client: Client,
  ws: WebSocket,
  { connectionId, topK, target = null }: StringPoolPayload,
) {
  const k = clampStringPoolTopK(topK)
  try {
    const { nodeId, reply } = await readStringPool(client, connectionId, k, target)
    safeSend(ws, JSON.stringify({
      type: VALKEY.TIMESERIES_DASHBOARD.stringPoolFulfilled,
      payload: { connectionId, topK: k, target, nodes: [{ nodeId, stats: parseStringPoolStats(reply) }] },
    }))
  } catch (err) {
    const error = errorMessage(err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.TIMESERIES_DASHBOARD.stringPoolFailed,
      payload: { connectionId, topK: k, target, error, unsupported: isUnsupported(error) },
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

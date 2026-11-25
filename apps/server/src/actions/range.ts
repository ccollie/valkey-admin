import { type WebSocket } from "ws"
import { GlideClusterClient, TimeoutError, type GlideClient, type RouteOption } from "@valkey/valkey-glide"
import {
  RANGE,
  TIMESERIES,
  VALKEY,
  buildRangeArgs,
  buildSeriesPickerArgs,
  parseRangeReply,
  parseSeriesPickerReply,
  toScanPattern,
  type MrangeWindow,
  type RangeCommand
} from "valkey-common"
import { type Deps, runIndexCommand, safeSend, withDeps } from "./utils"
import { classifyError, errorMessage, reportConnectionError } from "./timeseries-errors"
import { buildScanCommandArgs } from "../valkey-client-commands"

// One query of the RANGE view, which charts a single key. queryId names the row and requestId the
// run, so the view can drop a reply to a run it has since replaced. The command is built here
// from the query's fields, rather than accepted as raw arguments, so this action only runs TS.RANGE.
type RangePayload = {
  connectionId: string
  queryId: string
  requestId: string
  command: RangeCommand
  window: MrangeWindow
}

type RangeKeysPayload = {
  connectionId: string
  requestId: string
  prefix: string
}

type RangeSeriesPayload = {
  connectionId: string
  requestId: string
  selector: string
}

const CONNECTION_ERROR = "Error running TS.RANGE - Valkey instance could be down"
const TIMEOUT_ERROR = "The query timed out: shorten the range or aggregate"
const SERIES_CONNECTION_ERROR = "Error running TS.MGET - Valkey instance could be down"
const SERIES_TIMEOUT_ERROR = "The search timed out: narrow the selector"
const SCAN_COUNT = 1000

export async function runRangeQuery(
  client: GlideClient | GlideClusterClient,
  ws: WebSocket,
  { connectionId, queryId, requestId, command, window }: RangePayload,
) {
  const startedAt = performance.now()
  try {
    // TS.RANGE names its key, so the client routes it to the slot owner in a cluster.
    const samples = parseRangeReply(await client.customCommand(buildRangeArgs(command, window)))
    safeSend(ws, JSON.stringify({
      type: VALKEY.RANGE.queryFulfilled,
      payload: {
        connectionId,
        queryId,
        requestId,
        // COUNT asked for one more than the cap, so a reply that reaches it was cut short.
        samples: samples.slice(0, RANGE.MAX_SAMPLES_PER_QUERY),
        truncated: samples.length > RANGE.MAX_SAMPLES_PER_QUERY,
        elapsedMs: Math.round(performance.now() - startedAt),
      },
    }))
  } catch (err) {
    // A slow query (a long range of raw samples) is that query's problem, not a lost connection.
    if (err instanceof TimeoutError) {
      safeSend(ws, JSON.stringify({
        type: VALKEY.RANGE.queryFailed,
        payload: { connectionId, queryId, requestId, error: TIMEOUT_ERROR, unsupported: false, missingCommand: null },
      }))
      return
    }
    const error = errorMessage(err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.RANGE.queryFailed,
      payload: { connectionId, queryId, requestId, error, ...await classifyError(client, error) },
    }))
    reportConnectionError(ws, connectionId, err, CONNECTION_ERROR)
  }
}

type ClusterScanReply = { key: string; value: [string, string[]] }[]

// Time-series keys matching the typed text, for the key field's suggestions. Matching follows
// the Key Browser (a substring, or the user's own glob). The scan stops at KEY_SUGGESTIONS keys
// or after examining KEY_SCAN_LIMIT keys, counted across every primary, so a large keyspace
// costs a bounded number of round trips.
async function scanTimeSeriesKeys(client: GlideClient | GlideClusterClient, prefix: string): Promise<string[]> {
  const keys = new Set<string>()
  let examined = 0
  const scan = (cursor: string) => buildScanCommandArgs({
    cursor, pattern: toScanPattern(prefix), count: SCAN_COUNT, type: TIMESERIES.TYPE,
  })
  const add = (found: string[]) => found.forEach((k) => { if (keys.size < RANGE.KEY_SUGGESTIONS) keys.add(String(k)) })
  const more = () => keys.size < RANGE.KEY_SUGGESTIONS && examined < RANGE.KEY_SCAN_LIMIT

  if (client instanceof GlideClusterClient) {
    const first = await client.customCommand(scan("0"), { route: "allPrimaries" }) as ClusterScanReply
    examined += SCAN_COUNT * first.length
    const nodes = first.map(({ key, value: [cursor, found] }) => {
      add(found)
      const [host, port] = key.split(/:(?=[^:]+$)/)
      const route: RouteOption = { route: { type: "routeByAddress", host, port: Number(port) } }
      return { cursor, route }
    })
    // One page from each unfinished node in turn, so the shared limit holds exactly and a large
    // first node cannot use it up before the others are searched.
    let pending = nodes.filter((n) => n.cursor !== "0")
    while (pending.length > 0 && more()) {
      for (const node of pending) {
        if (!more()) break
        const [cursor, found] = await client.customCommand(scan(node.cursor), node.route) as [string, string[]]
        examined += SCAN_COUNT
        node.cursor = String(cursor)
        add(found)
      }
      pending = pending.filter((n) => n.cursor !== "0")
    }
  } else {
    let cursor = "0"
    do {
      const [next, found] = await client.customCommand(scan(cursor)) as [string, string[]]
      examined += SCAN_COUNT
      cursor = String(next)
      add(found)
    } while (cursor !== "0" && more())
  }

  return [...keys].sort()
}

export async function findRangeKeys(
  client: GlideClient | GlideClusterClient,
  ws: WebSocket,
  { connectionId, requestId, prefix }: RangeKeysPayload,
) {
  try {
    const keys = await scanTimeSeriesKeys(client, prefix)
    safeSend(ws, JSON.stringify({ type: VALKEY.RANGE.keysFulfilled, payload: { connectionId, requestId, keys } }))
  } catch (err) {
    safeSend(ws, JSON.stringify({ type: VALKEY.RANGE.keysFailed, payload: { connectionId, requestId, error: errorMessage(err) } }))
  }
}

// The key picker: the series a selector matches, with their labels. TS.MGET has no limit, so the
// reply is capped here, with the number of matches, before it goes over the websocket.
export async function findRangeSeries(
  client: GlideClient | GlideClusterClient,
  ws: WebSocket,
  { connectionId, requestId, selector }: RangeSeriesPayload,
) {
  const fail = (error: string, unsupported = false) => safeSend(ws, JSON.stringify({
    type: VALKEY.RANGE.seriesFailed,
    payload: { connectionId, requestId, error, unsupported },
  }))
  try {
    // An index read: in a cluster, the node it lands on asks every shard.
    const rows = parseSeriesPickerReply(await runIndexCommand(client, buildSeriesPickerArgs(selector)))
    safeSend(ws, JSON.stringify({
      type: VALKEY.RANGE.seriesFulfilled,
      payload: { connectionId, requestId, rows: rows.slice(0, RANGE.SERIES_PICKER_LIMIT), total: rows.length },
    }))
  } catch (err) {
    if (err instanceof TimeoutError) {
      fail(SERIES_TIMEOUT_ERROR)
      return
    }
    const error = errorMessage(err)
    fail(error, (await classifyError(client, error)).unsupported)
    reportConnectionError(ws, connectionId, err, SERIES_CONNECTION_ERROR)
  }
}

export const rangeQueryRequested = withDeps<Deps, void>(
  async ({ ws, clients, connectionId, action }) => {
    const payload = action.payload as unknown as RangePayload
    const connection = clients.get(connectionId)
    if (connection) {
      await runRangeQuery(connection.client, ws, payload)
    } else {
      console.warn("No client found for connectionId:", connectionId)
      safeSend(ws, JSON.stringify({
        type: VALKEY.RANGE.queryFailed,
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

export const rangeKeysRequested = withDeps<Deps, void>(
  async ({ ws, clients, connectionId, action }) => {
    const payload = action.payload as unknown as RangeKeysPayload
    const connection = clients.get(connectionId)
    if (connection) {
      await findRangeKeys(connection.client, ws, payload)
    } else {
      safeSend(ws, JSON.stringify({
        type: VALKEY.RANGE.keysFailed,
        payload: { connectionId, requestId: payload.requestId, error: "Invalid connection Id" },
      }))
    }
  },
)

export const rangeSeriesRequested = withDeps<Deps, void>(
  async ({ ws, clients, connectionId, action }) => {
    const payload = action.payload as unknown as RangeSeriesPayload
    const connection = clients.get(connectionId)
    if (connection) {
      await findRangeSeries(connection.client, ws, payload)
    } else {
      safeSend(ws, JSON.stringify({
        type: VALKEY.RANGE.seriesFailed,
        payload: { connectionId, requestId: payload.requestId, error: "Invalid connection Id", unsupported: false },
      }))
    }
  },
)

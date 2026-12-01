import { type WebSocket } from "ws"
import {
  ClosingError,
  ConnectionError,
  TimeoutError,
  type GlideClient,
  type GlideClusterClient
} from "@valkey/valkey-glide"
import { VALKEY, TS_MODULE_PROBE_ARGS, hasTsModuleInfo } from "valkey-common"
import { parseInfo } from "../utils"
import { runIndexCommand, safeSend } from "./utils"

// Error handling shared by the valkey-timeseries query actions (series names, MRANGE, RANGE).

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err))

// "ERR unknown command 'TS.LABELNAMES', with args beginning with: 'LIMIT'" → "TS.LABELNAMES"
export const unknownCommand = (error: string): string | null => {
  if (!/unknown command/i.test(error)) return null
  return /unknown command '([^']+)'/i.exec(error)?.[1].toUpperCase() ?? ""
}

// INFO ts_string_interning is filled in by any build of the module.
async function hasTimeseriesModule(client: GlideClient | GlideClusterClient): Promise<boolean> {
  try {
    const reply = await runIndexCommand(client, TS_MODULE_PROBE_ARGS)
    return hasTsModuleInfo(parseInfo(String(reply ?? "")))
  } catch {
    return false
  }
}

// Servers without valkey-timeseries are expected; the UI explains instead of erroring. So are
// builds of the module without a command: they answer "unknown command" too, and
// missingCommand names the command so the UI does not claim the module is absent.
export async function classifyError(client: GlideClient | GlideClusterClient, error: string) {
  const command = unknownCommand(error)
  if (command == null) return { unsupported: false, missingCommand: null }
  const moduleLoaded = await hasTimeseriesModule(client)
  return { unsupported: true, missingCommand: moduleLoaded ? command || null : null }
}

export function reportConnectionError(ws: WebSocket, connectionId: string, err: unknown, errorMessage: string) {
  if (err instanceof ConnectionError || err instanceof TimeoutError || err instanceof ClosingError) {
    console.error(`Valkey connection error for ${connectionId}:`, err)
    safeSend(ws, JSON.stringify({
      type: VALKEY.CONNECTION.connectRejected,
      payload: { connectionId, errorMessage, shouldRetry: true },
    }))
  }
}

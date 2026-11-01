import { GlideClient, GlideClusterClient } from "@valkey/valkey-glide"

// Probe TS.CREATE directly, as check-json-module does for JSON, so services without
// MODULE commands are still detected.
export async function checkTimeseriesModuleAvailability(
  client: GlideClient | GlideClusterClient,
  connectionId: string,
): Promise<boolean> {
  let available: boolean
  try {
    const reply = await client.customCommand(["COMMAND", "INFO", "TS.CREATE"])
    available = Array.isArray(reply) && reply[0] != null
  } catch {
    // Fallback for servers that restrict COMMAND: TS.INFO on a missing key fails either way,
    // but only the module answers with a TSDB error.
    try {
      await client.customCommand(["TS.INFO", "nonexistent_key"])
      available = true
    } catch (err) {
      available = /TSDB/.test(err instanceof Error ? err.message : String(err))
    }
  }

  console.log(`TimeSeries module ${available ? "available" : "not available"} for ${connectionId}`)
  return available
}

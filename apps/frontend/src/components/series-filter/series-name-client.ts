import type { SeriesNameLookup } from "@common/src/timeseries-names"
import type { FilterNameSource } from "@/lib/ts-filter"

// Feeds the series filter editor's completion from the connected server, over the WebSocket.
// Lookups are cached for the editor's life.
export class SeriesNameClient implements FilterNameSource {
  private readonly cache = new Map<string, Promise<string[]>>()
  private readonly lookup: (lookup: SeriesNameLookup) => Promise<string[]>

  constructor(lookup: (lookup: SeriesNameLookup) => Promise<string[]>) {
    this.lookup = lookup
  }

  private cached(lookup: SeriesNameLookup): Promise<string[]> {
    const key = JSON.stringify(lookup)
    let names = this.cache.get(key)
    if (!names) {
      // A failed lookup offers nothing now and is retried next time.
      names = this.lookup(lookup).catch(() => {
        this.cache.delete(key)
        return []
      })
      this.cache.set(key, names)
    }
    return names
  }

  metricNames(): Promise<string[]> {
    return this.cached({ kind: "metricNames" })
  }

  labelNames(metricName?: string): Promise<string[]> {
    return this.cached({ kind: "labelNames", metric: metricName || undefined })
  }

  labelValues(labelName: string, metricName?: string): Promise<string[]> {
    return this.cached({ kind: "labelValues", label: labelName, metric: metricName || undefined })
  }
}

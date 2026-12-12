import type { PromqlNameLookup, PromqlNamePage } from "@common/src/timeseries-promql"
import type { FilterNameSource } from "@/lib/ts-filter"

const NONE: PromqlNamePage = { names: [], hasMore: false }

// Feeds the series filter editor's completion from the connected server, over the WebSocket.
// Lookups are cached for the editor's life.
//
// Each list is first asked for whole. When the server has more names than it sends, the typed text
// is sent as a search, so names past the first page can still be offered; otherwise the editor
// narrows the whole list itself.
export class SeriesNameClient implements FilterNameSource {
  private readonly cache = new Map<string, Promise<PromqlNamePage | null>>()
  private readonly lookup: (lookup: PromqlNameLookup) => Promise<PromqlNamePage>

  constructor(lookup: (lookup: PromqlNameLookup) => Promise<PromqlNamePage>) {
    this.lookup = lookup
  }

  // A failed lookup gives null now and is retried next time.
  private cached(lookup: PromqlNameLookup): Promise<PromqlNamePage | null> {
    const key = JSON.stringify(lookup)
    let page = this.cache.get(key)
    if (!page) {
      page = this.lookup(lookup).catch(() => {
        this.cache.delete(key)
        return null
      })
      this.cache.set(key, page)
    }
    return page
  }

  private async names(lookup: PromqlNameLookup, search?: string): Promise<PromqlNamePage> {
    const all = await this.cached(lookup)
    if (!all) return NONE
    if (!all.hasMore || !search) return all
    // A failed search (a module without SEARCH, say) falls back to the first page.
    return (await this.cached({ ...lookup, search })) ?? all
  }

  metricNames(search?: string): Promise<PromqlNamePage> {
    return this.names({ kind: "metricNames" }, search)
  }

  labelNames(metricName?: string, search?: string): Promise<PromqlNamePage> {
    return this.names({ kind: "labelNames", metric: metricName || undefined }, search)
  }

  labelValues(labelName: string, metricName?: string, search?: string): Promise<PromqlNamePage> {
    return this.names({ kind: "labelValues", label: labelName, metric: metricName || undefined }, search)
  }
}

import { describe, expect, it, vi } from "vitest"
import { waitFor } from "@testing-library/react"
import { EditorState } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { forceLinting, forEachDiagnostic } from "@codemirror/lint"
import { LRLanguage } from "@codemirror/language"
import { parser } from "@prometheus-io/lezer-promql"
import { unsupportedSyntaxLinter, ValkeyPrometheusClient } from "./promql-codemirror"
import type { PromqlNameLookup } from "@common/src/timeseries-promql"

// The editor's grammar, as a language of its own: codemirror-promql's CommonJS build would load a
// second @codemirror/state under Vitest.
const promql = LRLanguage.define({ parser })

async function diagnostics(doc: string): Promise<string[]> {
  const view = new EditorView({ state: EditorState.create({ doc, extensions: [promql, unsupportedSyntaxLinter] }) })
  const found: string[] = []
  forceLinting(view)
  await waitFor(() => {
    found.length = 0
    forEachDiagnostic(view.state, (d, from, to) => found.push(`${doc.slice(from, to)}: ${d.message}`))
    expect(found).not.toHaveLength(0)
  }, { timeout: 200 }).catch(() => undefined) // none found
  view.destroy()
  return found
}

describe("unsupportedSyntaxLinter", () => {
  it("marks what the grammar takes and valkey-timeseries does not", async () => {
    expect(await diagnostics("sum by (a:b) (rate(foo[5m+1m]))")).toEqual([
      "a:b: label name with \":\" must be quoted: \"a:b\"",
      "5m+1m: duration expressions are not supported; use a single duration such as 5m",
    ])
  })

  it("leaves a supported expression alone", async () => {
    expect(await diagnostics("sum by (\"a:b\") (rate(foo[5m] offset -1h))")).toEqual([])
  })
})

describe("ValkeyPrometheusClient", () => {
  const many = Array.from({ length: 1000 }, (_, i) => `m${i}`)

  it("offers the page's metric names when they are all there", async () => {
    const lookup = vi.fn()
    const client = new ValkeyPrometheusClient(lookup, () => ["cpu", "up"])
    expect(await client.metricNames("c")).toEqual(["cpu", "up"])
    expect(lookup).not.toHaveBeenCalled()
  })

  it("searches for the typed metric name when the server had more than it sent", async () => {
    const lookup = vi.fn(async (l: PromqlNameLookup) => (l.search ? { names: ["zz_cpu"], hasMore: false } : { names: many, hasMore: true }))
    const client = new ValkeyPrometheusClient(lookup, () => many)
    expect(await client.metricNames()).toBe(many)
    expect(await client.metricNames("zz")).toEqual(["zz_cpu"])
    expect(lookup).toHaveBeenLastCalledWith({ kind: "metricNames", search: "zz" })
  })

  it("answers label lookups with the names alone", async () => {
    const client = new ValkeyPrometheusClient(async () => ({ names: ["job"], hasMore: true }), () => [])
    expect(await client.labelNames("up")).toEqual(["job"])
    expect(await client.labelValues("job")).toEqual(["job"])
  })
})

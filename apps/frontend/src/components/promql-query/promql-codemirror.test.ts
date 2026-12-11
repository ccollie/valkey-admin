import { describe, expect, it } from "vitest"
import { waitFor } from "@testing-library/react"
import { EditorState } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { forceLinting, forEachDiagnostic } from "@codemirror/lint"
import { LRLanguage } from "@codemirror/language"
import { parser } from "@prometheus-io/lezer-promql"
import { unsupportedSyntaxLinter } from "./promql-codemirror"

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

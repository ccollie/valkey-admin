import { Text } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import { filterParserFor } from "@/lib/ts-filter/language"
import { errorsOf, selectorsOf } from "@/lib/ts-filter/syntax"

// The part of the editor's text the metrics explorer reads and, on accept, replaces.
export interface ExplorerTarget {
  from: number
  to: number
  text: string
}

// The whole text in the single-line box. In the multi-line box, the selector under the cursor
// widened to whole lines, else the cursor's line. A selector the parser had to repair is passed
// over: recovery lets a broken `foo{` run into the lines after it, which are not the user's to lose.
export function explorerTarget(doc: string, cursor: number, multiline: boolean): ExplorerTarget {
  if (!multiline) return { from: 0, to: doc.length, text: doc }
  const lines = Text.of(doc.split("\n"))
  const selector = selectorsOf(filterParserFor(true).parse(doc)).find(
    (node) => node.from <= cursor && cursor <= node.to && errorsOf(node.toTree()).length === 0,
  )
  const from = lines.lineAt(selector ? selector.from : cursor).from
  const to = lines.lineAt(selector ? selector.to : cursor).to
  return { from, to, text: doc.slice(from, to) }
}

// One transaction, so a single undo restores the text the explorer replaced.
export function applyExplorerResult(view: EditorView, target: ExplorerTarget, text: string): void {
  view.dispatch({
    changes: { from: target.from, to: target.to, insert: text },
    selection: { anchor: target.from + text.length },
    userEvent: "input.explorer",
    scrollIntoView: true,
  })
  view.focus()
}

import { parser } from "@prometheus-io/lezer-promql"
import type { SyntaxNode } from "@lezer/common"
import type { ExplorerTarget } from "../series-filter/explorer-target"

function hasError(node: SyntaxNode): boolean {
  let found = false
  node.toTree().iterate({
    enter: (n) => {
      if (n.type.isError) found = true
    },
  })
  return found
}

// The part of a PromQL expression the metrics explorer reads and, on accept, replaces: the vector
// selector under the cursor, else the selection (empty at a bare cursor, so the selector is inserted
// there). A selector the parser had to repair is passed over, as recovery may have run it into
// the text after it.
export function promqlExplorerTarget(doc: string, from: number, to: number = from): ExplorerTarget {
  if (from === to) {
    let selector: SyntaxNode | null = null
    parser.parse(doc).iterate({
      enter: (node) => {
        if (selector || node.from > from || node.to < from) return false
        if (node.name !== "VectorSelector") return undefined
        if (!hasError(node.node)) selector = node.node
        return false
      },
    })
    if (selector) {
      const { from: start, to: end } = selector as SyntaxNode
      return { from: start, to: end, text: doc.slice(start, end) }
    }
  }
  return { from, to, text: doc.slice(from, to) }
}

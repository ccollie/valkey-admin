import type { SyntaxNode, Tree } from "@lezer/common"

// Syntax that lezer-promql accepts but valkey-timeseries' TS.QUERY rejects. Prometheus allows
// both, so neither the grammar nor codemirror-promql's linter flags them:
// - an unquoted colon in a grouping label, as in sum by (a:b): the server wants "a:b";
// - duration arithmetic, such as foo[5m+1m], step() or min_of(...): the server takes a
//   single duration.

export interface UnsupportedSyntax {
  from: number
  to: number
  message: string
}

export interface SignedDuration {
  sign: 1 | -1
  literal: SyntaxNode
}

const DURATION_WRAPPERS = new Set(["DurationExpr", "OffsetDurationExpr"])

// The grammar wraps every duration in a DurationExpr (an OffsetDurationExpr after offset). The
// shapes the server takes are a literal, or a sign before a wrapped literal. Null for any other.
export function durationLiteral(node: SyntaxNode, src: string): SignedDuration | null {
  const first = node.firstChild
  if (!first) return null
  if (first.name === "NumberDurationLiteralInDurationContext") return first.nextSibling ? null : { sign: 1, literal: first }

  const inner = first.nextSibling
  if (first.name !== "UnaryOp" || !inner || inner.nextSibling || inner.name !== node.name) return null
  const literal = inner.firstChild
  if (literal?.name !== "NumberDurationLiteralInDurationContext" || literal.nextSibling) return null
  return { sign: src.slice(first.from, first.to) === "-" ? -1 : 1, literal }
}

export function unsupportedSyntax(tree: Tree, src: string): UnsupportedSyntax[] {
  const found: UnsupportedSyntax[] = []
  tree.iterate({
    enter: (n) => {
      if (n.name === "LabelName" && n.node.parent?.name === "GroupingLabels") {
        const name = src.slice(n.from, n.to)
        if (name.includes(":")) found.push({ from: n.from, to: n.to, message: `label name with ":" must be quoted: "${name}"` })
        return
      }
      if (DURATION_WRAPPERS.has(n.name)) {
        if (!durationLiteral(n.node, src)) {
          found.push({ from: n.from, to: n.to, message: "duration expressions are not supported; use a single duration such as 5m" })
        }
        return false
      }
    },
  })
  return found
}

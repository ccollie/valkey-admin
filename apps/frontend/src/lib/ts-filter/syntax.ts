import { unquote } from "./strings"
import type { SyntaxNode, Tree } from "@lezer/common"

// Reads the parts of a filter's syntax tree that completion and linting need.

export type MatchOpName = "Eq" | "Neq" | "EqRegex" | "NeqRegex"

export const MATCH_OPS: ReadonlySet<string> = new Set<MatchOpName>(["Eq", "Neq", "EqRegex", "NeqRegex"])

export interface MatcherValue {
  // "string" is quoted, "bare" an identifier or number, "none" left off (basic syntax only).
  kind: "string" | "bare" | "list" | "none"
  values: string[]
}

export interface Matcher {
  node: SyntaxNode // LabelMatcher or BasicMatcher
  label: string
  // null for the metric name shorthand inside braces: {"my.metric"}.
  op: MatchOpName | null
  value: MatcherValue
}

export const textOf = (doc: string, node: SyntaxNode): string => doc.slice(node.from, node.to)

// The name a LabelName or MetricName node spells, unquoted.
export function nameOf(doc: string, node: SyntaxNode | null): string {
  const inner = node?.firstChild
  if (!inner) return ""
  return inner.name === "String" ? unquote(textOf(doc, inner)) : textOf(doc, inner)
}

const literalValue = (doc: string, node: SyntaxNode): string =>
  node.name === "String" ? unquote(textOf(doc, node)) : textOf(doc, node)

export function readMatcher(doc: string, node: SyntaxNode): Matcher {
  const op = node.getChild("MatchOp")?.firstChild?.name ?? null
  const inner = node.getChild("MatchValue")?.firstChild
  let value: MatcherValue = { kind: "none", values: [] }
  if (inner?.name === "ValueList") {
    const values: string[] = []
    for (let child = inner.firstChild; child; child = child.nextSibling) {
      if (["String", "Identifier", "Number"].includes(child.name)) values.push(literalValue(doc, child))
    }
    value = { kind: "list", values }
  } else if (inner) {
    value = { kind: inner.name === "String" ? "string" : "bare", values: [literalValue(doc, inner)] }
  }
  return { node, label: nameOf(doc, node.getChild("LabelName")), op: op as MatchOpName | null, value }
}

export const selectorsOf = (tree: Tree): SyntaxNode[] => tree.topNode.getChildren("Selector")

// Error nodes, in document order.
export function errorsOf(tree: Tree): SyntaxNode[] {
  const errors: SyntaxNode[] = []
  tree.iterate({
    enter: (node) => {
      if (node.type.isError) errors.push(node.node)
    },
  })
  return errors
}

// The metric a set of braces is about: the name before them, or a metric name matcher inside.
export function metricOf(doc: string, labelMatchers: SyntaxNode): string | undefined {
  const name = labelMatchers.parent?.getChild("MetricName")
  if (name) return nameOf(doc, name)
  for (const group of labelMatchers.getChildren("MatcherGroup")) {
    for (const node of group.getChildren("LabelMatcher")) {
      const m = readMatcher(doc, node)
      if (m.op === null) return m.label
      if (m.label === "__name__" && m.op === "Eq" && m.value.kind === "string") return m.value.values[0]
    }
  }
  return undefined
}

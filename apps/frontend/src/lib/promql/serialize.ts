import {
  escapePromqlString,
  formatPrometheusDuration,
  maybeQuoteLabelName,
  metricContainsExtendedCharset
} from "@common/src/timeseries-promql"
import { matchType, type ASTNode, nodeType, vectorMatchCardinality, type MatrixSelector, type StartOrEnd, type VectorSelector } from "./ast"
import { aggregatorsWithParam, maybeParenthesizeBinopChild } from "./utils"

// AST → PromQL text, ported from the Prometheus UI.

const labelNameList = (labels: string[]): string => labels.map(maybeQuoteLabelName).join(", ")

const formatDuration = (ms: number): string => (ms < 0 ? `-${formatPrometheusDuration(-ms)}` : formatPrometheusDuration(ms))

const serializeAtAndOffset = (timestamp: number | null, startOrEnd: StartOrEnd, offset: number): string => {
  const at = timestamp !== null ? ` @ ${(timestamp / 1000).toFixed(3)}` : startOrEnd !== null ? ` @ ${startOrEnd}()` : ""
  return `${at}${offset === 0 ? "" : ` offset ${formatDuration(offset)}`}`
}

const serializeSelector = (node: VectorSelector | MatrixSelector): string => {
  const isName = (m: { name: string; type: matchType }) => m.name === "__name__" && m.type === matchType.equal
  const matchers = node.matchers
    .filter((m) => !isName(m))
    .map((m) => `${maybeQuoteLabelName(m.name)}${m.type}"${escapePromqlString(m.value)}"`)

  // A metric name outside the classic charset moves, quoted, to the front of the braces.
  const metricName = node.name || node.matchers.find(isName)?.value || ""
  const extendedName = metricContainsExtendedCharset(metricName)
  if (extendedName) matchers.unshift(`"${escapePromqlString(metricName)}"`)

  const range = node.type === nodeType.matrixSelector ? `[${formatPrometheusDuration(node.range)}]` : ""
  const modifier = node.anchored ? " anchored" : node.smoothed ? " smoothed" : ""
  return `${extendedName ? "" : metricName}${matchers.length > 0 ? `{${matchers.join(",")}}` : ""}${range}${modifier}${
    serializeAtAndOffset(node.timestamp, node.startOrEnd, node.offset)
  }`
}

const serializeBinaryModifiers = (node: Extract<ASTNode, { type: "binaryExpr" }>): string => {
  const vm = node.matching
  let out = node.bool ? " bool" : ""
  if (vm === null) return out
  const grouped = vm.card === vectorMatchCardinality.manyToOne || vm.card === vectorMatchCardinality.oneToMany
  if (vm.labels.length > 0 || vm.on || grouped) out += ` ${vm.on ? "on" : "ignoring"}(${labelNameList(vm.labels)})`
  if (grouped) {
    out += ` group_${vm.card === vectorMatchCardinality.manyToOne ? "left" : "right"}(${labelNameList(vm.include)})`
  }
  const { lhs, rhs } = vm.fillValues
  if (lhs !== null && lhs === rhs) out += ` fill(${lhs})`
  else {
    if (lhs !== null) out += ` fill_left(${lhs})`
    if (rhs !== null) out += ` fill_right(${rhs})`
  }
  return out
}

/**
 * Serializes an AST node.
 *
 * With `pretty`, nodes are laid out over several indented lines. Given a `maxWidth`, only nodes
 * whose one-line form would overflow it are broken up, as Prometheus' own formatter does;
 * without one, every node with children is.
 */
const serializeNode = (node: ASTNode, indent = 0, pretty = false, initialIndent = true, maxWidth?: number): string => {
  if (pretty && maxWidth !== undefined) {
    const compact = serializeNode(node)
    if (indent + compact.length <= maxWidth) return `${initialIndent ? " ".repeat(indent) : ""}${compact}`
  }

  const child = (n: ASTNode, childIndent: number, childInitialIndent = true) =>
    serializeNode(n, childIndent, pretty, childInitialIndent, maxWidth)
  const childListSeparator = pretty ? "\n" : ""
  const childSeparator = pretty ? "\n" : " "
  const childIndent = indent + 2
  const ind = pretty ? " ".repeat(indent) : ""
  // Unary operators continue the line.
  const initialInd = initialIndent ? ind : ""

  switch (node.type) {
    case nodeType.aggregation: {
      const grouping = node.without
        ? ` without(${labelNameList(node.grouping)}) `
        : node.grouping.length > 0 ? ` by(${labelNameList(node.grouping)}) ` : ""
      const param = aggregatorsWithParam.includes(node.op) && node.param !== null
        ? `${child(node.param, childIndent)},${childSeparator}`
        : ""
      return `${initialInd}${node.op}${grouping}(${childListSeparator}${param}${child(node.expr, childIndent)}${childListSeparator}${ind})`
    }

    case nodeType.subquery:
      return `${initialInd}${child(node.expr, indent, false)}[${formatPrometheusDuration(node.range)}:${
        node.step !== 0 ? formatPrometheusDuration(node.step) : ""
      }]${serializeAtAndOffset(node.timestamp, node.startOrEnd, node.offset)}`

    case nodeType.parenExpr:
      return `${initialInd}(${childListSeparator}${child(node.expr, childIndent)}${childListSeparator}${ind})`

    case nodeType.call: {
      const sep = node.args.length > 0 ? childListSeparator : ""
      const args = node.args.map((arg) => child(arg, childIndent)).join(`,${childSeparator}`)
      return `${initialInd}${node.func.name}(${sep}${args}${sep}${node.args.length > 0 ? ind : ""})`
    }

    case nodeType.matrixSelector:
    case nodeType.vectorSelector:
      return `${initialInd}${serializeSelector(node)}`

    case nodeType.numberLiteral:
      return `${initialInd}${node.val}`

    case nodeType.stringLiteral:
      return `${initialInd}"${escapePromqlString(node.val)}"`

    case nodeType.unaryExpr:
      return `${initialInd}${node.op}${child(node.expr, indent, false)}`

    case nodeType.binaryExpr:
      return `${child(maybeParenthesizeBinopChild(node.op, node.lhs), childIndent)}${childSeparator}${ind}${node.op}${
        serializeBinaryModifiers(node)
      }${childSeparator}${child(maybeParenthesizeBinopChild(node.op, node.rhs), childIndent)}`

    case nodeType.placeholder:
      return `${initialInd}…${
        node.children.length > 0
          ? `(${childListSeparator}${node.children.map((c) => child(c, childIndent)).join(`,${childSeparator}`)}${childListSeparator}${ind})`
          : ""
      }`
  }
}

// Prometheus' formatter breaks lines longer than this.
export const PRETTY_MAX_WIDTH = 100

export const formatExpression = (node: ASTNode, maxWidth = PRETTY_MAX_WIDTH): string => serializeNode(node, 0, true, true, maxWidth)

export default serializeNode

import { binaryOperatorType, type ASTNode, compOperatorTypes, nodeType, setOperatorTypes, valueType } from "./ast"

export const aggregatorsWithParam: string[] = ["topk", "bottomk", "quantile", "count_values", "limitk", "limit_ratio"]

export const isComparisonOperator = (op: binaryOperatorType) => compOperatorTypes.includes(op)

export const isSetOperator = (op: binaryOperatorType) => setOperatorTypes.includes(op)

// Lower binds tighter.
const binOpPrecedence: Record<binaryOperatorType, number> = {
  [binaryOperatorType.pow]: 1,
  [binaryOperatorType.mul]: 2,
  [binaryOperatorType.div]: 2,
  [binaryOperatorType.mod]: 2,
  [binaryOperatorType.atan2]: 2,
  [binaryOperatorType.add]: 3,
  [binaryOperatorType.sub]: 3,
  [binaryOperatorType.eql]: 4,
  [binaryOperatorType.neq]: 4,
  [binaryOperatorType.gtr]: 4,
  [binaryOperatorType.lss]: 4,
  [binaryOperatorType.gte]: 4,
  [binaryOperatorType.lte]: 4,
  [binaryOperatorType.trimLower]: 4,
  [binaryOperatorType.trimUpper]: 4,
  [binaryOperatorType.and]: 5,
  [binaryOperatorType.unless]: 5,
  [binaryOperatorType.or]: 6,
}

// Wraps a binary operand in parentheses when it binds no tighter than its parent.
// TODO (from upstream): parentheses are not needed for left-associativity within the same
// precedence, or for right-associative `^`.
export const maybeParenthesizeBinopChild = (op: binaryOperatorType, child: ASTNode): ASTNode => {
  if (child.type !== nodeType.binaryExpr || binOpPrecedence[op] > binOpPrecedence[child.op]) return child
  return { type: nodeType.parenExpr, expr: child }
}

export const getNodeChildren = (node: ASTNode): ASTNode[] => {
  switch (node.type) {
    case nodeType.aggregation:
      return node.param === null ? [node.expr] : [node.param, node.expr]
    case nodeType.subquery:
    case nodeType.parenExpr:
    case nodeType.unaryExpr:
      return [node.expr]
    case nodeType.call:
      return node.args
    case nodeType.binaryExpr:
      return [node.lhs, node.rhs]
    case nodeType.placeholder:
      return node.children
    case nodeType.matrixSelector:
    case nodeType.vectorSelector:
    case nodeType.numberLiteral:
    case nodeType.stringLiteral:
      return []
  }
}

// The type an expression evaluates to; null when it contains a placeholder.
export const nodeValueType = (node: ASTNode): valueType | null => {
  switch (node.type) {
    case nodeType.aggregation:
    case nodeType.vectorSelector:
      return valueType.vector
    case nodeType.binaryExpr: {
      const childTypes = [nodeValueType(node.lhs), nodeValueType(node.rhs)]
      if (childTypes.includes(null)) return null
      return childTypes.includes(valueType.vector) ? valueType.vector : valueType.scalar
    }
    case nodeType.call:
      return node.func.returnType
    case nodeType.matrixSelector:
    case nodeType.subquery:
      return valueType.matrix
    case nodeType.numberLiteral:
      return valueType.scalar
    case nodeType.stringLiteral:
      return valueType.string
    case nodeType.parenExpr:
    case nodeType.unaryExpr:
      return nodeValueType(node.expr)
    case nodeType.placeholder:
      return null
  }
}

export const humanizedValueType: Record<valueType, string> = {
  [valueType.none]: "none",
  [valueType.string]: "string",
  [valueType.scalar]: "scalar",
  [valueType.vector]: "instant vector",
  [valueType.matrix]: "range vector",
}

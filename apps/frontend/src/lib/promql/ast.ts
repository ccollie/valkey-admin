// The PromQL AST in the JSON shape Prometheus' /api/v1/parse_query returns, as used by the
// Prometheus UI (and the PromLens code it adopted). Durations and timestamps are in ms.
// Constant objects rather than enums: the frontend compiles with `erasableSyntaxOnly`.

type ValueOf<T> = T[keyof T]

export const nodeType = {
  aggregation: "aggregation",
  binaryExpr: "binaryExpr",
  call: "call",
  matrixSelector: "matrixSelector",
  subquery: "subquery",
  numberLiteral: "numberLiteral",
  parenExpr: "parenExpr",
  stringLiteral: "stringLiteral",
  unaryExpr: "unaryExpr",
  vectorSelector: "vectorSelector",
  placeholder: "placeholder",
} as const
export type nodeType = ValueOf<typeof nodeType>

export const aggregationType = {
  sum: "sum",
  min: "min",
  max: "max",
  avg: "avg",
  stddev: "stddev",
  stdvar: "stdvar",
  count: "count",
  group: "group",
  countValues: "count_values",
  bottomk: "bottomk",
  topk: "topk",
  quantile: "quantile",
  limitK: "limitk",
  limitRatio: "limit_ratio",
} as const
export type aggregationType = ValueOf<typeof aggregationType>

export const binaryOperatorType = {
  add: "+",
  sub: "-",
  mul: "*",
  div: "/",
  mod: "%",
  pow: "^",
  eql: "==",
  neq: "!=",
  gtr: ">",
  lss: "<",
  trimUpper: "</",
  trimLower: ">/",
  gte: ">=",
  lte: "<=",
  and: "and",
  or: "or",
  unless: "unless",
  atan2: "atan2",
} as const
export type binaryOperatorType = ValueOf<typeof binaryOperatorType>

export const compOperatorTypes: binaryOperatorType[] = [
  binaryOperatorType.eql,
  binaryOperatorType.neq,
  binaryOperatorType.gtr,
  binaryOperatorType.lss,
  binaryOperatorType.gte,
  binaryOperatorType.lte,
]

export const setOperatorTypes: binaryOperatorType[] = [
  binaryOperatorType.and,
  binaryOperatorType.or,
  binaryOperatorType.unless,
]

export const unaryOperatorType = {
  plus: "+",
  minus: "-",
} as const
export type unaryOperatorType = ValueOf<typeof unaryOperatorType>

export const vectorMatchCardinality = {
  oneToOne: "one-to-one",
  manyToOne: "many-to-one",
  oneToMany: "one-to-many",
  manyToMany: "many-to-many",
} as const
export type vectorMatchCardinality = ValueOf<typeof vectorMatchCardinality>

export const valueType = {
  none: "none",
  vector: "vector",
  scalar: "scalar",
  matrix: "matrix",
  string: "string",
} as const
export type valueType = ValueOf<typeof valueType>

export const matchType = {
  equal: "=",
  notEqual: "!=",
  matchRegexp: "=~",
  matchNotRegexp: "!~",
} as const
export type matchType = ValueOf<typeof matchType>

export interface Func {
  name: string
  argTypes: valueType[]
  // 0: fixed arguments; n > 0: the last argument may repeat up to n times (or be left out);
  // -1: the last argument may repeat any number of times.
  variadic: number
  returnType: valueType
}

export interface LabelMatcher {
  type: matchType
  name: string
  value: string
}

export interface FillValues {
  lhs: number | null
  rhs: number | null
}

export interface VectorMatching {
  card: vectorMatchCardinality
  labels: string[]
  on: boolean
  include: string[]
  fillValues: FillValues
}

export type StartOrEnd = "start" | "end" | null

// AST node types.

export interface Aggregation {
  type: typeof nodeType.aggregation
  expr: ASTNode
  op: aggregationType
  param: ASTNode | null
  grouping: string[]
  without: boolean
}

export interface BinaryExpr {
  type: typeof nodeType.binaryExpr
  op: binaryOperatorType
  lhs: ASTNode
  rhs: ASTNode
  // Only between two instant vectors.
  matching: VectorMatching | null
  bool: boolean
}

export interface Call {
  type: typeof nodeType.call
  func: Func
  args: ASTNode[]
}

export interface MatrixSelector {
  type: typeof nodeType.matrixSelector
  name: string
  matchers: LabelMatcher[]
  range: number
  offset: number
  timestamp: number | null
  startOrEnd: StartOrEnd
  anchored: boolean
  smoothed: boolean
}

export interface Subquery {
  type: typeof nodeType.subquery
  expr: ASTNode
  range: number
  offset: number
  // 0 means the query's own step.
  step: number
  timestamp: number | null
  startOrEnd: StartOrEnd
}

export interface NumberLiteral {
  type: typeof nodeType.numberLiteral
  // A string, as JSON has no NaN or ±Inf.
  val: string
}

export interface ParenExpr {
  type: typeof nodeType.parenExpr
  expr: ASTNode
}

export interface StringLiteral {
  type: typeof nodeType.stringLiteral
  val: string
}

export interface UnaryExpr {
  type: typeof nodeType.unaryExpr
  op: unaryOperatorType
  expr: ASTNode
}

export interface VectorSelector {
  type: typeof nodeType.vectorSelector
  name: string
  matchers: LabelMatcher[]
  offset: number
  timestamp: number | null
  startOrEnd: StartOrEnd
  anchored: boolean
  smoothed: boolean
}

// Stands in for a child that is not shown (or not written yet).
export interface Placeholder {
  type: typeof nodeType.placeholder
  children: ASTNode[]
}

export type ASTNode =
  | Aggregation
  | BinaryExpr
  | Call
  | MatrixSelector
  | Subquery
  | NumberLiteral
  | ParenExpr
  | StringLiteral
  | UnaryExpr
  | VectorSelector
  | Placeholder


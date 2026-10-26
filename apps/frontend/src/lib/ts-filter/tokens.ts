import { Or } from "./filter.grammar.terms"
import { isOrKeyword } from "./strings"

// `or` is a keyword in any letter case, as in the module's lexer. A label or metric actually
// named "or" has to be quoted.
export const specializeIdentifier = (value: string): number => (isOrKeyword(value) ? Or : -1)

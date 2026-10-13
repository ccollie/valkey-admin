import { styleTags, tags } from "@lezer/highlight"

export const filterHighlight = styleTags({
  "MetricName/Identifier MetricName/String": tags.variableName,
  "LabelName/Identifier LabelName/String": tags.labelName,
  "MatchValue/String ValueList/String": tags.string,
  // Unquoted values read as strings too.
  "MatchValue/Identifier ValueList/Identifier": tags.special(tags.string),
  Number: tags.number,
  Or: tags.keyword,
  "Eq Neq EqRegex NeqRegex": tags.operator,
  "( )": tags.paren,
  "{ }": tags.brace,
  ",": tags.separator,
  "⚠": tags.invalid,
})

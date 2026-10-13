import { LRLanguage } from "@codemirror/language"
import { parser } from "./filter.grammar"
import { filterHighlight } from "./highlight"

export const filterParser = parser.configure({ props: [filterHighlight] })

export const seriesFilterLanguage = LRLanguage.define({
  name: "ts-filter",
  parser: filterParser,
  languageData: {
    closeBrackets: { brackets: ["(", "{", "'", "\"", "`"] },
  },
})

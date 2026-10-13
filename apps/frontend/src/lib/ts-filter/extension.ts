import { ensureSyntaxTree, syntaxTree } from "@codemirror/language"
import { linter } from "@codemirror/lint"
import { filterCompletionSource, type FilterNameSource } from "./complete"
import { filterParserFor, seriesFilterLanguage } from "./language"
import { lintFilter } from "./lint"
import { selectorsOf } from "./syntax"
import type { EditorState, Extension } from "@codemirror/state"

export interface SeriesFilterConfig {
  // One selector per line, each its own FILTER argument (ANDed by the server).
  multiline?: boolean
  // Completion draws names from here; without it the editor completes nothing.
  names?: FilterNameSource
  lint?: boolean
}

const treeOf = (state: EditorState) => ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state)

// Syntax highlighting, completion and linting for FILTER series selectors, the counterpart of
// codemirror-promql's PromQLExtension. Highlight colors come from the editor's HighlightStyle.
export function seriesFilter({ multiline = false, names, lint = true }: SeriesFilterConfig = {}): Extension {
  // The configured language shares the base language's data facet, so completion registers on either.
  const language = multiline ? seriesFilterLanguage.configure({ dialect: "lines" }) : seriesFilterLanguage
  const extensions: Extension[] = [language]
  if (names) extensions.push(seriesFilterLanguage.data.of({ autocomplete: filterCompletionSource(names) }))
  if (lint) {
    extensions.push(linter((view) => lintFilter(treeOf(view.state), view.state.doc.toString(), { multiline }), { delay: 300 }))
  }
  return extensions
}

// The FILTER arguments a filter's text stands for: the whole text as one argument, or with
// `multiline` one per selector.
export function filterTextArgs(doc: string, multiline = false): string[] {
  if (!multiline) return doc.trim() ? [doc.trim()] : []
  return selectorsOf(filterParserFor(true).parse(doc)).map((node) => doc.slice(node.from, node.to))
}

export const filterArgs = (state: EditorState, multiline = false): string[] => filterTextArgs(state.doc.toString(), multiline)

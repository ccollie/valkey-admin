import { Prec, type Extension } from "@codemirror/state"
import { EditorView, keymap, placeholder as placeholderText } from "@codemirror/view"
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete"
import { defaultKeymap, history, historyKeymap, insertNewlineAndIndent } from "@codemirror/commands"
import { bracketMatching, syntaxHighlighting } from "@codemirror/language"
import { lintKeymap } from "@codemirror/lint"
import { promqlEditorTheme, promqlHighlightStyle } from "../promql-query/promql-codemirror"
import { seriesFilter, type FilterNameSource } from "@/lib/ts-filter"

export interface FilterEditorOptions {
  ariaLabel: string
  // One selector per line; Enter then starts a new line and Mod-Enter submits.
  multiline: boolean
  placeholder?: string
  names?: FilterNameSource
  submit: () => void
}

// The editor setup behind SeriesFilterInput, kept apart from React so it can be tested on a
// real EditorView.
export function filterEditorExtensions({ ariaLabel, multiline, placeholder, names, submit }: FilterEditorOptions): Extension[] {
  const run = (): boolean => {
    submit()
    return true
  }
  return [
    promqlEditorTheme,
    history(),
    bracketMatching(),
    closeBrackets(),
    // Ahead of the submit binding, so Enter picks a completion while the list is open.
    autocompletion(),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ "aria-label": ariaLabel }),
    keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, ...lintKeymap]),
    placeholder ? placeholderText(placeholder) : [],
    syntaxHighlighting(promqlHighlightStyle),
    seriesFilter({ multiline, names }),
    Prec.highest(
      keymap.of(
        multiline
          ? [{ key: "Mod-Enter", run }]
          : [
            { key: "Enter", run },
            { key: "Shift-Enter", run: insertNewlineAndIndent },
          ],
      ),
    ),
  ]
}

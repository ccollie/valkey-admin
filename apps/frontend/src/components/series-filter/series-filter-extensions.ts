import { Prec, type Extension } from "@codemirror/state"
import {
  EditorView,
  getTooltip,
  keymap,
  placeholder as placeholderText,
  showTooltip,
  tooltips,
  ViewPlugin
} from "@codemirror/view"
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

// The field's border, outside the editor, which fills the field (its icons sit in the scroller's
// padding); and the space between the field and the completion list.
const FIELD_BORDER_PX = 1
const LIST_GAP_PX = 4

// Anchors the completion list to the whole field, as a combobox's list is, rather than to the
// cursor: it opens just below the field (or above it, near the bottom of the window), from the
// field's left edge. getCoords is TooltipView's hook for this; the completion tooltip leaves it
// unset.
const completionsUnderField = ViewPlugin.define((view) => {
  const anchor = () => {
    for (const tooltip of view.state.facet(showTooltip)) {
      const tooltipView = tooltip && getTooltip(view, tooltip)
      if (!tooltipView || tooltipView.getCoords || !tooltipView.dom.classList.contains("cm-tooltip-autocomplete")) continue
      tooltipView.getCoords = () => {
        const field = view.dom.getBoundingClientRect()
        // The editor's own edges: the theme's margin moves the list out over the border, since
        // CodeMirror skips moves of a pixel or less when it writes the list's left.
        return {
          left: field.left,
          right: field.right,
          top: field.top - FIELD_BORDER_PX - LIST_GAP_PX,
          bottom: field.bottom + FIELD_BORDER_PX + LIST_GAP_PX,
        }
      }
    }
  }
  anchor()
  return { update: anchor }
})

// The list is as wide as the field. Tooltips are placed against the editor, so 100% is the
// editor's width, and the field's border adds a pixel either side.
const fieldWideCompletions: Extension = [
  tooltips({ position: "absolute" }),
  completionsUnderField,
  EditorView.theme({
    ".cm-tooltip.cm-tooltip-autocomplete": {
      marginLeft: `-${FIELD_BORDER_PX}px`,
      width: `calc(100% + ${2 * FIELD_BORDER_PX}px)`,
      boxSizing: "border-box",
    },
  }),
]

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
    fieldWideCompletions,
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

import { HighlightStyle } from "@codemirror/language"
import { EditorView } from "@codemirror/view"
import { tags } from "@lezer/highlight"

// Tailwind's @theme inline may not emit the font variables, hence the fallbacks.
const MONO = "var(--font-mono, ui-monospace, monospace)"
const SANS = "var(--font-sans, system-ui, sans-serif)"

// Editor chrome drawn from the app's theme variables, so light and dark mode follow the app.
export const filterEditorTheme = EditorView.theme({
  "&.cm-editor": {
    backgroundColor: "transparent",
    "&.cm-focused": { outline: "none" },
  },
  ".cm-content": {
    caretColor: "var(--foreground)",
    fontFamily: MONO,
    padding: "7px 0",
  },
  ".cm-scroller": { overflow: "hidden", fontFamily: MONO },
  ".cm-placeholder": { color: "var(--muted-foreground)", fontFamily: SANS },
  ".cm-line": {
    "&::selection, & > span::selection": { backgroundColor: "color-mix(in oklch, var(--primary) 30%, transparent)" },
  },
  ".cm-selectionMatch": { backgroundColor: "color-mix(in oklch, var(--primary) 15%, transparent)" },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
    fontWeight: "bold",
    backgroundColor: "var(--muted)",
  },
  ".cm-nonmatchingBracket": { color: "var(--destructive)" },

  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
    borderRadius: "calc(var(--radius) - 2px)",
    boxShadow: "0 4px 12px rgb(0 0 0 / 0.12)",
    overflow: "hidden",
  },
  ".cm-tooltip.cm-tooltip-autocomplete": {
    minWidth: "30%",
    "& > ul": { maxHeight: "350px", maxWidth: "unset", fontFamily: MONO },
    "& > ul > li": { padding: "2px 1em 2px 6px" },
    "& > ul > li[aria-selected]": { backgroundColor: "var(--accent)", color: "var(--accent-foreground)" },
  },
  ".cm-completionDetail": { float: "right", color: "var(--muted-foreground)" },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "bold", color: "var(--primary)" },
  ".cm-tooltip.cm-completionInfo": {
    padding: "10px",
    minWidth: "250px",
    maxWidth: "min-content",
    fontFamily: SANS,
  },

  ".cm-diagnostic-error": { borderLeft: "3px solid var(--destructive)" },

  // Glyphs rather than an icon font, which the app does not ship.
  ".cm-completionIcon": {
    boxSizing: "content-box",
    width: "1em",
    marginRight: "8px",
    opacity: "1",
    color: "var(--primary)",
    textAlign: "center",
    "&:after": { content: "'•'" },
  },
  ".cm-completionIcon-function, .cm-completionIcon-method": { "&:after": { content: "'ƒ'" } },
  ".cm-completionIcon-keyword": { color: "var(--muted-foreground)", "&:after": { content: "'k'" } },
  ".cm-completionIcon-constant": { "&:after": { content: "'c'" } },
  ".cm-completionIcon-variable": { "&:after": { content: "'𝑥'" } },
  ".cm-completionIcon-type": { "&:after": { content: "'𝑡'" } },
})

export const filterHighlightStyle = HighlightStyle.define([
  { tag: tags.number, color: "var(--syntax-number)" },
  { tag: tags.string, color: "var(--syntax-string)" },
  { tag: tags.keyword, color: "var(--syntax-keyword)" },
  { tag: tags.function(tags.variableName), color: "var(--syntax-keyword)" },
  { tag: tags.labelName, color: "var(--syntax-label)" },
  { tag: tags.modifier, color: "var(--syntax-keyword)" },
  { tag: tags.invalid, color: "var(--destructive)" },
  { tag: tags.comment, color: "var(--syntax-comment)", fontStyle: "italic" },
])

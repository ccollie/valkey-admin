import { useMemo } from "react"
import { highlightCode, tagHighlighter, tags } from "@lezer/highlight"
import { parser } from "@prometheus-io/lezer-promql"
import { cn } from "@/lib/utils"

// The editor's syntax colors as classes, for PromQL shown outside the editor.
const highlighter = tagHighlighter([
  { tag: tags.number, class: "text-[var(--promql-number)]" },
  { tag: tags.string, class: "text-[var(--promql-string)]" },
  { tag: [tags.keyword, tags.modifier, tags.function(tags.variableName)], class: "text-[var(--promql-keyword)]" },
  { tag: tags.labelName, class: "text-[var(--promql-label)]" },
  { tag: tags.comment, class: "italic text-[var(--promql-comment)]" },
])

// PromQL with syntax highlighting from the official grammar.
export function PromqlCode({ code, className }: { code: string; className?: string }) {
  const parts = useMemo(() => {
    const out: { text: string; classes: string }[] = []
    highlightCode(
      code,
      parser.parse(code),
      highlighter,
      (text, classes) => out.push({ text, classes }),
      () => out.push({ text: "\n", classes: "" }),
    )
    return out
  }, [code])

  return (
    <code className={cn("font-mono whitespace-pre-wrap", className)}>
      {parts.map(({ text, classes }, idx) => (classes ? <span className={classes} key={idx}>{text}</span> : text))}
    </code>
  )
}

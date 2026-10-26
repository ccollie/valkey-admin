import { X } from "lucide-react"
import type { ExplorerMatcher } from "./explorer-selector"
import { nameLiteral, quote } from "@/lib/ts-filter/strings"

const matcherText = ({ label, op, value }: ExplorerMatcher) => `${nameLiteral(label)}${op}${quote(value)}`

export function MatcherPill({ matcher, onRemove }: { matcher: ExplorerMatcher; onRemove: () => void }) {
  const text = matcherText(matcher)
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted py-0.5 pl-2.5 pr-1 dark:border-tw-dark-border">
      <span className="truncate font-mono text-xs" title={text}>{text}</span>
      <button
        aria-label={`Remove ${text}`}
        className="rounded-full p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
        onClick={onRemove}
        title={`Remove ${text}`}
        type="button"
      >
        <X size={12} />
      </button>
    </span>
  )
}

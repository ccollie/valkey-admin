import { toast } from "sonner"
import {
  escapePromqlString,
  formatSeries,
  maybeQuoteLabelName,
  metricContainsExtendedCharset,
  type PromqlLabels
} from "@common/src/timeseries-promql"

const copyMatcher = (matcher: string) => {
  if (!("clipboard" in navigator)) {
    toast.error("Clipboard is not available here (most likely because the page is not served over HTTPS).")
    return
  }
  navigator.clipboard
    .writeText(matcher)
    .then(() => toast.success(`Copied label matcher ${matcher}`))
    .catch(() => toast.error("Label matcher could not be copied to the clipboard."))
}

interface SeriesNameProps {
  // null for a scalar.
  labels: PromqlLabels | null
  // Plain text scrolls faster through long lists; formatted output colors names and values.
  format: boolean
}

export function SeriesName({ labels, format }: SeriesNameProps) {
  if (labels === null) return <>scalar</>
  if (!format) return <>{formatSeries(labels)}</>

  const name = labels.__name__ ?? ""
  const extendedName = metricContainsExtendedCharset(name)
  const matchers = Object.entries(labels).filter(([label]) => label !== "__name__")

  return (
    <span className="font-mono break-all">
      {!extendedName && <span className="font-semibold">{name}</span>}
      {"{"}
      {extendedName && <span className="text-[var(--promql-string)]">"{escapePromqlString(name)}"</span>}
      {matchers.map(([label, value], idx) => (
        <span key={label}>
          {(idx > 0 || extendedName) && ", "}
          <span
            className="cursor-copy rounded-sm hover:bg-muted"
            onDoubleClick={(e) => copyMatcher(e.currentTarget.innerText)}
            title="Double click to copy label matcher"
          >
            <span className="text-[var(--promql-label)]">{maybeQuoteLabelName(label)}</span>
            =
            <span className="text-[var(--promql-string)]">"{escapePromqlString(value)}"</span>
          </span>
        </span>
      ))}
      {"}"}
    </span>
  )
}

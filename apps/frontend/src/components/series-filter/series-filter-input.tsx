import { useMemo, useRef } from "react"
import CodeMirror from "@uiw/react-codemirror"
import { Filter } from "lucide-react"
import { ValkeyPrometheusClient } from "../promql-query/promql-codemirror"
import { filterEditorExtensions } from "./series-filter-extensions"
import type { PromqlNameLookup } from "@common/src/timeseries-promql"
import { cn } from "@/lib/utils"

interface SeriesFilterInputProps {
  value: string
  onChange: (value: string) => void
  // Runs on Enter, or Mod-Enter when multiline.
  onSubmit: () => void
  // Fetches names for completion; leave it out to only highlight and lint.
  lookupNames?: (lookup: PromqlNameLookup) => Promise<string[]>
  // One selector per line, each its own FILTER argument (split them with filterArgs).
  multiline?: boolean
  placeholder?: string
  "aria-label": string
  className?: string
}

// An editor for FILTER series selectors: highlighting, completion from the server, and the
// server's parse errors shown inline before the query runs.
export function SeriesFilterInput({
  value,
  onChange,
  onSubmit,
  lookupNames,
  multiline = false,
  placeholder,
  "aria-label": ariaLabel,
  className,
}: SeriesFilterInputProps) {
  // The extensions are built once per configuration, so they reach the latest callbacks through refs.
  const submitRef = useRef(onSubmit)
  submitRef.current = onSubmit
  const lookupRef = useRef(lookupNames)
  lookupRef.current = lookupNames
  const completes = lookupNames !== undefined

  const extensions = useMemo(
    () =>
      filterEditorExtensions({
        ariaLabel,
        multiline,
        placeholder,
        // Caches lookups for the editor's life, as the PromQL editor does.
        names: completes ? new ValkeyPrometheusClient((lookup) => lookupRef.current!(lookup), () => []) : undefined,
        submit: () => submitRef.current(),
      }),
    [ariaLabel, multiline, placeholder, completes],
  )

  return (
    <div
      className={cn(
        "flex min-w-0 items-start gap-2 rounded-md border border-input bg-white px-3 shadow-xs dark:bg-input/30",
        "transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50",
        className,
      )}
    >
      <Filter className="mt-2.5 shrink-0 text-muted-foreground" size={16} />
      <CodeMirror
        aria-label={ariaLabel}
        basicSetup={false}
        className="min-w-0 flex-1 text-sm"
        extensions={extensions}
        onChange={onChange}
        theme="none"
        value={value}
      />
    </div>
  )
}

import { ChevronDown, ChevronRight, ClipboardCopy, Copy, Ellipsis, Eye, EyeOff, LoaderCircle, Play, Trash2, TriangleAlert } from "lucide-react"
import { resolveRange, type MrangeRange } from "@common/src/timeseries-mrange"
import { RANGE, buildRangeArgs, validateRangeCommand } from "@common/src/timeseries-range"
import { formatCommandLine } from "@common/src/command-restrictions"
import { Button } from "../ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu"
import { Field } from "../timeseries-query/field"
import { copyToClipboard } from "../timeseries-chart/copy-matcher"
import { RangeKeyInput } from "./range-key-input"
import { RangeQueryFields } from "./range-query-fields"
import { RangeSamplesTable } from "./range-samples-table"
import { countSamples, describeRangeQuery } from "./range-chart-data"
import type { KeyPickerSource } from "./key-picker-dialog"
import type { ReactNode } from "react"
import {
  rangeCommandKey,
  toRangeCommand,
  type RangeQuery,
  type RangeQueryChanges,
  type RangeRun
} from "@/state/valkey-features/range/rangeSlice"
import { cn } from "@/lib/utils"

interface RangeQueryRowProps {
  query: RangeQuery
  run: RangeRun | undefined
  range: MrangeRange
  onChange: (changes: RangeQueryChanges) => void
  onRun: () => void
  onDuplicate: () => void
  onRemove: () => void
  // Opens the ANOMALIES page on this query's key, over the page's time range.
  onFindAnomalies: () => void
  // Time-series keys matching the typed text, for the key field.
  suggestKeys: (prefix: string) => Promise<string[]>
  // The key picker's searches and the page's last selector.
  keyPicker: KeyPickerSource
  autoFocus?: boolean
}

// The run's state under the query, or null when a completed run has nothing to add to the header's summary.
function runStatus(query: RangeQuery, run: RangeRun | undefined): ReactNode {
  if (!run) return <span className="text-muted-foreground">Not run yet</span>
  if (run.status === "pending") {
    return (
      <span className="flex items-center gap-1 text-muted-foreground">
        <LoaderCircle className="animate-spin" size={12} /> Running…
      </span>
    )
  }
  if (run.status === "failed") return <span className="break-all text-destructive">{run.error}</span>
  // The sample count and time are in the header; only notes about them are left here.
  const stale = rangeCommandKey(query) !== run.commandKey
  if (!run.truncated && !stale) return null
  return (
    <span className="flex flex-wrap gap-x-2 text-muted-foreground">
      {run.truncated && (
        <span>
          First {RANGE.MAX_SAMPLES_PER_QUERY.toLocaleString()} samples: aggregate or shorten the range to see the rest.
        </span>
      )}
      {stale && <span className="text-amber-600 dark:text-amber-400">Edited since the last run</span>}
    </span>
  )
}

// "1,440 samples · 12 ms" for the latest completed run, kept on one line.
function RunSummary({ run }: { run: RangeRun | undefined }) {
  if (run?.status !== "fulfilled") return null
  return (
    <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
      {countSamples(run)} · {run.elapsedMs} ms
    </span>
  )
}

export function RangeQueryRow({
  query,
  run,
  range,
  onChange,
  onRun,
  onDuplicate,
  onRemove,
  onFindAnomalies,
  suggestKeys,
  keyPicker,
  autoFocus,
}: RangeQueryRowProps) {
  const errors = validateRangeCommand(toRangeCommand(query), range)
  const invalid = Object.keys(errors).length > 0
  const iconButton = "size-8 text-muted-foreground hover:text-primary"
  const status = runStatus(query, run)

  // The command Run would send now, without the app's sample cap, for Send Command.
  const copyCommand = () => {
    const args = buildRangeArgs(toRangeCommand(query), resolveRange(range, Date.now()), { cap: false })
    copyToClipboard(formatCommandLine(args), "TS.RANGE command")
  }

  return (
    <section
      aria-label={`Query ${query.ref}`}
      className={cn("flex flex-col gap-3 rounded-md border border-border p-3", !query.enabled && "opacity-60")}
    >
      <header className="flex items-center gap-2">
        <Button
          aria-label={query.collapsed ? `Expand query ${query.ref}` : `Collapse query ${query.ref}`}
          className={iconButton}
          onClick={() => onChange({ collapsed: !query.collapsed })}
          size="icon"
          variant="ghost"
        >
          {query.collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
        </Button>
        <span className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs font-semibold">{query.ref}</span>
        <Button
          aria-label={query.enabled ? `Hide query ${query.ref}` : `Show query ${query.ref}`}
          aria-pressed={!query.enabled}
          className={iconButton}
          onClick={() => onChange({ enabled: !query.enabled })}
          size="icon"
          title={query.enabled ? "Hide from the chart and skip in Run all" : "Show on the chart"}
          variant="ghost"
        >
          {query.enabled ? <Eye size={16} /> : <EyeOff size={16} />}
        </Button>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" title={query.key}>
          {query.key || "no key"} · {describeRangeQuery(query)}
        </span>
        <RunSummary run={run} />
        <Button
          aria-label={`Copy query ${query.ref} as a TS.RANGE command`}
          className={iconButton}
          disabled={invalid}
          onClick={copyCommand}
          size="icon"
          title="Copy as a TS.RANGE command for Send Command"
          variant="ghost"
        >
          <ClipboardCopy size={16} />
        </Button>
        <Button aria-label={`Run query ${query.ref}`} disabled={invalid} onClick={onRun} size="sm" title="Run (Mod-Enter in the key)">
          {run?.status === "pending" ? <LoaderCircle className="animate-spin" size={14} /> : <Play size={14} />}
          Run
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button aria-label={`More actions for query ${query.ref}`} className={iconButton} size="icon" variant="ghost">
              <Ellipsis size={16} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {/* TS.OUTLIERS scores raw samples, so only the key and the time range carry over. */}
            <DropdownMenuItem disabled={!query.key.trim() || Boolean(errors.key)} onSelect={onFindAnomalies}>
              <TriangleAlert size={14} /> Find anomalies
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onDuplicate}>
              <Copy size={14} /> Duplicate query
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onRemove} variant="destructive">
              <Trash2 size={14} /> Remove query
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {!query.collapsed && (
        <>
          {/* An empty key just disables Run; its message would only repeat that. */}
          <Field className="w-full" error={query.key.trim() ? errors.key : undefined} label="Key">
            <RangeKeyInput
              autoFocus={autoFocus}
              id={query.id}
              keyPicker={keyPicker}
              label={`Key for query ${query.ref}`}
              onChange={(key) => onChange({ key })}
              onSubmit={() => !invalid && onRun()}
              pickerLabel={`Pick a key by labels for query ${query.ref}`}
              suggest={suggestKeys}
              value={query.key}
            />
          </Field>
          <RangeQueryFields errors={errors} onChange={onChange} query={query} />
          {/* The latest result, kept while a re-run is pending; a failed run has none. */}
          {run && run.status !== "failed" && (run.status === "fulfilled" || run.samples.length > 0) && (
            <RangeSamplesTable queryRef={query.ref} run={run} />
          )}
        </>
      )}

      {status && <footer className="flex items-start gap-3 text-xs">{status}</footer>}
    </section>
  )
}

import { useState } from "react"
import { ChevronDown, ChevronRight, ClipboardCopy, Copy, Ellipsis, Eye, EyeOff, LoaderCircle, Play, Trash2 } from "lucide-react"
import { buildMrangeArgs, resolveRange, validateMrangeCommand, type MrangeRange } from "@common/src/timeseries-mrange"
import { formatCommandLine } from "@common/src/command-restrictions"
import { Button } from "../ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu"
import { SeriesFilterInput } from "../series-filter/series-filter-input"
import { copyToClipboard } from "../timeseries-chart/copy-matcher"
import { MrangeQueryFields } from "./mrange-query-fields"
import { MrangeSeriesTable } from "./mrange-series-table"
import { countSeries, describeQuery, toMrangeCommand } from "./mrange-chart-data"
import type { PromqlNameLookup, PromqlNamePage } from "@common/src/timeseries-promql"
import type { LabelStatsFetcher } from "../metrics-explorer/explorer-data"
import { commandKey, type MrangeQuery, type MrangeQueryChanges, type MrangeRun } from "@/state/valkey-features/mrange/mrangeSlice"
import { cn } from "@/lib/utils"

interface MrangeQueryRowProps {
  query: MrangeQuery
  run: MrangeRun | undefined
  range: MrangeRange
  cluster: boolean
  onChange: (changes: MrangeQueryChanges) => void
  onRun: () => void
  onDuplicate: () => void
  onRemove: () => void
  onIsolate: (key: string) => void
  lookupNames: (lookup: PromqlNameLookup) => Promise<PromqlNamePage>
  labelStats: LabelStatsFetcher
  // The color of each series shown on the chart, by key, for the series table.
  colors: ReadonlyMap<string, string>
}

function RunStatus({ query, run }: { query: MrangeQuery; run: MrangeRun | undefined }) {
  if (!run) return <span className="text-muted-foreground">Not run yet</span>
  if (run.status === "pending") {
    return (
      <span className="flex items-center gap-1 text-muted-foreground">
        <LoaderCircle className="animate-spin" size={12} /> Running…
      </span>
    )
  }
  if (run.status === "failed") return <span className="break-all text-destructive">{run.error}</span>
  const stale = commandKey(query) !== run.commandKey
  return (
    <span className="text-muted-foreground">
      {countSeries(run)} · {run.elapsedMs} ms
      {run.series.length < run.totalSeries && " · narrow the filter or use Group by to see the rest"}
      {stale && <span className="ml-2 text-amber-600 dark:text-amber-400">Edited since the last run</span>}
    </span>
  )
}

export function MrangeQueryRow({
  query,
  run,
  range,
  cluster,
  onChange,
  onRun,
  onDuplicate,
  onRemove,
  onIsolate,
  lookupNames,
  labelStats,
  colors,
}: MrangeQueryRowProps) {
  const [showSeries, setShowSeries] = useState(false)
  const errors = validateMrangeCommand(toMrangeCommand(query), range)
  const invalid = Object.keys(errors).length > 0
  const firstSelector = query.filter.trim().split("\n")[0] || "no filter"
  const iconButton = "size-8 text-muted-foreground hover:text-primary"

  // The command Run would send now, on one line for Send Command: line breaks inside a selector
  // are only whitespace to the server.
  const copyCommand = () => {
    const command = toMrangeCommand(query)
    const filters = command.filters.map((f) => f.replace(/\s*\n\s*/g, " "))
    const args = buildMrangeArgs({ ...command, filters }, resolveRange(range, Date.now()), { cluster })
    copyToClipboard(formatCommandLine(args), "TS.MRANGE command")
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
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" title={query.filter}>
          {firstSelector} · {describeQuery(query)}
        </span>
        <Button
          aria-label={`Copy query ${query.ref} as a TS.MRANGE command`}
          className={iconButton}
          disabled={invalid}
          onClick={copyCommand}
          size="icon"
          title="Copy as a TS.MRANGE command for Send Command"
          variant="ghost"
        >
          <ClipboardCopy size={16} />
        </Button>
        <Button aria-label={`Run query ${query.ref}`} disabled={invalid} onClick={onRun} size="sm" title="Run (Mod-Enter in the filter)">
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
          <div className="flex flex-col gap-1">
            <SeriesFilterInput
              aria-label={`Filter for query ${query.ref}`}
              labelStats={labelStats}
              lookupNames={lookupNames}
              multiline
              onChange={(filter) => onChange({ filter })}
              onSubmit={() => !invalid && onRun()}
              placeholder={"One selector per line, e.g. region=us-east-1 or cpu{host=\"a\"} (Mod-Enter runs)"}
              value={query.filter}
            />
            {errors.filter && query.filter.trim() !== "" && <span className="text-xs text-destructive" role="alert">{errors.filter}</span>}
          </div>
          <MrangeQueryFields cluster={cluster} errors={errors} lookupNames={lookupNames} onChange={onChange} query={query} />
        </>
      )}

      <footer className="flex flex-col gap-2 text-xs">
        <div className="flex items-start gap-3">
          <RunStatus query={query} run={run} />
          {run?.status === "fulfilled" && run.series.length > 0 && (
            <button className="ml-auto shrink-0 text-primary hover:underline" onClick={() => setShowSeries((s) => !s)} type="button">
              {showSeries ? "Hide series" : "Show series"}
            </button>
          )}
        </div>
        {showSeries && run?.status === "fulfilled" && (
          <MrangeSeriesTable colors={colors} onIsolate={onIsolate} queryRef={query.ref} series={run.series} />
        )}
      </footer>
    </section>
  )
}

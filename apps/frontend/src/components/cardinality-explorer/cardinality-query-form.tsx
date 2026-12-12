import { useRef, useState, type FormEvent } from "react"
import { Play, RotateCcw } from "lucide-react"
import * as R from "ramda"
import { CARDINALITY, DEFAULT_CARDINALITY_QUERY, type CardinalityQuery } from "@common/src/timeseries-cardinality"
import { Input } from "../ui/input"
import { Label } from "../ui/label"
import { NumberInput } from "../ui/number-input"
import { Button } from "../ui/button"
import { TooltipIcon } from "../ui/tooltip-icon"
import { SeriesFilterInput } from "../series-filter/series-filter-input"
import type { PromqlNameLookup, PromqlNamePage } from "@common/src/timeseries-promql"
import type { LabelStatsFetcher } from "../metrics-explorer/explorer-data"

interface CardinalityQueryFormProps {
  // The last submitted query; the form keeps its own draft until Run.
  // Remount the form (via `key`) to load a query submitted elsewhere, e.g. by drilling down.
  query: CardinalityQuery
  pending: boolean
  onRun: (query: CardinalityQuery) => void
  // Completion lookups for the series selector.
  lookupNames: (lookup: PromqlNameLookup) => Promise<PromqlNamePage>
  // Label statistics for the metrics explorer.
  labelStats: LabelStatsFetcher
}

export function CardinalityQueryForm({ query, pending, onRun, lookupNames, labelStats }: CardinalityQueryFormProps) {
  const formRef = useRef<HTMLFormElement>(null)
  const [match, setMatch] = useState(query.match)
  const [focusLabel, setFocusLabel] = useState(query.focusLabel)
  const [topN, setTopN] = useState(query.topN)
  const isDefault = R.equals(query, DEFAULT_CARDINALITY_QUERY)

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    onRun({ match: match.trim(), focusLabel: focusLabel.trim(), topN })
  }

  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={handleSubmit} ref={formRef}>
      <div className="flex min-w-64 flex-1 flex-col gap-1.5">
        <Label>Series selector</Label>
        <SeriesFilterInput
          aria-label="Series selector"
          labelStats={labelStats}
          lookupNames={lookupNames}
          onChange={setMatch}
          onSubmit={() => formRef.current?.requestSubmit()}
          placeholder={"{__name__=\"http_requests_total\", env=\"prod\"}"}
          value={match}
        />
      </div>
      <div className="flex w-48 flex-col gap-1.5">
        <Label htmlFor="cardinality-focus-label">
          Focus label
          <TooltipIcon
            description="Break this label's values down by the number of series that carry them."
            size={14}
          />
        </Label>
        <Input
          className="font-mono"
          id="cardinality-focus-label"
          onChange={(e) => setFocusLabel(e.target.value)}
          placeholder="instance"
          spellCheck={false}
          value={focusLabel}
        />
      </div>
      <div className="flex w-28 flex-col gap-1.5">
        <Label htmlFor="cardinality-top-n">Limit entries</Label>
        <NumberInput
          id="cardinality-top-n"
          max={CARDINALITY.MAX_TOP_N}
          min={1}
          onChange={setTopN}
          value={topN}
        />
      </div>
      <div className="flex items-center gap-2">
        <Button
          disabled={pending || isDefault}
          onClick={() => onRun(DEFAULT_CARDINALITY_QUERY)}
          type="button"
          variant="outline"
        >
          <RotateCcw size={15} />
          Reset
        </Button>
        <Button disabled={pending} type="submit">
          <Play size={15} />
          Run
        </Button>
      </div>
    </form>
  )
}

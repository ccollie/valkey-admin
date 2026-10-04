import { useState, type ReactNode } from "react"
import { promqlResultCount, type PromqlResult, type PromqlSample } from "@common/src/timeseries-promql"
import { TableContainer } from "../ui/table-container"
import { StaticTableHeader } from "../ui/sortable-table-header"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Button } from "../ui/button"
import { EmptyResult, PromqlResultView, QueryStats } from "./promql-result-view"
import { SeriesName } from "./series-name"
import { TimeInput } from "./promql-time-controls"
import { usePanelQuery } from "./use-panel-query"
import type { PromqlPanel } from "@/state/valkey-features/promql/promqlSlice"

// Enough rows that the browser is the bottleneck rather than the query.
const MAX_DISPLAYABLE_SERIES = 10_000
// Colored label names and values are worth their cost only for shorter results.
const MAX_FORMATTED_SERIES = 1_000

const sampleText = ([t, value]: PromqlSample) => `${value} @${t / 1000}`

interface Row {
  key: string
  name: ReactNode
  value: ReactNode
}

function toRows(result: PromqlResult, limit: number): Row[] {
  const format = promqlResultCount(result) <= MAX_FORMATTED_SERIES
  switch (result.resultType) {
    case "vector":
      return result.result.slice(0, limit).map((s, idx) => ({
        key: String(idx),
        name: <SeriesName format={format} labels={s.metric} />,
        value: s.value[1],
      }))
    case "matrix":
      return result.result.slice(0, limit).map((s, idx) => ({
        key: String(idx),
        name: <SeriesName format={format} labels={s.metric} />,
        value: (
          <div className="flex flex-col">
            {s.values.map((sample) => <span key={sample[0]}>{sampleText(sample)}</span>)}
          </div>
        ),
      }))
    case "scalar":
      return [{ key: "scalar", name: "scalar", value: result.result[1] }]
    case "string":
      return [{ key: "string", name: "string", value: result.result[1] }]
  }
}

function ResultTable({ result }: { result: PromqlResult }) {
  const [limitResults, setLimitResults] = useState(true)
  const count = promqlResultCount(result)
  if (count === 0) return <EmptyResult />

  const rows = toRows(result, limitResults ? MAX_DISPLAYABLE_SERIES : Infinity)
  return (
    <>
      {limitResults && count > MAX_DISPLAYABLE_SERIES && (
        <Alert>
          <AlertTitle>Showing limited results</AlertTitle>
          <AlertDescription>
            <span>
              Fetched {count.toLocaleString()} series, only displaying the first {MAX_DISPLAYABLE_SERIES.toLocaleString()}.
            </span>
            <Button className="h-auto p-0" onClick={() => setLimitResults(false)} variant="link">Show all results</Button>
          </AlertDescription>
        </Alert>
      )}
      <TableContainer
        className="max-h-[60vh] min-h-0 rounded-md border border-input"
        header={
          <>
            <StaticTableHeader label="Series" width="flex-1" />
            <StaticTableHeader className="justify-end" label="Value" width="w-[25%]" />
          </>
        }
      >
        {rows.map((row) => (
          <tr className="border-b dark:border-tw-dark-border transition-colors hover:bg-muted/50" key={row.key}>
            <td className="px-4 py-2 align-top text-sm">{row.name}</td>
            <td className="w-[25%] px-4 py-2 text-right align-top font-mono text-sm tabular-nums break-all">{row.value}</td>
          </tr>
        ))}
      </TableContainer>
    </>
  )
}

interface PromqlTableTabProps {
  connectionId: string
  panel: PromqlPanel
  onChangeTime: (time: number | null) => void
}

export function PromqlTableTab({ connectionId, panel, onChangeTime }: PromqlTableTabProps) {
  const query = usePanelQuery(connectionId, panel, "instant")

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TimeInput label="Evaluation time" onChangeTime={onChangeTime} range={panel.range} time={panel.endTime} />
        <QueryStats query={query} />
      </div>
      <PromqlResultView query={query}>
        {(result) => <ResultTable result={result} />}
      </PromqlResultView>
    </div>
  )
}

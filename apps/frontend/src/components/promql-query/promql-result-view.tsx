import { ERROR, PENDING } from "@common/src/constants"
import { promqlResultCount, type PromqlResult } from "@common/src/timeseries-promql"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { LoadingState } from "../ui/loading-state"
import { Typography } from "../ui/typography"
import type { ReactNode } from "react"
import type { PromqlQueryResult } from "@/state/valkey-features/promql/promqlSlice"
import { cn } from "@/lib/utils"

export function QueryStats({ query }: { query: PromqlQueryResult | undefined }) {
  if (!query?.result || query.status === PENDING) return null
  return (
    <Typography className="tabular-nums" variant="bodyXs">
      Load time: {query.elapsedMs ?? "?"}ms · Result series: {promqlResultCount(query.result).toLocaleString()}
    </Typography>
  )
}

interface PromqlResultViewProps {
  query: PromqlQueryResult | undefined
  // Leaves a result as it is while the next one loads, instead of dimming it and ignoring the pointer.
  interactiveWhilePending?: boolean
  children: (result: PromqlResult) => ReactNode
}

// The states every tab shares: nothing run yet, loading, failed, and a result — dimmed while
// the next one loads, unless the tab keeps it interactive.
export function PromqlResultView({ query, interactiveWhilePending = false, children }: PromqlResultViewProps) {
  if (!query) {
    return (
      <Typography className="py-6 text-center text-muted-foreground" variant="bodySm">
        Enter an expression and press Execute (or Enter) to run it.
      </Typography>
    )
  }
  if (query.status === ERROR && query.error) {
    const { unsupported, missingCommand, message } = query.error
    const [title, description] = missingCommand
      ? [
        "PromQL not available in this module build",
        `The valkey-timeseries module is loaded, but this build does not include ${missingCommand}. PromQL needs ` +
          "a build that provides TS.QUERY and TS.QUERYRANGE.",
      ]
      : unsupported
        ? [
          "TimeSeries module not available",
          "PromQL queries are evaluated by the valkey-timeseries module, which is not loaded on this server.",
        ]
        : ["Error executing query", message]
    return (
      <Alert variant="destructive">
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription className="break-all">{description}</AlertDescription>
      </Alert>
    )
  }
  if (!query.result) return <LoadingState message="Running query..." />

  const dimmed = query.status === PENDING && !interactiveWhilePending
  return (
    <div className={cn("flex min-w-0 flex-col gap-3", dimmed && "pointer-events-none opacity-50")}>
      {children(query.result)}
    </div>
  )
}

export function EmptyResult() {
  return (
    <Alert>
      <AlertTitle>Empty query result</AlertTitle>
      <AlertDescription>This query returned no data.</AlertDescription>
    </Alert>
  )
}

import { useState } from "react"
import { Typography } from "../ui/typography"
import { TabGroup, type TabOption } from "../ui/tab-group"
import { TsSection, TsTable, type TsColumn } from "./ts-section"
import { formatCompact, formatMicros, formatRate } from "./ts-dashboard-utils"
import type { TsCommandKind, TsCommandStat } from "@common/src/timeseries-dashboard"
import type { TsDashboardRates } from "@/state/valkey-features/timeseries-dashboard/timeSeriesDashboardSlice"

type Filter = "all" | TsCommandKind

const FILTER_TABS: TabOption<Filter>[] = [
  { id: "all", label: "All" },
  { id: "ingest", label: "Ingest" },
  { id: "read", label: "Read" },
  { id: "write", label: "Other writes" },
]

const KIND_LABEL: Record<TsCommandKind, string> = { ingest: "Ingest", read: "Read", write: "Write" }

interface CommandRow extends TsCommandStat {
  callsPerSec: number | null
  usecPerCall: number | null
  failedPerSec: number | null
}

// Lifetime counters from commandstats, with the latest interval's rates where they exist.
function buildRows(commands: TsCommandStat[], rates: TsDashboardRates | null): CommandRow[] {
  const byName = new Map(rates?.commands.map((rate) => [rate.command, rate]))
  return commands
    .map((stat) => {
      const rate = byName.get(stat.command)
      return {
        ...stat,
        callsPerSec: rate?.callsPerSec ?? null,
        usecPerCall: rate?.usecPerCall ?? null,
        failedPerSec: rate?.failedPerSec ?? null,
      }
    })
    .sort((a, b) => (b.callsPerSec ?? 0) - (a.callsPerSec ?? 0) || b.calls - a.calls)
}

const columns: TsColumn<CommandRow>[] = [
  { id: "command", header: "Command", cell: (row) => <Typography variant="code">{row.command.toUpperCase()}</Typography> },
  { id: "kind", header: "Kind", className: "w-24", cell: (row) => KIND_LABEL[row.kind] },
  { id: "rate", header: "Calls/s", align: "right", className: "w-24", cell: (row) => formatRate(row.callsPerSec) },
  {
    id: "latency",
    header: "Avg latency",
    align: "right",
    className: "w-28",
    // The interval's average when the command ran, otherwise the lifetime average.
    cell: (row) => formatMicros(row.usecPerCall ?? (row.calls > 0 ? row.usec / row.calls : null)),
  },
  { id: "failed", header: "Failed/s", align: "right", className: "w-24", cell: (row) => formatRate(row.failedPerSec) },
  { id: "calls", header: "Total calls", align: "right", className: "w-28", cell: (row) => formatCompact(row.calls) },
]

interface TsCommandTableProps {
  commands: TsCommandStat[]
  rates: TsDashboardRates | null
}

export function TsCommandTable({ commands, rates }: TsCommandTableProps) {
  const [filter, setFilter] = useState<Filter>("all")
  const rows = buildRows(commands, rates).filter((row) => filter === "all" || row.kind === filter)

  return (
    <TsSection
      actions={<TabGroup activeTab={filter} className="border-b-0" onChange={setFilter} tabs={FILTER_TABS} />}
      description={
        "From INFO commandstats, for every database and every client, including this app's own Cardinality " +
        "Explorer, PromQL, RANGE and MRANGE pages. Rates and latency cover the last refresh interval; totals count " +
        "since the last restart or CONFIG RESETSTAT. Latency falls back to the lifetime average for commands idle " +
        "this interval. One TS.MADD call can add many samples."
      }
      title="Commands"
    >
      {rows.length === 0 ? (
        <Typography className="px-4 py-6 text-center text-muted-foreground" variant="bodySm">
          {commands.length === 0 ? "No timeseries commands have run yet" : "No commands of this kind have run yet"}
        </Typography>
      ) : (
        <TsTable caption="Timeseries command statistics" columns={columns} rowKey={(row) => row.command} rows={rows} />
      )}
    </TsSection>
  )
}

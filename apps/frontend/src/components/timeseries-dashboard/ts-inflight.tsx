import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Badge } from "../ui/badge"
import { Typography } from "../ui/typography"
import { TsSection, TsTable, type TsColumn } from "./ts-section"
import { describeDebugError, formatCount, formatMicros } from "./ts-dashboard-utils"
import type { TsInflightRequest } from "@common/src/timeseries-dashboard"

const columnsFor = (db: number): TsColumn<TsInflightRequest>[] => [
  { id: "node", header: "Coordinator", cell: (row) => <Typography variant="code">{row.nodeId}</Typography> },
  { id: "command", header: "Operation", className: "w-32", cell: (row) => <Typography variant="code">{row.command}</Typography> },
  {
    id: "db",
    header: "Database",
    className: "w-40",
    cell: (row) => row.db == null ? "—" : (
      <span className="flex items-center gap-2">
        <span className="tabular-nums">db {row.db}</span>
        {row.db === db && <Badge className="px-2 py-0 text-[10px]" variant="default">this connection</Badge>}
      </span>
    ),
  },
  { id: "age", header: "Age", align: "right", className: "w-24", cell: (row) => formatMicros(row.ageMs * 1000) },
  {
    id: "outstanding",
    header: "Waiting on",
    align: "right",
    className: "w-32",
    cell: (row) => `${formatCount(row.outstanding)} of ${formatCount(row.remoteTargets)} peers`,
  },
  { id: "id", header: "Request ID", align: "right", className: "w-48", cell: (row) => <Typography variant="code">{row.id}</Typography> },
]

interface TsInflightProps {
  // Null when TS._DEBUG INFLIGHT was refused; `error` says why.
  requests: TsInflightRequest[] | null
  error: string | null
  // The connection's database, whose requests are marked.
  db: number
}

// Cluster only: the tool for a hung fan-out, showing which command, in which database, how long,
// and how many peers have yet to answer. A request leaves the list once its timeout fires.
export function TsInflight({ requests, error, db }: TsInflightProps) {
  return (
    <TsSection
      description={
        "From TS._DEBUG INFLIGHT on every node: fan-out requests still waiting on peers, oldest first, from every " +
        `database. Those issued in database ${db} are marked. Requests usually finish within one refresh, so an ` +
        "entry that persists points at a slow or unreachable peer."
      }
      title="In-flight fan-outs, all databases"
    >
      {requests == null ? (
        <div className="p-4">
          <Alert>
            <AlertTitle>In-flight requests are unavailable</AlertTitle>
            <AlertDescription>{describeDebugError(error ?? "TS._DEBUG INFLIGHT returned nothing", "INFLIGHT")}</AlertDescription>
          </Alert>
        </div>
      ) : requests.length === 0 ? (
        <Typography className="px-4 py-6 text-center text-muted-foreground" variant="bodySm">
          No fan-out requests are waiting on peers
        </Typography>
      ) : (
        <TsTable
          caption="Fan-out requests waiting on peers"
          columns={columnsFor(db)}
          rowKey={(row) => `${row.nodeId}/${row.id}`}
          rows={requests}
        />
      )}
    </TsSection>
  )
}

import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import { Typography } from "../ui/typography"
import { TsSection, TsTable, type TsColumn } from "./ts-section"
import { describeDebugError, formatCount, formatMicros } from "./ts-dashboard-utils"
import type { TsInflightRequest } from "@common/src/timeseries-dashboard"

const columns: TsColumn<TsInflightRequest>[] = [
  { id: "node", header: "Coordinator", cell: (row) => <Typography variant="code">{row.nodeId}</Typography> },
  { id: "command", header: "Operation", className: "w-32", cell: (row) => <Typography variant="code">{row.command}</Typography> },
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
}

// Cluster only: the tool for a hung fan-out, showing which command, how long, and how many peers
// have yet to answer. A request leaves the list once its timeout fires.
export function TsInflight({ requests, error }: TsInflightProps) {
  return (
    <TsSection
      description={
        "From TS._DEBUG INFLIGHT on every node: fan-out requests still waiting on peers, oldest first. Requests " +
        "usually finish within one refresh, so an entry that persists points at a slow or unreachable peer."
      }
      title="In-flight fan-outs"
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
          columns={columns}
          rowKey={(row) => `${row.nodeId}/${row.id}`}
          rows={requests}
        />
      )}
    </TsSection>
  )
}

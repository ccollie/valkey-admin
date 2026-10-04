import { Typography } from "../ui/typography"
import { PromqlResultView, QueryStats } from "./promql-result-view"
import { TimeInput } from "./promql-time-controls"
import { usePanelQuery } from "./use-panel-query"
import type { PromqlPanel } from "@/state/valkey-features/promql/promqlSlice"

interface PromqlJsonTabProps {
  connectionId: string
  panel: PromqlPanel
  onChangeTime: (time: number | null) => void
}

// The instant query's result as the module returned it, in the Prometheus API's shape.
export function PromqlJsonTab({ connectionId, panel, onChangeTime }: PromqlJsonTabProps) {
  const query = usePanelQuery(connectionId, panel, "instant")

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TimeInput label="Evaluation time" onChangeTime={onChangeTime} range={panel.range} time={panel.endTime} />
        <QueryStats query={query} />
      </div>
      <PromqlResultView query={query}>
        {(result) => (
          <div className="max-h-[60vh] overflow-auto rounded-md border border-input bg-muted/30 p-3">
            <Typography variant="codeBlock">{JSON.stringify(result, null, 2)}</Typography>
          </div>
        )}
      </PromqlResultView>
    </div>
  )
}

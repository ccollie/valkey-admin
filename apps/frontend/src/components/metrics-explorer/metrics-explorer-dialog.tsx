// Ported from Prometheus web/ui/mantine-ui/src/pages/query/MetricsExplorer/MetricsExplorer.tsx (Apache-2.0).
import { useState } from "react"
import { ChartModal } from "../ui/chart-modal"
import { LabelsExplorer } from "./labels-explorer"
import { MetricList } from "./metric-list"
import { formatSelector, readSelector } from "./explorer-selector"
import type { LabelStatsFetcher } from "./explorer-data"

interface MetricsExplorerDialogProps {
  open: boolean
  // The text of the selector being edited; the explorer opens on the labels of the one it spells.
  initialText: string
  // Callers keep it referentially stable: a new function refetches.
  labelStats: LabelStatsFetcher
  // Receives the selector as text. Closing the dialog is up to the caller.
  onAccept: (text: string) => void
  onClose: () => void
}

function OpenDialog({ initialText, labelStats, onAccept, onClose }: Omit<MetricsExplorerDialogProps, "open">) {
  const [selector, setSelector] = useState(() => readSelector(initialText))

  return (
    <ChartModal
      onClose={onClose}
      onEscapeKeyDown={(e) => {
        // Escape in a Filter… editor cancels the editor, not the selector built so far.
        if (e.target instanceof Element && e.target.closest("form[data-filter-editor]")) e.preventDefault()
      }}
      open
      subtitle={selector ? "Filter by label values, then use the selector." : "Pick a metric to explore or use."}
      title={<span className="break-all">{selector ? (selector.metric ?? "Labels") : "Metrics explorer"}</span>}
    >
      {/* Keyed by step so each starts scrolled to the top. A column, so the labels step can shrink to fit and
          scroll its own table under a fixed header. React bubbles events out of the portal to the host's tree,
          so a submit in here stops before it reaches a form the editor sits in. */}
      <div
        className="flex max-h-[70vh] flex-col overflow-y-auto"
        key={selector ? "labels" : "metrics"}
        onSubmit={(e) => e.stopPropagation()}
      >
        {selector ? (
          <LabelsExplorer
            labelStats={labelStats}
            onBack={() => setSelector(null)}
            onChange={setSelector}
            onUse={(chosen) => onAccept(formatSelector(chosen))}
            selector={selector}
          />
        ) : (
          <MetricList
            labelStats={labelStats}
            onExplore={(metric) => setSelector({ metric, matchers: [] })}
            onUse={(metric) => onAccept(formatSelector({ metric, matchers: [] }))}
          />
        )}
      </div>
    </ChartModal>
  )
}

// A two-step explorer for building a series selector: pick a metric, then narrow it by labels.
export function MetricsExplorerDialog({ open, ...props }: MetricsExplorerDialogProps) {
  // Mounted only while open, so every opening starts from the text it is given.
  return open ? <OpenDialog {...props} /> : null
}

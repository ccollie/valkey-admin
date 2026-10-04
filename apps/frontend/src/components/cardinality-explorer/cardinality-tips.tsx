import { Lightbulb } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "../ui/alert"
import type { ReactNode } from "react"
import type { CardinalityQuery } from "@common/src/timeseries-cardinality"

function Tip({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Alert>
      <Lightbulb className="text-primary" size={16} />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="text-muted-foreground [&_ul]:list-disc [&_ul]:pl-4 [&_ul]:space-y-1">
        {children}
      </AlertDescription>
    </Alert>
  )
}

function HighSeriesTip() {
  return (
    <Tip title="Metrics with a high number of series">
      <ul>
        <li>Remove labels whose values change frequently; each new value starts a new series.</li>
        <li>Delete series that are no longer read, or set a RETENTION so old samples expire.</li>
        <li>Aggregate before writing, or use compaction rules (TS.CREATERULE) to keep coarser series instead.</li>
      </ul>
    </Tip>
  )
}

function HighValuesTip() {
  return (
    <Tip title="Labels with a high number of values">
      <ul>
        <li>Reduce the number of distinct values a label can take, for example by bucketing them.</li>
        <li>Drop the label entirely if no query filters or groups by it.</li>
        <li>Keep unbounded values such as request paths, user IDs, or session IDs out of labels.</li>
      </ul>
    </Tip>
  )
}

function SingleMetricTip() {
  return (
    <Tip title="Cardinality of a selection">
      <p>
        Every series is a unique combination of label pairs, so a label with many values can create many series
        for a single metric. Start with the labels carrying the most series, then focus on one to see which values
        dominate. Edit the selector to narrow the selection further.
      </p>
    </Tip>
  )
}

function FocusLabelTip() {
  return (
    <Tip title="Series per label value">
      <p>
        For the focus label, each value is ranked by the number of series that carry it. If{" "}
        <code>instance=&quot;host-1&quot;</code> appears on 657 series and <code>instance=&quot;host-2&quot;</code>{" "}
        on 580, host-1 is responsible for the larger share of series.
      </p>
    </Tip>
  )
}

export function CardinalityTips({ query }: { query: CardinalityQuery }) {
  if (query.focusLabel) return <FocusLabelTip />
  if (query.match) return <SingleMetricTip />
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <HighSeriesTip />
      <HighValuesTip />
    </div>
  )
}

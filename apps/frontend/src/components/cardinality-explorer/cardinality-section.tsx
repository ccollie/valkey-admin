import { useState } from "react"
import { ChevronDown, ChevronUp } from "lucide-react"
import { Typography } from "../ui/typography"
import { TabGroup, type TabOption } from "../ui/tab-group"
import { TooltipIcon } from "../ui/tooltip-icon"
import { Button } from "../ui/button"
import { CardinalityTable } from "./cardinality-table"
import { CardinalityBarChart } from "./cardinality-bar-chart"
import type { CardinalitySection as CardinalitySectionId } from "@common/src/timeseries-cardinality"
import type { CardinalitySectionView } from "@/state/valkey-features/cardinality/cardinalitySlice"
import { cn } from "@/lib/utils"

type View = "table" | "chart"

const VIEW_TABS: TabOption<View>[] = [
  { id: "table", label: "Table" },
  { id: "chart", label: "Chart" },
]

interface SectionCopy {
  title: (focusLabel: string) => string
  description: string
  nameLabel: string
}

const SECTION_COPY: Record<CardinalitySectionId, SectionCopy> = {
  seriesCountByMetricName: {
    title: () => "Metric names with the most series",
    description:
      "A metric's cardinality is the number of series sharing its name, one per unique combination of labels. " +
      "Metrics with a large share of the total are the first place to look when reducing series.",
    nameLabel: "Metric name",
  },
  seriesCountByLabelName: {
    title: () => "Labels with the most series",
    description:
      "How many series carry each label. Labels whose values change often (IDs, paths, sessions) multiply " +
      "the number of series. Select a label to see which of its values contribute the most.",
    nameLabel: "Label name",
  },
  seriesCountByLabelValuePair: {
    title: () => "Label=value pairs with the most series",
    description:
      "Label and value combinations shared by the most series. Every unique set of label pairs creates a new series.",
    nameLabel: "Label=value pair",
  },
  seriesCountByFocusLabelValue: {
    title: (focusLabel) => `Values of "${focusLabel}" with the most series`,
    description: "The values of the focus label ranked by how many series carry them.",
    nameLabel: "Label value",
  },
}

interface CardinalitySectionProps {
  section: CardinalitySectionView
  focusLabel: string
  onSelect: (section: CardinalitySectionId, name: string) => void
}

export function CardinalitySection({ section, focusLabel, onSelect }: CardinalitySectionProps) {
  const [view, setView] = useState<View>("table")
  const [isExpanded, setIsExpanded] = useState(true)
  const { title, description, nameLabel } = SECTION_COPY[section.id]
  const handleSelect = (name: string) => onSelect(section.id, name)
  const toggleLabel = isExpanded ? "Collapse section" : "Expand section"

  return (
    <section className="border border-input rounded-md shadow-xs overflow-hidden">
      <header className={cn("flex items-center justify-between gap-4 px-4 pt-2", isExpanded && "border-b border-input")}>
        <Typography as="h3" className="flex items-center gap-2 py-2" variant="subheading">
          {title(focusLabel)}
          <TooltipIcon description={description} size={14} />
        </Typography>
        <div className="flex items-center gap-2">
          {isExpanded && section.rows.length > 0 && (
            <TabGroup activeTab={view} className="border-b-0" onChange={setView} tabs={VIEW_TABS} />
          )}
          <Button
            aria-expanded={isExpanded}
            aria-label={toggleLabel}
            onClick={() => setIsExpanded((expanded) => !expanded)}
            size="icon"
            title={toggleLabel}
            variant="ghost"
          >
            {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </Button>
        </div>
      </header>
      {isExpanded && section.rows.length === 0 && (
        <Typography className="px-4 py-6 text-center text-muted-foreground" variant="bodySm">
          No entries for this selection
        </Typography>
      )}
      {isExpanded && section.rows.length > 0 && view === "table" && (
        <div className="flex max-h-96 flex-col">
          <CardinalityTable countLabel="Series" nameLabel={nameLabel} onSelect={handleSelect} rows={section.rows} />
        </div>
      )}
      {isExpanded && section.rows.length > 0 && view === "chart" && (
        <CardinalityBarChart countLabel="Series" onSelect={handleSelect} rows={section.rows} />
      )}
    </section>
  )
}

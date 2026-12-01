import { ChartArea, ChartLine } from "lucide-react"
import { ButtonGroup } from "../ui/button-group"
import type { LineAreaMode } from "./legend-settings"

const OPTIONS = [
  { value: "lines", label: <><ChartLine size={14} />Line</> },
  { value: "area", label: <><ChartArea size={14} />Area</> },
]

// The Line and Area buttons above a query chart.
export function DisplayModeToggle({ value, onChange }: { value: LineAreaMode; onChange: (mode: LineAreaMode) => void }) {
  return (
    <div aria-label="Chart style" role="group">
      <ButtonGroup onChange={(mode) => onChange(mode as LineAreaMode)} options={OPTIONS} value={value} />
    </div>
  )
}

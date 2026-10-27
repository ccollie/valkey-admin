import { useId, useState } from "react"
import { ChevronRight, X } from "lucide-react"
import { Button } from "../ui/button"
import { Input } from "../ui/input"
import { Select } from "../ui/select"
import { Typography } from "../ui/typography"
import { MatcherPill } from "./matcher-pill"
import type { LabelRow } from "./explorer-data"
import type { ExplorerMatcher, MatchOp } from "./explorer-selector"
import type { CardinalityStat } from "@common/src/timeseries-cardinality"
import { cn } from "@/lib/utils"
import { quote } from "@/lib/ts-filter/strings"

// A row of the labels explorer's table: the label with its matchers or filter editor, and its
// values by series count.

const TOP_VALUES = 5
const OPS: MatchOp[] = ["=", "!=", "=~", "!~"]

interface FilterEditorProps {
  label: string
  values: CardinalityStat[]
  onApply: (matcher: ExplorerMatcher) => void
  onCancel: () => void
}

function FilterEditor({ label, values, onApply, onCancel }: FilterEditorProps) {
  const [op, setOp] = useState<MatchOp>("=")
  const [value, setValue] = useState("")
  const listId = useId()
  return (
    <form
      className="flex items-center gap-1.5"
      // The explorer dialog leaves Escape in here to the editor.
      data-filter-editor
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel()
      }}
      onSubmit={(e) => {
        e.preventDefault()
        onApply({ label, op, value })
      }}
    >
      <Select
        aria-label="Operator"
        className="h-8 w-auto pl-2 pr-7 font-mono"
        onChange={(e) => setOp(e.currentTarget.value as MatchOp)}
        value={op}
      >
        {OPS.map((o) => <option key={o} value={o}>{o}</option>)}
      </Select>
      <Input
        aria-label="Value"
        autoFocus
        className="h-8 min-w-24 flex-1 font-mono"
        list={listId}
        onChange={(e) => setValue(e.currentTarget.value)}
        placeholder="label value"
        value={value}
      />
      <datalist id={listId}>
        {values.map((v) => <option key={v.name} value={v.name} />)}
      </datalist>
      <Button size="sm" type="submit" variant="secondary">Apply</Button>
      <Button aria-label="Cancel" className="size-8" onClick={onCancel} size="icon" title="Cancel" type="button" variant="ghost">
        <X />
      </Button>
    </form>
  )
}

interface LabelTableRowProps {
  row: LabelRow
  // Whether the row lists its values; collapsed, it shows only their count.
  open: boolean
  onToggle: () => void
  onPick: (value: string) => void
  onApply: (matcher: ExplorerMatcher) => void
  onRemove: (matcher: ExplorerMatcher) => void
  onExpand: () => void
}

export function LabelTableRow({ row, open, onToggle, onPick, onApply, onRemove, onExpand }: LabelTableRowProps) {
  const [editing, setEditing] = useState(false)
  const [full, setFull] = useState(false)
  const shown = full ? row.values : row.values.slice(0, TOP_VALUES)
  const count = `${row.values.length.toLocaleString()}${row.truncated ? "+" : ""}`

  return (
    <tr aria-label={row.name} className="border-b align-top dark:border-tw-dark-border">
      <td className="w-1/2 px-4 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            aria-expanded={open}
            className="flex cursor-pointer items-center gap-1 text-left font-mono break-all hover:text-primary"
            onClick={onToggle}
            type="button"
          >
            <ChevronRight aria-hidden className={cn("size-4 shrink-0 transition-transform", open && "rotate-90")} />
            {row.name}
          </button>
          {editing ? (
            <FilterEditor label={row.name} onApply={onApply} onCancel={() => setEditing(false)} values={row.values} />
          ) : row.matchers.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {row.matchers.map((m, i) => <MatcherPill key={i} matcher={m} onRemove={() => onRemove(m)} />)}
            </div>
          ) : (
            <Button onClick={() => setEditing(true)} size="sm" variant="outline">Filter…</Button>
          )}
        </div>
      </td>
      <td className="w-1/2 px-4 py-2">
        {/* As tall as the Filter… button, so the count lines up with the label beside it. */}
        <Typography className="font-semibold leading-8" variant="bodySm">
          {`${count} ${row.values.length === 1 && !row.truncated ? "value" : "values"}`}
        </Typography>
        {open && (
          <>
            <ul>
              {shown.map(({ name, count }) => {
                const selected = row.selected.has(name)
                return (
                  <li key={name}>
                    <button
                      aria-pressed={selected}
                      className={cn(
                        "rounded px-1 text-left hover:bg-accent cursor-pointer",
                        selected && "bg-primary/10 font-medium text-primary",
                      )}
                      onClick={() => onPick(name)}
                      title="Click to filter by value"
                      type="button"
                    >
                      <span className="font-mono break-all">{quote(name)}</span>{" "}
                      <span className="text-muted-foreground">({count.toLocaleString()} series)</span>
                    </button>
                  </li>
                )
              })}
            </ul>
            {full ? (
              <Button className="h-auto p-0" onClick={() => setFull(false)} size="sm" variant="link">Hide full values</Button>
            ) : (row.truncated || row.values.length > TOP_VALUES) && (
              // A cut-off list may be missing values (even all of them), so its count is unknown.
              <Button
                className="h-auto p-0"
                onClick={() => {
                  setFull(true)
                  onExpand()
                }}
                size="sm"
                variant="link"
              >
                {row.truncated ? "Show all values…" : `Show ${(row.values.length - TOP_VALUES).toLocaleString()} more values…`}
              </Button>
            )}
          </>
        )}
      </td>
    </tr>
  )
}

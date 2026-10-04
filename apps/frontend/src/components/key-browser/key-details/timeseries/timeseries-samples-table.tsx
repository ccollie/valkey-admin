import { useState } from "react"
import { Plus, Trash } from "lucide-react"
import { Button } from "../../../ui/button"
import DeleteModal from "../../../ui/delete-modal"
import { Input } from "../../../ui/input"
import { CustomTooltip } from "../../../ui/tooltip"
import { Typography } from "../../../ui/typography"
import { formatSampleTime, formatSampleValue } from "./format"
import type { TimeSeriesSample } from "@common/src/timeseries"
import { cn } from "@/lib/utils"

interface TimeSeriesSamplesTableProps {
  samples: TimeSeriesSample[]
  // aggregated rows are buckets, not stored samples, so they can't be deleted
  valueLabel: string
  aggregated: boolean
  readOnly: boolean
  onAdd: (timestamp: number | "*", value: number) => void
  onDelete: (timestamp: number) => void
}

// Rendering thousands of rows adds nothing the chart doesn't already show.
const MAX_ROWS = 1000

function AddSampleForm({ onAdd }: Pick<TimeSeriesSamplesTableProps, "onAdd">) {
  const [timestamp, setTimestamp] = useState("")
  const [value, setValue] = useState("")
  const [error, setError] = useState("")

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const ts = timestamp.trim()
    const parsedTs = ts === "" || ts === "*" ? "*" : Number(ts)
    if (parsedTs !== "*" && (!Number.isInteger(parsedTs) || parsedTs < 0)) {
      setError("Timestamp must be milliseconds since epoch, or blank for now.")
      return
    }
    const parsedValue = Number(value)
    if (value.trim() === "" || !Number.isFinite(parsedValue)) {
      setError("Value must be a number.")
      return
    }
    onAdd(parsedTs, parsedValue)
    setTimestamp("")
    setValue("")
    setError("")
  }

  return (
    <form aria-label="Add sample" className="flex flex-col gap-1 px-4" onSubmit={handleSubmit}>
      <div className="flex items-center gap-2">
        <Input
          aria-label="Sample timestamp"
          className="flex-1"
          inputMode="numeric"
          onChange={(e) => setTimestamp(e.target.value)}
          placeholder="Timestamp (ms) — blank for now"
          value={timestamp}
        />
        <Input
          aria-label="Sample value"
          className="w-40"
          onChange={(e) => setValue(e.target.value)}
          placeholder="Value"
          step="any"
          type="number"
          value={value}
        />
        <Button type="submit" variant="secondary">
          <Plus /> Add
        </Button>
      </div>
      {error && <Typography className="text-destructive" role="alert" variant="bodySm">{error}</Typography>}
    </form>
  )
}

export function TimeSeriesSamplesTable({
  samples, valueLabel, aggregated, readOnly, onAdd, onDelete,
}: TimeSeriesSamplesTableProps) {
  const [pendingDelete, setPendingDelete] = useState<number | null>(null)
  const canDelete = !readOnly && !aggregated
  // newest first
  const rows = samples.slice(-MAX_ROWS).reverse()

  return (
    <section aria-labelledby="ts-samples-heading" className="flex flex-col gap-3">
      <header className="flex items-center justify-between bg-muted/60 py-2 px-4">
        <Typography as="h3" id="ts-samples-heading" variant="label">
          {aggregated ? "Buckets" : "Samples"}
        </Typography>
        <Typography variant="bodyXs">
          {samples.length > MAX_ROWS
            ? `Showing newest ${MAX_ROWS.toLocaleString()} of ${samples.length.toLocaleString()}`
            : `${samples.length.toLocaleString()} rows`}
        </Typography>
      </header>

      {!readOnly && <AddSampleForm onAdd={onAdd} />}

      <div className="max-h-96 overflow-y-auto">
        <table className="w-full table-fixed">
          <thead className="sticky top-0 bg-background">
            <tr className="border-b border-border">
              <th className="py-2 px-4 text-left" scope="col">
                <Typography variant="label">{aggregated ? "Bucket start" : "Timestamp"}</Typography>
              </th>
              <th className="py-2 px-4 text-left" scope="col">
                <Typography variant="label">{valueLabel}</Typography>
              </th>
              {canDelete && <th className="w-14" scope="col"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(([timestamp, value]) => (
              <tr className={cn("border-b border-border hover:bg-muted/40")} key={timestamp}>
                <td className="py-2 px-4">
                  <Typography variant="bodySm">{formatSampleTime(timestamp)}</Typography>
                  <Typography className="text-muted-foreground" variant="code">{timestamp}</Typography>
                </td>
                <td className="py-2 px-4">
                  <Typography variant="code">{formatSampleValue(value)}</Typography>
                </td>
                {canDelete && (
                  <td className="relative py-2 pr-2 text-right">
                    <CustomTooltip content="Delete sample">
                      <Button
                        aria-label={`Delete sample at ${timestamp}`}
                        onClick={() => setPendingDelete(pendingDelete === timestamp ? null : timestamp)}
                        variant="destructiveGhost"
                      >
                        <Trash />
                      </Button>
                    </CustomTooltip>
                    {pendingDelete === timestamp && (
                      <DeleteModal
                        itemName={`${formatSampleTime(timestamp)} → ${formatSampleValue(value)}`}
                        message="You are deleting the sample:"
                        onCancel={() => setPendingDelete(null)}
                        onConfirm={() => {
                          onDelete(timestamp)
                          setPendingDelete(null)
                        }}
                      />
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

import { useState } from "react"
import { Funnel } from "lucide-react"
import * as R from "ramda"
import { TableContainer } from "../ui/table-container"
import { SortableTableHeader, StaticTableHeader, type SortOrder } from "../ui/sortable-table-header"
import { Typography } from "../ui/typography"
import { Button } from "../ui/button"
import type { CardinalityRow } from "@/state/valkey-features/cardinality/cardinalitySlice"

type SortKey = "name" | "count"

const formatCount = (count: number) => count.toLocaleString()

function ShareBar({ share }: { share: number }) {
  return (
    <div className="flex items-center gap-2">
      <div
        aria-hidden
        className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(share, 100)}%` }} />
      </div>
      <Typography className="w-14 text-right tabular-nums" variant="bodyXs">
        {share.toFixed(2)}%
      </Typography>
    </div>
  )
}

interface CardinalityTableRowProps {
  row: CardinalityRow
  onSelect: (name: string) => void
}

function CardinalityTableRow({ row, onSelect }: CardinalityTableRowProps) {
  return (
    <tr className="group border-b dark:border-tw-dark-border transition-colors hover:bg-muted/50">
      <td className="px-4 py-2">
        <button
          className="max-w-full truncate text-left text-primary hover:underline cursor-pointer"
          onClick={() => onSelect(row.name)}
          title={row.name}
          type="button"
        >
          <Typography variant="code">{row.name}</Typography>
        </button>
      </td>
      <td className="px-4 py-2 w-[15%] text-center">
        <Typography className="tabular-nums" variant="bodySm">{formatCount(row.count)}</Typography>
      </td>
      <td className="px-4 py-2 w-[25%]">
        <ShareBar share={row.share} />
      </td>
      <td className="px-4 py-2 w-12 text-right">
        <Button
          aria-label={`Filter by ${row.name}`}
          className="text-muted-foreground hover:text-primary"
          onClick={() => onSelect(row.name)}
          size="icon"
          title={`Filter by ${row.name}`}
          variant="ghost"
        >
          <Funnel size={14} />
        </Button>
      </td>
    </tr>
  )
}

interface CardinalityTableProps {
  rows: CardinalityRow[]
  nameLabel: string
  countLabel: string
  onSelect: (name: string) => void
}

export function CardinalityTable({ rows, nameLabel, countLabel, onSelect }: CardinalityTableProps) {
  const [sortKey, setSortKey] = useState<SortKey>("count")
  const [sortOrder, setSortOrder] = useState<SortOrder>("desc")

  const handleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"))
    } else {
      setSortKey(key)
      setSortOrder(key === "name" ? "asc" : "desc")
    }
  }

  const sorted = R.sort<CardinalityRow>(
    (sortOrder === "asc" ? R.ascend : R.descend)((row) => row[sortKey]),
    rows,
  )

  return (
    <TableContainer
      // Lets the rows scroll when the parent caps the height.
      className="min-h-0"
      header={
        <>
          <SortableTableHeader
            active={sortKey === "name"}
            className="justify-start"
            label={nameLabel}
            onClick={() => handleSort("name")}
            sortOrder={sortOrder}
            width="flex-1"
          />
          <SortableTableHeader
            active={sortKey === "count"}
            label={countLabel}
            onClick={() => handleSort("count")}
            sortOrder={sortOrder}
            width="w-[15%]"
          />
          <StaticTableHeader label="Share of series" width="w-[25%]" />
          <span className="w-12" />
        </>
      }
    >
      {sorted.map((row) => (
        <CardinalityTableRow key={row.name} onSelect={onSelect} row={row} />
      ))}
    </TableContainer>
  )
}

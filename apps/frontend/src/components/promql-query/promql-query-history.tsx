import { useState } from "react"
import { useSelector } from "react-redux"
import * as Dialog from "@radix-ui/react-dialog"
import { Copy, History, Play, Trash2, X } from "lucide-react"
import { Button } from "../ui/button"
import { HighlightSearchMatch } from "../ui/highlight-search-match"
import { SearchInput } from "../ui/search-input"
import { TabGroup } from "../ui/tab-group"
import { Typography } from "../ui/typography"
import { copyToClipboard } from "../timeseries-chart/copy-matcher"
import { PromqlFavoriteButton } from "./promql-favorite-button"
import { useAppDispatch } from "@/hooks/hooks"
import { cn } from "@/lib/utils"
import {
  queryListCleared,
  queryListEntryRemoved,
  selectPromqlQueryLists,
  type PromqlQueryList
} from "@/state/valkey-features/promql/promqlSlice"

const LISTS: Record<PromqlQueryList, { label: string; lifetime: string; empty: string }> = {
  session: {
    label: "Session history",
    lifetime: "Queries run on this connection, kept until the browser session ends.",
    empty: "No queries have been run on this connection in this browser session.",
  },
  saved: {
    label: "Saved history",
    lifetime: "Queries run on this connection, kept until the connection is deleted.",
    empty: "No queries have been run on this connection.",
  },
  favorites: {
    label: "Favorites",
    lifetime: "Starred queries, kept until the connection is deleted.",
    empty: "No favorite queries. Star a query to keep it here.",
  },
}

const TAB_ORDER: PromqlQueryList[] = ["session", "saved", "favorites"]

interface QueryHistoryItemProps {
  connectionId: string
  list: PromqlQueryList
  expr: string
  filter: string
  onRun: (expr: string) => void
}

function QueryHistoryItem({ connectionId, list, expr, filter, onRun }: QueryHistoryItemProps) {
  const dispatch = useAppDispatch()
  const removeLabel = list === "favorites" ? "Delete favorite" : "Remove from history"

  return (
    <li className="flex items-start gap-1 py-1.5">
      <Typography className="min-w-0 flex-1 py-2 break-all whitespace-pre-wrap" variant="code">
        <HighlightSearchMatch query={filter} text={expr} />
      </Typography>
      <Dialog.Close asChild>
        <Button
          aria-label="Run query"
          className="text-muted-foreground hover:text-primary"
          onClick={() => onRun(expr)}
          size="icon"
          title="Run query"
          variant="ghost"
        >
          <Play size={16} />
        </Button>
      </Dialog.Close>
      <Button
        aria-label="Copy query"
        className="text-muted-foreground hover:text-primary"
        onClick={() => copyToClipboard(expr, "query")}
        size="icon"
        title="Copy query"
        variant="ghost"
      >
        <Copy size={16} />
      </Button>
      {list !== "favorites" && <PromqlFavoriteButton connectionId={connectionId} expr={expr} />}
      <Button
        aria-label={removeLabel}
        onClick={() => dispatch(queryListEntryRemoved({ connectionId, list, expr }))}
        size="icon"
        title={removeLabel}
        variant="destructiveGhost"
      >
        {list === "favorites" ? <Trash2 size={16} /> : <X size={16} />}
      </Button>
    </li>
  )
}

interface ClearHistoryProps {
  label: string
  count: number
  onClear: () => void
}

function ClearHistory({ label, count, onClear }: ClearHistoryProps) {
  const [confirming, setConfirming] = useState(false)

  if (!confirming) {
    return (
      <Button onClick={() => setConfirming(true)} size="sm" variant="destructiveGhost">
        <Trash2 size={14} />
        Clear {label.toLowerCase()}
      </Button>
    )
  }
  return (
    <div className="flex items-center gap-2">
      <Typography variant="bodySm">Remove all {count} queries?</Typography>
      <Button onClick={() => setConfirming(false)} size="sm" variant="outline">Cancel</Button>
      <Button onClick={onClear} size="sm" variant="destructive">Clear</Button>
    </div>
  )
}

interface QueryHistoryContentProps {
  connectionId: string
  onRun: (expr: string) => void
}

function QueryHistoryContent({ connectionId, onRun }: QueryHistoryContentProps) {
  const dispatch = useAppDispatch()
  const lists = useSelector(selectPromqlQueryLists(connectionId))
  const [tab, setTab] = useState<PromqlQueryList>("session")
  const [filter, setFilter] = useState("")
  const needle = filter.trim()
  const queries = lists[tab].filter((q) => q.toLowerCase().includes(needle.toLowerCase()))
  const { label, lifetime, empty } = LISTS[tab]

  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <Dialog.Title asChild>
            <Typography variant="subheading">Query history</Typography>
          </Dialog.Title>
          <Dialog.Description asChild>
            <Typography className="text-muted-foreground" variant="bodyXs">{lifetime}</Typography>
          </Dialog.Description>
        </div>
        <Dialog.Close asChild>
          <Button aria-label="Close" className="h-auto hover:text-primary" variant="ghost">
            <X size={20} />
          </Button>
        </Dialog.Close>
      </div>
      <TabGroup
        activeTab={tab}
        onChange={setTab}
        tabs={TAB_ORDER.map((id) => ({ id, label: `${LISTS[id].label} (${lists[id].length})` }))}
      />
      <SearchInput
        aria-label="Filter queries"
        onChange={(e) => setFilter(e.currentTarget.value)}
        onClear={() => setFilter("")}
        placeholder="Filter queries"
        value={filter}
      />
      <div className="min-h-24 overflow-y-auto overscroll-contain">
        {queries.length > 0 ? (
          <ul aria-label={label} className="flex flex-col divide-y divide-border">
            {queries.map((expr) => (
              <QueryHistoryItem
                connectionId={connectionId}
                expr={expr}
                filter={needle}
                key={expr}
                list={tab}
                onRun={onRun}
              />
            ))}
          </ul>
        ) : (
          <Typography className="py-6 text-center text-muted-foreground" variant="bodySm">
            {lists[tab].length > 0 ? "No queries match the filter." : empty}
          </Typography>
        )}
      </div>
      {tab !== "favorites" && lists[tab].length > 0 && (
        <div className="flex justify-end">
          <ClearHistory
            count={lists[tab].length}
            // Remounts per tab, so a confirmation started on one list never clears another.
            key={tab}
            label={label}
            onClear={() => dispatch(queryListCleared({ connectionId, list: tab }))}
          />
        </div>
      )}
    </>
  )
}

interface PromqlQueryHistoryProps {
  connectionId: string
  // Puts the expression in the panel and runs it.
  onRun: (expr: string) => void
  // Styles the trigger button.
  className?: string
}

export function PromqlQueryHistory({ connectionId, onRun, className }: PromqlQueryHistoryProps) {
  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <Button
          aria-label="Show query history"
          className={cn("text-muted-foreground hover:text-primary", className)}
          size="icon"
          title="Show query history"
          variant="ghost"
        >
          <History size={16} />
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-30 bg-black/50" />
        <Dialog.Content
          className={
            "fixed top-1/2 left-1/2 z-40 flex max-h-[80vh] w-[min(48rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 " +
            "flex-col gap-3 rounded-lg border bg-white p-4 shadow-lg dark:border-tw-dark-border dark:bg-tw-dark-primary"
          }
        >
          <QueryHistoryContent connectionId={connectionId} onRun={onRun} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

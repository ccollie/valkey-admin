import { useEffect, useRef, useState, type ReactNode } from "react"
import { CircleChevronDown, CircleChevronUp } from "lucide-react"
import { Typography } from "../ui/typography"
import { TooltipIcon } from "../ui/tooltip-icon"
import { cn } from "@/lib/utils"

interface TsSectionProps {
  title: string
  description?: string
  // Controls shown in the header while expanded.
  actions?: ReactNode
  defaultExpanded?: boolean
  className?: string
  children: ReactNode
}

const scrollParent = (el: HTMLElement): HTMLElement | null => {
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent
  }
  return null
}

// A section expanded near the bottom of the page would otherwise open entirely below the fold,
// so the click looks like it did nothing. Brings as much of it into view as fits, header first.
function revealSection(section: HTMLElement) {
  const viewport = scrollParent(section)?.clientHeight ?? window.innerHeight
  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  section.scrollIntoView({
    behavior: smooth ? "smooth" : "auto",
    block: section.offsetHeight <= viewport ? "nearest" : "start",
  })
}

export function TsSection({ title, description, actions, defaultExpanded = true, className, children }: TsSectionProps) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded)
  const sectionRef = useRef<HTMLElement>(null)
  // Set by the toggle only, so sections open by default do not scroll the page on mount.
  const expandedByUser = useRef(false)
  const toggleLabel = isExpanded ? "Collapse section" : "Expand section"

  useEffect(() => {
    if (!isExpanded || !expandedByUser.current || !sectionRef.current) return
    expandedByUser.current = false
    revealSection(sectionRef.current)
  }, [isExpanded])

  const toggle = () => {
    expandedByUser.current = !isExpanded
    setIsExpanded(!isExpanded)
  }

  return (
    <section className={cn("border border-input rounded-md shadow-xs overflow-hidden", className)} ref={sectionRef}>
      <header className={cn("flex items-center justify-between gap-4 px-4 pt-2", isExpanded && "border-b border-input")}>
        <Typography as="h3" className="flex items-center gap-2 py-2" variant="subheading">
          {title}
          {description && <TooltipIcon description={description} size={14} />}
        </Typography>
        <div className="flex items-center gap-2">
          {isExpanded && actions}
          {/* Styled like the main Dashboard's accordion toggles. */}
          <button
            aria-expanded={isExpanded}
            aria-label={toggleLabel}
            className="cursor-pointer text-primary hover:text-primary/80"
            onClick={toggle}
            title={toggleLabel}
            type="button"
          >
            {isExpanded ? <CircleChevronUp aria-hidden /> : <CircleChevronDown aria-hidden />}
          </button>
        </div>
      </header>
      {isExpanded && children}
    </section>
  )
}

export interface TsColumn<T> {
  id: string
  header: ReactNode
  cell: (row: T) => ReactNode
  align?: "left" | "right"
  className?: string
}

interface TsTableProps<T> {
  columns: TsColumn<T>[]
  rows: T[]
  rowKey: (row: T) => string
  caption: string
}

export function TsTable<T>({ columns, rows, rowKey, caption }: TsTableProps<T>) {
  const align = (column: TsColumn<T>) => (column.align === "right" ? "text-right" : "text-left")
  return (
    // `relative` contains the absolutely positioned sr-only caption. Without it the caption's
    // containing block lies outside the page's scroll container, so it escapes that container's
    // clipping and stretches the document, scrolling the whole window.
    <div className="relative max-h-96 overflow-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 z-10 bg-background">
          <tr className="border-b-2 dark:border-tw-dark-border">
            {columns.map((column) => (
              <th className={cn("px-4 py-2 text-xs font-bold", align(column), column.className)} key={column.id} scope="col">
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr className="border-b dark:border-tw-dark-border transition-colors hover:bg-muted/50" key={rowKey(row)}>
              {columns.map((column) => (
                <td className={cn("px-4 py-2 tabular-nums", align(column), column.className)} key={column.id}>
                  {column.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// Single-hue share bar, as in the Cardinality Explorer: the label carries identity, not color.
export function ShareBar({ share }: { share: number }) {
  return (
    <div className="flex items-center gap-2">
      <div aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(share, 100)}%` }} />
      </div>
      <Typography className="w-14 text-right tabular-nums" variant="bodyXs">
        {share.toFixed(1)}%
      </Typography>
    </div>
  )
}

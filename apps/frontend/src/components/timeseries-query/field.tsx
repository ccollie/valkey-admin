import { Label } from "../ui/label"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

// A query field: its label, its controls in a row, and its validation message.
export function Field({ label, error, className, children }: { label: string; error?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <div className="flex items-center gap-1.5">{children}</div>
      {error && <span className="text-xs text-destructive" role="alert">{error}</span>}
    </div>
  )
}

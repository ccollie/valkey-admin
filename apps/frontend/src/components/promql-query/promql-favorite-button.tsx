import { useSelector } from "react-redux"
import { Star } from "lucide-react"
import { Button } from "../ui/button"
import { useAppDispatch } from "@/hooks/hooks"
import { favoriteToggled, selectPromqlQueryLists } from "@/state/valkey-features/promql/promqlSlice"
import { cn } from "@/lib/utils"

interface PromqlFavoriteButtonProps {
  connectionId: string
  expr: string
  className?: string
}

export function PromqlFavoriteButton({ connectionId, expr, className }: PromqlFavoriteButtonProps) {
  const dispatch = useAppDispatch()
  const { favorites } = useSelector(selectPromqlQueryLists(connectionId))
  const trimmed = expr.trim()
  const favorite = trimmed !== "" && favorites.includes(trimmed)
  const label = favorite ? "Remove from favorites" : "Add to favorites"

  return (
    <Button
      aria-label={label}
      aria-pressed={favorite}
      className={cn("text-muted-foreground hover:text-primary", favorite && "text-amber-500 hover:text-amber-600", className)}
      disabled={trimmed === ""}
      onClick={() => dispatch(favoriteToggled({ connectionId, expr: trimmed }))}
      size="icon"
      title={label}
      variant="ghost"
    >
      <Star className={cn(favorite && "fill-current")} size={16} />
    </Button>
  )
}

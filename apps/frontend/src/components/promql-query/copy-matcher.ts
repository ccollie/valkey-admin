import { toast } from "sonner"

export const copyMatcher = (matcher: string) => {
  if (!("clipboard" in navigator)) {
    toast.error("Clipboard is not available here (most likely because the page is not served over HTTPS).")
    return
  }
  navigator.clipboard
    .writeText(matcher)
    .then(() => toast.success(`Copied label matcher ${matcher}`))
    .catch(() => toast.error("Label matcher could not be copied to the clipboard."))
}

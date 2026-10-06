import { toast } from "sonner"

// `what` names the copied text in the toasts, such as "label matcher".
export const copyToClipboard = (text: string, what: string) => {
  if (!("clipboard" in navigator)) {
    toast.error("Clipboard is not available here (most likely because the page is not served over HTTPS).")
    return
  }
  navigator.clipboard
    .writeText(text)
    .then(() => toast.success(`Copied ${what}`))
    .catch(() => toast.error(`The ${what} could not be copied to the clipboard.`))
}

export const copyMatcher = (matcher: string) => copyToClipboard(matcher, `label matcher ${matcher}`)

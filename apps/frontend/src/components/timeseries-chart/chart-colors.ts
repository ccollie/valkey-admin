// Colors for the canvas chart, which cannot read CSS variables itself.

// The theme colors the chart draws its frame with.
export interface ChartPalette {
  border: string
  mutedForeground: string
  background: string
}

// Colors a canvas cannot parse as written: CSS variables, and mixes, which canvases parse unevenly.
const NEEDS_RESOLVING = /\b(var|color-mix)\(/

// A color a canvas can use: var(--x) and other CSS colors are resolved through a probe element in host.
// The probe sits in host so it sees the same variables, such as the dark theme's. A color the browser
// cannot resolve is returned as given.
export function resolveCssColor(color: string, host: HTMLElement): string {
  if (!NEEDS_RESOLVING.test(color)) return color
  const probe = document.createElement("span")
  probe.style.display = "none"
  probe.style.color = color
  host.appendChild(probe)
  try {
    return getComputedStyle(probe).color || color
  } finally {
    probe.remove()
  }
}

export const readPalette = (host: HTMLElement): ChartPalette => ({
  border: resolveCssColor("var(--border)", host),
  mutedForeground: resolveCssColor("var(--muted-foreground)", host),
  background: resolveCssColor("var(--background)", host),
})

// The app themes by a "dark" class on the root element (see DarkModeContext). Watching the class keeps
// the chart's resolved colors in step without needing that provider.
export const subscribeToTheme = (onChange: () => void) => {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  return () => observer.disconnect()
}
export const isDarkTheme = () => document.documentElement.classList.contains("dark")

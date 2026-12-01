// Durations written as Prometheus writes them: "1h30m", "90d", "500ms".

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY
const YEAR = 365 * DAY

const DURATION_RE = /^(([0-9]+)y)?(([0-9]+)w)?(([0-9]+)d)?(([0-9]+)h)?(([0-9]+)m)?(([0-9]+)s)?(([0-9]+)ms)?$/

// "1h30m" → 5400000; null when the text is not a Prometheus duration.
export function parsePrometheusDuration(text: string): number | null {
  const str = text.trim()
  if (str === "") return null
  if (str === "0") return 0
  const m = str.match(DURATION_RE)
  if (!m) return null
  const units: [number, number][] = [[2, YEAR], [4, WEEK], [6, DAY], [8, HOUR], [10, MINUTE], [12, SECOND], [14, 1]]
  return units.reduce((total, [pos, mult]) => total + (m[pos] === undefined ? 0 : parseInt(m[pos], 10) * mult), 0)
}

// 5400000 → "1h30m". Years and weeks are used only when exact: "90d" reads better than "12w6d".
export function formatPrometheusDuration(d: number): string {
  if (d === 0) return "0s"
  let rest = Math.abs(d)
  const parts: string[] = []
  const units: [string, number, boolean][] = [
    ["y", YEAR, true], ["w", WEEK, true], ["d", DAY, false], ["h", HOUR, false],
    ["m", MINUTE, false], ["s", SECOND, false], ["ms", 1, false],
  ]
  for (const [unit, mult, exact] of units) {
    if (exact && rest % mult !== 0) continue
    const v = Math.floor(rest / mult)
    if (v > 0) {
      rest -= v * mult
      parts.push(`${v}${unit}`)
    }
  }
  if (parts.length === 0) parts.push(`${Math.round(rest)}ms`)
  return (d < 0 ? "-" : "") + parts.join("")
}

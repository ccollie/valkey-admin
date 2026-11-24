import { useEffect, useRef, useState } from "react"
import { Input } from "../ui/input"

interface RangeKeyInputProps {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  // Mod-Enter: run the query.
  onSubmit: () => void
  // Time-series keys matching the typed text.
  suggest: (prefix: string) => Promise<string[]>
  autoFocus?: boolean
}

const SUGGEST_DELAY_MS = 250

// The key of a RANGE query, with suggestions of time-series keys matching what is typed. Plain
// Enter does nothing, so picking a suggestion never runs the query by accident.
export function RangeKeyInput({ id, label, value, onChange, onSubmit, suggest, autoFocus }: RangeKeyInputProps) {
  const [suggestions, setSuggestions] = useState<string[]>([])
  const latest = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // Only the latest lookup's answer is shown; a failed lookup leaves the list empty.
  const lookUp = (prefix: string) => {
    const request = ++latest.current
    suggest(prefix).then(
      (keys) => { if (request === latest.current) setSuggestions(keys) },
      () => { if (request === latest.current) setSuggestions([]) },
    )
  }

  useEffect(() => () => clearTimeout(timer.current), [])

  const listId = `range-keys-${id}`
  return (
    <>
      <Input
        aria-label={label}
        autoComplete="off"
        autoFocus={autoFocus}
        className="h-9 w-full font-mono"
        list={listId}
        onChange={(e) => {
          const next = e.currentTarget.value
          onChange(next)
          clearTimeout(timer.current)
          timer.current = setTimeout(() => lookUp(next), SUGGEST_DELAY_MS)
        }}
        onFocus={() => lookUp(value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            onSubmit()
          }
        }}
        placeholder="A time-series key, e.g. cpu:host1 (Mod-Enter runs)"
        spellCheck={false}
        value={value}
      />
      <datalist id={listId}>{suggestions.map((key) => <option key={key} value={key} />)}</datalist>
    </>
  )
}

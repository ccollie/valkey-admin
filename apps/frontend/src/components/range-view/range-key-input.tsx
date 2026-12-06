import { useEffect, useRef, useState } from "react"
import { ListFilter } from "lucide-react"
import { Input } from "../ui/input"
import { Button } from "../ui/button"
import { KeyPickerDialog, type KeyPickerSource } from "./key-picker-dialog"

interface RangeKeyInputProps {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  // Mod-Enter: run the query.
  onSubmit: () => void
  // Time-series keys matching the typed text, asked for once it is SUGGEST_MIN_CHARS long.
  suggest: (prefix: string) => Promise<string[]>
  // Opens the key picker, which finds a key by its labels.
  keyPicker: KeyPickerSource
  // The picker button's accessible name, which tells the queries apart.
  pickerLabel: string
  autoFocus?: boolean
}

const SUGGEST_DELAY_MS = 250
// A shorter text matches too much of a large keyspace for its suggestions to help.
const SUGGEST_MIN_CHARS = 3

// The key of a RANGE query, with suggestions of time-series keys matching what is typed (from its
// third character), and a button that picks one by its labels. Plain Enter does nothing, so picking
// a suggestion never runs the query by accident.
export function RangeKeyInput({ id, label, value, onChange, onSubmit, suggest, keyPicker, pickerLabel, autoFocus }: RangeKeyInputProps) {
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const pickerOpened = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const latest = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // Only the latest lookup's answer is shown; a failed lookup leaves the list empty, and so does a
  // text too short to look up.
  const lookUp = (prefix: string) => {
    const request = ++latest.current
    if (prefix.length < SUGGEST_MIN_CHARS) {
      setSuggestions([])
      return
    }
    suggest(prefix).then(
      (keys) => { if (request === latest.current) setSuggestions(keys) },
      () => { if (request === latest.current) setSuggestions([]) },
    )
  }

  useEffect(() => () => clearTimeout(timer.current), [])

  // Focus comes back to the key once the picker has unmounted; until then its focus trap holds it.
  useEffect(() => {
    if (pickerOpen) pickerOpened.current = true
    else if (pickerOpened.current) inputRef.current?.focus()
  }, [pickerOpen])

  const listId = `range-keys-${id}`
  return (
    <div className="relative w-full">
      <Input
        aria-label={label}
        autoComplete="off"
        autoFocus={autoFocus}
        className="h-9 w-full pr-9 font-mono"
        list={listId}
        onChange={(e) => {
          const next = e.currentTarget.value
          onChange(next)
          clearTimeout(timer.current)
          // A text too short to look up clears the list at once.
          if (next.length < SUGGEST_MIN_CHARS) lookUp(next)
          else timer.current = setTimeout(() => lookUp(next), SUGGEST_DELAY_MS)
        }}
        onFocus={() => lookUp(value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            onSubmit()
          }
        }}
        placeholder="A time-series key, e.g. cpu:host1 (Mod-Enter runs)"
        ref={inputRef}
        spellCheck={false}
        value={value}
      />
      <datalist id={listId}>{suggestions.map((key) => <option key={key} value={key} />)}</datalist>
      <Button
        aria-label={pickerLabel}
        className="absolute top-1/2 right-1.5 size-6 -translate-y-1/2 text-muted-foreground hover:text-foreground"
        onClick={() => setPickerOpen(true)}
        size="icon"
        title="Pick a key by labels"
        type="button"
        variant="ghost"
      >
        <ListFilter size={16} />
      </Button>
      <KeyPickerDialog
        onClose={() => setPickerOpen(false)}
        onPick={(key) => {
          onChange(key)
          setPickerOpen(false)
        }}
        open={pickerOpen}
        source={keyPicker}
      />
    </div>
  )
}

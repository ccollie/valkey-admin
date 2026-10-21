import { useState, type ReactNode } from "react"
import { ArrowRight, ChevronRight, Tag } from "lucide-react"
import { formatBytes } from "@common/src/bytes-conversion"
import {
  TIMESERIES,
  formatTimeSeriesDuration,
  type TimeSeriesAlter,
  type TimeSeriesDuplicatePolicy,
  type TimeSeriesInfo
} from "@common/src/timeseries"
import { EditActionButtons } from "../../../ui/edit-action-buttons"
import { Input } from "../../../ui/input"
import { Label } from "../../../ui/label"
import { Select } from "../../../ui/select"
import { Textarea } from "../../../ui/textarea"
import { Typography } from "../../../ui/typography"
import { formatSummaryTime } from "./format"

interface TimeSeriesInfoPanelProps {
  info: TimeSeriesInfo
  readOnly: boolean
  onSave: (alter: TimeSeriesAlter) => void
}

const formatRetention = (ms: number) => (ms === 0 ? "Unlimited" : formatTimeSeriesDuration(ms))

const labelsToText = (labels: Record<string, string>) =>
  Object.entries(labels).map(([name, value]) => `${name}=${value}`).join("\n")

// One `name=value` per line. Returns an error message instead of labels when a line is malformed.
function parseLabelsText(text: string): { labels: Record<string, string> } | { error: string } {
  const labels: Record<string, string> = {}
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.trim()
    if (!line) continue
    const eq = line.indexOf("=")
    const name = eq === -1 ? "" : line.slice(0, eq).trim()
    if (!name) return { error: `Line ${i + 1}: expected name=value` }
    labels[name] = line.slice(eq + 1).trim()
  }
  return { labels }
}

const sameLabels = (a: Record<string, string>, b: Record<string, string>) =>
  labelsToText(Object.fromEntries(Object.entries(a).sort())) === labelsToText(Object.fromEntries(Object.entries(b).sort()))

// Series from Prometheus-style sources can carry a dozen labels, so the section folds away. Open by default.
function CollapsibleLabels({ count, children }: { count?: number; children: ReactNode }) {
  return (
    <details className="group flex flex-col gap-2" open>
      <Typography
        asChild
        className="flex cursor-pointer list-none items-center gap-1 [&::-webkit-details-marker]:hidden"
        variant="bodyXs"
      >
        <summary>
          <ChevronRight aria-hidden className="transition-transform group-open:rotate-90" size={14} />
          Labels{count != null && ` (${count})`}
        </summary>
      </Typography>
      {children}
    </details>
  )
}

export function TimeSeriesInfoPanel({ info, readOnly, onSave }: TimeSeriesInfoPanelProps) {
  const [isEditable, setIsEditable] = useState(false)
  const [retention, setRetention] = useState("")
  const [duplicatePolicy, setDuplicatePolicy] = useState("")
  const [labelsText, setLabelsText] = useState("")
  const [error, setError] = useState("")

  const handleEdit = () => {
    if (isEditable) {
      setIsEditable(false)
      setError("")
      return
    }
    setRetention(String(info.retentionTime))
    setDuplicatePolicy(info.duplicatePolicy?.toUpperCase() ?? "")
    setLabelsText(labelsToText(info.labels))
    setIsEditable(true)
  }

  const handleSave = () => {
    const retentionMs = Number(retention)
    if (!Number.isInteger(retentionMs) || retentionMs < 0) {
      setError("Retention must be a whole number of milliseconds (0 = unlimited).")
      return
    }
    const parsed = parseLabelsText(labelsText)
    if ("error" in parsed) {
      setError(parsed.error)
      return
    }

    // only send what changed
    const alter: TimeSeriesAlter = {}
    if (retentionMs !== info.retentionTime) alter.retention = retentionMs
    if (duplicatePolicy && duplicatePolicy !== info.duplicatePolicy?.toUpperCase()) {
      alter.duplicatePolicy = duplicatePolicy as TimeSeriesDuplicatePolicy
    }
    if (!sameLabels(parsed.labels, info.labels)) alter.labels = parsed.labels

    if (Object.keys(alter).length > 0) onSave(alter)
    setIsEditable(false)
    setError("")
  }

  const hasSamples = info.totalSamples > 0
  const stats: [string, string][] = [
    ["Samples", info.totalSamples.toLocaleString()],
    ["First sample", hasSamples ? formatSummaryTime(info.firstTimestamp) : "—"],
    ["Last sample", hasSamples ? formatSummaryTime(info.lastTimestamp) : "—"],
    ["Retention", formatRetention(info.retentionTime)],
    ["Duplicate policy", info.duplicatePolicy?.toUpperCase() ?? "Module default"],
    ["Chunks", `${info.chunkCount.toLocaleString()} × ${formatBytes(info.chunkSize)}${info.chunkType ? ` (${info.chunkType})` : ""}`],
    ["Memory", formatBytes(info.memoryUsage)],
  ]

  return (
    <section aria-labelledby="ts-info-heading" className="flex flex-col gap-3">
      <header className="flex items-center justify-between bg-muted/60 py-1 px-4">
        <Typography as="h3" id="ts-info-heading" variant="label">Series</Typography>
        <EditActionButtons
          isEditable={isEditable}
          onEdit={handleEdit}
          onSave={handleSave}
          readOnly={readOnly}
        />
      </header>

      {isEditable ? (
        <div className="grid gap-4 px-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="ts-retention">Retention (ms)</Label>
            <Input
              id="ts-retention"
              min={0}
              onChange={(e) => setRetention(e.target.value)}
              step={1}
              type="number"
              value={retention}
            />
            <Typography variant="bodyXs">
              {Number.isFinite(Number(retention)) ? formatRetention(Number(retention)) : ""}
            </Typography>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="ts-duplicate-policy">Duplicate policy</Label>
            <Select
              aria-label="Duplicate policy"
              id="ts-duplicate-policy"
              onChange={(e) => setDuplicatePolicy(e.target.value)}
              value={duplicatePolicy}
            >
              {!info.duplicatePolicy && <option value="">Module default</option>}
              {TIMESERIES.DUPLICATE_POLICIES.map((policy) => (
                <option key={policy} value={policy}>{policy}</option>
              ))}
            </Select>
          </div>
          <div className="md:col-span-2">
            <CollapsibleLabels>
              <Label htmlFor="ts-labels">One name=value per line</Label>
              <Textarea
                aria-label="Labels (one name=value per line)"
                className="min-h-24 font-mono text-sm"
                id="ts-labels"
                onChange={(e) => setLabelsText(e.target.value)}
                placeholder={"sensor_id=2\nregion=eu-west"}
                value={labelsText}
              />
            </CollapsibleLabels>
          </div>
          {error && (
            <Typography className="text-destructive md:col-span-2" role="alert" variant="bodySm">{error}</Typography>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-4 px-4">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-4">
            {stats.map(([term, value]) => (
              <div key={term}>
                <Typography asChild variant="bodyXs"><dt>{term}</dt></Typography>
                <Typography asChild className="tabular-nums" variant="bodySm"><dd>{value}</dd></Typography>
              </div>
            ))}
          </dl>

          <CollapsibleLabels count={Object.keys(info.labels).length}>
            {Object.keys(info.labels).length > 0 ? (
              <ul className="flex flex-wrap gap-2">
                {Object.entries(info.labels).map(([name, value]) => (
                  <li className="flex items-center gap-1 rounded-full border border-border px-2 py-0.5" key={name}>
                    <Tag aria-hidden className="text-muted-foreground" size={12} />
                    <Typography variant="code">{name}={value}</Typography>
                  </li>
                ))}
              </ul>
            ) : (
              <Typography variant="bodySm">No labels</Typography>
            )}
          </CollapsibleLabels>

          {(info.sourceKey || info.rules.length > 0) && (
            <div className="flex flex-col gap-2">
              <Typography variant="bodyXs">Compaction</Typography>
              {info.sourceKey && (
                <Typography variant="bodySm">
                  Compacted from <Typography as="span" variant="code">{info.sourceKey}</Typography>
                </Typography>
              )}
              {info.rules.length > 0 && (
                <ul className="flex flex-col gap-1">
                  {info.rules.map((rule) => (
                    <li className="flex items-center gap-2" key={rule.destKey}>
                      <ArrowRight aria-hidden className="text-muted-foreground" size={14} />
                      <Typography variant="code">{rule.destKey}</Typography>
                      <Typography variant="bodySm">
                        {rule.aggregator} every {formatTimeSeriesDuration(rule.bucketDuration)}
                      </Typography>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

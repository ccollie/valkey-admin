import { useState, type KeyboardEvent, type MouseEvent } from "react"
import { ChevronRight } from "lucide-react"
import { escapePromqlString, maybeQuoteLabelName } from "@common/src/timeseries-promql"
import { Typography } from "../ui/typography"
import { Button } from "../ui/button"
import { Input } from "../ui/input"
import { Label } from "../ui/label"
import { Select } from "../ui/select"
import { Switch } from "../ui/switch"
import { copyMatcher } from "./copy-matcher"
import {
  LEGEND_COLLAPSE_SERIES_LIMIT,
  STATS_ORDER,
  applyLegendFormat,
  commonLabels,
  formatStat,
  groupLegendSeries,
  labelNames,
  type LegendGroup
} from "./legend-data"
import type { GraphSeries } from "./chart-data"
import type { GraphLegendSettings } from "./legend-settings"
import { cn } from "@/lib/utils"

type OnClickSeries = (key: string, toggleOnly: boolean) => void
// Called with the series whose entry the pointer or keyboard is on, and null once it leaves.
type OnFocusSeries = (key: string | null) => void

const matcher = (name: string, value: string) => `${maybeQuoteLabelName(name)}="${escapePromqlString(value)}"`

// Copies a label matcher without also toggling the series or group it sits in.
const copyOnClick = (text: string) => (e: MouseEvent) => {
  e.preventDefault()
  e.stopPropagation()
  copyMatcher(text)
}

const seriesClick = (key: string, onClickSeries: OnClickSeries) => (e: MouseEvent) =>
  onClickSeries(key, e.ctrlKey || e.metaKey)

// Inline-block so it keeps its size in a table cell as well as in the lines view's grid.
function Marker({ color }: { color: string }) {
  return <span aria-hidden className="mt-0.5 inline-block size-3 shrink-0 rounded-xs align-middle" style={{ backgroundColor: color }} />
}

interface SettingToggleProps {
  label: string
  info: string
  checked: boolean
  onChange: (checked: boolean) => void
}

function SettingToggle({ label, info, checked, onChange }: SettingToggleProps) {
  return (
    <Label className="cursor-pointer font-normal" title={info}>
      <Switch checked={checked} onCheckedChange={onChange} />
      {label}
    </Label>
  )
}

// Keeps what is typed until Enter or leaving the field, so the legend does not reflow per keystroke.
function LegendFormatInput({ format, onApply }: { format: string; onApply: (format: string) => void }) {
  const [draft, setDraft] = useState(format)
  const apply = () => {
    if (draft !== format) onApply(draft)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") apply()
  }

  return (
    <Input
      aria-label="Legend format"
      className="h-8 w-48 font-mono"
      onBlur={apply}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onKeyDown={onKeyDown}
      placeholder="{{label_name}}"
      title="Name series with text and {{label_name}} placeholders."
      value={draft}
    />
  )
}

interface LegendConfigsProps {
  settings: GraphLegendSettings
  groupByOptions: string[]
  hasHidden: boolean
  onChange: (changes: Partial<GraphLegendSettings>) => void
  onShowAll: () => void
}

function LegendConfigs({ settings, groupByOptions, hasHidden, onChange, onShowAll }: LegendConfigsProps) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <SettingToggle
        checked={settings.view === "table"}
        info="Lists the series as a table with a column per label."
        label="Table view"
        onChange={(table) => onChange({ view: table ? "table" : "lines" })}
      />
      <SettingToggle
        checked={settings.hideCommonLabels}
        info="Leaves out labels that are the same for every series, listing them once above the group."
        label="Hide common labels"
        onChange={(hideCommonLabels) => onChange({ hideCommonLabels })}
      />
      <SettingToggle
        checked={settings.hideStats}
        info="Leaves out each series' min, median, max, range, and last value."
        label="Hide statistics"
        onChange={(hideStats) => onChange({ hideStats })}
      />
      <Label className="font-normal">
        Group by
        <Select
          aria-label="Group legend by"
          className="h-8"
          onChange={(e) => onChange({ groupBy: e.currentTarget.value })}
          value={settings.groupBy}
        >
          <option value="">Query</option>
          {groupByOptions.map((name) => <option key={name} value={name}>{name}</option>)}
        </Select>
      </Label>
      <LegendFormatInput
        format={settings.format}
        // Remounts when the format changes elsewhere, such as in a duplicated panel.
        key={settings.format}
        onApply={(format) => onChange({ format })}
      />
      {hasHidden && (
        <Button className="h-auto p-0" onClick={onShowAll} size="sm" variant="link">Show all series</Button>
      )}
    </div>
  )
}

interface SeriesLabelProps {
  series: GraphSeries
  format: string
  omitLabels: string[]
}

function SeriesLabel({ series, format, omitLabels }: SeriesLabelProps) {
  if (format) return <>{applyLegendFormat(series.labels, format) || series.name}</>
  if (series.legendName) return <>{series.legendName}</>

  const fields = Object.entries(series.labels).filter(([name]) => name !== "__name__" && !omitLabels.includes(name))
  return (
    <>
      <span className="font-semibold">{series.labels.__name__}</span>
      {fields.length > 0 && "{"}
      {fields.map(([name, value], idx) => {
        const text = matcher(name, value)
        return (
          <span
            className="cursor-copy rounded-sm px-0.5 hover:underline"
            key={name}
            onClick={copyOnClick(text)}
            title="Click to copy label matcher"
          >
            {text}{idx + 1 < fields.length && ","}
          </span>
        )
      })}
      {fields.length > 0 && "}"}
    </>
  )
}

interface LegendViewProps {
  series: GraphSeries[]
  hidden: ReadonlySet<string>
  settings: GraphLegendSettings
  omitLabels: string[]
  onClickSeries: OnClickSeries
  onFocusSeries: OnFocusSeries
}

function LegendLines({ series, hidden, settings, omitLabels, onClickSeries, onFocusSeries }: LegendViewProps) {
  return (
    <ul className="flex flex-col gap-px">
      {series.map((s) => (
        <li key={s.key}>
          <button
            className={cn(
              "grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 gap-y-1 rounded-sm px-2 py-1",
              "text-left hover:bg-muted",
              hidden.has(s.key) && "line-through opacity-40",
            )}
            onBlur={() => onFocusSeries(null)}
            onClick={seriesClick(s.key, onClickSeries)}
            onFocus={() => onFocusSeries(s.key)}
            onPointerEnter={() => onFocusSeries(s.key)}
            onPointerLeave={() => onFocusSeries(null)}
            title="Click to show only this series; Ctrl or Cmd click to hide or show it"
            type="button"
          >
            <Marker color={s.color} />
            <Typography className="break-all" variant="code">
              <SeriesLabel format={settings.format} omitLabels={omitLabels} series={s} />
            </Typography>
            {!settings.hideStats && s.stats.median !== null && (
              <span className="col-start-2 flex flex-wrap gap-x-4 gap-y-1">
                {STATS_ORDER.map((stat) => (
                  <Typography className="tabular-nums" key={stat} variant="bodyXs">
                    <span className="text-muted-foreground">{stat}:</span> {formatStat(s.stats[stat], s.stats)}
                  </Typography>
                ))}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}

function LegendTable({ series, hidden, settings, omitLabels, onClickSeries, onFocusSeries }: LegendViewProps) {
  const columns = labelNames(series).filter((name) => !omitLabels.includes(name))
  const stats = settings.hideStats ? [] : STATS_ORDER
  const headerClass = "sticky top-0 z-10 bg-background px-2 py-1 text-left font-semibold whitespace-nowrap"

  // No overflow wrapper: the sticky headers stick to the nearest scrolling ancestor, which has to be the legend's
  // own scroll area. A wrapper of its own would be as tall as the table, so the headers would scroll up with the rows.
  return (
    <table className="w-full text-xs">
      <thead>
        <tr className="border-b border-border">
          <th className={cn(headerClass, "w-0 pr-0")}><span className="sr-only">Color</span></th>
          {columns.map((name) => <th className={headerClass} key={name}>{name}</th>)}
          {stats.map((stat) => <th className={cn(headerClass, "text-right")} key={stat}>{stat}</th>)}
          {/* Takes the spare width, so the other columns fit their content and rows still span the legend. */}
          <th aria-hidden className={cn(headerClass, "w-full p-0")} />
        </tr>
      </thead>
      <tbody>
        {series.map((s) => (
          <tr
            className={cn("cursor-pointer hover:bg-muted", hidden.has(s.key) && "line-through opacity-40")}
            key={s.key}
            onClick={seriesClick(s.key, onClickSeries)}
            onPointerEnter={() => onFocusSeries(s.key)}
            onPointerLeave={() => onFocusSeries(null)}
            title="Click to show only this series; Ctrl or Cmd click to hide or show it"
          >
            <td className="w-0 py-1 pr-0 pl-2 leading-none"><Marker color={s.color} /></td>
            {columns.map((name) => (
              <td className="px-2 py-1 font-mono" key={name} title={s.labels[name]}>
                <span className="block max-w-64 truncate">{s.labels[name] ?? ""}</span>
              </td>
            ))}
            {stats.map((stat) => (
              <td className="px-2 py-1 text-right font-mono whitespace-nowrap tabular-nums" key={stat}>
                {formatStat(s.stats[stat], s.stats)}
              </td>
            ))}
            <td aria-hidden className="w-full p-0" />
          </tr>
        ))}
      </tbody>
    </table>
  )
}

interface LegendGroupSectionProps {
  group: LegendGroup
  groupBy: string
  hidden: ReadonlySet<string>
  settings: GraphLegendSettings
  onClickSeries: OnClickSeries
  onFocusSeries: OnFocusSeries
}

function LegendGroupSection({ group, groupBy, hidden, settings, onClickSeries, onFocusSeries }: LegendGroupSectionProps) {
  const startsCollapsed = group.series.length > LEGEND_COLLAPSE_SERIES_LIMIT
  const [open, setOpen] = useState(!startsCollapsed)
  const shared = settings.hideCommonLabels ? commonLabels(group.series) : []
  const sample = group.series[0].labels
  const View = settings.view === "table" ? LegendTable : LegendLines

  return (
    <details className="group" onToggle={(e) => setOpen(e.currentTarget.open)} open={open}>
      <summary
        className={cn(
          "flex cursor-pointer list-none flex-col gap-1 border-b border-border px-1 py-1.5 text-xs text-muted-foreground",
          "[&::-webkit-details-marker]:hidden",
        )}
      >
        <span className="flex min-w-0 items-center gap-1">
          <ChevronRight aria-hidden className="shrink-0 transition-transform group-open:rotate-90" size={14} />
          <span className="break-all">
            Group by{groupBy ? "" : " query"}: <b className="font-mono text-foreground">{group.title}</b>
          </span>
          {startsCollapsed && !open && (
            <span className="ml-auto pl-2 text-right">
              Collapsed by default ({group.series.length} series) — click to expand.
            </span>
          )}
        </span>
        {shared.length > 0 && (
          <span className="flex flex-wrap gap-x-1 pl-5">
            common labels: {"{"}
            {shared.map((name, idx) => {
              const text = matcher(name, sample[name])
              return (
                <span
                  className="cursor-copy font-mono text-foreground hover:underline"
                  key={name}
                  onClick={copyOnClick(text)}
                  title="Click to copy label matcher"
                >
                  {text}{idx + 1 < shared.length && ","}
                </span>
              )
            })}
            {"}"}
          </span>
        )}
      </summary>
      <View
        hidden={hidden}
        omitLabels={shared}
        onClickSeries={onClickSeries}
        onFocusSeries={onFocusSeries}
        series={group.series}
        settings={settings}
      />
    </details>
  )
}

interface GraphLegendProps {
  series: GraphSeries[]
  hidden: ReadonlySet<string>
  settings: GraphLegendSettings
  onChangeSettings: (changes: Partial<GraphLegendSettings>) => void
  onClickSeries: OnClickSeries
  onFocusSeries: OnFocusSeries
  onShowAll: () => void
}

export function GraphLegend({ series, hidden, settings, onChangeSettings, onClickSeries, onFocusSeries, onShowAll }: GraphLegendProps) {
  const groups = groupLegendSeries(series, settings.groupBy)
  // Keeps a label chosen for an earlier result selectable even when this result lacks it.
  const groupByOptions = [...new Set([...labelNames(series), settings.groupBy].filter(Boolean))]

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <LegendConfigs
        groupByOptions={groupByOptions}
        hasHidden={hidden.size > 0}
        onChange={onChangeSettings}
        onShowAll={onShowAll}
        settings={settings}
      />
      <div className="flex max-h-[50vh] min-w-0 flex-col gap-2 overflow-auto overscroll-contain">
        {groups.map((group) => (
          <LegendGroupSection
            group={group}
            groupBy={settings.groupBy}
            hidden={hidden}
            key={group.title}
            onClickSeries={onClickSeries}
            onFocusSeries={onFocusSeries}
            settings={settings}
          />
        ))}
      </div>
    </div>
  )
}

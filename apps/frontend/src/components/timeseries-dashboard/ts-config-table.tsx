import { Lock } from "lucide-react"
import { Typography } from "../ui/typography"
import { TooltipIcon } from "../ui/tooltip-icon"
import { TsSection } from "./ts-section"
import { groupTsConfig, isConfigDefault, type ConfigEntry } from "./ts-dashboard-utils"
import type { TsConfigParam } from "@common/src/timeseries-dashboard"

const describeParam = ({ description, type, min, max, defaultValue }: TsConfigParam) => {
  const bounds = [min, max].some((bound) => bound !== "" && bound !== "none") ? ` · range ${min}–${max}` : ""
  return `${description}${description ? " " : ""}(${type}, default ${defaultValue === "" ? "—" : defaultValue}${bounds})`
}

function ConfigRow({ entry }: { entry: ConfigEntry }) {
  const { param } = entry
  const changed = !isConfigDefault(entry)
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="flex items-center gap-1.5">
        <Typography variant="code">{entry.name}</Typography>
        {param && <TooltipIcon description={describeParam(param)} size={12} />}
        {param && !param.mutable && (
          <span title="Set at module load only; CONFIG SET cannot change it">
            <Lock aria-label="Read-only at runtime" className="text-muted-foreground" size={12} />
          </span>
        )}
      </dt>
      <dd className="truncate text-right" title={entry.value}>
        <Typography className={changed ? "font-semibold tabular-nums" : "tabular-nums"} variant="bodySm">
          {entry.value === "" ? "—" : entry.value}
        </Typography>
        {changed && param && (
          <Typography className="ml-2 text-muted-foreground" variant="bodyXs">
            default {param.defaultValue === "" ? "—" : param.defaultValue}
          </Typography>
        )}
      </dd>
    </div>
  )
}

interface TsConfigTableProps {
  config: Record<string, string>
  // From TS._DEBUG LIST_CONFIGS VERBOSE; null when debug mode is off.
  params: TsConfigParam[] | null
}

export function TsConfigTable({ config, params }: TsConfigTableProps) {
  const groups = groupTsConfig(config, params)

  return (
    <TsSection
      defaultExpanded={false}
      description={
        "CONFIG GET ts.* from one node. With debug mode on, TS._DEBUG LIST_CONFIGS adds each parameter's " +
        "description and default, and values that differ from the default are shown in bold. Change values " +
        "from Send Command with CONFIG SET."
      }
      title="Configuration"
    >
      {groups.length === 0 ? (
        <Typography className="px-4 py-6 text-center text-muted-foreground" variant="bodySm">
          Configuration is unavailable: CONFIG GET is disabled or not permitted for this user
        </Typography>
      ) : (
        <div className="grid gap-x-8 gap-y-4 p-4 md:grid-cols-2">
          {groups.map((group) => (
            <div key={group.title}>
              <Typography as="h4" className="mb-1" variant="label">{group.title}</Typography>
              <dl className="divide-y divide-border">
                {group.entries.map((entry) => <ConfigRow entry={entry} key={entry.name} />)}
              </dl>
            </div>
          ))}
        </div>
      )}
    </TsSection>
  )
}

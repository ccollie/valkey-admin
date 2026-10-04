import { Typography } from "../ui/typography"
import { TsSection } from "./ts-section"
import { groupTsConfig } from "./ts-dashboard-utils"

export function TsConfigTable({ config }: { config: Record<string, string> }) {
  const groups = groupTsConfig(config)

  return (
    <TsSection
      defaultExpanded={false}
      description="CONFIG GET ts.* from one node. Change values from Send Command with CONFIG SET."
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
                {group.entries.map(([name, value]) => (
                  <div className="flex items-baseline justify-between gap-4 py-1.5" key={name}>
                    <dt><Typography variant="code">{name}</Typography></dt>
                    <dd className="truncate text-right" title={value}>
                      <Typography className="tabular-nums" variant="bodySm">{value === "" ? "—" : value}</Typography>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      )}
    </TsSection>
  )
}

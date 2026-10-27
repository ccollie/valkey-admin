import { describe, expect, it, vi } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { CARDINALITY, type CardinalityStat, type CardinalityStats } from "@common/src/timeseries-cardinality"
import { LabelsExplorer } from "./labels-explorer"
import type { ExplorerSelector } from "./explorer-selector"
import type { LabelStatsRequest } from "./explorer-data"
import { LabelStatsError } from "@/state/valkey-features/cardinality/cardinalityRequests"

const stat = ([name, count]: [string, number]): CardinalityStat => ({ name, count })

function makeStats(totalSeries: number, pairs: [string, number][], focus?: [string, number][]): CardinalityStats {
  const labels = [...new Set(pairs.map(([pair]) => pair.slice(0, pair.indexOf("="))))]
  return {
    totalSeries,
    totalLabels: labels.length,
    totalLabelValuePairs: pairs.length,
    seriesCountByMetricName: [],
    seriesCountByLabelName: labels.map((name) => ({ name, count: totalSeries })),
    seriesCountByLabelValuePair: pairs.map(stat),
    ...(focus && { seriesCountByFocusLabelValue: focus.map(stat) }),
  }
}

const HTTP_STATS = makeStats(6300, [
  ["__name__=http", 6300],
  ["host=a", 3200],
  ["host=b", 3100],
  ["env=staging", 5900],
  ["env=dev", 270],
  ["env=prod", 130],
])

const ENV_VALUES: [string, number][] = [["staging", 5900], ["dev", 270], ["prod", 130]]

const http = (...matchers: ExplorerSelector["matchers"]): ExplorerSelector => ({ metric: "http", matchers })

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

function renderExplorer(selector: ExplorerSelector, labelStats: (request: LabelStatsRequest) => Promise<CardinalityStats>) {
  const props = { onChange: vi.fn(), onBack: vi.fn(), onUse: vi.fn() }
  const fetcher = vi.fn(labelStats)
  const view = render(<LabelsExplorer labelStats={fetcher} selector={selector} {...props} />)
  return { ...props, labelStats: fetcher, view, user: userEvent.setup() }
}

const labelRow = (name: string) => screen.getByRole("row", { name })
const filters = () => screen.getByRole("group", { name: "Filters" })

describe("LabelsExplorer", () => {
  it("shows the series count and labels without __name__", async () => {
    const { labelStats } = renderExplorer(http(), async () => HTTP_STATS)
    expect(await screen.findByText("6,300 series")).toBeInTheDocument()
    expect(labelStats).toHaveBeenCalledExactlyOnceWith({ filter: "http" })
    expect(within(filters()).getByText("No label filters")).toBeInTheDocument()
    expect(within(labelRow("env")).getByText("3 values")).toBeInTheDocument()
    expect(within(labelRow("host")).getByText("2 values")).toBeInTheDocument()
    expect(screen.queryByRole("row", { name: "__name__" })).not.toBeInTheDocument()
    expect(screen.queryByText("__name__")).not.toBeInTheDocument()
    // By cardinality: env, with more values, comes first.
    const rows = screen.getAllByRole("row").slice(1).map((row) => row.getAttribute("aria-label"))
    expect(rows).toEqual(["env", "host"])
  })

  it("starts labels collapsed, except the ones with filters", async () => {
    renderExplorer(http({ label: "env", op: "=", value: "prod" }), async ({ label }) =>
      label === "env"
        ? makeStats(6300, [], ENV_VALUES)
        : makeStats(130, [["__name__=http", 130], ["env=prod", 130], ["host=a", 70], ["host=b", 60]]))
    expect(await screen.findByText("130 series")).toBeInTheDocument()
    const env = within(labelRow("env"))
    expect(env.getByRole("button", { name: "env" })).toHaveAttribute("aria-expanded", "true")
    expect(env.getByRole("button", { name: "\"staging\" (5,900 series)" })).toBeInTheDocument()
    const host = within(labelRow("host"))
    expect(host.getByRole("button", { name: "host" })).toHaveAttribute("aria-expanded", "false")
    // Collapsed, a label still shows its value count and its Filter… button.
    expect(host.getByText("2 values")).toBeInTheDocument()
    expect(host.getByRole("button", { name: "Filter…" })).toBeInTheDocument()
    expect(host.queryByRole("button", { name: "\"a\" (70 series)" })).not.toBeInTheDocument()
  })

  it("expands and collapses a label", async () => {
    const { user } = renderExplorer(http(), async () => HTTP_STATS)
    const toggle = await screen.findByRole("button", { name: "host" })
    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(within(labelRow("host")).getByRole("button", { name: "\"a\" (3,200 series)" })).toBeInTheDocument()
    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(within(labelRow("host")).queryByRole("button", { name: "\"a\" (3,200 series)" })).not.toBeInTheDocument()
  })

  it("keeps a label the user expanded open when the selector changes", async () => {
    const { user, view } = renderExplorer(http(), async () => HTTP_STATS)
    await user.click(await screen.findByRole("button", { name: "host" }))
    view.rerender(
      <LabelsExplorer
        labelStats={async () => HTTP_STATS}
        onBack={vi.fn()}
        onChange={vi.fn()}
        onUse={vi.fn()}
        selector={http({ label: "env", op: "=", value: "prod" })}
      />,
    )
    expect(await screen.findByRole("button", { name: "host" })).toHaveAttribute("aria-expanded", "true")
  })

  it("adds label=\"value\" when a value is clicked", async () => {
    const { onChange, user } = renderExplorer(http(), async () => HTTP_STATS)
    await user.click(await screen.findByRole("button", { name: "env" }))
    await user.click(screen.getByRole("button", { name: "\"prod\" (130 series)" }))
    expect(onChange).toHaveBeenCalledWith({ metric: "http", matchers: [{ label: "env", op: "=", value: "prod" }] })
  })

  it("still lists other values of a filtered label, from its own request", async () => {
    const { labelStats } = renderExplorer(http({ label: "env", op: "=", value: "prod" }), async ({ label }) =>
      label === "env"
        ? makeStats(6300, [], ENV_VALUES)
        : makeStats(130, [["__name__=http", 130], ["env=prod", 130], ["host=a", 70], ["host=b", 60]]))
    expect(await screen.findByText("130 series")).toBeInTheDocument()
    expect(labelStats).toHaveBeenCalledWith({ filter: "http{env=\"prod\"}" })
    expect(labelStats).toHaveBeenCalledWith({ filter: "http", label: "env" })
    const env = within(labelRow("env"))
    expect(env.getByRole("button", { name: "\"staging\" (5,900 series)" })).toHaveAttribute("aria-pressed", "false")
    expect(env.getByRole("button", { name: "\"prod\" (130 series)" })).toHaveAttribute("aria-pressed", "true")
    expect(env.getByText("env=\"prod\"")).toBeInTheDocument()
  })

  it("falls back to the main pairs when a label's own request fails", async () => {
    renderExplorer(http({ label: "env", op: "=", value: "prod" }), async ({ label }) => {
      if (label === "env") throw new Error("ERR TSDB: invalid filter")
      return makeStats(130, [["__name__=http", 130], ["env=prod", 130], ["host=a", 70], ["host=b", 60]])
    })
    expect(await screen.findByText("130 series")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(within(labelRow("env")).getByRole("button", { name: "\"prod\" (130 series)" }))
      .toHaveAttribute("aria-pressed", "true")
    expect(within(labelRow("host")).getByText("2 values")).toBeInTheDocument()
  })

  it("still shows an error when the main request fails", async () => {
    renderExplorer(http({ label: "env", op: "=", value: "prod" }), async ({ label }) => {
      if (label === "env") return makeStats(6300, [], ENV_VALUES)
      throw new Error("Timeout has occurred")
    })
    expect(await screen.findByRole("alert")).toHaveTextContent("Timeout has occurred")
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
  })

  it("applies an operator from the Filter… editor", async () => {
    const { onChange, user } = renderExplorer(http(), async () => HTTP_STATS)
    const env = within(await screen.findByRole("row", { name: "env" }))
    await user.click(env.getByRole("button", { name: "Filter…" }))
    await user.selectOptions(env.getByRole("combobox", { name: "Operator" }), "!=")
    await user.type(env.getByRole("combobox", { name: "Value" }), "dev")
    await user.click(env.getByRole("button", { name: "Apply" }))
    expect(onChange).toHaveBeenCalledWith({ metric: "http", matchers: [{ label: "env", op: "!=", value: "dev" }] })
  })

  it("closes the Filter… editor on Cancel without changing the selector", async () => {
    const { onChange, user } = renderExplorer(http(), async () => HTTP_STATS)
    const env = within(await screen.findByRole("row", { name: "env" }))
    await user.click(env.getByRole("button", { name: "Filter…" }))
    await user.click(env.getByRole("button", { name: "Cancel" }))
    expect(env.queryByRole("button", { name: "Apply" })).not.toBeInTheDocument()
    expect(env.getByRole("button", { name: "Filter…" })).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("removes a matcher from its pill", async () => {
    const selector = http({ label: "env", op: "=", value: "prod" }, { label: "host", op: "!=", value: "a" })
    const { onChange, onBack, user, view } = renderExplorer(selector, async () => HTTP_STATS)
    await user.click(within(filters()).getByRole("button", { name: "Remove env=\"prod\"" }))
    expect(onChange).toHaveBeenCalledWith(http({ label: "host", op: "!=", value: "a" }))
    expect(onBack).not.toHaveBeenCalled()

    // Without a metric, removing the last pill goes back to the metric list.
    view.rerender(
      <LabelsExplorer
        labelStats={async () => HTTP_STATS}
        onBack={onBack}
        onChange={onChange}
        onUse={vi.fn()}
        selector={{ metric: null, matchers: [{ label: "env", op: "=", value: "prod" }] }}
      />,
    )
    onChange.mockClear()
    await user.click(within(filters()).getByRole("button", { name: "Remove env=\"prod\"" }))
    expect(onBack).toHaveBeenCalledOnce()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("calls onUse with the selector", async () => {
    const selector = http({ label: "env", op: "=~", value: "prod|dev" })
    const { onUse, user } = renderExplorer(selector, async () => HTTP_STATS)
    expect(screen.getByText("http{env=~\"prod|dev\"}")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Use selector" }))
    expect(onUse).toHaveBeenCalledExactlyOnceWith(selector)
  })

  it("ignores a stale reply", async () => {
    const first = deferred<CardinalityStats>()
    const second = deferred<CardinalityStats>()
    const { view, onChange, onBack, onUse } = renderExplorer(http(), ({ filter }) =>
      filter === "http" ? first.promise : second.promise)
    expect(screen.getByText("loading…")).toBeInTheDocument()
    view.rerender(
      <LabelsExplorer
        labelStats={({ filter }) => (filter === "http{host=\"a\"}" ? second.promise : Promise.resolve(makeStats(0, [])))}
        onBack={onBack}
        onChange={onChange}
        onUse={onUse}
        selector={http({ label: "host", op: "=", value: "a" })}
      />,
    )
    second.resolve(makeStats(3200, [["host=a", 3200], ["env=prod", 3200]]))
    expect(await screen.findByText("3,200 series")).toBeInTheDocument()
    first.resolve(HTTP_STATS)
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.getByText("3,200 series")).toBeInTheDocument()
    expect(screen.queryByText("6,300 series")).not.toBeInTheDocument()
  })

  it("dims the previous table while a newer request is in flight", async () => {
    const next = deferred<CardinalityStats>()
    const { view, onChange, onBack, onUse } = renderExplorer(http(), async () => HTTP_STATS)
    expect(await screen.findByText("6,300 series")).toBeInTheDocument()
    view.rerender(
      <LabelsExplorer
        labelStats={({ label }) => (label ? Promise.resolve(makeStats(6300, [], ENV_VALUES)) : next.promise)}
        onBack={onBack}
        onChange={onChange}
        onUse={onUse}
        selector={http({ label: "env", op: "=", value: "dev" })}
      />,
    )
    expect(screen.getByRole("table")).toHaveClass("opacity-50")
    expect(screen.getByText("6,300 series")).toBeInTheDocument()
    next.resolve(makeStats(270, [["env=dev", 270]]))
    expect(await screen.findByText("270 series")).toBeInTheDocument()
    expect(screen.getByRole("table")).not.toHaveClass("opacity-50")
  })

  it("fetches a label's full value list when it is expanded", async () => {
    const pairs: [string, number][] = Array.from({ length: 7 }, (_, i) => [`host=h${i}`, 70 - i])
    const { labelStats, user } = renderExplorer(http(), async ({ label }) =>
      label === "host"
        ? makeStats(700, [], [...pairs.map(([p, n]): [string, number] => [p.slice(5), n]), ["h7", 1]])
        : makeStats(700, pairs))
    const host = within(await screen.findByRole("row", { name: "host" }))
    await user.click(host.getByRole("button", { name: "host" }))
    expect(host.getAllByRole("button", { name: /series\)$/ })).toHaveLength(5)
    await user.click(host.getByRole("button", { name: "Show 2 more values…" }))
    expect(labelStats).toHaveBeenCalledWith({ filter: "http", label: "host" })
    expect(await host.findByRole("button", { name: "\"h7\" (1 series)" })).toBeInTheDocument()
    expect(host.getAllByRole("button", { name: /series\)$/ })).toHaveLength(8)
    expect(host.getByText("8 values")).toBeInTheDocument()
    await user.click(host.getByRole("button", { name: "Hide full values" }))
    expect(host.getAllByRole("button", { name: /series\)$/ })).toHaveLength(5)
  })

  it("lets a row cut off by the pair limit fetch all of its values", async () => {
    // The main reply's pairs hit the limit, so env's three may not be all of its values.
    const pods = Array.from({ length: CARDINALITY.MAX_TOP_N - 3 }, (_, i): [string, number] => [`pod=p${i}`, 9])
    const envValues: [string, number][] = [["staging", 5900], ["dev", 270], ["prod", 130], ["qa", 40], ["ci", 7], ["perf", 1]]
    const { labelStats, user } = renderExplorer(http(), async ({ label }) =>
      label === "env"
        ? makeStats(9000, [], envValues)
        : makeStats(9000, [...envValues.slice(0, 3).map(([v, n]): [string, number] => [`env=${v}`, n]), ...pods]))
    const env = within(await screen.findByRole("row", { name: "env" }))
    expect(env.getByText("3+ values")).toBeInTheDocument()
    await user.click(env.getByRole("button", { name: "env" }))
    await user.click(env.getByRole("button", { name: "Show all values…" }))
    expect(labelStats).toHaveBeenCalledWith({ filter: "http", label: "env" })
    expect(await env.findByRole("button", { name: "\"perf\" (1 series)" })).toBeInTheDocument()
    expect(env.getByText("6 values")).toBeInTheDocument()
    expect(env.getByRole("button", { name: "Hide full values" })).toBeInTheDocument()
  })

  it("shows the unsupported message and keeps Back working", async () => {
    const { onBack, user } = renderExplorer(http(), async () => {
      throw new LabelStatsError("ERR unknown command 'TS.LABELSTATS'", true)
    })
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The metrics explorer needs TS.LABELSTATS from the valkey-timeseries module.",
    )
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Back to all metrics" }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it("keeps the pills usable after a server error from a bad regex", async () => {
    const { onChange, user } = renderExplorer(http({ label: "env", op: "=~", value: "(" }), async () => {
      throw new Error("invalid regex")
    })
    expect(await screen.findByRole("alert")).toHaveTextContent("invalid regex")
    await user.click(within(filters()).getByRole("button", { name: "Remove env=~\"(\"" }))
    expect(onChange).toHaveBeenCalledWith(http())
  })

  it.each([
    ["only negative matchers", { label: "env", op: "!=", value: "prod" }],
    ["a regex that also matches an empty value", { label: "env", op: "=~", value: ".*" }],
  ] as const)("disables Use selector and skips fetching with %s", (_, matcher) => {
    const { labelStats } = renderExplorer({ metric: null, matchers: [matcher] }, async () => HTTP_STATS)
    expect(screen.getByText("Add a filter that selects a value, or pick a metric")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Use selector" })).toBeDisabled()
    expect(screen.queryByText("loading…")).not.toBeInTheDocument()
    expect(screen.queryByRole("table")).not.toBeInTheDocument()
    expect(labelStats).not.toHaveBeenCalled()
  })
})

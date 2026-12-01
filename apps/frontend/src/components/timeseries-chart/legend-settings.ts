// "area" fills each series down to zero; "stacked" piles the visible series on one another.
export type GraphDisplayMode = "lines" | "area" | "stacked"
// What the Line/Area toggle on the MRANGE and RANGE views chooses between.
export type LineAreaMode = Extract<GraphDisplayMode, "lines" | "area">
export type GraphLegendView = "lines" | "table"

export interface GraphLegendSettings {
  view: GraphLegendView
  // Leaves out labels every series shares, listing them once in the group header instead.
  hideCommonLabels: boolean
  hideStats: boolean
  // Names series by a template such as "{{instance}}"; empty shows the full series name.
  format: string
  // Groups series by this label's value; empty puts them under their query.
  groupBy: string
}

export const DEFAULT_LEGEND_SETTINGS: GraphLegendSettings = {
  view: "lines",
  hideCommonLabels: false,
  hideStats: false,
  format: "",
  groupBy: "",
}

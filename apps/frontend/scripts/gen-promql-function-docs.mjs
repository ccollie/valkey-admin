#!/usr/bin/env node
// Generates src/lib/promql/functionDocs.json, the PromQL function documentation the Explain tab
// shows, from Prometheus's docs/querying/functions.md, as the Prometheus UI generates its own
// functionDocs.tsx (web/ui/mantine-ui/src/promql/tools/gen_functions_docs). The docs are
// Copyright The Prometheus Authors, under the Apache License 2.0.
//
//   node scripts/gen-promql-function-docs.mjs [tag]
//
// The tag defaults to the Prometheus release that matches the app's @prometheus-io packages.
// The markdown is converted here, for the subset functions.md uses (paragraphs, `*` lists,
// headings, fenced and indented code, emphasis, inline code and links), so no converter has to be
// installed. Relative links point at prometheus.io, and every link opens a new window.

import { writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const TAG = process.argv[2] ?? "v3.17.0"
const SOURCE = `https://raw.githubusercontent.com/prometheus/prometheus/${TAG}/docs/querying/functions.md`
const DOCS_BASE = "https://prometheus.io/docs/prometheus/latest/querying/functions/"
// Where functions.md sits on prometheus.io, which its relative links are relative to.
const MARKDOWN_BASE = "https://prometheus.io/docs/prometheus/latest/querying/functions.md"
const OUT = join(dirname(fileURLToPath(import.meta.url)), "../src/lib/promql/functionDocs.json")

// Sections that document several functions, as the Prometheus UI's generator maps them.
const SHARED_SECTIONS = {
  "<aggregation>_over_time": [
    "avg_over_time", "min_over_time", "max_over_time", "sum_over_time", "count_over_time", "quantile_over_time",
    "stddev_over_time", "stdvar_over_time", "last_over_time", "present_over_time", "mad_over_time",
    "first_over_time", "ts_of_first_over_time", "ts_of_last_over_time", "ts_of_max_over_time", "ts_of_min_over_time",
  ],
  "Trigonometric Functions": [
    "acos", "acosh", "asin", "asinh", "atan", "atanh", "cos", "cosh", "sin", "sinh", "tan", "tanh", "deg", "pi", "rad",
  ],
}

const HEADING = /^## `([^)]+)\(\)` and `([^)]+)\(\)`$|^## `(.+)\(\)`$|^## (Trigonometric Functions)$/

const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

// ../feature_flags.md#x → https://prometheus.io/docs/prometheus/latest/feature_flags/#x, and so on.
export function resolveHref(href) {
  if (/^[a-z]+:/i.test(href)) return href
  if (href.startsWith("#")) return DOCS_BASE + href
  const url = new URL(href, MARKDOWN_BASE)
  url.pathname = url.pathname.replace(/(?:\/index)?\.md$/, "/")
  return url.toString()
}

// Inline markdown: code spans first, so nothing inside them is read as markup.
export function renderInline(text) {
  const spans = []
  const keep = (html) => `\u0000${spans.push(html) - 1}\u0000`
  let s = text.replace(/`([^`]+)`/g, (_, code) => keep(`<code>${escapeHtml(code)}</code>`))
  s = escapeHtml(s)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) =>
    keep(`<a href="${escapeHtml(resolveHref(href.replace(/&amp;/g, "&")))}" target="_blank" rel="noreferrer">${label}</a>`))
  s = s.replace(/\*\*(.+?)\*\*/gs, "<strong>$1</strong>")
  // An underscore opens emphasis only at a word's start, so snake_case names stay as they are.
  s = s.replace(/(^|[\s(“"])_(\S(?:.*?\S)?)_(?=$|[\s.,;:!?)”"])/gs, "$1<em>$2</em>")
  // Links can hold code or emphasis, and code a link label, so restore until none is left.
  while (s.includes("\u0000")) s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => spans[Number(i)])
  return s
}

// Block markdown, one section at a time.
export function renderMarkdown(markdown) {
  const lines = markdown.replace(/\s+$/, "").split("\n")
  const out = []
  let i = 0
  const blank = (line) => line.trim() === ""
  while (i < lines.length) {
    const line = lines[i]
    if (blank(line)) {
      i++
    } else if (line.startsWith("```")) {
      const code = []
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) code.push(lines[i])
      i++
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`)
    } else if (line.startsWith("    ")) {
      const code = []
      while (i < lines.length && (lines[i].startsWith("    ") || (blank(lines[i]) && lines[i + 1]?.startsWith("    ")))) {
        code.push(lines[i].slice(4))
        i++
      }
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`)
    } else if (/^#{3,6} /.test(line)) {
      const level = line.indexOf(" ")
      out.push(`<h${level}>${renderInline(line.slice(level + 1).trim())}</h${level}>`)
      i++
    } else if (/^[*-] /.test(line)) {
      const items = []
      while (i < lines.length && /^[*-] /.test(lines[i])) {
        const item = [lines[i].slice(2)]
        for (i++; i < lines.length && /^\s+\S/.test(lines[i]) && !/^[*-] /.test(lines[i]); i++) item.push(lines[i].trim())
        items.push(`<li>${renderInline(item.join("\n"))}</li>`)
        while (i < lines.length && blank(lines[i]) && /^[*-] /.test(lines[i + 1] ?? "")) i++
      }
      out.push(`<ul>${items.join("")}</ul>`)
    } else {
      const para = []
      while (i < lines.length && !blank(lines[i]) && !lines[i].startsWith("```") && !/^#{3,6} /.test(lines[i]) && !/^[*-] /.test(lines[i])) {
        para.push(lines[i])
        i++
      }
      out.push(`<p>${renderInline(para.join("\n"))}</p>`)
    }
  }
  return out.join("\n")
}

// The id prometheus.io gives a heading: `<aggregation>_over_time()` → aggregation_over_time,
// `histogram_count()` and `histogram_sum()` → histogram_count-and-histogram_sum.
export const headingAnchor = (heading) =>
  heading.toLowerCase().replace(/[^a-z0-9 _-]/g, "").trim().replace(/ +/g, "-")

// functions.md → function name → its section's anchor and markdown.
export function splitSections(markdown) {
  const sections = {}
  let names = null
  let anchor = ""
  let body = []
  const save = () => {
    if (names) for (const name of names) sections[name] = { anchor, markdown: body.join("\n") }
  }
  for (const line of markdown.split("\n")) {
    const m = HEADING.exec(line)
    if (!m) {
      body.push(line)
      continue
    }
    save()
    anchor = headingAnchor(line.slice(3))
    const title = m[3] ?? m[4]
    names = m[1] ? [m[1], m[2]] : SHARED_SECTIONS[title] ?? [title]
    body = []
  }
  save()
  return sections
}

async function main() {
  const res = await fetch(SOURCE)
  if (!res.ok) throw new Error(`${SOURCE}: ${res.status} ${res.statusText}`)
  const sections = splitSections(await res.text())
  const names = Object.keys(sections).sort()
  // A section documenting several functions is stored once, under its anchor.
  const file = {
    source: `prometheus/prometheus ${TAG} docs/querying/functions.md`,
    url: DOCS_BASE,
    license: "Copyright The Prometheus Authors, Apache License 2.0",
    functions: Object.fromEntries(names.map((name) => [name, sections[name].anchor])),
    sections: Object.fromEntries(names.map((name) => [sections[name].anchor, renderMarkdown(sections[name].markdown)])),
  }
  writeFileSync(OUT, `${JSON.stringify(file, null, 2)}\n`)
  console.log(`Wrote ${names.length} functions in ${Object.keys(file.sections).length} sections to ${OUT}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()

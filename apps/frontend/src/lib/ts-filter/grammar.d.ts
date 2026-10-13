// Lezer grammars are compiled by @lezer/generator's Vite plugin at build time.
declare module "*.grammar" {
  import type { LRParser } from "@lezer/lr"
  export const parser: LRParser
}

declare module "*.grammar.terms" {
  export const Or: number
}

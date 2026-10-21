import { afterEach, describe, expect, it, vi } from "vitest"
import { readPalette, resolveCssColor } from "./chart-colors"

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ""
})

describe("resolveCssColor", () => {
  it("returns a plain color unchanged", () => {
    const host = document.createElement("div")
    document.body.appendChild(host)
    const computed = vi.spyOn(window, "getComputedStyle")
    expect(resolveCssColor("hsl(12 65% 55%)", host)).toBe("hsl(12 65% 55%)")
    expect(resolveCssColor("red", host)).toBe("red")
    expect(computed).not.toHaveBeenCalled()
    expect(host.childElementCount).toBe(0)
  })

  it("resolves a var() through a probe element and removes the probe", () => {
    const host = document.createElement("div")
    document.body.appendChild(host)
    let probe: Element | null = null
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element) => {
      probe = el
      return { color: "rgb(1, 2, 3)" } as CSSStyleDeclaration
    })
    expect(resolveCssColor("var(--chart-1)", host)).toBe("rgb(1, 2, 3)")
    expect(probe).not.toBeNull()
    expect(probe!.parentElement).toBeNull()
    expect(host.childElementCount).toBe(0)
  })

  it("keeps the color as given when the browser cannot resolve it", () => {
    const host = document.createElement("div")
    document.body.appendChild(host)
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ color: "" } as CSSStyleDeclaration)
    expect(resolveCssColor("var(--missing)", host)).toBe("var(--missing)")
  })
})

describe("readPalette", () => {
  it("resolves the theme's border, muted text, and background colors", () => {
    const host = document.createElement("div")
    document.body.appendChild(host)
    const colors: Record<string, string> = {
      "var(--border)": "rgb(1, 1, 1)",
      "var(--muted-foreground)": "rgb(2, 2, 2)",
      "var(--background)": "rgb(3, 3, 3)",
    }
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (el: Element) => ({ color: colors[(el as HTMLElement).style.color] ?? "" }) as CSSStyleDeclaration,
    )
    expect(readPalette(host)).toEqual({ border: "rgb(1, 1, 1)", mutedForeground: "rgb(2, 2, 2)", background: "rgb(3, 3, 3)" })
  })
})

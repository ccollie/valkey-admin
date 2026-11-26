import { describe, it, expect, vi } from "vitest"
import { configureStore } from "@reduxjs/toolkit"
import { Provider } from "react-redux"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { VALKEY } from "@common/src/constants"
import { PromqlQueryHistory } from "./promql-query-history"
import promqlReducer, { type PromqlQueryLists } from "@/state/valkey-features/promql/promqlSlice"

const lists: PromqlQueryLists = { session: ["up"], saved: ["up", "sum(rate(x[5m]))"], favorites: ["sum(rate(x[5m]))"] }

const renderHistory = (queryLists: Record<string, PromqlQueryLists> = { c1: lists }) => {
  const store = configureStore({
    reducer: { [VALKEY.PROMQL.name]: promqlReducer },
    preloadedState: { [VALKEY.PROMQL.name]: { connections: {}, queryLists } },
  })
  const onRun = vi.fn()
  render(<Provider store={store}><PromqlQueryHistory connectionId="c1" onRun={onRun} /></Provider>)
  const lists = () => store.getState()[VALKEY.PROMQL.name].queryLists.c1
  return { onRun, lists, user: userEvent.setup() }
}

const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: "Show query history" }))
  return screen.getByRole("dialog")
}

describe("PromqlQueryHistory", () => {
  it("lists each history with its count, and says when one is empty", async () => {
    const { user } = renderHistory({ c1: { ...lists, session: [] } })
    const dialog = await open(user)
    expect(within(dialog).getByText("No queries have been run on this connection in this browser session.")).toBeInTheDocument()

    await user.click(within(dialog).getByRole("button", { name: "Saved history (2)" }))
    expect(within(dialog).getAllByRole("listitem").map((li) => li.querySelector("code")?.textContent))
      .toEqual(["up", "sum(rate(x[5m]))"])
  })

  it("runs a query and closes", async () => {
    const { user, onRun } = renderHistory()
    const dialog = await open(user)
    await user.click(within(dialog).getByRole("button", { name: "Run query" }))
    expect(onRun).toHaveBeenCalledWith("up")
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("filters the list", async () => {
    const { user } = renderHistory()
    const dialog = await open(user)
    await user.click(within(dialog).getByRole("button", { name: "Saved history (2)" }))
    await user.type(within(dialog).getByRole("searchbox", { name: "Filter queries" }), "RATE")
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(1)
    await user.type(within(dialog).getByRole("searchbox", { name: "Filter queries" }), "zzz")
    expect(within(dialog).getByText("No queries match the filter.")).toBeInTheDocument()
  })

  it("stars and unstars queries", async () => {
    const { user, lists: current } = renderHistory()
    const dialog = await open(user)
    await user.click(within(dialog).getByRole("button", { name: "Add to favorites" }))
    expect(current().favorites).toEqual(["up", "sum(rate(x[5m]))"])

    await user.click(within(dialog).getByRole("button", { name: "Saved history (2)" }))
    await user.click(within(dialog).getAllByRole("button", { name: "Remove from favorites" })[1])
    expect(current().favorites).toEqual(["up"])
  })

  it("shows Delete favorite instead of the star and Remove from history on the Favorites tab", async () => {
    const { user } = renderHistory()
    const dialog = await open(user)
    await user.click(within(dialog).getByRole("button", { name: "Favorites (1)" }))
    expect(within(dialog).getByRole("button", { name: "Delete favorite" })).toBeInTheDocument()
    expect(within(dialog).queryByRole("button", { name: "Remove from favorites" })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole("button", { name: "Remove from history" })).not.toBeInTheDocument()
  })

  it("deletes a favorite and leaves the history alone", async () => {
    const { user, lists: current } = renderHistory()
    const dialog = await open(user)
    await user.click(within(dialog).getByRole("button", { name: "Favorites (1)" }))
    await user.click(within(dialog).getByRole("button", { name: "Delete favorite" }))
    expect(current()).toMatchObject({ saved: ["up", "sum(rate(x[5m]))"], favorites: [] })
    expect(within(dialog).getByText("No favorite queries. Star a query to keep it here.")).toBeInTheDocument()
  })

  it("offers Delete favorite only on the Favorites tab", async () => {
    const { user } = renderHistory()
    const dialog = await open(user)
    expect(within(dialog).queryByRole("button", { name: "Delete favorite" })).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Saved history (2)" }))
    expect(within(dialog).queryByRole("button", { name: "Delete favorite" })).not.toBeInTheDocument()
  })

  it("removes one query, and clears a list only once confirmed", async () => {
    const { user, lists: current } = renderHistory()
    const dialog = await open(user)
    await user.click(within(dialog).getByRole("button", { name: "Saved history (2)" }))
    await user.click(within(dialog).getAllByRole("button", { name: "Remove from history" })[0])
    expect(current().saved).toEqual(["sum(rate(x[5m]))"])

    await user.click(within(dialog).getByRole("button", { name: "Clear saved history" }))
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(current().saved).toHaveLength(1)

    await user.click(within(dialog).getByRole("button", { name: "Clear saved history" }))
    await user.click(within(dialog).getByRole("button", { name: "Clear" }))
    expect(current()).toMatchObject({ session: ["up"], saved: [] })
  })
})

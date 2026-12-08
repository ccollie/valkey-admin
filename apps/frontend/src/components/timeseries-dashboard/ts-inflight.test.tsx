import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { TsInflight } from "./ts-inflight"
import type { TsInflightRequest } from "@common/src/timeseries-dashboard"

const request = (id: string, db: number | null): TsInflightRequest =>
  ({ nodeId: "10.0.0.1:6379", id, command: "cmd:mrange", db, ageMs: 50, remoteTargets: 2, outstanding: 1 })

describe("TsInflight", () => {
  it("shows each request's database and marks the connection's", () => {
    render(<TsInflight db={1} error={null} requests={[request("1", 0), request("2", 1), request("3", null)]} />)

    expect(screen.getByText("db 0")).toBeInTheDocument()
    expect(screen.getByText("db 1")).toBeInTheDocument()
    expect(screen.getAllByText("this connection")).toHaveLength(1)
    expect(screen.getByText("db 1").parentElement).toHaveTextContent("this connection")
  })
})

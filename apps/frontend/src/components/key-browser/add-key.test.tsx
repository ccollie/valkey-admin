import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import AddNewKey from "./add-key"
import { addKeyRequested } from "@/state/valkey-features/keys/keyBrowserSlice"

const { dispatch, modules } = vi.hoisted(() => ({
  dispatch: vi.fn(),
  modules: { timeseries: true },
}))

vi.mock("react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-router")>()),
  useParams: () => ({ id: "c1" }),
}))
vi.mock("react-redux", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-redux")>()),
  useSelector: (selector: (state: unknown) => unknown) => selector({}),
}))
vi.mock("@/hooks/hooks", () => ({ useAppDispatch: () => dispatch }))
vi.mock("@/state/valkey-features/connection/connectionSelectors", () => ({
  selectJsonModuleAvailable: () => () => false,
  selectTimeseriesModuleAvailable: () => () => modules.timeseries,
}))

const onClose = vi.fn()

async function openTimeSeriesForm() {
  render(<AddNewKey onClose={onClose} />)
  await userEvent.selectOptions(screen.getByLabelText("Select key type"), "TimeSeries")
  await userEvent.type(screen.getByLabelText("Key name *"), "temp:kitchen")
}

const submit = () => userEvent.click(screen.getByRole("button", { name: "Submit" }))

beforeEach(() => {
  dispatch.mockReset()
  onClose.mockReset()
  modules.timeseries = true
})

describe("adding a TimeSeries key", () => {
  it("sends the retention, duplicate policy and labels", async () => {
    await openTimeSeriesForm()
    await userEvent.type(screen.getByLabelText("Retention (ms)"), "86400000")
    await userEvent.selectOptions(screen.getByLabelText("Duplicate policy"), "LAST")
    await userEvent.type(screen.getByLabelText("Labels (one name=value per line)"), "room=kitchen{Enter}sensor=2")
    await submit()

    expect(dispatch).toHaveBeenCalledWith(addKeyRequested({
      connectionId: "c1",
      key: "temp:kitchen",
      keyType: "TimeSeries",
      ttl: undefined,
      tsCreate: { retention: 86400000, duplicatePolicy: "LAST", labels: { room: "kitchen", sensor: "2" } },
    }))
    expect(onClose).toHaveBeenCalled()
  })

  it("leaves empty options out so the module's defaults apply", async () => {
    await openTimeSeriesForm()
    await submit()

    expect(dispatch).toHaveBeenCalledWith(addKeyRequested({
      connectionId: "c1",
      key: "temp:kitchen",
      keyType: "TimeSeries",
      ttl: undefined,
      tsCreate: {},
    }))
  })

  it("shows the validation error instead of sending malformed labels", async () => {
    await openTimeSeriesForm()
    await userEvent.type(screen.getByLabelText("Labels (one name=value per line)"), "room")
    await submit()

    expect(screen.getByText("Labels must be one name=value per line;")).toBeTruthy()
    expect(dispatch).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it("warns and disables Submit without the TimeSeries module", async () => {
    modules.timeseries = false
    await openTimeSeriesForm()

    expect(screen.getByText("TimeSeries module is not loaded on this Valkey instance")).toBeTruthy()
    expect((screen.getByRole("button", { name: "Submit" }) as HTMLButtonElement).disabled).toBe(true)
  })
})

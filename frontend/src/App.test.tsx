import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const event = {
  id: "concert",
  name: "Test concert",
  artist: "Test artist",
  venue: "Test venue",
  location: "Test city",
  description: "A concert",
  eventDate: "2030-01-01T20:00:00Z",
  inventory: [
    { id: "vip", tier: "VIP", price: "100", totalQuantity: 3, availableQuantity: 3 },
    { id: "ga", tier: "GENERAL_ADMISSION", price: "10", totalQuantity: 3, availableQuantity: 3 }
  ]
};

function showDetails() {
  return render(<MemoryRouter initialEntries={["/events/concert"]}><App /></MemoryRouter>);
}

describe("Concert application", () => {
  it("shows loading state while concerts load", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)));
    render(<MemoryRouter><App /></MemoryRouter>);
    expect(screen.getByText("Loading concerts…")).toBeInTheDocument();
  });

  it("renders an empty state", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => []
    }));
    render(<MemoryRouter><App /></MemoryRouter>);
    expect(await screen.findByText("No concerts scheduled.")).toBeInTheDocument();
  });

  it("shows catalog loading errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Catalog unavailable")));
    render(<MemoryRouter><App /></MemoryRouter>);
    expect(await screen.findByText("Catalog unavailable")).toBeInTheDocument();
  });

  it("calculates a total and disables checkout until tickets are selected", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => event }));
    showDetails();
    const checkout = await screen.findByRole("button", { name: "Reserve tickets" });
    expect(checkout).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Increase VIP" }));
    fireEvent.click(screen.getByRole("button", { name: "Increase General Admission" }));
    expect(checkout).toBeEnabled();
    expect(screen.getByText("$110.00")).toBeInTheDocument();
  });

  it("reuses the idempotency key after a network error", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => event })
      .mockRejectedValueOnce(new Error("Connection lost"))
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        id: "reservation", status: "PENDING", expiresAt: new Date(Date.now() + 600_000).toISOString(),
        totalAmount: "100", items: [{ id: "item", tier: "VIP", quantity: 1, unitPrice: "100" }], payments: []
      }) });
    vi.stubGlobal("fetch", fetchMock);
    showDetails();
    fireEvent.click(await screen.findByRole("button", { name: "Increase VIP" }));
    fireEvent.click(screen.getByRole("button", { name: "Reserve tickets" }));
    expect(await screen.findByText("Connection lost")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reserve tickets" }));
    expect(await screen.findByText("PENDING")).toBeInTheDocument();
    const first = fetchMock.mock.calls[1]?.[1] as RequestInit;
    const second = fetchMock.mock.calls[2]?.[1] as RequestInit;
    expect(first.headers).toEqual(second.headers);
    expect((first.headers as Record<string, string>)["Idempotency-Key"]).toBeTruthy();
  });

  it("displays payment results and prevents repeated payment while submitting", async () => {
    let finishPayment: (value: { ok: boolean; json: () => Promise<object> }) => void = () => {};
    const pending = {
      id: "reservation", status: "PENDING", expiresAt: new Date(Date.now() + 600_000).toISOString(),
      totalAmount: "100", items: [{ id: "item", tier: "VIP", quantity: 1, unitPrice: "100" }], payments: []
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => event })
      .mockResolvedValueOnce({ ok: true, json: async () => pending })
      .mockImplementationOnce(() => new Promise((resolve) => { finishPayment = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    showDetails();
    fireEvent.click(await screen.findByRole("button", { name: "Increase VIP" }));
    fireEvent.click(screen.getByRole("button", { name: "Reserve tickets" }));
    const pay = await screen.findByRole("button", { name: "Simulate successful payment" });
    fireEvent.click(pay);
    expect(pay).toBeDisabled();
    finishPayment({ ok: true, json: async () => ({ ...pending, status: "CONFIRMED" }) });
    await waitFor(() => expect(screen.getByText("Payment successful. Your tickets are confirmed.")).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("shows a clear message when the hold has expired", async () => {
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => event })
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        id: "reservation", status: "PENDING", expiresAt: new Date(Date.now() - 1000).toISOString(),
        totalAmount: "100", items: [{ id: "item", tier: "VIP", quantity: 1, unitPrice: "100" }], payments: []
      }) }));
    showDetails();
    fireEvent.click(await screen.findByRole("button", { name: "Increase VIP" }));
    fireEvent.click(screen.getByRole("button", { name: "Reserve tickets" }));
    expect(await screen.findByText("This reservation has expired. Please select tickets again.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Simulate successful payment" })).not.toBeInTheDocument();
  });

  it("shows failed payment results", async () => {
    const pending = {
      id: "reservation", status: "PENDING", expiresAt: new Date(Date.now() + 600_000).toISOString(),
      totalAmount: "100", items: [{ id: "item", tier: "VIP", quantity: 1, unitPrice: "100" }], payments: []
    };
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => event })
      .mockResolvedValueOnce({ ok: true, json: async () => pending })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ...pending, status: "FAILED" }) }));
    showDetails();
    fireEvent.click(await screen.findByRole("button", { name: "Increase VIP" }));
    fireEvent.click(screen.getByRole("button", { name: "Reserve tickets" }));
    fireEvent.click(await screen.findByRole("button", { name: "Simulate failed payment" }));
    expect(await screen.findByText("Payment failed. The inventory hold was released.")).toBeInTheDocument();
  });
});

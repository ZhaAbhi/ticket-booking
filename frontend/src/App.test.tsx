import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import App from "./App";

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
});

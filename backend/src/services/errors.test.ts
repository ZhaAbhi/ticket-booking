import { describe, expect, it } from "vitest";
import { ApiError } from "./errors.js";

describe("ApiError", () => {
  it("preserves status and message", () => {
    const error = new ApiError(409, "Insufficient inventory");
    expect(error.status).toBe(409);
    expect(error.message).toBe("Insufficient inventory");
  });
});

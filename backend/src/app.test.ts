import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";

describe("API validation", () => {
  const app = createApp();

  it("rejects malformed reservation requests", async () => {
    const response = await request(app)
      .post("/api/reservations")
      .set("Idempotency-Key", "malformed-test")
      .send({ eventId: "missing", userId: "", tickets: [] });
    expect(response.status).toBe(400);
  });

  it("requires an idempotency key", async () => {
    const response = await request(app)
      .post("/api/reservations")
      .send({ eventId: "missing", userId: "demo", tickets: [{ tier: "VIP", quantity: 1 }] });
    expect(response.status).toBe(400);
  });

  it("rejects malformed JSON", async () => {
    const response = await request(app)
      .post("/api/reservations")
      .set("Content-Type", "application/json")
      .send('{"broken":');
    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Malformed JSON");
  });

  it("returns health status", async () => {
    const response = await request(app).get("/api/health");
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ok");
  });

  it("returns the demo user's reservation list", async () => {
    const response = await request(app).get("/api/users/demo-user/reservations");
    expect(response.status).toBe(200);
    expect(Array.isArray(response.body)).toBe(true);
  });
});

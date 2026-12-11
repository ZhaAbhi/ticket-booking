import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { prisma } from "./db/prisma.js";
import { expireReservations } from "./services/worker.js";

const app = createApp();
const prefix = `test-${randomUUID()}`;
const eventIds: string[] = [];

async function createEvent(vip: number, frontRow = 0, generalAdmission = 0) {
  const event = await prisma.event.create({
    data: {
      name: `${prefix} concert`,
      artist: "Test artist",
      venue: "Test venue",
      location: "Test location",
      description: "Test concert",
      eventDate: new Date("2030-01-01T20:00:00Z"),
      inventory: {
        create: [
          { tier: "VIP", price: 100, totalQuantity: vip, availableQuantity: vip },
          { tier: "FRONT_ROW", price: 50, totalQuantity: frontRow, availableQuantity: frontRow },
          { tier: "GENERAL_ADMISSION", price: 10, totalQuantity: generalAdmission, availableQuantity: generalAdmission }
        ]
      }
    }
  });
  eventIds.push(event.id);
  return event;
}

function reserve(eventId: string, user: string, key: string, tickets: Array<{ tier: string; quantity: number }>) {
  return request(app).post("/api/reservations")
    .set("Idempotency-Key", `${prefix}-${key}`)
    .send({ eventId, userId: `${prefix}-${user}`, tickets });
}

async function available(eventId: string, tier: "VIP" | "FRONT_ROW" | "GENERAL_ADMISSION") {
  const inventory = await prisma.ticketInventory.findUniqueOrThrow({ where: { eventId_tier: { eventId, tier } } });
  return inventory.availableQuantity;
}

afterAll(async () => {
  const where = { userId: { startsWith: prefix } };
  await prisma.payment.deleteMany({ where: { reservation: where } });
  await prisma.reservationItem.deleteMany({ where: { reservation: where } });
  await prisma.reservation.deleteMany({ where });
  await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  await prisma.user.deleteMany({ where: { id: { startsWith: prefix } } });
  await prisma.$disconnect();
});

describe("PostgreSQL booking and payment integration", () => {
  it("lists seeded event data and prices reservations on the server", async () => {
    const event = await createEvent(2, 1, 3);
    const detail = await request(app).get(`/api/events/${event.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.inventory).toHaveLength(3);
    const availability = await request(app).get(`/api/events/${event.id}/availability`);
    expect(availability.status).toBe(200);
    expect(availability.body).toEqual(expect.arrayContaining([
      expect.objectContaining({ tier: "VIP", price: "100", availableQuantity: 2 })
    ]));
    const response = await reserve(event.id, "price", "price", [
      { tier: "VIP", quantity: 2 }, { tier: "GENERAL_ADMISSION", quantity: 1 }
    ]);
    expect(response.status).toBe(201);
    expect(response.body.totalAmount).toBe("210");
    expect(response.body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ tier: "VIP", quantity: 2, unitPrice: "100" }),
      expect.objectContaining({ tier: "GENERAL_ADMISSION", quantity: 1, unitPrice: "10" })
    ]));
    await prisma.ticketInventory.update({
      where: { eventId_tier: { eventId: event.id, tier: "VIP" } },
      data: { price: 150 }
    });
    const saved = await request(app).get(`/api/reservations/${response.body.id}`);
    expect(saved.body.totalAmount).toBe("210");
    expect(saved.body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ tier: "VIP", unitPrice: "100" })
    ]));
  });

  it("rejects missing events and invalid ticket requests", async () => {
    const missing = await reserve(`${prefix}-missing`, "missing", "missing", [{ tier: "VIP", quantity: 1 }]);
    expect(missing.status).toBe(404);
    const event = await createEvent(1);
    for (const tickets of [
      [{ tier: "VIP", quantity: 0 }],
      [{ tier: "INVALID", quantity: 1 }],
      [{ tier: "VIP", quantity: 1 }, { tier: "VIP", quantity: 1 }]
    ]) {
      const response = await reserve(event.id, "invalid", "invalid", tickets);
      expect(response.status).toBe(400);
    }
    expect(await available(event.id, "VIP")).toBe(1);
  });

  it("enforces inventory bounds in PostgreSQL", async () => {
    const event = await createEvent(1);
    await expect(prisma.ticketInventory.update({
      where: { eventId_tier: { eventId: event.id, tier: "VIP" } },
      data: { availableQuantity: -1 }
    })).rejects.toThrow();
    expect(await available(event.id, "VIP")).toBe(1);
  });

  it("allows exactly one request to book the last ticket", async () => {
    const event = await createEvent(1);
    const tickets = [{ tier: "VIP", quantity: 1 }];
    const results = await Promise.all([
      reserve(event.id, "last-a", "last-a", tickets),
      reserve(event.id, "last-b", "last-b", tickets)
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    expect(await available(event.id, "VIP")).toBe(0);
    expect(await prisma.reservation.count({ where: { userId: { startsWith: `${prefix}-last-` }, status: "PENDING" } })).toBe(1);
  });

  it("sells all ten available tickets under twenty simultaneous requests", async () => {
    const event = await createEvent(0, 0, 10);
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
      reserve(event.id, `high-${i}`, `high-${i}`, [{ tier: "GENERAL_ADMISSION", quantity: 1 }])
    ));
    expect(results.filter((result) => result.status === 201)).toHaveLength(10);
    expect(results.filter((result) => result.status === 409)).toHaveLength(10);
    expect(await available(event.id, "GENERAL_ADMISSION")).toBe(0);
  });

  it("rolls back every tier when one is unavailable", async () => {
    const event = await createEvent(2, 0);
    const response = await reserve(event.id, "atomic", "atomic", [
      { tier: "VIP", quantity: 1 }, { tier: "FRONT_ROW", quantity: 1 }
    ]);
    expect(response.status).toBe(409);
    expect(await available(event.id, "VIP")).toBe(2);
    expect(await prisma.reservation.count({ where: { userId: `${prefix}-atomic` } })).toBe(0);
  });

  it("returns the same reservation for concurrent identical retries and rejects conflicting reuse", async () => {
    const event = await createEvent(5);
    const tickets = [{ tier: "VIP", quantity: 1 }];
    const responses = await Promise.all([
      reserve(event.id, "idempotent", "same-key", tickets),
      reserve(event.id, "idempotent", "same-key", tickets)
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect(responses[0]?.body.id).toBe(responses[1]?.body.id);
    expect(await available(event.id, "VIP")).toBe(4);
    const conflict = await reserve(event.id, "other-user", "same-key", tickets);
    expect(conflict.status).toBe(409);
    expect(await available(event.id, "VIP")).toBe(4);
  });

  it("releases expired inventory exactly once across concurrent workers", async () => {
    const event = await createEvent(1);
    const response = await reserve(event.id, "expiry", "expiry", [{ tier: "VIP", quantity: 1 }]);
    expect(response.status).toBe(201);
    await prisma.reservation.update({ where: { id: response.body.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await Promise.all([expireReservations(), expireReservations()]);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: response.body.id } })).status).toBe("EXPIRED");
    expect(await available(event.id, "VIP")).toBe(1);
  });

  it("does not both confirm and release inventory when payment races expiry", async () => {
    const event = await createEvent(1);
    const response = await reserve(event.id, "race", "race", [{ tier: "VIP", quantity: 1 }]);
    expect(response.status).toBe(201);
    await prisma.reservation.update({ where: { id: response.body.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const [payment] = await Promise.all([
      request(app).post(`/api/reservations/${response.body.id}/pay`).send({ outcome: "SUCCESS" }),
      expireReservations()
    ]);
    expect(payment.status).toBe(200);
    const reservation = await prisma.reservation.findUniqueOrThrow({ where: { id: response.body.id } });
    expect(reservation.status).toBe("EXPIRED");
    expect(await available(event.id, "VIP")).toBe(1);
    expect(await prisma.payment.count({ where: { reservationId: reservation.id } })).toBe(0);
  });

  it.each([
    { outcome: "SUCCESS", status: "CONFIRMED", remaining: 0 },
    { outcome: "FAILED", status: "FAILED", remaining: 1 }
  ])("finalizes $outcome payment only once", async ({ outcome, status, remaining }) => {
    const event = await createEvent(1);
    const response = await reserve(event.id, outcome, outcome, [{ tier: "VIP", quantity: 1 }]);
    expect(response.status).toBe(201);
    const results = await Promise.all([
      request(app).post(`/api/reservations/${response.body.id}/pay`).send({ outcome }),
      request(app).post(`/api/reservations/${response.body.id}/pay`).send({ outcome })
    ]);
    expect(results.map((result) => result.status)).toEqual([200, 200]);
    expect(results.map((result) => result.body.status)).toEqual([status, status]);
    expect(await prisma.payment.count({ where: { reservationId: response.body.id } })).toBe(1);
    expect(await available(event.id, "VIP")).toBe(remaining);
  });

  it("never releases confirmed inventory when the original hold expires", async () => {
    const event = await createEvent(1);
    const response = await reserve(event.id, "confirmed-expiry", "confirmed-expiry", [{ tier: "VIP", quantity: 1 }]);
    expect(response.status).toBe(201);
    const payment = await request(app).post(`/api/reservations/${response.body.id}/pay`).send({ outcome: "SUCCESS" });
    expect(payment.body.status).toBe("CONFIRMED");
    await prisma.reservation.update({ where: { id: response.body.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expireReservations();
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: response.body.id } })).status).toBe("CONFIRMED");
    expect(await available(event.id, "VIP")).toBe(0);
  });
});

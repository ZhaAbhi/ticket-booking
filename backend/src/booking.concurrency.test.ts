import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, TicketTier } from "./generated/prisma/client.js";
import { createReservation } from "./services/booking.js";
import { ApiError } from "./services/errors.js";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://abhishek@localhost:5432/ticket_booking_test";
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

describe("concurrency booking", () => {
  beforeAll(async () => {
    await prisma.reservationItem.deleteMany();
    await prisma.payment.deleteMany();
    await prisma.reservation.deleteMany();
    await prisma.ticketInventory.deleteMany();
    await prisma.event.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => { await prisma.$disconnect(); });

  it("allows only one of two last-ticket bookings", async () => {
    const event = await prisma.event.create({ data: {
      name: "Last Ticket", artist: "Test Artist", venue: "Test Venue", location: "Test City",
      description: "Concurrency test", eventDate: new Date("2027-01-01T20:00:00Z")
    } });
    await prisma.ticketInventory.create({ data: {
      eventId: event.id, tier: TicketTier.VIP, price: 100, totalQuantity: 1, availableQuantity: 1
    } });

    const requests = [ "user-a", "user-b" ].map((userId, index) =>
      createReservation({ eventId: event.id, userId, tickets: [{ tier: "VIP", quantity: 1 }] }, `last-ticket-${index}`)
    );
    const results = await Promise.allSettled(requests);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toHaveProperty("reason");

    const inventory = await prisma.ticketInventory.findUniqueOrThrow({ where: { eventId_tier: { eventId: event.id, tier: TicketTier.VIP } } });
    expect(inventory.availableQuantity).toBe(0);
  });

  it("keeps inventory nonnegative under high concurrency", async () => {
    const event = await prisma.event.create({ data: {
      name: "High Concurrency", artist: "Test Artist", venue: "Test Venue", location: "Test City",
      description: "Concurrency test", eventDate: new Date("2027-01-02T20:00:00Z")
    } });
    await prisma.ticketInventory.create({ data: {
      eventId: event.id, tier: TicketTier.GENERAL_ADMISSION, price: 10, totalQuantity: 10, availableQuantity: 10
    } });

    const requests = Array.from({ length: 20 }, (_, index) =>
      createReservation({ eventId: event.id, userId: `high-${index}`, tickets: [{ tier: "GENERAL_ADMISSION", quantity: 1 }] }, `high-${index}`)
    );
    const results = await Promise.allSettled(requests);
    const fulfilledCount = results.filter((result) => result.status === "fulfilled").length;
    expect(fulfilledCount).toBeGreaterThan(0);
    expect(fulfilledCount).toBeLessThanOrEqual(10);
    const inventory = await prisma.ticketInventory.findUniqueOrThrow({ where: { eventId_tier: { eventId: event.id, tier: TicketTier.GENERAL_ADMISSION } } });
    expect(inventory.availableQuantity).toBeGreaterThanOrEqual(0);
    expect(10 - inventory.availableQuantity).toBe(fulfilledCount);
  });

  it("deducts inventory once for concurrent identical idempotency keys", async () => {
    const event = await prisma.event.create({ data: {
      name: "Idempotency", artist: "Test Artist", venue: "Test Venue", location: "Test City",
      description: "Concurrency test", eventDate: new Date("2027-01-03T20:00:00Z")
    } });
    await prisma.ticketInventory.create({ data: {
      eventId: event.id, tier: TicketTier.FRONT_ROW, price: 50, totalQuantity: 5, availableQuantity: 5
    } });

    const requests = ["idem-a", "idem-b"].map((userId) =>
      createReservation({ eventId: event.id, userId, tickets: [{ tier: "FRONT_ROW", quantity: 1 }] }, "same-idempotency-key")
    );
    await Promise.allSettled(requests);
    const reservations = await prisma.reservation.findMany({ where: { idempotencyKey: "same-idempotency-key" } });
    expect(reservations).toHaveLength(1);
    const inventory = await prisma.ticketInventory.findUniqueOrThrow({ where: { eventId_tier: { eventId: event.id, tier: TicketTier.FRONT_ROW } } });
    expect(inventory.availableQuantity).toBe(4);
  });
});

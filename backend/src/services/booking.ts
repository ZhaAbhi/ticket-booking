import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../db/prisma.js";
import { ApiError } from "./errors.js";

export type BookingRequest = {
  eventId: string;
  userId: string;
  tickets: Array<{ tier: "VIP" | "FRONT_ROW" | "GENERAL_ADMISSION"; quantity: number }>;
};

export async function createReservation(input: BookingRequest, idempotencyKey: string) {
  return prisma.$transaction(async (tx) => {
      // Serialize retries for the same key before checking inventory. The unique
      // constraint remains the final authority if another writer bypasses this code.
      await tx.$queryRaw(Prisma.sql`
        SELECT pg_advisory_xact_lock(hashtextextended(${idempotencyKey}, 0))::text
      `);
      const existing = await tx.reservation.findUnique({
        where: { idempotencyKey },
        include: { items: { include: { inventory: { select: { eventId: true } } } }, payments: true }
      });
      if (existing) {
        const matches = existing.userId === input.userId &&
          existing.items.length === input.tickets.length &&
          existing.items.every((item) =>
            item.inventory.eventId === input.eventId &&
            input.tickets.some((ticket) => ticket.tier === item.tier && ticket.quantity === item.quantity)
          );
        if (!matches) throw new ApiError(409, "Idempotency key already used for a different request");
        return {
          ...existing,
          items: existing.items.map(({ inventory: _inventory, ...item }) => item)
        };
      }

      const event = await tx.event.findUnique({ where: { id: input.eventId } });
      if (!event) throw new ApiError(404, "Event not found");
      await tx.user.upsert({ where: { id: input.userId }, update: {}, create: { id: input.userId, name: `Guest ${input.userId}` } });

      const inventories = await tx.ticketInventory.findMany({
        where: { eventId: input.eventId, tier: { in: input.tickets.map((ticket) => ticket.tier) } }
      });
      let inventoryByTier = new Map(inventories.map((inventory) => [inventory.tier, inventory]));
      for (const requested of input.tickets) {
        if (!inventoryByTier.has(requested.tier)) throw new ApiError(400, `Invalid ticket tier: ${requested.tier}`);
      }

      // Sort IDs before locking to impose a deterministic lock order and avoid deadlocks.
      const inventoryIds = [...inventoryByTier.values()].map((inventory) => inventory.id).sort();
      await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "TicketInventory"
        WHERE "id" IN (${Prisma.join(inventoryIds)})
        ORDER BY "id" FOR UPDATE
      `);

      // READ COMMITTED gives this second read a fresh snapshot after any lock
      // wait, so availability and price reflect the rows we actually locked.
      const lockedInventories = await tx.ticketInventory.findMany({ where: { id: { in: inventoryIds } } });
      inventoryByTier = new Map(lockedInventories.map((inventory) => [inventory.tier, inventory]));
      let total = new Prisma.Decimal(0);
      for (const requested of input.tickets) {
        const inventory = inventoryByTier.get(requested.tier);
        if (!inventory) throw new ApiError(400, `Invalid ticket tier: ${requested.tier}`);
        if (inventory.availableQuantity < requested.quantity) {
          throw new ApiError(409, `Insufficient inventory for ${requested.tier}`);
        }
        total = total.plus(inventory.price.mul(requested.quantity));
      }

      // Conditional updates plus the database check constraint prevent negative inventory.
      for (const requested of input.tickets) {
        const result = await tx.$executeRaw(Prisma.sql`
          UPDATE "TicketInventory"
          SET "availableQuantity" = "availableQuantity" - ${requested.quantity}
          WHERE "eventId" = ${input.eventId}
            AND "tier" = ${requested.tier}::"TicketTier"
            AND "availableQuantity" >= ${requested.quantity}
        `);
        if (result !== 1) throw new ApiError(409, `Insufficient inventory for ${requested.tier}`);
      }

      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
      const reservation = await tx.reservation.create({
        data: {
          userId: input.userId,
          idempotencyKey,
          status: "PENDING",
          totalAmount: total,
          expiresAt
        }
      });

      await tx.reservationItem.createMany({
        data: input.tickets.map((ticket) => {
          const inventory = inventoryByTier.get(ticket.tier)!;
          return {
            reservationId: reservation.id,
            inventoryId: inventory.id,
            tier: ticket.tier,
            quantity: ticket.quantity,
            unitPrice: inventory.price
          };
        })
      });

      return tx.reservation.findUniqueOrThrow({
        where: { id: reservation.id },
        include: { items: true, payments: true }
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 10_000, timeout: 20_000 });
}

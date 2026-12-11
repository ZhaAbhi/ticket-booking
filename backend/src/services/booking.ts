import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../db/prisma.js";
import { ApiError } from "./errors.js";

export type BookingRequest = {
  eventId: string;
  userId: string;
  tickets: Array<{ tier: "VIP" | "FRONT_ROW" | "GENERAL_ADMISSION"; quantity: number }>;
};

export async function createReservation(input: BookingRequest, idempotencyKey: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      // A unique idempotency key is the database authority for duplicate retries.
      const existing = await tx.reservation.findUnique({ where: { idempotencyKey }, include: { items: true, payments: true } });
      if (existing) return existing;

      const event = await tx.event.findUnique({ where: { id: input.eventId } });
      if (!event) throw new ApiError(404, "Event not found");
      await tx.user.upsert({ where: { id: input.userId }, update: {}, create: { id: input.userId, name: `Guest ${input.userId}` } });

      const inventories = await tx.ticketInventory.findMany({
        where: { eventId: input.eventId, tier: { in: input.tickets.map((ticket) => ticket.tier) } }
      });
      const inventoryByTier = new Map(inventories.map((inventory) => [inventory.tier, inventory]));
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

      let total = 0;
      for (const requested of input.tickets) {
        const inventory = inventoryByTier.get(requested.tier);
        if (!inventory) throw new ApiError(400, `Invalid ticket tier: ${requested.tier}`);
        if (inventory.availableQuantity < requested.quantity) {
          throw new ApiError(409, `Insufficient inventory for ${requested.tier}`);
        }
        total += Number(inventory.price) * requested.quantity;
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
          totalAmount: new Prisma.Decimal(total.toFixed(2)),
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
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await prisma.reservation.findUnique({
        where: { idempotencyKey },
        include: { items: true, payments: true }
      });
      if (existing) return existing;
    }
    throw error;
  }
}

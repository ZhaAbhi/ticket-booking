import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../db/prisma.js";
import { ApiError } from "./errors.js";
import { expireReservationInTransaction } from "./worker.js";

export type PaymentOutcome = "SUCCESS" | "FAILED";

export async function processPayment(reservationId: string, requestedOutcome?: PaymentOutcome) {
  return prisma.$transaction(async (tx) => {
    // Lock the reservation so payment, failure, confirmation, and expiration cannot race.
    const rows = await tx.$queryRaw<Array<{ id: string; status: string; expiresAt: Date }>>(Prisma.sql`
      SELECT "id", "status", "expiresAt" FROM "Reservation"
      WHERE "id" = ${reservationId}
      FOR UPDATE
    `);
    const reservation = rows[0];
    if (!reservation) throw new ApiError(404, "Reservation not found");

    if (reservation.status === "CONFIRMED") {
      return tx.reservation.findUniqueOrThrow({
        where: { id: reservationId },
        include: { items: true, payments: true }
      });
    }
    if (reservation.status === "FAILED" || reservation.status === "EXPIRED") {
      return tx.reservation.findUniqueOrThrow({
        where: { id: reservationId },
        include: { items: true, payments: true }
      });
    }
    if (reservation.expiresAt <= new Date()) {
      return expireReservationInTransaction(tx, reservationId);
    }

    const outcome = requestedOutcome ?? "SUCCESS";
    const status = outcome === "SUCCESS" ? "CONFIRMED" : "FAILED";
    await tx.reservation.update({
      where: { id: reservationId },
      data: { status }
    });

    if (status === "FAILED") {
      const items = await tx.reservationItem.findMany({ where: { reservationId } });
      const inventoryIds = [...new Set(items.map((item) => item.inventoryId))].sort();
      if (inventoryIds.length > 0) {
        await tx.$queryRaw(Prisma.sql`
          SELECT "id" FROM "TicketInventory"
          WHERE "id" IN (${Prisma.join(inventoryIds)})
          ORDER BY "id" FOR UPDATE
        `);
        await Promise.all(items.map((item) =>
          tx.ticketInventory.update({
            where: { id: item.inventoryId },
            data: { availableQuantity: { increment: item.quantity } }
          })
        ));
      }
    }

    await tx.payment.create({
      data: {
        reservationId,
        status: outcome,
        amount: await tx.reservation.findUniqueOrThrow({ where: { id: reservationId }, select: { totalAmount: true } }).then((r) => r.totalAmount)
      }
    });

    return tx.reservation.findUniqueOrThrow({
      where: { id: reservationId },
      include: { items: true, payments: { orderBy: { createdAt: "desc" } } }
    });
  });
}

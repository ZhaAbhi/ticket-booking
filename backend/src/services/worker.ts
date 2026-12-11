import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../db/prisma.js";

type TransactionClient = Omit<Parameters<Parameters<typeof prisma.$transaction>[0]>[0], never>;

export async function expireReservationInTransaction(tx: any, reservationId: string) {
  const reservation = await tx.reservation.findUnique({
    where: { id: reservationId },
    include: { items: true }
  });
  if (!reservation || reservation.status !== "PENDING") return reservation;

  const inventoryIds = [...new Set(reservation.items.map((item: { inventoryId: string }) => item.inventoryId))].sort();
  if (inventoryIds.length > 0) {
    await tx.$queryRaw(Prisma.sql`
      SELECT "id" FROM "TicketInventory"
      WHERE "id" IN (${Prisma.join(inventoryIds)})
      ORDER BY "id" FOR UPDATE
    `);
  }
  await tx.reservation.update({
    where: { id: reservationId },
    data: { status: "EXPIRED" }
  });
  for (const item of reservation.items) {
    await tx.ticketInventory.update({
      where: { id: item.inventoryId },
      data: { availableQuantity: { increment: item.quantity } }
    });
  }
  return tx.reservation.findUniqueOrThrow({
    where: { id: reservationId },
    include: { items: true, payments: true }
  });
}

export async function expireReservations() {
  const expired = await prisma.reservation.findMany({
    where: { status: "PENDING", expiresAt: { lte: new Date() } },
    select: { id: true }
  });
  let released = 0;
  for (const reservation of expired) {
    await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id" FROM "Reservation"
        WHERE "id" = ${reservation.id}
          AND "status" = 'PENDING'
          AND "expiresAt" <= NOW()
        FOR UPDATE
      `);
      if (rows[0]) {
        await expireReservationInTransaction(tx, reservation.id);
        released += 1;
      }
    });
  }
  return released;
}

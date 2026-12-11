import { TicketTier } from "../generated/prisma/client.js";
import { prisma } from "../db/prisma.js";
import { ApiError } from "./errors.js";

export async function listEvents() {
  return prisma.event.findMany({
    include: { inventory: true },
    orderBy: { eventDate: "asc" }
  });
}

export async function getEvent(eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { inventory: { orderBy: { tier: "asc" } } }
  });
  if (!event) throw new ApiError(404, "Event not found");
  return event;
}

export async function getAvailability(eventId: string) {
  await getEvent(eventId);
  return prisma.ticketInventory.findMany({
    where: { eventId },
    select: { tier: true, price: true, totalQuantity: true, availableQuantity: true },
    orderBy: { tier: "asc" }
  });
}

export function isTicketTier(value: string): value is TicketTier {
  return Object.values(TicketTier).includes(value as TicketTier);
}

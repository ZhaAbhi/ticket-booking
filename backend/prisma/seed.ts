import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, TicketTier } from "../src/generated/prisma/client.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

async function main() {
  await prisma.reservationItem.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.reservation.deleteMany();
  await prisma.ticketInventory.deleteMany();
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();

  await prisma.user.createMany({
    data: [
      { id: "demo-user", name: "Demo User" },
      { id: "concert-fan", name: "Concert Fan" }
    ]
  });

  const events = [
    {
      name: "Neon Horizons Live",
      artist: "The Midnight Echo",
      venue: "Grand Harbor Arena",
      location: "Seattle, WA",
      description: "An immersive synth-rock night featuring a full live band and cinematic visuals.",
      eventDate: new Date("2027-04-18T20:00:00-07:00")
    },
    {
      name: "Acoustic Under the Stars",
      artist: "Luna & The Pines",
      venue: "Cedar Amphitheater",
      location: "Portland, OR",
      description: "A warm, intimate evening of acoustic folk and storytelling beneath the open sky.",
      eventDate: new Date("2027-06-07T19:30:00-07:00")
    },
    {
      name: "Electric City Festival",
      artist: "Nova Current",
      venue: "Pier 88",
      location: "San Francisco, CA",
      description: "A high-energy electronic showcase with lights, lasers, and a packed dance floor.",
      eventDate: new Date("2027-08-22T21:00:00-07:00")
    }
  ];

  for (const eventData of events) {
    const event = await prisma.event.create({ data: eventData });
    await prisma.ticketInventory.createMany({
      data: [
        { eventId: event.id, tier: TicketTier.VIP, price: 100, totalQuantity: 20, availableQuantity: 20 },
        { eventId: event.id, tier: TicketTier.FRONT_ROW, price: 50, totalQuantity: 80, availableQuantity: 80 },
        { eventId: event.id, tier: TicketTier.GENERAL_ADMISSION, price: 10, totalQuantity: 300, availableQuantity: 300 }
      ]
    });
  }
}

main().finally(() => prisma.$disconnect());

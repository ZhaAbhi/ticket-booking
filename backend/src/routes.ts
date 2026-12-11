import { Router } from "express";
import { z } from "zod";
import { listEvents, getEvent, getAvailability } from "./services/catalog.js";
import { createReservation } from "./services/booking.js";
import { processPayment } from "./services/payment.js";
import { prisma } from "./db/prisma.js";
import { ApiError } from "./services/errors.js";

export const router = Router();

router.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

router.get("/api/events", async (_req, res, next) => {
  try { res.json(await listEvents()); } catch (error) { next(error); }
});

router.get("/api/events/:eventId", async (req, res, next) => {
  try { res.json(await getEvent(req.params.eventId)); } catch (error) { next(error); }
});

router.get("/api/events/:eventId/availability", async (req, res, next) => {
  try { res.json(await getAvailability(req.params.eventId)); } catch (error) { next(error); }
});

const reservationSchema = z.object({
  eventId: z.string().min(1),
  userId: z.string().min(1),
  tickets: z.array(z.object({
    tier: z.enum(["VIP", "FRONT_ROW", "GENERAL_ADMISSION"]),
    quantity: z.number().int().positive().max(20)
  })).min(1).max(3).refine((tickets) =>
    new Set(tickets.map((ticket) => ticket.tier)).size === tickets.length,
  "Each ticket tier may appear only once")
});

router.post("/api/reservations", async (req, res, next) => {
  try {
    const key = req.header("Idempotency-Key");
    if (!key?.trim()) throw new ApiError(400, "Idempotency-Key header is required");
    const parsed = reservationSchema.parse(req.body);
    const reservation = await createReservation(parsed, key.trim());
    res.status(201).json(reservation);
  } catch (error) { next(error); }
});

router.get("/api/reservations/:reservationId", async (req, res, next) => {
  try {
    const reservation = await prisma.reservation.findUnique({
      where: { id: req.params.reservationId },
      include: { items: true, payments: { orderBy: { createdAt: "desc" } } }
    });
    if (!reservation) throw new ApiError(404, "Reservation not found");
    res.json(reservation);
  } catch (error) { next(error); }
});

router.get("/api/users/:userId/reservations", async (req, res, next) => {
  try {
    const reservations = await prisma.reservation.findMany({
      where: { userId: req.params.userId },
      include: {
        items: {
          include: {
            inventory: {
              include: { event: true }
            }
          }
        },
        payments: { orderBy: { createdAt: "desc" } }
      },
      orderBy: { createdAt: "desc" }
    });
    res.json(reservations);
  } catch (error) { next(error); }
});

const paymentSchema = z.object({
  outcome: z.enum(["SUCCESS", "FAILED"]).optional()
});

router.post("/api/reservations/:reservationId/pay", async (req, res, next) => {
  try {
    const parsed = paymentSchema.parse(req.body ?? {});
    res.json(await processPayment(req.params.reservationId, parsed.outcome));
  } catch (error) { next(error); }
});

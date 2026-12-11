# Encore Concert Ticket Booking

A full-stack, PostgreSQL-backed concert ticket reservation application. It supports catalog browsing, ticket-tier selection, atomic reservations, simulated payment, and 10-minute holds. There is no authentication system or real payment integration.

## Implemented Features

- Multiple seeded concerts with VIP ($100), Front Row ($50), and General Admission ($10) tiers.
- Responsive React catalog and event-detail experience with quantity controls and dynamic totals.
- Backend-authoritative pricing and inventory.
- 10-minute reservations with an atomic PostgreSQL transaction.
- Idempotency-Key handling and database uniqueness.
- Row-level inventory locking in deterministic ID order.
- Database check constraints preventing negative or over-total inventory.
- Simulated successful and failed payments.
- Exactly-once expiration and payment/expiration race protection.
- Health endpoint and centralized Zod/API error handling.
- Unit, API, frontend, and real-PostgreSQL concurrency tests.

## Technology Stack

- Frontend: React 19, TypeScript, Vite, React Router
- Backend: Node.js, Express, TypeScript
- Database: Local PostgreSQL, Prisma 7
- Validation: Zod
- Testing: Vitest, Supertest, React Testing Library

## Architecture

```text
frontend/src  -> React pages and API client
backend/src/routes.ts  -> thin REST handlers
backend/src/services   -> catalog, booking, payment, expiration logic
backend/src/db         -> Prisma PostgreSQL adapter
backend/prisma          -> schema, seed data, migrations
```

The database is authoritative. Reservation creation, inventory updates, and payment state transitions run in transactions. The frontend never sends prices and cannot bypass backend validation.

## Prerequisites

- Node.js 20 or newer
- npm 10 or newer
- PostgreSQL 14 or newer

## PostgreSQL Setup

Create the development and test databases:

```bash
createdb ticket_booking
createdb ticket_booking_test
```

Configure `backend/.env`:

```dotenv
DATABASE_URL="postgresql://YOUR_USER@localhost:5432/ticket_booking"
TEST_DATABASE_URL="postgresql://YOUR_USER@localhost:5432/ticket_booking_test"
PORT=4000
FRONTEND_URL="http://localhost:5173"
```

Set up and seed the development database:

```bash
npm run prisma:generate
npm run prisma:migrate
npm run prisma:seed
```

`prisma migrate dev` is the normal migration command. For an empty local database this project can also synchronize the schema with:

```bash
cd backend
DATABASE_URL="postgresql://YOUR_USER@localhost:5432/ticket_booking" npx prisma db push
```

The SQL file in `prisma/migrations/20261211000000_init/migration.sql` adds inventory and quantity check constraints.

## Running Locally

Install dependencies from the repository root:

```bash
npm install
npm run dev
```

- Frontend: http://localhost:5173
- Backend: http://localhost:4000
- Health: http://localhost:4000/api/health

Run individually:

```bash
npm run dev -w backend
npm run dev -w frontend
```

## API

### List concerts

`GET /api/events`

### Event details

`GET /api/events/:eventId`

### Availability

`GET /api/events/:eventId/availability`

### Create reservation

`POST /api/reservations`

```bash
curl -X POST http://localhost:4000/api/reservations \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: booking-example-001' \
  -d '{"eventId":"EVENT_ID","userId":"demo-user","tickets":[{"tier":"VIP","quantity":2}]}'
```

Returns `201` with the reservation ID, immutable item prices, status, amount, and expiration.

### Retrieve reservation

`GET /api/reservations/:reservationId`

### List a user's reservations and tickets

`GET /api/users/:userId/reservations`

The frontend uses the demo user ID `demo-user` for this view.

### Simulate payment

`POST /api/reservations/:reservationId/pay`

```json
{ "outcome": "SUCCESS" }
```

Use `FAILED` to release inventory. Repeated payment requests do not duplicate confirmations or inventory changes.

HTTP errors use a JSON `{ "error": "..." }` body. Validation errors return `400`, missing resources `404`, inventory conflicts `409`, and unexpected server failures `500`.

## Database Schema

- `User`: mocked user identity.
- `Event`: concert metadata.
- `TicketInventory`: one row per event/tier, including price and available/total quantities.
- `Reservation`: pending or final state, unique idempotency key, total amount, and expiration.
- `ReservationItem`: immutable unit-price snapshot and quantity.
- `Payment`: payment attempt state and amount.

Monetary values use `Decimal(10,2)`. Unique constraints cover event/tier, reservation inventory items, and idempotency keys.

## Double-Booking Prevention

Reservation creation starts a Serializable PostgreSQL transaction. It validates the event and tier quantities, locks inventory rows in sorted ID order with `SELECT FOR UPDATE`, checks availability, decreases inventory with conditional updates, creates the reservation, and snapshots item prices. A failure at any step rolls back all changes.

Payment and expiration both lock the reservation row. Only `PENDING` reservations can transition. Failed payment and expiration increment inventory only after they have won the row lock. Confirmed reservations remain terminal and never release inventory.

## Idempotency

Every reservation request requires `Idempotency-Key`. A database unique constraint prevents two reservations using the same key. Concurrent matching requests are serialized by the database; if the losing request observes the key uniqueness violation, it retrieves and returns the existing reservation.

## Reservation Expiration

A lightweight worker runs every 20 seconds, finds expired pending reservations, locks each reservation, rechecks state and timestamp, and releases all inventory atomically. Duplicate worker executions cannot release inventory twice because the status is changed to `EXPIRED` under the reservation lock before inventory updates.

## Testing

Run unit/API and frontend tests:

```bash
npm test
npm run test:backend
npm run test:frontend
```

Run real-PostgreSQL concurrency tests:

```bash
npm run test:concurrency
```

The concurrency suite uses `ticket_booking_test` and should not share development data.

## Scaling and Reliability Discussion

The local implementation is not itself designed to prove four-nines availability or 50,000 concurrent users.

For future scale:

- Run stateless API instances behind a load balancer.
- Use PostgreSQL connection pooling and separate migration/worker processes.
- Add read replicas for catalog reads, while keeping inventory authoritative on the primary.
- Cache catalog and non-authoritative availability views with Redis or an equivalent cache.
- Serve frontend assets through a CDN.
- Use queue-based admission control and virtual waiting rooms for major releases.
- Partition high-volume reservation/payment data by operational keys as growth warrants.
- Deploy PostgreSQL across multiple availability zones with automated failover and tested backups.
- Add redundant API/worker instances, health/readiness checks, metrics, distributed tracing, and alerts.
- Keep transactions short and monitor lock waits and deadlocks.
- Regionalize APIs and route users to the nearest region, with explicit database residency and consistency strategy.

These changes are proposals. Real-world 99.99% availability and sub-500ms p95 latency require load testing, managed infrastructure, failover exercises, and observed production metrics.

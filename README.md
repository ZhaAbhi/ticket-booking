# Encore Concert Ticket Booking

A full-stack, PostgreSQL-backed concert ticket reservation application. It supports catalog browsing, ticket-tier selection, atomic reservations, simulated payment, and 10-minute holds. There is no authentication system or real payment integration.

## Assignment Scope

The application supports globally distributed users with a single USD display; it does not implement a globally distributed deployment. The design discussion below addresses the assignment's targets of approximately 1,000,000 daily active users, 50,000 peak concurrent users, 99.99% availability, and booking API p95 latency below 500 ms. These are design goals, not measured guarantees of this local implementation.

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

The UI uses the same mocked `demo-user` for every visitor. Consequently, My Tickets shows that shared user's confirmed reservations; it is not private or suitable for real customers.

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

- Node.js 20.19+, 22.12+, or 24+ (Prisma 7 does not support Node 21 or 23)
- npm 10 or newer
- PostgreSQL 14 or newer

## PostgreSQL Setup

From the project root, install the dependencies and create the development and test databases:

```bash
npm install
createdb ticket_booking
createdb ticket_booking_test
cp backend/.env.example backend/.env
```

Configure `backend/.env`:

```dotenv
DATABASE_URL="postgresql://YOUR_USER@localhost:5432/ticket_booking"
TEST_DATABASE_URL="postgresql://YOUR_USER@localhost:5432/ticket_booking_test"
PORT=4000
FRONTEND_URL="http://localhost:5173"
```

For an existing database, read the baselining note below before running migrations or seeding. Both commands below are intended for a **new, empty** development database:

```bash
npm run prisma:generate
npm run prisma:migrate
npm run prisma:seed
```

**The seed command deletes existing reservations, payments, events, and users.** Use it only when you want to reset the development data.

Apply the migrations to the separate, empty test database before running backend tests (replace `YOUR_USER` and add a password if needed):

```bash
cd backend
DATABASE_URL="postgresql://YOUR_USER@localhost:5432/ticket_booking_test" npx prisma migrate deploy
cd ..
```

The initial migration creates the schema and adds inventory and quantity check constraints. For an existing development database created with the earlier `db push` instructions, do not apply the initial migration blindly: back up the database, verify its schema and check constraints match the initial migration, then mark the migration as applied with `cd backend && npx prisma migrate resolve --applied 20261211000000_init`. This baselines that existing database without deleting its data. Consult Prisma's baselining documentation if the schemas differ.

## Running Locally

Start the application from the repository root:

```bash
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

Returns an array of concerts, each containing its ticket inventory.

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

Example response (IDs and timestamps abbreviated):

```json
{
  "id": "reservation-id",
  "userId": "demo-user",
  "status": "PENDING",
  "totalAmount": "200",
  "expiresAt": "2027-01-01T10:10:00.000Z",
  "items": [
    { "tier": "VIP", "quantity": 2, "unitPrice": "100" }
  ],
  "payments": []
}
```

The actual response also contains other database fields. Prices and totals are serialized as decimal strings.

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

Reservation creation starts a PostgreSQL `READ COMMITTED` transaction. It locks inventory rows in sorted ID order with `SELECT FOR UPDATE`, then reads them again so checks use fresh values after any lock wait. Conditional updates decrease availability, and the transaction creates the reservation and snapshots item prices. A failure at any step rolls back all changes. The database check constraint provides an additional guard against negative inventory.

Payment and expiration both lock the reservation row. Only `PENDING` reservations can transition. Failed payment and expiration increment inventory only after they have won the row lock. Confirmed reservations remain terminal and never release inventory.

## Idempotency

Every reservation request requires `Idempotency-Key`. A transaction-scoped PostgreSQL advisory lock serializes requests with the same key, and a database unique constraint provides a further safeguard. Identical retries return the existing reservation; reusing a key for a different user, event, or ticket selection returns `409`. The UI reuses the key when retrying the same selection after a request error. Its key is kept in page memory, so a page reload loses that retry context.

## Reservation Expiration

A lightweight worker runs every 20 seconds, finds expired pending reservations, locks each reservation, rechecks state and timestamp, and releases all inventory atomically. Duplicate worker executions cannot release inventory twice because the status is changed to `EXPIRED` under the reservation lock before inventory updates.

## Testing

Set `TEST_DATABASE_URL` in `backend/.env` to the dedicated, migrated test database as shown above. The backend test setup rejects a test database with the same database name as `DATABASE_URL`; never point it at a database containing valuable data. Integration tests create their own uniquely named fixtures and remove them afterwards. The expiration tests run the real worker, which can expire other overdue reservations in the test database.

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

The separate concurrency suite exercises real PostgreSQL locking, last-ticket contention, high concurrency, multi-tier rollback, idempotency, payment, expiration, and database checks.

## Design Decisions and Trade-offs

- **PostgreSQL over an in-memory store:** transactions and constraints keep inventory durable across process restarts. The trade-off is database setup and contention on popular inventory rows.
- **Inventory by tier rather than individual seats:** one row tracks the quantity available per tier. This is straightforward for general admission but does not support seat selection.
- **Short reservations:** the 10-minute hold gives users time to simulate payment while making abandoned tickets available again. Expiration can lag by roughly one worker interval.
- **Database locks rather than distributed locks:** inventory and reservation locks use the same source of truth as the data. A hot tier is serialized at the primary, so the system needs admission control and measurement under load.
- **Simulated payments and mocked identity:** both simplify the assignment; they are not a replacement for a real payment provider, authentication, authorization, or private ticket access.
- **Client-side retry key:** retries with the same selection in the current page reuse an idempotency key. A reload loses it; durable retry recovery would need persistent client state and a more complete checkout flow.
- **Local worker:** the API process runs expiration periodically. A production deployment should run observable, independently scalable workers; multiple workers must continue to use the database locks.

## Scaling and Reliability Discussion

The current application runs against one PostgreSQL primary and does not provide high availability. Four nines permits roughly 52.6 minutes of downtime per year; achieving it would require an operational service-level objective and tested recovery procedures, not just code changes.

For the stated scale and globally distributed users:

- **Traffic and reads:** deploy redundant stateless APIs behind load balancers, serve assets through a CDN, and use regional routing. Cache catalog and explicitly non-authoritative availability reads; replicas and caches may be stale, so bookings must still validate against the primary.
- **Database capacity:** use connection pooling, indexes, short transactions, and query/lock-wait monitoring. Partition reservation and payment history when appropriate, but recognize that all bookings for one hot tier still contend on its authoritative row.
- **Traffic spikes:** place a waiting room or queue-based admission control in front of major releases to protect the API and database rather than accepting unlimited requests.
- **Availability:** use multi-AZ PostgreSQL with automated failover, redundant API and worker instances, backups, restore drills, and a disaster-recovery plan. Add meaningful database-aware readiness checks; the current `/api/health` only indicates that the API process responds.
- **Global consistency:** route regional API instances to the authoritative inventory writer, or explicitly partition ownership by event. Active-active writes across regions require a deliberate conflict-resolution design and can increase latency.
- **Performance and operations:** load-test realistic hot-ticket contention and regional network latency against the 500 ms p95 target. Track latency, errors, lock waits, pool saturation, expiration backlog, and failover events with metrics, tracing, and alerts.

These changes are proposals. Real-world 99.99% availability and sub-500ms p95 latency require load testing, managed infrastructure, failover exercises, and observed production metrics. The UI displays USD and renders dates in the viewer's browser time zone; a global deployment would also require HTTPS, regional routing, and an explicit consistency and failover strategy.

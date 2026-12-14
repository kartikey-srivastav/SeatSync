# Architecture notes

## Request path

```text
React + TypeScript browser
       │ JSON / Bearer JWT
       ▼
Nginx (Docker frontend) ────── serves SPA
       │ /api/*                         │ /v3/api-docs, Swagger UI
       ▼                                ▼
Spring Boot REST API ─────── springdoc OpenAPI
       │ Spring Security JWT filter
       ▼
Application services
  ├── CatalogService (read models)
  ├── AuthService (BCrypt + JWT)
  └── BookingService (@Transactional)
       │ Spring Data JPA / Hibernate
       ▼
PostgreSQL 16
  ├── Flyway-owned schema
  ├── show_seats row locks
  ├── foreign keys + unique constraints
  └── booking + booking_seats audit snapshot
```

## Inventory relationships

```mermaid
erDiagram
  MOVIES ||--o{ SHOWTIMES : schedules
  SHOWTIMES ||--o{ SHOW_SEATS : inventories
  APP_USERS ||--o{ BOOKINGS : owns
  SHOWTIMES ||--o{ BOOKINGS : admits
  BOOKINGS ||--|{ BOOKING_SEATS : snapshots
  BOOKINGS o|--o{ SHOW_SEATS : allocates
```

```mermaid
sequenceDiagram
  participant A as Browser A via API
  participant DB as PostgreSQL
  participant B as Browser B via API
  A->>DB: Lock requested rows by ascending ID
  B->>DB: Request overlapping rows and wait
  DB-->>A: Commit all held seats
  DB-->>B: Recheck committed state and reject conflicting group
  A->>DB: Confirm as owner before both deadlines
  DB-->>A: Commit unique receipt and seat snapshots
  A->>DB: Retry after lost response
  DB-->>A: Original owner-scoped receipt
```

```mermaid
flowchart LR
  Commit[PostgreSQL commit] --> Publisher[After-commit executor]
  Publisher --> Redis[Redis Pub/Sub]
  Redis --> A[Backend A subscribers]
  Redis --> B[Backend B subscribers]
  A --> Browser[Show-specific WebSocket invalidation]
  B --> Browser
  Browser --> REST[Read authoritative REST snapshot]
  Gap[Reconnect, visibility, expiry or lost heartbeat] --> REST
  REST --> DB[(PostgreSQL inventory)]
```

Pub/Sub carries show ID, seat labels, change type and an opaque revision. It has no durable replay. Browser request generations discard obsolete snapshots. Authenticated hold recovery restores checkout controls independently of the public seat feed.

## Booking state model

```text
AVAILABLE ── hold transaction ──▶ HELD
   ▲                                │
   │ expired lease reclaimed        │ confirm before expiry
   └────────────────────────────────┤
                                    ▼
                                  BOOKED
```

A hold consists of several `show_seats` rows sharing one UUID token, one user ID, one expiry timestamp, and one expected-seat count (`hold_size`). If a multi-seat hold fails, the whole transaction rolls back rather than leaving a partial hold. Confirmation only accepts the complete set of seats for a live token owned by the authenticated user; if a hold is incomplete or expired, the transaction is rejected.

## Important invariants

First-time holds and confirmations check the cinema-local start (`Asia/Kolkata`) after acquiring the inventory locks. The start instant and the hold expiry are exclusive deadlines. An expired hold is immediately reclaimable under the same locks. Lazy expiry also drives the public seat map, so checkout needs no cleanup worker.

`GET /api/holds/me` lists the authenticated user's complete, live groups for shows still open for booking. Release is safe to repeat and only changes rows matching the owner and token.

Confirmation stores a unique UUID on the booking in the transaction that writes the seat snapshots and inventory. If the locked hold has disappeared, a new read-committed statement looks up the receipt by owner and token. This also handles a second writer that waited for the first to commit. Successful retries keep the original HTTP 201 response shape and work after show start or a process restart. Legacy bookings keep their history entries; their original tokens had already been discarded.

Seat locks are requested in ascending inventory ID order. Each booking transaction limits PostgreSQL lock waits to three seconds. Temporary lock contention returns HTTP 503 with a retry hint; a completed competing reservation returns a booking conflict.

- `(movie_id, starts_at, screen_name)` is unique, so the rolling sample seeder cannot create duplicate showtimes.
- `(showtime_id, seat_label)` is unique.
- The demo seeder is idempotent and keeps missing sample showtimes/80-seat maps filled through 14 days ahead; set `DEMO_SCHEDULE_ENABLED=false` when an external schedule manager owns showtime data.
- A seat can have one state at a time: `AVAILABLE`, `HELD`, or `BOOKED`.
- Every hold or confirmation reads the rows under write locks and modifies those rows within the same transaction.
- A booking stores price snapshots in `booking_seats`, so a later ticket-price change does not rewrite historical totals.
- JWT identity is the user's immutable database ID, not a client-supplied user ID in the request body.

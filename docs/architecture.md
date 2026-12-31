# How SeatSync decides who gets a seat

[System and lifecycle diagrams](../README.md#architecture) · [Browser walkthrough](showcase.md) · [Contention experiments](performance.md)

Nginx serves the React build and proxies REST and WebSocket traffic. Spring Security takes the account ID from a verified JWT. The booking service makes every inventory decision inside PostgreSQL transactions. The default Compose stack runs one backend. The cross-instance tests add a second process sharing PostgreSQL and Redis.

## Two buyers request D6

The example assumes A acquires the contested row first. Both requests target the same show. The repository orders locks by inventory ID regardless of the order the browser submits labels.

```mermaid
sequenceDiagram
    participant A as API transaction A
    participant DB as PostgreSQL
    participant B as API transaction B
    A->>DB: BEGIN and lock D5, D6 in ID order
    DB-->>A: Both rows available
    B->>DB: BEGIN and request D6, D7 in ID order
    Note over B,DB: B waits for D6
    A->>A: Check show start and both seats after locking
    A->>DB: Set one owner, token, size and expiry for both rows
    A->>DB: COMMIT
    DB-->>B: D6 now held, D7 available
    B->>DB: ROLLBACK entire request
    Note over B: HTTP 409, D7 remains free
```

A buyer can request 1–8 distinct seats. The [repository](../backend/src/main/java/com/portal/movies/repository/ShowSeatRepository.java) uses pessimistic write locks. PostgreSQL limits lock waits to three seconds per lock acquisition. A timeout returns HTTP 503 with a retry hint. A committed conflict returns 409. Neither failure emits a seat change.

### Deadlines and recovery

- The service samples time **after acquiring locks**. New holds and first confirmations require a time strictly before the scheduled start in `Asia/Kolkata`. A five-minute hold expires at an absolute instant, with equality already expired.
- An expired hold reads as available and can be replaced under lock. No worker needs to clear it. Confirmation checks the group size and common live deadline so a partially reclaimed group cannot become a partial booking.
- `GET /api/holds/me` returns only complete, live groups owned by the caller for open shows. When several survive a reload, the user chooses one. Release matches owner and token, takes the same locks and is safe to repeat.

## The confirmation response is lost

```mermaid
sequenceDiagram
    participant C as Owner
    participant S as Booking service
    participant DB as PostgreSQL
    C->>S: Confirm hold
    S->>DB: BEGIN READ COMMITTED and lock owner hold
    DB-->>S: Held inventory
    S->>S: Check group, expiry and start time
    S->>DB: Store unique confirmation UUID, receipt and seat prices
    S->>DB: Mark inventory booked and clear hold fields
    S->>DB: COMMIT
    S--xC: HTTP 201 lost
    C->>S: Retry same token, possibly on another instance
    S->>DB: Begin and lock matching owner hold
    DB-->>S: No matching held seats
    S->>DB: New statement looks up owner and confirmation UUID
    DB-->>S: Original receipt
    S->>DB: COMMIT without new booking
    S-->>C: HTTP 201 with the same receipt
```

A concurrent retry may wait for the first writer before finding no held rows. At READ COMMITTED the subsequent query can see the winning commit. If no matching receipt exists, a valid but unconfirmable token returns 409. A completed booking remains recoverable past show start or a restart. Older bookings created before confirmation IDs retain their history, but the discarded tokens cannot be reconstructed.

Release and confirmation also serialize on the held rows. If release wins there is no receipt to replay. If confirmation wins, release can no longer match the booked rows. A failed write rolls back the receipt, price snapshots and seat updates together.

## A second browser sees the change

```mermaid
sequenceDiagram
    participant A as Backend A
    participant DB as PostgreSQL
    participant R as Redis Pub/Sub
    participant B as Backend B
    participant UI as Browser on B
    UI->>B: Subscribe via WebSocket for one show
    A->>DB: Write inventory in transaction
    alt Commit succeeds
        DB-->>A: Committed
        A-)R: After-commit task publishes invalidation
        R--)B: Deliver if subscribed and connected
        B--)UI: Show-specific seat change
    else Transaction rolls back
        DB-->>A: Rolled back
        Note over A: No publication
    end
    UI->>B: GET seats on change or reconciliation
    B->>DB: Read current inventory
    DB-->>B: Snapshot with effective expiry
    B-->>UI: Replace current show map if still relevant
```

Spring queues Redis work only after commit. A failed enqueue, publish or delivery can lose an update without undoing checkout. Subscribers, including the publishing instance, fan out `seatsync.availability.v1` events over `/ws/shows/{showtimeId}`. Events contain show ID, labels, change type (`HELD`, `RELEASED`, `BOOKED`) and an opaque revision. No account, hold token or receipt is public.

The [seat feed](../frontend/src/seatFeed.ts) treats messages as refresh hints. A change arriving during a fetch triggers another read. Switching shows aborts the previous feed. Reconnect, visibility recovery and the next expiry trigger snapshots because Pub/Sub has no replay and expiry alone emits no event. Visible tabs also refresh roughly every 45 seconds while live or 12 seconds when degraded, plus up to two seconds of jitter.

## Storage invariants

```mermaid
erDiagram
  MOVIES ||--o{ SHOWTIMES : schedules
  SHOWTIMES ||--o{ SHOW_SEATS : inventories
  APP_USERS ||--o{ BOOKINGS : owns
  SHOWTIMES ||--o{ BOOKINGS : admits
  BOOKINGS ||--|{ BOOKING_SEATS : snapshots
  BOOKINGS o|--o{ SHOW_SEATS : allocates
```

Flyway owns the schema. Unique keys on `(movie_id, starts_at, screen_name)` and `(showtime_id, seat_label)` prevent duplicate shows and inventory. The startup seeder fills missing demo shows and 80-seat maps through 14 days ahead. Set `DEMO_SCHEDULE_ENABLED=false` for an externally managed schedule. Booking-seat prices preserve historical totals if inventory prices change.

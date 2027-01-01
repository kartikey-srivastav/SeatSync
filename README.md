# SeatSync

**Movie ticket booking with real-time seat availability and recoverable checkout**

SeatSync lets moviegoers browse showtimes, reserve up to eight seats together and retrieve tickets after checkout. A five-minute hold survives a page reload. If the confirmation response gets lost, retrying returns the same receipt.

In a local concurrency test, **25 buyers requested overlapping seat pairs. One booked, 24 received conflicts and no one was left with a partial reservation.** [See the experiment](docs/performance.md).

[![CI](https://github.com/kartikey-srivastav/SeatSync/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/kartikey-srivastav/SeatSync/actions/workflows/ci.yml?query=branch%3Amain) ![Java 21](https://img.shields.io/badge/Java-21-33546B) ![Spring Boot 4.1.4](https://img.shields.io/badge/Spring_Boot-4.1.4-35784A) ![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-336791) ![React 19](https://img.shields.io/badge/React-19-126580)

[![SeatSync seat map for The Last Horizon with D5 and D6 selected, other seats held or booked and the order total](docs/media/seatsync/seat-map.png)](docs/showcase.md)

[Application gallery](docs/showcase.md) · [Architecture](docs/architecture.md) · [Benchmark results](docs/performance.md) · [Operations and security](docs/operations.md)

## Engineering highlights

- **All seats or none.** A transaction locks inventory rows in ascending ID order and checks every requested seat. If any seat conflicts, the request reserves nothing.
- **Five-minute holds.** A signed-in user can reload and choose between active reservations. Expired seats are reclaimable immediately. The cinema's show start also closes checkout.
- **One receipt per confirmed hold.** A unique confirmation ID commits with the booking and ticket prices. Only the owner can recover that receipt, even after a restart.
- **Live updates across instances.** After commit, Redis Pub/Sub fans out seat changes over show-specific WebSockets. Browsers fetch fresh REST snapshots. Booking still works during a broker outage.
- **Diagnosable failures.** Request IDs connect gateway and application logs. Micrometer tracks booking outcomes so operators can distinguish seat conflicts from database lock timeouts.

## Performance and correctness

| Local k6 scenario | Observed result |
|---|---|
| 100 virtual users reading catalogue, shows, seats and history | **1,802.3 requests/s**, **17.15 ms p95** on Spring Boot 4.1.4 |
| 25 contenders requesting overlapping pairs | One pair booked, 24 conflicts, no partial holds |
| 25 workers confirming and replaying one hold | 50 requests, one booking and one receipt identity |
| Redis stopped, then restarted | 10 bookings with successful retries while offline, 10 live notifications in the recovery run |

All 14 stages passed with no inconsistent bookings or residual holds. The read test used a warmed account and paused 200 ms between groups of four requests. k6 called the backend directly on one Docker Desktop host with PostgreSQL on memory-backed storage. These figures describe local test conditions only. [Full results and comparison with the earlier run](docs/performance.md).

## Architecture

```mermaid
flowchart LR
  UI[React browser] <-->|REST and WebSocket| GW[Nginx]
  GW <-->|API and live feed| API[Spring Boot]
  API <-->|Transactions and snapshots| PG[(PostgreSQL)]
  API -->|After commit| R[Redis Pub/Sub]
  R -->|Best effort| API
  R -->|Best effort| Peer[Additional backend if present]
  Peer <-->|Same inventory| PG
```

```mermaid
stateDiagram-v2
  [*] --> Available
  Available --> Held : Lock and reserve group
  Held --> Available : Owner releases or hold expires
  Held --> Booked : Owner confirms before both deadlines
  Booked --> Booked : Owner retries and receives original receipt
```

Expiry changes effective availability without a background write. Selecting a seat in the browser creates no hold. See [locking, retry and cross-instance sequences](docs/architecture.md) for the transaction boundaries.

## Technology stack

| Layer | Responsibility |
|---|---|
| Java 21, Spring Boot 4.1.4 | REST, Spring Security, BCrypt passwords, signed JWTs via Nimbus JOSE and springdoc OpenAPI |
| PostgreSQL 16, Spring Data JPA, Hibernate, Flyway | Inventory, row locks, booking constraints and versioned schema |
| Redis 7, Spring WebSocket | Transient availability notifications |
| React 19, TypeScript 5.9, Vite 7 | Seat selection, countdown, checkout recovery and ticket history |
| Docker Compose, Nginx, Actuator, Micrometer | Local services, routing, health, metrics and structured logs |
| JUnit, Testcontainers, Node test runner, Playwright, k6 | Integration, browser, concurrency and failure tests |

## Checkout in the browser

| Resume a reservation | Retrieve a ticket |
|:---:|:---:|
| [![Two separate seat groups available to resume after reload](docs/media/seatsync/recovery.png)](docs/media/seatsync/recovery.png) | [![Confirmed booking and receipt for The Last Horizon](docs/media/seatsync/confirmation.png)](docs/media/seatsync/confirmation.png) |

The [desktop and mobile walkthrough](docs/showcase.md) shows how a second browser responds when another buyer reserves the same seats.

## Quick start

Use Git and Docker with Linux containers and Compose 2.24.4+. Keep loopback ports 8084, 8083 and 5433 free. Docker builds the Java and Node applications.

```sh
git clone --branch main https://github.com/kartikey-srivastav/SeatSync.git
cd SeatSync
```

For a fresh checkout, generate a private signing key in the repository root. Choose one shell. Both examples preserve an existing `.env`. If reusing a setup, check [the environment template](.env.example) and keep the password for the initialized database. Compose supplies local-only database defaults.

**Windows PowerShell**

```powershell
if (-not (Test-Path .env)) {
    $bytes = New-Object byte[] 48
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    "JWT_SECRET=$([Convert]::ToBase64String($bytes))" | Set-Content -Encoding ascii .env
}
```

**Linux or macOS with OpenSSL**

```sh
if [ ! -e .env ]; then
  (umask 077; key=$(openssl rand -base64 48) && printf 'JWT_SECRET=%s\n' "$key" > .env)
fi
```

```sh
docker compose up -d --build --wait
docker compose ps
```

Open [SeatSync](http://localhost:8084) and check [backend health](http://localhost:8083/actuator/health). Register with fictional details, pick a show and hold a pair of seats. Reload and reopen the show to resume checkout. Confirm and check **My tickets**. Run `docker compose stop` to stop services and keep the database.

## API and tests

[Swagger UI](http://localhost:8083/swagger-ui.html) · [OpenAPI JSON](http://localhost:8083/v3/api-docs)

| Under `/api` | Access |
|---|---|
| `POST /auth/register`, `POST /auth/login` | Public account entry |
| `GET /movies`, `GET /movies/{movieId}/shows`, `GET /shows`, `GET /shows/{showtimeId}/seats` | Public catalogue and inventory |
| `POST /shows/{showtimeId}/holds`, `GET /holds/me`, `DELETE /holds/{holdToken}` | Signed-in user, own reservations |
| `POST /holds/confirm`, `GET /bookings/me` | Signed-in user, own receipts |

| Directory | Check | Command |
|---|---|---|
| `backend` | Java 21 and Docker, real PostgreSQL and Redis containers | `./mvnw -B verify` or `.\mvnw.cmd -B verify` on Windows |
| `frontend` | Node 22+, unit tests and production build | `npm ci`, then `npm test` and `npm run build` |
| Repository root | Container lifecycle and rendered checkout | `node --test tools/load-peer.test.mjs`, then `node tools/isolated.mjs browser` |
| Repository root | Isolated contention, replay and outage experiments | `node tools/isolated.mjs load` |

The browser suite needs the frontend dependencies and [Edge or Chromium setup](docs/operations.md). Integration tests exercise competing writers, transaction rollback, expired holds, receipt replay and Redis delivery between instances.

## Limitations and next steps

SeatSync is a local demonstration and engineering evaluation project. Checkout simulates a purchase. The local catalogue seeds sample shows with 80 seats each. Redis has no durable replay, so displayed availability can lag until REST reconciliation. The server rechecks each reservation.

Production deployment is deferred. The [security review](docs/operations.md) records the JJWT migration and remaining PostgreSQL image findings involving gosu and libxml2. Recheck those findings before shared use. Longer tests with persistent storage and realistic network latency remain future work.

## Attribution

See the [project history and contributions](docs/acknowledgements.md) and the [original MIT licence notices](docs/THIRD_PARTY_NOTICES.md).

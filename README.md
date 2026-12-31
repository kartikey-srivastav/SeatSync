<div align="center">

# SeatSync


### A cinematic full-stack movie booking experience

[![CI](https://github.com/kartikey-srivastav/SeatSync/actions/workflows/ci.yml/badge.svg)](https://github.com/kartikey-srivastav/SeatSync/actions/workflows/ci.yml)
![Java](https://img.shields.io/badge/Java-21-ED8B00?logo=openjdk&logoColor=white)
![Spring Boot](https://img.shields.io/badge/Spring%20Boot-4.1.4-6DB33F?logo=springboot&logoColor=white)
![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4479A1?logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker%20Compose-ready-2496ED?logo=docker&logoColor=white)

**Discover a film. Choose a showtime. Lock your seats. Enjoy the show.**

[Quick Start](#-quick-start-recommended) · [Features](#-features) · [Architecture](#-architecture) · [Testing](#-testing) · [API Docs](#-application-urls)

</div>

---

## 🍿 Table of Contents

- [Project Overview](#-project-overview)
- [Project origins](#project-origins)
- [Features](#-features)
- [Technology Stack](#-technology-stack)
- [Architecture](#-architecture)
- [Prerequisites](#-prerequisites)
- [Quick Start (Recommended)](#-quick-start-recommended)
- [Application URLs](#-application-urls)
- [How to Use SeatSync](#-how-to-use-seatsync)
- [Run Without Docker](#-run-without-docker)
- [Environment Configuration](#-environment-configuration)
- [Testing](#-testing)
- [Project Structure](#-project-structure)
- [Troubleshooting](#-troubleshooting)
- [Security and Demo Limitations](#-security-and-demo-limitations)
- [Roadmap](#-roadmap)
- [License](#-license)

## 🎞️ Project Overview

**SeatSync** is a portfolio-focused, full-stack cinema booking application. Its frontend is a React single-page application; the REST API is built with Java and Spring Boot; PostgreSQL stores users, movies, showtimes, seats, holds, and bookings.

The main engineering focus is **concurrency-safe seat booking**. Seat availability is enforced by the backend and database, not trusted to the browser. The booking service uses transactional row locks, expiring holds, and database constraints so concurrent requests cannot successfully claim the same seat.

> **Project scope:** this is a runnable demo/portfolio MVP. Checkout confirms a demo reservation and does **not** process or charge a real payment.

## Project origins

[**kartikey-srivastav**](https://github.com/kartikey-srivastav) maintains SeatSync. The project builds on [Digital Movie Ticket Portal](https://github.com/Sai-Srinivas-P/DIGITAL-MOVIE-TICKET-PORTAL/tree/0aceb48bf524d65c86faf4eab5cbe63124b014fa), an MIT-licensed application by **Sai Srinivas Patibandla**. The original implementation supplied the React interface, Spring Boot API, authentication, catalogue, MySQL schema, seat holds, transactional locking and booking history.

SeatSync migrated persistence to PostgreSQL and added owner-scoped confirmation retries, show-start cutoffs, reservation recovery, Redis and WebSocket updates across instances, a revised checkout interface, observability and isolated browser and load testing.

Read the [architecture](docs/architecture.md), [operating guide](docs/operations.md), [performance report](docs/performance.md) and [third-party acknowledgements](docs/acknowledgements.md).

## ✨ Features

| Area | What is included |
|---|---|
| 🎬 Movie discovery | Browse a seeded catalogue of demo films. |
| 🗓️ Showtimes | Choose upcoming showtimes at the demo cinema. A rolling seeder fills missing showtimes through the next 14 days when the backend starts. |
| 💺 Seat map | See available, selected, held, and booked seats with price tiers; select up to eight seats in one hold. |
| 🔐 Authentication | Register and sign in with email/password; the API returns a JWT for protected actions. Passwords are hashed server-side. |
| ⏳ Temporary holds | Hold selected seats for five minutes or release the hold early. Expired holds can be reclaimed. |
| 🧾 Booking confirmation | Confirm a valid hold and receive a booking code, showtime, selected seats, and total. |
| 🎟️ My Tickets | View booking history for the currently authenticated user. |
| 🔒 Concurrency protection | Pessimistic database row locks within transactions, plus uniqueness constraints, protect seats under simultaneous requests. |
| 🗃️ Schema migrations | Flyway manages versioned PostgreSQL schema and initial sample data. Hibernate validates the schema on startup. |
| 📘 API documentation | OpenAPI/Swagger UI documents the REST API. |
| 🐳 Local environment | Docker Compose starts PostgreSQL, Redis, the Spring Boot API, and the built frontend. |
| 🧪 Automated checks | JUnit Jupiter, Spring Boot Test, Mockito, and PostgreSQL and Redis Testcontainers, two running API instances, and Node seat-feed tests. |
| ⚙️ Continuous integration | GitHub Actions verifies the backend and builds the frontend on pushes and pull requests. |

## 🧰 Technology Stack

| Layer | Technology |
|---|---|
| Language/runtime | Java 21 |
| Backend | Spring Boot 4.1.4, Spring Web MVC, Spring Security, JWT, Spring Data JPA, Hibernate |
| Database | PostgreSQL 16 |
| Live availability | Spring WebSocket and Redis 7 Pub/Sub |
| Database migrations | Flyway |
| API docs | springdoc OpenAPI / Swagger UI |
| Frontend | React 19, TypeScript 5.9, Vite 7, Tailwind CSS 4 |
| Tests | JUnit Jupiter, Mockito, Spring Boot Test, Testcontainers |
| Containers | Docker, Docker Compose, Nginx for the frontend image |
| CI | GitHub Actions |

## 🏗️ Architecture

```mermaid
flowchart LR
    Browser["Browser / React + TypeScript"] -->|HTTP / JSON| Nginx["Frontend container · Nginx"]
    Nginx -->|/api requests| API["Spring Boot REST API"]
    API --> Security["Spring Security · JWT"]
    API --> Booking["Booking service · transactions"]
    Booking -->|row locks + constraints| DB[("PostgreSQL 16")]
    Booking -->|after commit| Redis[(Redis Pub/Sub)]
    Redis -->|availability hints| Servers[Spring WebSocket endpoints]
    Servers -->|show-specific updates via Nginx| Browser
    API --> Flyway["Flyway migrations"]
    API --> Swagger["OpenAPI / Swagger UI"]
    Tests["JUnit + Testcontainers"] --> API
    Tests --> TestDB[("Disposable PostgreSQL 16")]
```

**Seat booking flow**

1. The browser requests the seat map from the API.
2. A user selects seats and requests a hold.
3. The API locks the requested seat rows in a database transaction and verifies availability.
4. On success, a five-minute hold token is returned. The backend remains the source of truth.
5. The user confirms before expiry. The transaction creates a booking, links the booking seats, and marks the seats booked.
6. Any competing request for those same seats is rejected; unique constraints provide an additional integrity guard.

### Live seat availability

An open seat map subscribes to `/ws/shows/{showtimeId}` through Nginx or the Vite development proxy. This public, receive-only socket accepts anonymous viewers. Switching shows closes the previous subscription. Clients use the existing `GET /api/shows/{showtimeId}/seats` response for all displayed availability.

After a hold, release, or first confirmation commits, the API queues a notice on Redis channel `seatsync.availability.v1`. Each listening instance forwards the notice to viewers of that show. The payload contains only `showtimeId`, `seats`, `type` and an opaque UUID `revision`. Duplicate and reordered notices trigger fresh reads. Retry confirmations and no-op releases produce no new availability event.

Delivery is best effort. A process exit after commit, a full publisher queue, a disconnected subscriber or a Redis outage can lose a notice. The socket sends `READY` on connection and a broker heartbeat signals live delivery. The client reconciles when the connection returns, the tab becomes visible, and periodically while visible (about 45 seconds live, 12 seconds in fallback, with jitter). Requests for the same show are coalesced. An invalidation during a fetch schedules another read before the result is displayed.

Snapshots include an optional `X-Seat-Refresh-After-Ms` header for the nearest active hold expiry. A visible tab schedules one read at that deadline. PostgreSQL enforces expiry during booking operations. This mechanism requires no cleanup job or inventory writes. Checkout remains available through REST while Redis is down.

## ✅ Prerequisites

### For the recommended Docker setup

Install:

1. **Git** (to clone the repository).
2. **Docker Desktop** with Docker Compose enabled. Start Docker Desktop before running the commands.
3. A terminal such as PowerShell, Windows Terminal, macOS Terminal, or a Linux shell.

You do **not** need to install Java, Maven, Node.js, or PostgreSQL separately when running the full stack through Docker Compose.

### For running services directly on your computer

Install:

- Java **21 JDK** (not just a JRE).
- Node.js **22** with npm.
- PostgreSQL **16** (or start just the PostgreSQL service using Docker Compose).
- Git.

Official downloads: [Eclipse Temurin JDK 21](https://adoptium.net/temurin/releases/?version=21) · [Node.js](https://nodejs.org/en/download) · [Docker Desktop](https://www.docker.com/products/docker-desktop/) · [Git](https://git-scm.com/downloads)

## 🚀 Quick Start (Recommended)

These commands are for **Windows PowerShell**. The equivalent Docker commands also work in macOS/Linux terminals.

### 1. Clone the repository

```powershell
git clone --branch dev https://github.com/kartikey-srivastav/SeatSync.git
cd SeatSync
```

### 2. Create your local environment file

```powershell
if (-not (Test-Path .env)) {
    Copy-Item .env.example .env
} else {
    Write-Host ".env already exists; keeping your current settings."
}
```

Set `JWT_SECRET` in `.env` to a newly generated Base64 key before starting Compose. See the generation command under Environment Configuration. The example database credentials are for local development only. Read [Environment Configuration](#-environment-configuration) before using the project in a shared or deployed environment.

### 3. Build and start the full stack

```powershell
docker compose up --build -d
```

First startup can take a few minutes while Docker downloads images and builds the backend/frontend. The backend waits for PostgreSQL to become healthy and then runs Flyway migrations.

### 4. Check container status and logs

```powershell
docker compose ps
docker compose logs -f backend
```

Wait for the backend to finish starting. To stop following logs, press `Ctrl+C`; this does not stop the containers.

### 5. Open SeatSync

Go to [http://localhost:8084](http://localhost:8084).

## 🌐 Application URLs

| Service | URL | Purpose |
|---|---|---|
| **SeatSync** | [http://localhost:8084](http://localhost:8084) | Main React application |
| **Backend health** | [http://localhost:8083/actuator/health](http://localhost:8083/actuator/health) | Health check; a healthy response should report `UP` |
| **Swagger UI** | [http://localhost:8083/swagger-ui.html](http://localhost:8083/swagger-ui.html) | Explore and try the REST API |
| OpenAPI JSON | [http://localhost:8083/v3/api-docs](http://localhost:8083/v3/api-docs) | Machine-readable API specification |
| PostgreSQL (local only) | `localhost:5433` | Database connection for local development tools |

The Compose file binds published ports to `127.0.0.1`, so these services are intended for local use by default.

### Useful Docker commands

```powershell
# Show running services
docker compose ps

# Follow all service logs
docker compose logs -f

# Restart services after changing configuration
docker compose up --build -d

# Stop services; keep database data
docker compose down
```

Compose uses the project `seatsync-postgres` and named volume `seatsync-postgres_postgres_data`. PostgreSQL starts with a fresh catalog. Accounts and receipts in an existing MySQL baseline remain in its separate volume.

## 🎫 How to Use SeatSync

1. Open SeatSync and browse the sample catalogue.
2. Choose **Find a showtime** on a film and select a showtime.
3. Select up to eight available seats on the seat map.
4. Click **Hold seats**. Sign in or create an account if prompted.
5. The API holds the seats for five minutes. Click **Confirm booking** before the countdown expires, or release the hold to make the seats available again.
6. Open **My tickets** to review the confirmed ticket and booking code.
7. To verify account privacy and seat integrity, open a private browser window and use a second account. Confirmed seats should be unavailable to the second account, and booking history should remain user-specific.

**Demo payment note:** the confirmation flow is simulated. No card details are requested and no payment is processed.

## 🖥️ Run Without Docker

Use this section if you want to run the Java API and React development server directly on your machine. You still need PostgreSQL 16 running locally, either installed on Windows or started through Compose.

### 1. Start PostgreSQL

An easy option is to start only the database container from the project root:

```powershell
docker compose up -d postgres
```

Wait until this command reports the PostgreSQL service as healthy:

```powershell
docker compose ps
```

The sample `.env` values create the development database `seatsync` and user `movie_app`. If you changed the passwords in `.env`, use the matching password in the backend environment below.

### 2. Run the backend

Open a terminal in the `backend` directory:

```powershell
cd backend

# Configure the API to connect to the PostgreSQL container on your host.
$env:SERVER_PORT = "8083"
$env:DB_URL = "jdbc:postgresql://localhost:5433/seatsync"
$env:DB_USERNAME = "movie_app"
$env:DB_PASSWORD = "movie_app_dev_only"
$env:DEMO_SCHEDULE_ENABLED = "true"

# Generate a local signing key for this backend session.
$env:JWT_SECRET = node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"

.\mvnw.cmd -B spring-boot:run
```

The backend runs on `http://localhost:8083`. Flyway creates/updates the schema at startup. Keep this terminal open.

> If you changed `DB_PASSWORD` or `JWT_SECRET` in `.env`, update the matching `$env:` values above. The host PowerShell process does not automatically read variables from `.env`.

### 3. Run the frontend

Open a **second terminal** in the `frontend` directory:

```powershell
cd frontend
npm ci
npm run dev
```

Open the Vite development URL shown in the terminal, normally [http://127.0.0.1:5173](http://127.0.0.1:5173). The Vite configuration proxies `/ws`, `/api`, `/swagger-ui`, and `/v3/api-docs` to the backend on port `8083`.

### Production-style frontend build

From the `frontend` directory:

```powershell
npm ci
npm test
npm run build
```

The compiled static files are written to `frontend/dist/`.

## 🔧 Environment Configuration

The root `.env.example` lists the variables consumed by Docker Compose:

| Variable | Purpose | Development note |
|---|---|---|
| `LIVE_ORIGINS` | Comma-separated frontend origins for WebSocket and REST access | Defaults to localhost and 127.0.0.1 on ports 5173 and 8084 |
| `REDIS_HOST`, `REDIS_PORT` | Broker for a directly launched API | Defaults to localhost:6379. Compose uses redis:6379 on its internal network and publishes no Redis host port. |
| `DB_PASSWORD` | Password for the `movie_app` database user | Must match between PostgreSQL and the API |
| `JWT_SECRET` | Signs JWT authentication tokens | Required Base64 signing key generated per environment |
| `DEMO_SCHEDULE_ENABLED` | Enables rolling demo showtime generation | `true` for the sample catalogue |

Showtimes are cinema-local wall times in `Asia/Kolkata`. Hold expiries and booking timestamps are absolute instants. The SeatSync PostgreSQL image also accepts the equivalent `Asia/Calcutta` zone name sent by some Windows JDBC clients.

The backend also supports `SERVER_PORT`, `DB_URL`, `DB_USERNAME`, and `JWT_EXPIRATION_MINUTES`.

**Never commit `.env` or real credentials.** `.env` is ignored by Git; commit `.env.example` only. The checked-in defaults are deliberately for local demonstration, not production. The original demo signing key is rejected, including in older local environment files. For a new secret, generate at least 32 random bytes and Base64-encode them; for example, with Node.js:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Copy the generated value into your local `.env` as `JWT_SECRET=...`. Do not paste production credentials into issues, logs, or source code.

## 🧪 Testing

### Backend test suite

Start Docker Desktop first, then run this from the project root:

```powershell
cd backend
.\mvnw.cmd -B verify
```

The Linux/macOS equivalent is:

```bash
cd backend
./mvnw -B verify
```

`verify` compiles the API, compiles the tests, and runs the tests. The Testcontainers suite starts disposable PostgreSQL 16 and Redis 7 containers, so Docker must be available. Look for `BUILD SUCCESS` and inspect the test summary for failures or skipped tests.

To print the local test summaries in PowerShell:

```powershell
Get-ChildItem .\target\surefire-reports\*.txt |
    Select-String "Tests run:"
```

The PostgreSQL integration tests cover the rolling cinema-local schedule, the 80-seat map, competing holds, atomic rejection of a conflicting group hold, and round trips for hold expiry and booking receipts. A separate unit test checks duplicate labels before locking.

### REST API overview

Paths are relative to `/api`. Protected calls use `Authorization: Bearer <JWT>`. Swagger UI provides request and response schemas.

| Operation | Endpoint | Access and result |
|---|---|---|
| Register or sign in | `POST /auth/register`, `POST /auth/login` | Public. Returns a bearer token and account summary. |
| Browse | `GET /movies`, `GET /shows`, `GET /movies/{movieId}/shows` | Public catalog and cinema-local schedules. |
| Inspect seats | `GET /shows/{showtimeId}/seats` | Public authoritative snapshot with an optional next-expiry refresh delay. |
| Reserve | `POST /shows/{showtimeId}/holds` | Authenticated. Submit one to eight labels to receive a hold token and deadline. |
| Recover or release | `GET /holds/me`, `DELETE /holds/{holdToken}` | The authenticated owner's groups. Release is repeatable. |
| Confirm | `POST /holds/confirm` | Submit the original hold token. A committed owner retry returns the original receipt with HTTP 201. |
| Ticket history | `GET /bookings/me` | The authenticated owner's receipts. |

### Rendered checkout checks

From `frontend/`, run `npm ci`, then `npm run test:browser` to start a fresh isolated SeatSync Compose stack. The suite uses Node's test runner and the development-only Playwright Core driver with installed Microsoft Edge. Set `SEATSYNC_BROWSER=chrome` to use installed Google Chrome. The driver adds no browser download or application bundle dependency.

These checks create unique local demo accounts and confirmed demo bookings. They use the rolling sample schedule and take about five minutes because one recovered reservation expires against the real server clock. Screenshots are written to ignored `backend/target/seatsync-test-<uuid>/`. Run `npm test` for the fast checkout and seat-feed tests.

After sign-in, active reservations appear above the catalogue. Reopen a reservation to confirm or release it before its original deadline. Multiple groups for the same show have separate controls. A pending confirmation can be retried in the same tab with its original identity after a lost response. Ticket totals describe simulated bookings.

### Frontend build check

```powershell
cd frontend
npm ci
npm test
npm run build
```

### GitHub Actions

[View workflow runs](https://github.com/kartikey-srivastav/SeatSync/actions). CI uses Java 21 and Node.js 22. It runs backend Maven verification (including PostgreSQL and Redis through Testcontainers), checks frontend tests and build, runs isolated Chromium checkout, builds Docker images and checks dependency advisories. Performance testing runs on manual dispatch.

## 🗂️ Project Structure

```text
SeatSync/
├── .github/
│   └── workflows/
│       ├── ci.yml                     # Tests, builds and dependency checks
│       └── performance.yml            # Manual load tests
├── backend/
│   ├── .mvn/wrapper/                  # Maven Wrapper configuration
│   ├── src/
│   │   ├── main/java/com/portal/movies/
│   │   │   ├── auth/                  # Registration, login, JWT
│   │   │   ├── booking/               # Holds, confirmation, booking history
│   │   │   ├── catalog/               # Movie/showtime API and demo schedule
│   │   │   ├── config/                # Security and OpenAPI configuration
│   │   │   ├── domain/                # JPA entities and seat state
│   │   │   ├── live/                  # Redis notifications and WebSocket delivery
│   │   │   ├── repository/             # Spring Data repositories and seat locks
│   │   │   └── web/                   # API errors and exception handling
│   │   ├── main/resources/
│   │   │   ├── db/postgresql/          # Active Flyway SQL migrations
│   │   │   ├── db/migration/           # Archived MySQL migrations
│   │   │   └── application.properties
│   │   └── test/java/com/portal/movies/
│   │       ├── auth/                  # JWT validation tests
│   │       └── booking/               # Booking lifecycle, concurrency and live updates
│   ├── Dockerfile
│   ├── mvnw / mvnw.cmd
│   └── pom.xml
├── frontend/
│   ├── src/
│   │   ├── App.tsx                    # Discover, seat booking, auth, My Tickets UI
│   │   ├── checkout.ts                # Reservation and receipt recovery
│   │   ├── seatFeed.ts                # Live availability and reconciliation
│   │   ├── index.css                  # Theater-inspired responsive styling
│   │   └── main.tsx
│   ├── browser/                      # Rendered checkout tests
│   ├── test/                         # Unit tests
│   ├── package.json
│   ├── package-lock.json
│   ├── vite.config.ts
│   └── Dockerfile
├── docs/
│   ├── architecture.md                # Architecture notes
│   ├── acknowledgements.md           # Project provenance and third-party notices
│   ├── operations.md                 # Security and observability
│   ├── performance.md                # Experiments and limitations
│   └── media/                        # Archived upstream illustrations
├── postgres/                         # PostgreSQL runtime image
├── redis/                            # Redis runtime image
├── tools/                            # Isolated verification and security checks
├── compose.test.yaml                 # Disposable test configuration
├── .env.example                       # Safe-to-commit development template
├── compose.yaml                       # PostgreSQL + Redis + backend + frontend
└── README.md
```

## 🛠️ Troubleshooting

| Symptom | What to check |
|---|---|
| `docker` command not found | Install Docker Desktop, restart the terminal, and confirm Docker Desktop is running. |
| `JAVA_HOME not found` when running Maven locally | Install a Java 21 **JDK** and configure `JAVA_HOME`, or use the recommended full Docker setup. |
| `./mvnw: Permission denied` in Linux/CI | The repository tracks `backend/mvnw` as executable. If you recreate the file on Windows and lose the mode, restore it with `git update-index --chmod=+x backend/mvnw` and commit the change. |
| Port `8084`, `8083`, or `5433` is already in use | Stop the process using that port or edit the port mapping in `compose.yaml`. |
| Backend exits while PostgreSQL is starting | Run `docker compose ps` and `docker compose logs -f postgres backend`; wait for PostgreSQL's health check and inspect the first backend error. |
| Database authentication fails | Ensure `.env` passwords match the initialized database volume. Changing a PostgreSQL password after the volume was initialized does not automatically rewrite the existing user password. |
| Movie catalogue is empty | Check that Flyway completed, the backend is healthy, and `DEMO_SCHEDULE_ENABLED=true`. |
| Seat becomes unavailable during checkout | Refresh the seat map. A concurrent user may have held or booked it; the API rejects conflicts by design. |

Use `docker compose restart` to restart services with their existing data.

## 🔐 Security and Demo Limitations

This repository is intended for local use and technical demonstration.

- Default secrets are development-only; rotate them before sharing an environment.
- The Compose ports and Vite development and preview servers bind to loopback by default. Keep Vite private. Use the Nginx image for the packaged frontend.
- Checkout is simulated: there is no payment gateway, card handling, or refund workflow.
- There is no admin dashboard for managing movies or showtimes; the sample catalogue is supplied through Flyway and the demo schedule seeder.
- Email notifications and QR-code tickets are not implemented.
- Shared deployments require secret management, TLS, explicit origins, trusted ingress, alert thresholds and tested restore procedures. Gateway limits apply per instance and TCP peer.

## 🧭 Roadmap

Potential future additions, intentionally outside the current MVP:

- Admin screens for films, cinemas, pricing, and showtimes.
- Real payment-provider integration with idempotency and refund flows.
- Downloadable QR ticket and email confirmation.
- Deployment-specific alerting, capacity testing and recovery rehearsals.

## 📄 License

SeatSync retains the upstream MIT notices in [LICENSE](LICENSE) and [LICENSE.md](LICENSE.md). See [acknowledgements](docs/acknowledgements.md) for third-party components.

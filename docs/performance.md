# Local booking performance

Run `node tools/isolated.mjs load` from the repository root with Docker Desktop and Node 22+. The launcher chooses its network, project, credentials and PostgreSQL fixtures. k6 1.4.2 connects to the backend over the temporary Docker bridge. Separate browser checks cover the Nginx path.

## Release candidate on Spring Boot 4.1.4

The December 31, 2026 run used the application sources committed as `51b4401` (base `54b4a80` plus the verified JWT patch). Same k6 profiles and local Docker Desktop host as below, with two Java 21 instances, PostgreSQL 16.16 on tmpfs and Redis 7. The early stages overlapped other local verification work. These are workload requests excluding setup, divided by total elapsed time including setup. Latency is per HTTP request.

| Scenario | Requests | Requests/s | p95 ms |
|---|---:|---:|---:|
| 01-read-1 | 520 | 17.2 | 13.63 |
| 02-read-10 | 5532 | 183.2 | 7.24 |
| 03-read-25 | 14100 | 467.0 | 5.93 |
| 04-read-50 | 28336 | 935.1 | 5.55 |
| 05-read-100 | 54596 | 1802.3 | 17.15 |
| 06-read-10 | 5680 | 187.5 | 3.94 |
| 07-reserve-1 | 20 | 56.4 | 31.65 |
| 08-reserve-25 | 500 | 243.7 | 31.48 |
| 09-contend-25 | 26 | 15.1 | 41.45 |
| 10-confirm-25 | 75 | 44.3 | 38.81 |
| 11-retry-25 | 50 | 320.2 | 39.65 |
| 12-live-10 | 20 | 5.8 | 9.29 |
| 13-confirm-10 | 30 | 42.1 | 20.65 |
| 14-live-10 | 20 | 3.4 | 43.76 |

At 100 read VUs throughput fell 2.6% relative to the 4.1.3 run and request p95 rose from 6.9 to 17.15 ms. Cross-instance notification medians were 53 ms before the outage and 48.5 ms after recovery, compared with 16.5 ms after recovery previously. These short, unpaired runs cannot isolate the cause or predict production performance.

All 14 stages passed with zero unexpected errors, request timeouts, inconsistent bookings or residual holds. The overlap test produced one booking and 24 conflicts. Shared retries produced one booking from 50 calls. Ten bookings completed with replay during the Redis outage. The separate lock test returned HTTP 503 with `Retry-After: 1`.

## Experiment design

This run used Windows, Docker Desktop Linux containers (12 logical CPUs, 7.46 GiB VM memory) on an AMD Ryzen 5 5600H, Java 21, PostgreSQL 16 with temporary in-memory data storage, Redis 7 Alpine, and the default 128 MiB PostgreSQL shared buffers and the application's 10-connection Hikari pool per JVM. Two backend JVMs share one database and broker. Resource samples refer to the primary JVM container. The load generator and other containers share the same machine. Part of this run overlapped another isolated browser suite and advisory downloads.

- Each experiment registers fresh accounts and selects an untouched future show. Setup warms movies, shows, seats and authenticated history. Setup requests are excluded from the custom latency and throughput counters.
- The read scenario repeats those four GETs in order, with a bearer token and a 200 ms pause per cycle. Each load level runs for 30 seconds. All read VUs use the same fixture account. Higher concurrency sometimes had a lower per-request p95 in this sequence. Warm caches, JVM warm-up and competing host activity are possible explanations. The experiment does not establish a cause. The repeated 10-VU level measures variability across two points in the run. It cannot isolate the contributions of JVM warm-up and host load.
- Independent reservation cycles hold and release one deterministic seat per VU ten times. Overlap targets one shared seat plus a distinct seat per VU. Exactly one two-seat confirmation may succeed. Other attempts must return 409.
- Independent confirmations create, confirm and replay one hold per VU. Shared retries reuse one owner and one hold. Each successful operation checks matching receipts. PostgreSQL must contain the expected number of new bookings, matching booked inventory and receipt seat counts, and zero residual holds.
- The live scenario connects to the peer JVM, waits for its heartbeat, then posts a hold to the primary JVM. Latency starts immediately before the HTTP write and ends when the peer socket reports that seat. The controlled outage stops the isolated Redis, checks database readiness, confirms ten independent bookings with replay, restarts Redis and opens fresh connections. Browser tests separately exercise reconnect and REST fallback.
- A distinct lock fixture holds one database row until the verified three-second lock timeout. The API must return 503 and a retry hint. That deliberate wait is outside ordinary workload percentiles.
- Correctness requires zero unexpected errors, zero timeouts and exact database outcomes. The provisional request p95 target of two seconds gives an interactive checkout time budget below the database's three-second lock timeout. This is a local regression signal. A handful of concurrent writes cannot establish a production p99. Storage durability, external network latency and sustained WAN traffic require different experiments.

Raw per-run JSON, database checks, sampled pool waits, CPU, memory and the query plan are written under the ignored evidence directory. Operation rates use successful logical cycles, including shared-token replays. Booking creation is counted separately in PostgreSQL.


## Historical benchmark on Spring Boot 4.1.3 with Alpine updates

These measurements predate the Spring Boot 4.1.4 upgrade. Running the command above exercises the checked-out version.

All fourteen k6 stages passed. Durations include setup. Workload HTTP counts exclude setup. The operation rate counts complete cycles, including replays; the booking rate counts newly persisted receipts divided by elapsed test time. HTTP percentiles are milliseconds. A separate held-row check returned 503 with Retry-After 1.

| Stage and VUs | s | Workload / total HTTP | req/s | ops/s | New bookings/s | p50 / p95 / p99 | 409 / unexpected / timeouts |
|---|---:|---:|---:|---:|---:|---|---|
| 01-read-1 | 30.45 | 512 / 518 | 16.8 | 4.2 | 0.00 | 6.8 / 18.5 / 27.0 | 0 / 0 / 0 |
| 02-read-10 | 30.18 | 5520 / 5526 | 182.9 | 45.7 | 0.00 | 3.6 / 7.3 / 10.1 | 0 / 0 / 0 |
| 03-read-25 | 30.25 | 14064 / 14070 | 464.9 | 116.2 | 0.00 | 2.7 / 5.6 / 10.1 | 0 / 0 / 0 |
| 04-read-50 | 30.30 | 27760 / 27766 | 916.1 | 229.0 | 0.00 | 2.7 / 10.0 / 23.4 | 0 / 0 / 0 |
| 05-read-100 | 30.34 | 56136 / 56142 | 1850.5 | 462.6 | 0.00 | 2.3 / 6.9 / 21.9 | 0 / 0 / 0 |
| 06-read-10 | 30.26 | 5680 / 5686 | 187.7 | 46.9 | 0.00 | 2.7 / 3.9 / 5.2 | 0 / 0 / 0 |
| 07-reserve-1 | 0.28 | 20 / 26 | 71.2 | 35.6 | 0.00 | 8.7 / 17.2 / 28.8 | 0 / 0 / 0 |
| 08-reserve-25 | 2.21 | 500 / 530 | 226.1 | 113.0 | 0.00 | 24.8 / 51.5 / 68.0 | 0 / 0 / 0 |
| 09-contend-25 | 1.66 | 26 / 56 | 15.6 | 0.6 | 0.60 | 26.0 / 62.7 / 63.7 | 24 / 0 / 0 |
| 10-confirm-25 | 1.69 | 75 / 105 | 44.3 | 14.8 | 14.77 | 20.2 / 35.1 / 39.9 | 0 / 0 / 0 |
| 11-retry-25 | 0.17 | 50 / 58 | 289.8 | 144.9 | 5.80 | 24.7 / 57.6 / 64.3 | 0 / 0 / 0 |
| 12-live-10 | 5.50 | 20 / 35 | 3.6 | 1.8 | 0.00 | 8.3 / 13.1 / 13.4 | 0 / 0 / 0 |
| 13-confirm-10 | 0.71 | 30 / 45 | 42.3 | 14.1 | 14.10 | 8.0 / 12.1 / 12.2 | 0 / 0 / 0 |
| 14-live-10 | 3.32 | 20 / 35 | 6.0 | 3.0 | 0.00 | 6.5 / 9.0 / 9.2 | 0 / 0 / 0 |

12-live-10: 10/10 connected; write-to-event p50/p95/p99 = 52.5/54.5/54.9 ms. 14-live-10: 10/10 connected; write-to-event p50/p95/p99 = 16.5/20.5/20.9 ms.

The outage stage is 13-confirm-10. Database checks found zero residual holds and zero receipt/inventory mismatches after every stage. The contested group produced one complete two-seat receipt. Shared retries created one receipt, and independent confirmations produced 25.

| Stage | Resource samples | Peak active / pending pool | Peak CPU % | Last observed memory |
|---|---:|---|---:|---|
| 01-read-1 | 10 | 1 / 0 | 57.8 | 399.6MiB |
| 02-read-10 | 10 | 1 / 0 | 218.91 | 441.3MiB |
| 03-read-25 | 10 | 4 / 0 | 279.08 | 447.4MiB |
| 04-read-50 | 10 | 3 / 0 | 295.91 | 485MiB |
| 05-read-100 | 10 | 10 / 26 | 252.12 | 533.5MiB |
| 06-read-10 | 10 | 0 / 0 | 35.84 | 532MiB |
| 08-reserve-25 | 1 | 0 / 0 | 36.34 | 545.3MiB |
| 12-live-10 | 2 | 0 / 0 | 0.35 | 546MiB |
| 14-live-10 | 1 | 0 / 0 | n/a | n/a |

The active-owner and token lookup probes used idx_show_seats_active_owner and uk_bookings_confirmation_token. Sorting 84 catalog showtimes used a sequential scan. At 100 VUs, the pool samples reached ten active connections and 26 waiters. The HTTP p95 was 6.9 ms with zero timeouts. This fixture and the observed request latencies did not justify adding an index or expanding the ten-connection pool. The benchmark uses tmpfs, a shared host and short write bursts. Distinct production data sizes, persistence settings, network and background work can change the result.

## Historical results before dependency remediation

Durations are k6 test-run times. Rates use the k6 counter time base. Successful read operations comprise four requests. A reserve cycle includes release. The confirm rows include idempotent replays. The second 10-VU live run follows the isolated Redis restart. Fixture registration, warm-up reads and receipt verification account for the difference between workload and total HTTP requests.

| Run (suffix is VUs) | Seconds | Workload / all HTTP requests | Workload req/s | Successful ops/s | HTTP p50 / p95 / p99 ms | 409 / unexpected / timeout | New bookings |
|---|---:|---:|---:|---:|---|---|---:|
| initial 01-read-1 | 30.2 | 512 / 518 | 16.9 | 4.2 | 7.4 / 13.9 / 17.9 | 0 / 0 / 0 | 0 |
| initial 02-read-10 | 30.2 | 5440 / 5446 | 179.9 | 45.0 | 3.8 / 12.3 / 24.7 | 0 / 0 / 0 | 0 |
| initial 03-read-25 | 30.3 | 14020 / 14026 | 462.6 | 115.6 | 2.8 / 6.2 / 13.4 | 0 / 0 / 0 | 0 |
| initial 04-read-50 | 30.2 | 28200 / 28206 | 933.5 | 233.4 | 2.5 / 6.0 / 10.5 | 0 / 0 / 0 | 0 |
| initial 05-read-100 | 30.3 | 55912 / 55918 | 1846.6 | 461.7 | 2.4 / 7.8 / 23.0 | 0 / 0 / 0 | 0 |
| initial 06-read-10 | 30.2 | 5640 / 5646 | 186.8 | 46.7 | 2.7 / 4.3 / 6.7 | 0 / 0 / 0 | 0 |
| initial 07-reserve-1 | 0.4 | 20 / 26 | 49.3 | 24.6 | 12.2 / 30.6 / 58.0 | 0 / 0 / 0 | 0 |
| initial 08-reserve-25 | 2.7 | 500 / 530 | 185.1 | 92.5 | 34.3 / 65.6 / 87.3 | 0 / 0 / 0 | 0 |
| initial 09-contend-25 | 1.9 | 26 / 56 | 13.4 | 0.5 | 47.6 / 62.6 / 106.2 | 24 / 0 / 0 | 1 |
| initial 10-confirm-25 | 1.8 | 75 / 105 | 42.2 | 0.0 | 29.1 / 52.3 / 68.6 | 0 / 25 / 0 | 25 |
| verified repeat 01-reserve-1 | 0.5 | 20 / 26 | 40.4 | 20.2 | 14.5 / 20.4 / 33.3 | 0 / 0 / 0 | 0 |
| verified repeat 02-reserve-25 | 3.0 | 500 / 530 | 166.5 | 83.3 | 48.5 / 81.8 / 103.2 | 0 / 0 / 0 | 0 |
| verified repeat 03-contend-25 | 1.9 | 26 / 56 | 13.3 | 0.5 | 52.5 / 78.6 / 102.7 | 24 / 0 / 0 | 1 |
| verified repeat 04-confirm-25 | 1.9 | 75 / 105 | 39.9 | 13.3 | 37.2 / 63.7 / 66.7 | 0 / 0 / 0 | 25 |
| verified repeat 05-retry-25 | 0.3 | 50 / 58 | 169.4 | 84.7 | 45.3 / 88.6 / 99.4 | 0 / 0 / 0 | 1 |
| verified repeat 06-live-10 | 3.6 | 20 / 35 | 5.5 | 2.7 | 12.3 / 14.3 / 14.5 | 0 / 0 / 0 | 0 |

WebSocket sample for 06-live-10: 10 successful handshakes. Write-to-notification latency p50/p95/p99 was 45.5 / 47.5 / 47.9 ms.

| Run (suffix is VUs) | Seconds | Workload / all HTTP requests | Workload req/s | Successful ops/s | HTTP p50 / p95 / p99 ms | 409 / unexpected / timeout | New bookings |
|---|---:|---:|---:|---:|---|---|---:|
| verified repeat 07-confirm-10 | 0.9 | 30 / 45 | 34.4 | 11.5 | 17.5 / 26.5 / 33.0 | 0 / 0 / 0 | 10 |
| verified repeat 08-live-10 | 2.6 | 20 / 35 | 7.7 | 3.8 | 18.4 / 25.6 / 40.5 | 0 / 0 / 0 | 0 |

WebSocket sample for 08-live-10: 10 successful handshakes. Write-to-notification latency p50/p95/p99 was 46.5 / 58.3 / 60.5 ms.


## Resource observations

Every three seconds the harness samples Hikari and requests a Docker CPU/memory snapshot. Short bursts often finish before the first sample. Each 100% CPU represents one logical core. Memory is the last available container reading for the scenario. The pool and CPU columns are sampled peaks.

| Run | Samples | Active / pending connections | CPU % | Memory |
|---|---:|---|---:|---|
| initial 01-read-1 | 10 | 0 / 0 | 48.8 | 419.4MiB |
| initial 02-read-10 | 10 | 4 / 0 | 201.9 | 428.4MiB |
| initial 03-read-25 | 10 | 0 / 0 | 247.6 | 463.9MiB |
| initial 04-read-50 | 10 | 7 / 2 | 231.4 | 480.5MiB |
| initial 05-read-100 | 10 | 7 / 0 | 324.8 | 537.5MiB |
| initial 06-read-10 | 10 | 0 / 0 | 45.5 | 536.2MiB |
| initial 08-reserve-25 | 1 | 0 / 0 | 0.3 | 560.8MiB |
| initial 09-contend-25 | 1 | 0 / 0 | 2.9 | 550.7MiB |
| initial 10-confirm-25 | 1 | 0 / 0 | n/a | n/a |
| verified repeat 02-reserve-25 | 1 | 0 / 0 | 4.2 | 446.7MiB |
| verified repeat 03-contend-25 | 1 | 0 / 0 | 0.4 | 452MiB |
| verified repeat 04-confirm-25 | 1 | 0 / 0 | 0.3 | 456.4MiB |
| verified repeat 06-live-10 | 1 | 0 / 0 | 33.2 | 459.7MiB |
| verified repeat 08-live-10 | 1 | 0 / 0 | n/a | n/a |

## Correctness and query review

The initial k6 launch stopped on a JavaScript summary-key syntax error before issuing workload traffic. The subsequent 25-VU independent confirmation run created exactly 25 bookings but flagged differences when serializing receipt objects. The corrected comparison checks the union of field names, every value and the ordered seat arrays. All 25 independent confirmations and all 25 shared retries then passed. The durable count for shared retries was one booking. All corrected runs had zero leftover holds and matching inventory, labels, prices and receipt totals. Overlap produced one complete two-seat receipt and 24 conflicts. Forced row contention returned HTTP 503 and Retry-After 1. With Redis stopped, ten distinct bookings and their idempotent retries succeeded. New subscriptions on the second instance observed changes after recovery.

The two-seat EXPLAIN ANALYZE probe used the following plan inside the isolated PostgreSQL instance.

```text
LockRows  (cost=14.68..14.70 rows=2 width=164) (actual time=0.121..0.124 rows=2 loops=1)
  Buffers: shared hit=15
  InitPlan 2 (returns $1)
    ->  Result  (cost=0.30..0.31 rows=1 width=8) (actual time=0.022..0.023 rows=1 loops=1)
          Buffers: shared hit=2
          InitPlan 1 (returns $0)
            ->  Limit  (cost=0.14..0.30 rows=1 width=8) (actual time=0.020..0.021 rows=1 loops=1)
                  Buffers: shared hit=2
                  ->  Index Only Scan Backward using showtimes_pkey on showtimes  (cost=0.14..13.61 rows=84 width=8) (actual time=0.019..0.020 rows=1 loops=1)
                        Index Cond: (id IS NOT NULL)
                        Heap Fetches: 1
                        Buffers: shared hit=2
  ->  Sort  (cost=14.36..14.37 rows=2 width=164) (actual time=0.099..0.099 rows=2 loops=1)
        Sort Key: show_seats.id
        Sort Method: quicksort  Memory: 25kB
        Buffers: shared hit=13
        ->  Index Scan using uk_show_seats_show_label on show_seats  (cost=0.28..14.35 rows=2 width=164) (actual time=0.072..0.075 rows=2 loops=1)
              Index Cond: ((showtime_id = $1) AND ((seat_label)::text = ANY ('{A1,A2}'::text[])))
              Buffers: shared hit=10
Planning:
  Buffers: shared hit=316
Planning Time: 0.870 ms
Execution Time: 0.187 ms
```

Confirmation and history repository methods fetch the movie, show and seat snapshot with entity graphs. Catalog show listings dereference a lazy movie relationship when building DTOs. This can add one query per distinct movie in a persistence context. Inspect statement counts with production-sized catalogs before changing the fetch plan. Lock acquisition is ordered by inventory row ID, and PostgreSQL lock waits are bounded to three seconds. No storage, pool, queue or query tuning was applied. These runs establish a local reference for subsequent changes.

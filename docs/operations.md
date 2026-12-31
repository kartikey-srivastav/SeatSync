# Operating SeatSync

## Isolation and evidence

From the repository root, run `node tools/isolated.mjs browser` or `node tools/isolated.mjs load`. Use Node 22+, Docker Compose 2.24.4+ and Docker Desktop with Linux containers. Install frontend dependencies with `npm ci` in `frontend` for the browser suite. Windows uses installed Edge. On Linux run `npx --no-install playwright-core install --with-deps chromium` in `frontend` and set `SEATSYNC_BROWSER=chromium`.

Each invocation generates a project name, secrets and network. PostgreSQL uses tmpfs in the container and Flyway V1 through V4. The seeder creates independent showtimes and seats. Redis also uses temporary storage. Only the frontend receives an ephemeral loopback port. Concurrent runs use different databases. The harness tears down its own project after success or failure. After a hard interruption, identify its exact project in the log and inspect `docker compose -p <test-project> -f compose.yaml -f compose.test.yaml ps` before resuming cleanup. Never point the workloads at an existing service. The price of isolation is application startup time and RAM usage. Database durability across a service teardown belongs to development-volume tests.

Evidence lives in ignored `backend/target/seatsync-test-<uuid>/` directories. Browser runs produce screenshots. Load runs write k6 aggregates, sampled pool and resource data, integrity checks and a PostgreSQL query plan. The manual performance workflow archives the aggregate JSON. For a focused rerun set `SEATSYNC_LOAD_PROFILE=transactions` to run all writing, WebSocket and Redis-outage scenarios on new fixtures.

## Signals and triage

API responses that reach Spring carry a server-generated `X-Request-ID`. Gateway-only rejections have no upstream request ID. Look for that ID in JSON gateway access logs and Spring ECS logs. The access log contains duration and final HTTP status without paths, headers or query strings. Booking errors carry a bounded operation name. Request payloads, account identifiers and confirmation tokens do not belong in diagnostics.

From the backend container run `wget -qO- http://127.0.0.1:8081/actuator/metrics`. Append a meter name to inspect measurements and tags. The metrics endpoint admits loopback peers. The frontend gateway has no management proxy. Preserve this boundary when adding ingress.

| Signal | Interpretation |
|---|---|
| http.server.requests | Counts and timers by framework route template and HTTP outcome |
| seatsync.booking.requests | Hold, confirm or release response count by operation and status, including 409 and 503 |
| hikaricp.connections.active, hikaricp.connections.pending | Pool utilization and waiting requests |
| seatsync.websocket.connections | Current WebSocket sessions on one backend |
| seatsync.redis.publish.failures, seatsync.redis.publish.rejected | Publication failure and saturation of the 256-entry queue |
| executor.queued | Queue depth; filter by the verified executor name seatPublisherExecutor |

Readiness includes PostgreSQL. Redis downtime degrades live updates. The UI falls back to REST and holds and confirmations continue. A 409 means the current inventory no longer permits the operation. A 503 with Retry-After signals temporary lock contention. For persistent 503s compare pool waits with database lock waits, then inspect transaction and query plans. After a lost confirmation response, retry the original owner-scoped hold.

## Security review

### Publication check on 2026-12-31

This check supersedes the earlier Phase 7 package counts below. Recheck the resolved versions before publishing. Advisory data and Docker tags change over time.

| Package | Decision and evidence |
|---|---|
| Vite 7.3.7 | Upgraded to 7.3.8. The previous development command exposed the server to the network. Both npm server scripts now use IPv4 loopback. Use 127.0.0.1 on port 5173 for development. [Vite advisory](https://github.com/vitejs/vite/security/advisories/GHSA-p4f5-76q4-ffq7) |
| semver 6.3.1 | The Babel dependency now resolves to 6.3.2 through the npm lockfile. [Maintainer release](https://github.com/npm/node-semver/releases/tag/v6.3.2) |
| Tomcat 11.0.27 | Spring Boot 4.1.4 manages 11.0.30, beyond the 11.0.29 fix. SeatSync does not use RewriteValve rules. [Tomcat security notices](https://tomcat.apache.org/security-11.html) |
| jjwt-impl 0.12.6 | Temporary local-development risk acceptance proposed for GHSA-j78m-9g88-c867. No fixed release was listed. The latest available 0.13.0 is also affected. [JJWT advisory](https://github.com/advisories/GHSA-j78m-9g88-c867) |

The JJWT issue concerns memory exhaustion during encrypted token decompression. SeatSync issues compact signed tokens, supplies a verification key only and rejects five-part JWE, unsecured tokens with empty signatures and malformed segments before invoking the parser. Tests include a real encrypted token. This limits exposure in the current authentication path. The vulnerable library remains installed. Keep the OSV finding visible and re-evaluate before publication, when a patch ships or before adding token encryption or compression. The Maven advisory gate reports a failure while this match is present. No CI exclusion was added.

The OSV batch check against 139 resolved Maven runtime entries and 160 frontend lockfile entries reported only this JJWT match. npm audit reported zero. Six additional lock entries describe bundled optional WebAssembly dependencies. PostgreSQL credentials remain local development defaults for existing volume compatibility. Changing POSTGRES_PASSWORD alone does not rotate an initialized role. Provision unique credentials separately for shared use. Never reuse the public demo signing key.

Docker contexts allow only the build inputs needed by each service. The frontend, Redis and backend refresh Alpine packages during the build. Rebuild with fresh base layers and without cached package upgrade steps for periodic rescans. The Compose Redis service builds from the official Redis 7 Alpine base. The Java tests still use the stock disposable Redis image.

Trivy 0.69.3 used the 2026-12-31 vulnerability database to check Docker image archives. Counts below are package matches for the isolated builds. They do not measure reachable vulnerabilities. Trivy identified Alpine packages in the Nginx and Redis images, so those rows do not establish coverage of every manually installed binary.

| Runtime | Critical | High | Other matches |
|---|---:|---:|---|
| Nginx 1.30 Alpine | 0 | 0 | 0 |
| Redis 7 Alpine | 0 | 0 | 0 |
| Java 21 application | 0 | 1 | JJWT only. The separate Alpine check found zero outstanding fixes across 73 packages. |
| PostgreSQL 16.16 on Debian trixie | 2 | 115 | 228 medium, 158 low, 34 unknown |

The refreshed PostgreSQL 16.16 base reduced the previous 44 fixable high/critical matches to 30. Those 30 are Go standard library findings in the upstream gosu helper, including CVE-2025-68121. Trivy listed no Debian fix for the critical libxml2 match CVE-2026-6653. Recheck newer supported PostgreSQL 16 images and their helper builds before shared deployment. Preserve database compatibility and verify backups before changing production images. Keep the local PostgreSQL port restricted to loopback. No production risk exception is implied.

To reproduce, build a fresh isolated stack, export each image with `docker image save` and run `trivy image --scanners vuln --input IMAGE.tar` with current vulnerability and Java databases. Retain all severities for the review. Run `npm audit` from frontend and follow the Maven inventory instructions below. The earlier results are historical.

### Historical Phase 7 review

| Severity | Finding and action |
|---|---|
| P1 | A public signing key was the application fallback. Set a unique Base64 key of at least 32 random bytes in the environment. Startup rejects the retired demo key even in an existing environment file. Generate one new key, store it securely, update every replica and recreate the backend containers together. Users sign in again. Historical bookings remain in PostgreSQL. |
| P1 | Default gateway logs included release URLs containing hold identities. Access logs now omit request targets. API error logging is restricted and correlated server errors omit database exception details. |
| P1 | Public authentication and checkout previously had no gateway burst controls. Nginx now limits auth to 3 requests/s plus a burst of 20 and hold creation and confirmation to 60/s plus a burst of 120 per TCP peer. A maximum of 64 simultaneous WebSocket connections per peer applies. Rejections return 429. |
| P1 | OSV reported 18 package/advisory matches on Tomcat 11.0.24 and Jackson 2.21.5 / 3.1.5. The runtime uses Tomcat 11.0.27 and Jackson 2.21.8 / 3.1.8 managed by the Spring Boot 4.1.3 parent. |
| P2 | JWTs previously carried the account email despite only the user ID being required. Issued tokens now carry the subject and timestamps. |
| P2 | Public reads remain open. Measure legitimate traffic before choosing an ingress-wide quota. Shared NATs and upstream proxies aggregate users under a single peer address. |

The harness verifies HTTP 429 for an isolated burst of empty login forms after other scenarios finish. The application validates requests admitted by the gateway.

Limits are local to one Nginx instance and independent of Redis. Expose only the gateway to clients in a shared deployment. Requests sent directly to the backend bypass gateway limits. Forwarding headers supplied by clients do not establish identity. Spring uses stateless bearer tokens with signature and expiry validation, BCrypt password hashes, configured browser origins and authenticated owner-scoped database lookups. CSRF protection depends on credentials being sent explicitly in Authorization. Reassess it if adopting cookies. React renders user-visible data as text. Existing tests cover foreign-owner operations, cross-session isolation, concurrent checkout and lost responses. TLS termination, secret rotation, restricted ingress, operational access, database backups and restore rehearsals remain deployment responsibilities.


## Dependency review

The original scan queried all 139 resolved runtime Maven coordinates. Five affected artifacts produced 18 package/advisory matches across 11 distinct GitHub-reviewed advisories. Four advisories were classified critical, five high and two moderate. The table lists the first fixed releases reported by OSV on the affected branches. The final parent manages embedded Tomcat 11.0.27, Jackson 3.1.8 and Jackson 2.21.8. The Jackson group IDs are `tools.jackson.core` for 3.x and `com.fasterxml.jackson.core` for 2.x. Tomcat uses `org.apache.tomcat.embed`.

| Advisory | Severity | Resolved artifact in the original application | Original to first fixed |
|---|---|---|---|
| [GHSA-7hhh-6rmp-j9qf](https://osv.dev/vulnerability/GHSA-7hhh-6rmp-j9qf) | High | jackson-core | 3.1.5 to 3.1.7, 2.21.5 to 2.21.7 |
| [GHSA-9xv2-5v5q-p794](https://osv.dev/vulnerability/GHSA-9xv2-5v5q-p794) | Critical | tomcat-embed-core | 11.0.24 to 11.0.25 |
| [GHSA-cxp5-3px4-pw24](https://osv.dev/vulnerability/GHSA-cxp5-3px4-pw24) | High | jackson-databind | 3.1.5 to 3.1.7, 2.21.5 to 2.21.7 |
| [GHSA-f525-44xv-f2qj](https://osv.dev/vulnerability/GHSA-f525-44xv-f2qj) | Critical | tomcat-embed-core | 11.0.24 to 11.0.25 |
| [GHSA-gcx9-497g-6cp6](https://osv.dev/vulnerability/GHSA-gcx9-497g-6cp6) | Critical | tomcat-embed-core | 11.0.24 to 11.0.25 |
| [GHSA-gx83-3vf8-gh7j](https://osv.dev/vulnerability/GHSA-gx83-3vf8-gh7j) | Moderate | jackson-databind | 3.1.5 to 3.1.6, 2.21.5 to 2.21.6 |
| [GHSA-h3x4-894j-xpx5](https://osv.dev/vulnerability/GHSA-h3x4-894j-xpx5) | Critical | tomcat-embed-core | 11.0.24 to 11.0.25 |
| [GHSA-p6pp-m3f8-5c89](https://osv.dev/vulnerability/GHSA-p6pp-m3f8-5c89) | High | jackson-core | 3.1.5 to 3.1.7, 2.21.5 to 2.21.7 |
| [GHSA-q4xh-88c3-wmh7](https://osv.dev/vulnerability/GHSA-q4xh-88c3-wmh7) | High | jackson-databind | 3.1.5 to 3.1.6, 2.21.5 to 2.21.6 |
| [GHSA-wjgm-6hv5-3cvf](https://osv.dev/vulnerability/GHSA-wjgm-6hv5-3cvf) | Moderate | jackson-databind | 3.1.5 to 3.1.6, 2.21.5 to 2.21.6 |
| [GHSA-wv8q-qhhj-9h54](https://osv.dev/vulnerability/GHSA-wv8q-qhhj-9h54) | High | jackson-databind | 3.1.5 to 3.1.7, 2.21.5 to 2.21.7 |

OSV matched the installed versions in each listed package range. Package presence establishes exposure for dependency management. The Tomcat DIGEST and FORM authenticators are outside the configured bearer authentication path, and the local gateway proxies HTTP/1.1 to Tomcat. The application accepts JSON DTOs, and the risk for Jackson findings also depends on the parser, target type and polymorphic configuration. This review did not reproduce attacks. Both Jackson generations are present in the runtime dependency graph.

The temporary individual version overrides were removed in favor of Spring Boot's patch parent. To repeat the scan, run `./mvnw dependency:list -DincludeScope=runtime -DoutputFile=target/phase7-runtime-dependencies.txt` in `backend`, then `node ../tools/maven-advisories.mjs`. Use `./mvnw dependency:tree -Dscope=runtime` for transitive ownership. OSV and npm cover their respective application package inventories. Full container OS advisory coverage requires a successful image scanner run.


### Final scan scope

The supported 4.1.3 parent resolved 139 runtime Maven coordinates. OSV returned zero package/advisory matches for that final inventory. The lockfile npm audit also returned zero advisories. Trivy's full image result remains unverified because its advisory database downloads did not complete. CI retains the independent image scan.

The official Alpine 3.24 main/community package data identified 22 distinct fixed advisory IDs in the backend runtime before its OS update. BusyBox, OpenSSL, expat, SQLite and zlib supplied the affected packages. The backend Dockerfile upgrades installed Alpine packages during the build. The final backend image had 73 installed packages, with zero outstanding applicable fixes across 390 version comparisons. Reproduce with `python tools/alpine-advisories.py LOCAL_IMAGE OUTPUT_JSON`. This covers distribution-managed packages with Alpine secfix records. It does not inventory manually installed binaries or establish the absence of unreported vulnerabilities.

The gateway rejected an unlisted browser origin with 403 on both a REST preflight and a WebSocket handshake. After the suite completed, a controlled login burst produced HTTP 429. Private actuator metrics remained available from the backend container's loopback interface.

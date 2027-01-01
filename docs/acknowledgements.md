# SeatSync acknowledgements

## Upstream project

SeatSync continues [Digital Movie Ticket Portal by Sai Srinivas Patibandla](https://github.com/Sai-Srinivas-P/DIGITAL-MOVIE-TICKET-PORTAL/tree/0aceb48bf524d65c86faf4eab5cbe63124b014fa). The inherited history ends at `0aceb48`. The [third-party notices](THIRD_PARTY_NOTICES.md) include both MIT licences with their original 2025 and 2026 copyright notices.

The upstream application included the movie catalogue and sample films, React booking UI, Spring authentication, MySQL migrations, ordered seat locking, five-minute holds, confirmations, ticket history and initial tests. The [marquee](media/theater-marquee.svg) and [cinema gallery](media/cinema-showcase.svg) are archived upstream illustrations. They depict the earlier project identity.

## SeatSync development

[kartikey-srivastav](https://github.com/kartikey-srivastav) continued development in the same Git history. The PostgreSQL migration retained ordered row locking. Subsequent changes added lock timeouts, checkout recovery and live updates across backend instances. The following commits trace that work.

| Commit | Change |
|---|---|
| [`5ec673d`](https://github.com/kartikey-srivastav/SeatSync/commit/5ec673dca26b5f6741de8ca37c24076f1e24f5e3) | PostgreSQL migration, isolated migration history and cinema-local time handling |
| [`67aaa99`](https://github.com/kartikey-srivastav/SeatSync/commit/67aaa996b4e377423038f97dd11bf0ae914c845c) | Durable confirmation identity, ownership checks, expiry and booking cutoff behavior |
| [`5948cff`](https://github.com/kartikey-srivastav/SeatSync/commit/5948cffe30188859f76bdf3ff031c38a2737905e) | After-commit Redis notifications and WebSocket availability updates |
| [`ddc7ea8`](https://github.com/kartikey-srivastav/SeatSync/commit/ddc7ea826fb153c5c5479259a7568d8ff192c00e) | Revised checkout UI, reservation recovery and browser regression tests |
| [`2bfc072`](https://github.com/kartikey-srivastav/SeatSync/commit/2bfc072a022b39081568480944e7c8ca3a5b769d) | Isolated load experiments, observability and security checks |
| [`749142f`](https://github.com/kartikey-srivastav/SeatSync/commit/749142f61a21b4367552139a12eb9f5687a5fa0a) | Dependency remediation, authentication checks and container updates |
| [`cf114ec`](https://github.com/kartikey-srivastav/SeatSync/commit/cf114ec45ce4e2a983962b758c945c80251e3b1f) | SeatSync branding, repository hygiene and upstream attribution |
| [`51b4401`](https://github.com/kartikey-srivastav/SeatSync/commit/51b4401738a6dfd9acae717938a0765cafc2ab86) | JWT validation through Spring Security JOSE with pinned HMAC algorithms |
| [`6086486`](https://github.com/kartikey-srivastav/SeatSync/commit/60864869e1c95925bc1ea041954fe85591efedd9) | Release benchmarks and PostgreSQL image security assessment |

## Dependencies and redistributed materials

- The [Maven Wrapper](../backend/.mvn/wrapper/) includes Apache Software Foundation licensing and attribution in the JAR's `META-INF/LICENSE` and `META-INF/NOTICE`. Keep the archive and its notices together.
- The [Java build](../backend/pom.xml) resolves Spring Boot, Spring Security, Hibernate, PostgreSQL JDBC, Flyway, Spring Security OAuth2 JOSE, Nimbus JOSE JWT and other dependencies. The runtime includes Apache, BSD, MIT, Eclipse, LGPL and other license terms. Consult the resolved POMs and bundled notices for the exact versions and redistribution obligations.
- The [frontend lockfile](../frontend/package-lock.json) records direct and transitive dependencies. The production JavaScript uses React, React DOM and Scheduler. Build tooling includes MPL-2.0 components and the CC-BY-4.0 [caniuse-lite dataset](https://github.com/browserslist/caniuse-lite). Preserve applicable notices when redistributing tooling or data.
- Container images and verification tools, including Redis, PostgreSQL, Nginx, k6 and Trivy, have their own terms. Review the actual image contents and upstream notices when distributing binaries or images.

## React, React DOM and Scheduler

The three packages carry the following shared notice.

```text
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

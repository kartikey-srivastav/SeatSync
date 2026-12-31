# SeatSync acknowledgements

## Upstream project

SeatSync continues [Digital Movie Ticket Portal by Sai Srinivas Patibandla](https://github.com/Sai-Srinivas-P/DIGITAL-MOVIE-TICKET-PORTAL/tree/0aceb48bf524d65c86faf4eab5cbe63124b014fa). The inherited history ends at `0aceb48`. Both original MIT copyright notices are preserved in [LICENSE](../LICENSE) and [LICENSE.md](../LICENSE.md).

The upstream application included the movie catalogue and sample films, React booking UI, Spring authentication, MySQL migrations, ordered seat locking, five-minute holds, confirmations, ticket history and initial tests. The [marquee](media/theater-marquee.svg) and [cinema gallery](media/cinema-showcase.svg) are archived upstream illustrations. They depict the earlier project identity.

## SeatSync development

The [SeatSync maintainer](https://github.com/kartikey-srivastav) continued the project in the same Git history. These commits identify where the major engineering changes entered the repository.

| Commit | Change |
|---|---|
| `5ec673d` | PostgreSQL migration, isolated migration history and cinema-local time handling |
| `67aaa99` | Durable confirmation identity, ownership checks, expiry and booking cutoff behavior |
| `5948cff` | After-commit Redis notifications and WebSocket availability updates |
| `ddc7ea8` | Revised checkout UI, reservation recovery and browser regression tests |
| `2bfc072` | Isolated load experiments, observability and security checks |
| `749142f` | Dependency remediation, authentication checks and container updates |
| `cf114ec` | SeatSync branding, repository hygiene and upstream attribution |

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

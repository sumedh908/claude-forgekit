# Vertical Slices

How to split a product or a requirements document into pieces of work. Used by `prd-to-tasks` and by the factory's product plan.

## Slice rules

- **End-to-end, not horizontal**: each slice delivers a narrow but COMPLETE path through every layer it needs (DB → Service → API → UI, with tests).
- **Walking skeleton first**: the first slice is the thinnest possible end-to-end path that exercises all integration layers. It is limited in scope but fully working.
- **Demoable / verifiable in isolation**: a completed slice can be shown to a stakeholder or verified by a test without needing later slices.
- **Prefactoring comes first**: a refactor that makes the feature easier comes before the slices that need it.
- **AI-agent-sized**: roughly 1–5 files per slice. Split anything larger.
- **Ordered by dependency**: a slice depends only on slices listed before it. Name only real dependencies, so that independent slices can run at the same time.

## Layer vocabulary (adapt to the detected stack)

| Layer             | Examples                                                                             |
| ----------------- | ------------------------------------------------------------------------------------ |
| UI                | Component, page, form, route (React / Vue / Next.js / Angular / Svelte / CLI output) |
| API               | Endpoint, controller, handler, resolver (REST / GraphQL / gRPC / tRPC)               |
| Service           | Business logic, validation, orchestration, use-case class                            |
| Repository / DAO  | Data access, ORM queries, DB client calls                                            |
| DB                | Migration, schema change, index, seed                                                |
| Infra             | Queue producer/consumer, cron job, background worker, webhook                        |
| Auth / Middleware | Guards, interceptors, auth checks, rate-limiting                                     |

List only the layers each slice actually touches.

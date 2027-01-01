# Architecture Guide

What to inspect and how to decide, by type of system. Used by the `architect` agent.

**Read this section, then only the sections that the table points to.** Most systems match two or three.

| Signal in the project or the request | Section |
| --- | --- |
| One deployable application, any framework | [Modular monolith](#modular-monolith) |
| `pnpm-workspace.yaml`, `turbo.json`, `nx.json`, `go.work`, Cargo workspace, `packages/`, `apps/` | [Monorepo](#monorepo) |
| Several services deployed on their own, Compose or Kubernetes files that name them | [Microservices](#microservices) |
| `serverless.yml`, SAM or CDK functions, `vercel.json`, Workers, Cloud Functions | [Serverless](#serverless) |
| BullMQ, Celery, Sidekiq, SQS, cron, work that outlives a request | [Queues and workers](#queues-and-workers) |
| Kafka, RabbitMQ, NATS, SNS, EventBridge, several consumers of one event | [Brokers and event streams](#brokers-and-event-streams) |
| A web or mobile client with an API, SSR, GraphQL gateway | [Frontend and BFF](#frontend-and-bff) |
| Airflow, dbt, Spark, ETL, reports, imports, warehouse | [Data pipelines](#data-pipelines) |
| Customers, tenants, organizations or workspaces that share one system | [Multi-tenant systems](#multi-tenant-systems) |
| Calls to a language model, RAG, agents, embeddings | [LLM applications](#llm-applications) |
| An interface or a module boundary is in question | [Modules and interfaces](#modules-and-interfaces) |
| One action writes to two places | [Data consistency](#data-consistency) |
| Redis, CDN, memoization, "make it faster" | [Caching](#caching) |
| Any call over a network | [Resilience](#resilience) |
| Somebody else calls the API, reads the event or uses the table | [Contracts and their evolution](#contracts-and-their-evolution) |
| Sign-in, roles, secrets, personal data, webhooks, uploads | [Security boundaries](#security-boundaries) |
| It will run in production | [Operations](#operations) |
| An existing system changes its structure | [Migration](#migration) |

## Rules for every decision

- **Start from the forces, not the pattern.** Name the target, constraint or observed problem that a decision answers. If you cannot, drop the decision.
- **Default to the simplest type that meets the targets**, usually one deployable application with one database. A split needs a named reason: teams that block each other, parts that must scale or fail separately, or a compliance boundary. "Cleaner" and "may be needed later" are not reasons.
- **Use what the project has** unless a need rules it out. A second database, broker or framework is a permanent cost.
- **Spend effort on what is hard to undo:** data model, ownership, public contracts, tenancy, vendor lock-in. Decide the rest quickly and say it can change.
- **Do the arithmetic.** Estimate requests per second, data size and growth from the numbers given, and state the assumptions. 100,000 requests a day is about 1 per second on average.
- **Look up what changes:** service limits, prices, versions. Never state them from memory.

## Modular monolith

**Inspect:** whether modules follow the business (orders, billing) or only layers, imports between modules, which modules touch which tables, cycles.

**Decide:** one module per business capability. Others use its public entry point, never its tables or internal files. Enforce this with a lint rule or a build check, because a rule that is only written down does not last.

**Common mistakes:** a `shared` or `utils` module that knows the business; one `User` class that every module extends; layers that only pass calls on.

> **Example.** `billing` runs `SELECT ... FROM orders`.
> **Better:** `orders` offers `getBillableItems(orderId)`, so its table can change freely.
> **Not needed when** the application is a few files. Folders are enough.

## Monorepo

**Inspect:** the workspace file, the dependency graph between packages, imports by relative path across packages, `exports` of each package, what CI builds for a small change.

**Decide:** applications depend on packages, never on each other, and packages never depend on applications. Every package declares what it uses and exports only its public interface. CI builds and tests what a change affects, dependents included. Say how packages are versioned: together (default when they are not published) or each on its own.

**Common mistakes:** `../../other-app/src/...` imports; one package that everything depends on, so that every change rebuilds all; a package for code with one user; dependencies that work only because another package installed them.

> **Example.** `apps/web` imports `../../api/src/db/orders`.
> **Better:** share the type or client through `packages/orders-contract`, and get the data through the API. Otherwise the web bundle carries server code and perhaps its secrets.
> **Not needed when** two applications share a handful of lines. Copy them.

## Microservices

**Inspect:** which service writes each table, chains of synchronous calls per user action, services that are always released together, shared libraries with business rules.

**Decide:** a service owns a business capability **and its data**. Nobody else reads or writes its tables. Call synchronously only when the caller needs the answer now, otherwise publish an event. For each call, say what the caller does when the other side is down.

**Common mistakes:** the distributed monolith (services that cannot be released or run alone); a service per table; a chain of calls, where the availability multiplies: four services of 99.9% give about 99.6%; splitting before the boundaries are known.

> **Example.** `orders` and `shipping` both update `orders.status`, and the last write wins.
> **Better:** `orders` owns the status. `shipping` publishes `ShipmentSent`, and `orders` decides what that means for the status.
> **Not needed when** one team owns both and they are released together. Merge them.

## Serverless

**Inspect:** where connections and clients are created, timeouts along the chain (gateway, function, database), state in memory or on disk, triggers that retry, function permissions.

**Decide:** a good fit for uneven load, glue and event handlers. A poor fit for steady high load, long work or long-lived connections. Create clients outside the handler, and cap concurrency at what the database can take, or put a pooler or proxy in between. Give each function only the permissions it needs. Long work goes to a queue or a workflow service.

**Common mistakes:** a connection per call, which exhausts the database under load; a function that waits for another function and pays twice; handlers that are not idempotent although the trigger retries; no limit on concurrency, so a loop becomes a bill.

> **Example.** `handler = async () => { const db = new Client(); await db.connect(); ... }`
> **Better:** a small pool per instance created outside the handler, plus a pooler, with concurrency × pool size below the database limit.
> **Not needed when** the store is used over HTTP and has no connections to exhaust.

## Queues and workers

**Inspect:** when the message is sent relative to the database commit, when it is acknowledged, what a second delivery does, retry limits, where failed messages go, who looks at them, how the depth is measured.

**Decide:**

- **Delivery:** assume at-least-once. Every consumer is idempotent: a unique key on the effect, stored in the same transaction as the effect.
- **Failure:** limited retries with growing, random delays, then a dead-letter queue with an alert and a way to replay. Do not retry what can never succeed.
- **Time:** the visibility timeout or lock is longer than the longest run, or is extended during it.
- **Load:** cap concurrency by the scarcest resource. CPU-bound work needs processes, I/O-bound work needs asynchronous concurrency. Say what happens when producers are faster: slow them down, drop or buffer.
- **Order:** only per key, and only if the business needs it.

**Common mistakes:** acknowledging before the work is done; checking "already done?" and then acting without a unique constraint, which two workers pass at once; large payloads instead of a reference; one queue for both quick and slow work.

> **Example.** `on('order.paid', (m) => charge(m.orderId))` charges twice when the message comes twice.
> **Better:** insert `m.id` into `processed_messages` (unique) in the same transaction as the local effect, and give the payment provider `m.id` as its idempotency key.
> **Not needed when** repeating is harmless, such as recalculating a total.

## Brokers and event streams

**Inspect:** who publishes and who consumes each event, schemas and where they are kept, partition keys, retention, consumer lag.

**Decide:** choose by need, and keep the broker the project has when it meets it.

| Need | Suits | Poor choice when |
| --- | --- | --- |
| Replay, many readers at their own pace, high volume | A log such as Kafka or Kinesis | It is only a task queue: the operation costs too much |
| Routing by rules, priorities, low delay per message | RabbitMQ | Consumers need to replay history |
| Managed queue or fan-out inside one cloud | SQS, SNS, EventBridge, Pub/Sub | It has to run elsewhere too |
| Simple jobs with Redis already there | BullMQ, Celery on Redis | Losing a job is not acceptable |
| Work of several steps that lasts minutes to months | A workflow engine such as Temporal | Fire-and-forget jobs |
| Low volume and one database | A table with `FOR UPDATE SKIP LOCKED` | Volume would burden the main database |

An event states a fact in the past (`OrderPlaced`), belongs to one publisher, and has an ID, a time and a versioned schema. The partition key sets both the order and the hot spots. "Exactly once" holds only inside the broker, not for the effects of a consumer.

**Common mistakes:** commands disguised as events (`SendEmailNow`); events that mirror table rows, so every column change breaks consumers; event sourcing for ordinary CRUD.

> **Example.** Partitioning by `country`: one partition gets most of the load.
> **Better:** partition by `orderId`. Order is kept where it matters, and load spreads.
> **Not needed when** there is one consumer in the same application. Call a function.

## Frontend and BFF

**Inspect:** where server data is kept in the client, requests per page and whether they wait for each other, where access is checked, what the bundle contains.

**Decide:** render by need: static for content that is the same for all, server-rendered for first load or search engines, client-rendered behind a sign-in. Keep server data in a query cache and only interface state in a store. Add a backend for frontend when clients need clearly different shapes or tokens must stay out of the browser. It combines and shapes, and holds no business rules.

**Common mistakes:** access checked only in the client; server data copied to a global store and going stale; micro-frontends for one team; secrets in public environment variables.

> **Example.** A page makes 1 call for a list and 50 for its rows.
> **Better:** one endpoint that returns what the page shows.
> **Not needed when** the rows load on demand.

## Data pipelines

**Inspect:** what happens when a run is repeated, late and duplicate records, how schema changes at the source show up, whether reports read the production database, how old the data may be.

**Decide:** batch unless a decision depends on fresher data. Make each step repeatable: overwrite a partition or upsert by key, never only append. Keep the raw input, so that everything after it can be rebuilt. Check counts, nulls and freshness before publishing a result.

**Common mistakes:** `now()` inside a transformation, so a repeated run gives other results; heavy reports on the primary database; silent drops of bad records.

> **Example.** The nightly job does `INSERT INTO daily_sales SELECT ...`. After a retry, sales are doubled.
> **Better:** delete and insert that day in one transaction, with the day as a parameter.
> **Not needed when** the target is rebuilt from scratch each time.

## Multi-tenant systems

**Inspect:** where the tenant comes from (the session, never the request body), whether every query, cache key, job, file path and log carries it, what one large tenant does to the others.

**Decide:** isolation by risk and price: shared tables with a tenant column (default), a schema or database per tenant (compliance, restore of one tenant, very large tenants). With shared tables, enforce it in one place, such as row-level security or a repository that cannot be called without a tenant. Set limits per tenant.

**Common mistakes:** a filter that each query must remember; cache keys or background jobs without the tenant; unique constraints that are not per tenant.

> **Example.** `findInvoice(id)` returns the invoice of another customer when the ID is guessed.
> **Better:** `findInvoice(tenantId, id)` plus row-level security as a second barrier, and a test that one tenant gets "not found" for the other's ID.
> **Not needed when** each customer has an installation of their own.

## LLM applications

**Inspect:** where prompts live, what untrusted text reaches the model, what its tools can do, how answers are checked, cost and time per request.

**Decide:** plain code first, then one model call, then a fixed chain, and an agent only when the steps cannot be known in advance. Validate output against a schema. The user's permissions limit retrieval and tools in code, not in the prompt. Say what users get when the model is slow, refuses or is down. Keep the provider behind one module. Plan evaluation before launch.

**Common mistakes:** access rules in the prompt; model output used directly in SQL, HTML or a shell; tools with more rights than the user; no limit on steps or spending; documents of all customers in one index without a filter.

> **Example.** The system prompt says "only show the user's own orders", and the tool is `getOrder(id)`.
> **Better:** the tool takes the user from the session and checks ownership. Text in a document cannot talk it out of that.
> **Not needed when** everything the model can reach is public.

## Modules and interfaces

- A **deep** module hides much behavior behind a small interface. A **shallow** one has an interface nearly as complex as its code: merge it, or give it more to do.
- Ask of each interface: can it have fewer methods, simpler parameters, or hide more inside?
- It is testable when dependencies are passed in and not created inside, when it returns results instead of only causing side effects, and when tests can use the public interface alone.
- Add an interface with one implementation only at a boundary that tests or a real second implementation need.

> **Example.** Callers must run `open()`, `validate()`, `write()` and `close()` in order.
> **Better:** `saveReport(report)` does all four, and no caller can get the order wrong.
> **Not needed when** callers really do need the steps apart.

## Data consistency

**Inspect:** for each user action, every place it writes to, and what is left when the process stops between two of them.

**Decide**, the first that fits:

1. **One transaction**, when all writes are in one database. Consider moving the boundary so that they are.
2. **Outbox**, for a database write plus a message: write the message to a table in the same transaction, and let a relay send it. The relay may send twice.
3. **Saga**, for several services: steps with a compensating action each, and a stored state so that it can continue after a crash. Name the step after which there is no way back.

Name what may be out of date, for how long, and what the user sees meanwhile. Prevent lost updates with a version column, a conditional update or a lock.

**Common mistakes:** `save(); publish();` without an outbox; a remote call inside an open transaction; read, change in memory, write back.

> **Example.** `await db.save(order); await bus.publish(orderPlaced);` A crash in between loses the event.
> **Better:** insert the order and the outbox row in one transaction.
> **Not needed when** the event may be lost, such as a cache refresh.

## Caching

**Inspect:** the measured slow part, the hit rate, who removes an entry when the data changes.

**Decide:** first fix the query or index. Then name for each cache: the source of truth, how old it may be, what removes an entry, and what happens when the cache is empty or down.

**Common mistakes:** no expiry; keys without the user, tenant or language, which shows data to the wrong person; many requests that rebuild one entry at once; a cache that the system cannot start without.

> **Example.** `cache.get('dashboard')` for a page that depends on the user.
> **Better:** `dashboard:{tenant}:{user}:v2` with a short expiry, and one rebuild at a time.
> **Not needed when** the source answers fast enough.

## Resilience

**Inspect:** timeouts of every client (many have none), retries at several levels, what a slow dependency does to the rest.

**Decide:** every remote call has a timeout shorter than its caller's. Retry only what is safe to repeat, at one level, with limits and random delays. Give writes an idempotency key. Limit how much one dependency can occupy, and say what works without it.

**Common mistakes:** three levels with three attempts each, which is 27 calls against a service in trouble; a timeout treated as "it did not happen"; health checks that fail when a dependency does, so that everything restarts.

> **Example.** `fetch(paymentUrl, { method: 'POST' })`, repeated on error, charges twice.
> **Better:** a timeout, an `Idempotency-Key` stored before the first try, and a status query when the outcome is unknown.
> **Not needed when** the call only reads. A timeout is still needed.

## Contracts and their evolution

**Inspect:** who uses the API, event, table or package, whether they can be updated together, how a breaking change would be noticed.

**Decide:** adding an optional field is compatible. Removing, renaming, or making something required is not. Prefer one contract that grows over new versions. Change in three steps: **expand** (add the new next to the old), **migrate** (move users and data), **contract** (remove the old when nobody uses it, shown by measurement). During a rollout both versions run, so each step must work with the code before and after it.

**Common mistakes:** returning database rows as the API; renaming a column in the same release as the code; new enum values that old clients cannot handle; lists without paging.

> **Example.** One release renames `name` to `full_name` in the table and the code. Old instances fail during the rollout.
> **Better:** add `full_name`, write both, fill in old rows, read the new, then drop `name` in a later release.
> **Not needed when** everything is replaced at once and downtime is accepted.

## Security boundaries

**Inspect:** every place where data from a less trusted side enters, where identity is checked and where permission is, how secrets arrive, where personal data is stored, copied and logged.

**Decide:** draw the trust boundaries in the diagram. Check input at each. Check permission on the object, on the server, near the data. Services identify themselves to each other: an internal network is not a permission. Secrets come from a store and can be changed without a release. Say how personal data is deleted, backups and copies included.

**Common mistakes:** signed in taken for allowed; webhooks without a signature check; one database user with all rights; URLs from users fetched by the server.

> **Example.** `GET /files/{id}` checks only the session.
> **Better:** it also checks that the user may read this file, and answers "not found" otherwise.
> **Not needed when** the resource is public by design. Say so in the design.

## Operations

**Inspect:** how a release gets out and back, what an engineer sees at night, backups and whether a restore was tried, cost by part.

**Decide:** for each important user action, what to measure (rate, errors, duration) and which value raises an alarm. One request ID through logs, calls and messages. A rollback that works after a schema change. Backups with a stated maximum loss of data and time to restore. The two or three largest costs, and what makes them grow.

**Common mistakes:** alarms on causes (CPU) instead of effects (failed orders); logs with personal data; environments that differ from production; a design that a team of two cannot run.

> **Example.** "We log errors."
> **Better:** "Alarm when over 2% of checkouts fail for 5 minutes. The log line has the request ID, order ID and provider error."
> **Not needed when** it is an internal tool that may be down for a day. Say so.

## Migration

**Inspect:** what is live, its real users and data size, tests that pin the present behavior, migrations that were started and not finished.

**Decide:** small steps that each leave a working system and can be undone. Replace part by part behind a stable entry point (strangler). For data: write to both, fill in, compare, switch reads, stop the old writes. Name for each step the check that allows the next one, and the date or condition for removing the old path.

**Common mistakes:** a rewrite that has to catch up with a moving system; two sources of truth without an end date; changing structure and behavior in one step.

> **Example.** "Split billing into a service this quarter."
> **Better:** 1. give billing one entry point in the monolith, 2. move its tables behind it, 3. decide with real numbers whether a service is still needed.
> **Not needed when** the data is small and an hour of downtime is fine. Do it in one go, with a tested way back.

# PostgreSQL transaction review — follow-up 24

Date: 2026-12-04 (Asia/Amman). Scope: the 23 identified read groups. Existing schema, migrations, tenant checks, locks, response fields and database records were not redesigned or replaced.

## Verified changes

All 23 groups (61 read expressions in 10 files) now await their queries explicitly in their existing order. The transaction boundaries and authorization checks remain in place. Independent pool queries, Redis work and shutdown tasks retain their existing concurrency. No library or migration was added.

Prisma runs queries on a transaction’s single connection. Removing application-level Promise.all groups makes this ordering explicit; it is not a claim of parallel SQL execution or a measured latency reduction. [Prisma transaction documentation](https://docs.prisma.io/docs/orm/v7/prisma-client/queries/transactions).

Structural comparison of every transaction query in the ten changed files confirms unchanged query arguments, predicates and ordering. The full API integration run passed 139/139 tests in 15 files, with zero skipped tests, in 569.82 seconds. Source and runtime-artifact fingerprints matched across that run. See ignored .local/final26/query-comparison.json and api-integration.log.

## All reviewed groups

The line numbers below identify the pre-change review snapshot; method names identify the current locations.

| #   | Source                                                        | Method          | Reads | Result                                                  |
| --- | ------------------------------------------------------------- | --------------- | ----- | ------------------------------------------------------- |
| 1   | `apps/api/src/billing/billing.service.ts:20`                  | `overview`      | 4     | Explicit sequential awaits; same query inputs and scope |
| 2   | `apps/api/src/engagement/engagement.service.ts:70`            | `roomAccess`    | 2     | Explicit sequential awaits; same query inputs and scope |
| 3   | `apps/api/src/events/events.service.ts:156`                   | `list`          | 2     | Explicit sequential awaits; same query inputs and scope |
| 4   | `apps/api/src/organizations/account-support.controller.ts:98` | `support`       | 2     | Explicit sequential awaits; same query inputs and scope |
| 5   | `apps/api/src/organizations/dashboard.service.ts:41`          | `options`       | 2     | Explicit sequential awaits; same query inputs and scope |
| 6   | `apps/api/src/organizations/dashboard.service.ts:89`          | `overview`      | 6     | Explicit sequential awaits; same query inputs and scope |
| 7   | `apps/api/src/organizations/dashboard.service.ts:124`         | `activity`      | 2     | Explicit sequential awaits; same query inputs and scope |
| 8   | `apps/api/src/organizations/dashboard.service.ts:158`         | `search`        | 2     | Explicit sequential awaits; same query inputs and scope |
| 9   | `apps/api/src/organizations/dashboard.service.ts:190`         | `notices`       | 3     | Explicit sequential awaits; same query inputs and scope |
| 10  | `apps/api/src/organizations/notifications.service.ts:47`      | `list`          | 2     | Explicit sequential awaits; same query inputs and scope |
| 11  | `apps/api/src/organizations/organization.service.ts:136`      | `list`          | 2     | Explicit sequential awaits; same query inputs and scope |
| 12  | `apps/api/src/organizations/organization.service.ts:404`      | `inbox`         | 2     | Explicit sequential awaits; same query inputs and scope |
| 13  | `apps/api/src/organizations/organization.service.ts:577`      | `platformList`  | 2     | Explicit sequential awaits; same query inputs and scope |
| 14  | `apps/api/src/organizations/platform.service.ts:69`           | `stats`         | 9     | Explicit sequential awaits; same query inputs and scope |
| 15  | `apps/api/src/organizations/platform.service.ts:109`          | `list`          | 2     | Explicit sequential awaits; same query inputs and scope |
| 16  | `apps/api/src/organizations/platform.service.ts:117`          | `list`          | 2     | Explicit sequential awaits; same query inputs and scope |
| 17  | `apps/api/src/organizations/platform.service.ts:140`          | `list`          | 2     | Explicit sequential awaits; same query inputs and scope |
| 18  | `apps/api/src/organizations/platform.service.ts:163`          | `list`          | 2     | Explicit sequential awaits; same query inputs and scope |
| 19  | `apps/api/src/organizations/platform.service.ts:177`          | `list`          | 2     | Explicit sequential awaits; same query inputs and scope |
| 20  | `apps/api/src/organizations/platform.service.ts:184`          | `list`          | 2     | Explicit sequential awaits; same query inputs and scope |
| 21  | `apps/api/src/registrations/registrations.service.ts:368`     | `mine`          | 2     | Explicit sequential awaits; same query inputs and scope |
| 22  | `apps/api/src/registrations/registrations.service.ts:485`     | `organizerList` | 2     | Explicit sequential awaits; same query inputs and scope |
| 23  | `apps/api/src/ticketing/ticketing.service.ts:289`             | `dashboard`     | 3     | Explicit sequential awaits; same query inputs and scope |

## Remaining driver warning

The complete passing run still emitted a pg deprecation warning. A separate database reproduction confirmed that one awaited findMany with three included relations inside an interactive transaction triggers it, with no application Promise.all. The same query outside the transaction and a scalar transaction query produced no warnings; returned results were identical. The owned reproduction database was removed afterward.

The reproduction used Prisma/adapter-pg 7.10.1 and pg 8.23.1. It matches [Prisma issue #30925](https://github.com/prisma/orm/issues/30925). The warning remains visible; dependencies and vendor code were not patched to hide it. Track a supported upstream fix and verify compatibility before any future pg major upgrade. Current successful execution does not verify future pg versions.

## Budgets and limits

The existing local database settings at audit start were connectionTimeoutMillis=10000, query_timeout=15000, transaction maxWait=5000 and timeout=10000, with pool max=10. This follow-up did not increase or reduce those budgets. The Prisma service received formatting only.

Query count is unchanged. Production-volume load tests, index selectivity on real traffic, queueing under sustained load and hosted database latency remain unverified; the integration-suite duration is not a production throughput benchmark.

The final integration/QA report records browser acceptance and the independent before/after main-database preservation check.

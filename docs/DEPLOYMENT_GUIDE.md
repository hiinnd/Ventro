# Production deployment guide (preparation only)

VENTRO has **not** been deployed by this phase. This guide is a controlled deployment plan, not evidence of a live service.

Latest gate review: [PHASE12_PRODUCTION_GATES.md](PHASE12_PRODUCTION_GATES.md), 2026-12-04. The placeholder [production environment inventory](production.env.example) is intentionally unusable until configured through a secret manager. Local QA does not authorize deployment.

## Target topology

| Component    | Deployment requirement                                                                                                                                                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Next.js web  | Managed Node/Next hosting with a custom HTTPS domain, server runtime support, and same-origin proxy configuration.                                                                                                                                                                                     |
| NestJS API   | Container or managed Node service with at least two replicas when WebSocket scaling is required. Terminate TLS at the ingress and retain sticky-session or Socket.IO-compatible scaling strategy.                                                                                                      |
| PostgreSQL   | Managed PostgreSQL with private networking, point-in-time recovery, encrypted backups, least-privilege application role, and alerting.                                                                                                                                                                 |
| Redis        | Managed Redis with TLS/authentication, persistence suitable for queue/rate-limit needs, eviction policy review, and private networking.                                                                                                                                                                |
| Uploads/PDFs | Current bounded event covers and organization logos are PostgreSQL bytes; certificate PDFs are also stored in PostgreSQL. Include them in database capacity, backup and restore acceptance. Object storage is a future architecture decision, not an existing integration or mandatory new dependency. |
| Email        | Verified production SMTP/transactional provider with DKIM, SPF, DMARC, bounce handling, and a separate staging sender. Mailpit is development-only.                                                                                                                                                    |

## Required production environment

- Generate and store a unique `AUTH_SECRET` in the host secret manager; never copy local values.
- Set `NODE_ENV=production`, `SITE_URL=https://<approved-domain>`, `AUTH_APP_URL` to the same HTTPS origin, and exact comma-separated `WEB_ORIGINS`.
- Set managed `DATABASE_URL` and `REDIS_URL` using TLS where offered. Do not expose either service publicly.
- Use separate migration-owner and runtime database credentials. In production the API refuses a superuser, role/database creator, RLS-bypass role, owner/member of an owning role, or login with public-schema CREATE. Give the runtime only required application DML/schema usage; review grants for new tables after migrations. See [PHASE10_SECURITY.md](PHASE10_SECURITY.md). Do not use the local bootstrap credential to start production.
- Set production SMTP credentials, `SMTP_FROM`, legal `CONTACT_EMAIL`, and `LEGAL_OPERATOR_NAME` only after approval.
- Set `SWAGGER_ENABLED=false` unless access to production API documentation is explicitly controlled.
- Leave `AI_PROVIDER=disabled` unless a provider agreement, key, data-processing review, limit, and operator approval are complete.
- Keep all seed variables empty and do not run development seed scripts in production.
- Do not set a payment-provider credential until Phase 13 is complete and a verified provider is selected.
- Set server-only `API_INTERNAL_URL` to the reachable API HTTP(S) origin **before building the web artifact**; the Socket.IO rewrite is compiled into that artifact. Never put credentials in this URL.
- Use identical database, auth keys, `AUTH_RATE_NAMESPACE` and Redis settings on replicas of the same deployment; isolate these settings across environments.

## Same-origin live engagement

The browser connects to `/socket.io` on the website origin. The Next rewrite forwards it to `/socket.io/` on the API, preserving host-only session cookies without a cross-domain cookie change. The slashless browser URL avoids Next's trailing-slash redirect on WebSocket upgrades. Allow upgrades and long polling through ingress, or reproduce that exact path mapping directly to the API; do not redirect this transport endpoint.

Redis carries ID-only invalidations between API replicas; each replica revalidates its local viewers before reading and emitting state. Polling connections require affinity to their owning API process. Local two-process tests do not verify the production ingress, managed Redis recovery, connection limits or capacity. Before release, test two browser clients on distinct API replicas, HTTP votes/moderation, offline reconnect, logout/role revocation and private-room denial through the actual HTTPS domain. See [PHASE6_LIVE_ENGAGEMENT.md](PHASE6_LIVE_ENGAGEMENT.md) for protocol and verification limits.

## Release sequence

1. Build immutable web/API artifacts from a protected commit; run the latest Phase 12 quality, integration, security and complete production-artifact browser checks in CI.
2. Provision managed PostgreSQL, Redis, object storage, secret manager, SMTP, TLS domain, logs, and monitoring.
3. Take and verify a pre-migration database backup.
4. Run `pnpm db:deploy` exactly once as a release job, using the separate migration-owner database URL. Supply the restricted runtime URL to API/workers afterward; never retain the migration credential in running services.
5. Deploy API, then web. Check `GET /api/health/live` and `GET /api/health` through the intended ingress.
6. Run a smoke test with a dedicated staging/pilot account: registration, organizer access, event publication, ticket, check-in, live room, certificate verification, and private Passport rejection.
7. Enable indexing only when domain, privacy/terms, contact/legal operator, and monitoring are approved.

## Rollback

- Roll back web/API artifacts first; do not restore a database merely to roll back code.
- Prisma migrations must be forward-compatible. Prepare a reviewed compensating migration for every destructive schema change.
- Restore PostgreSQL only after incident lead approval and a rehearsed point-in-time procedure. Preserve audit/security evidence before any restore.
- Optional AI can be disabled with `AI_PROVIDER=disabled`. There is no general per-queue pause environment flag: do not invent one for email/certificate workers. Rehearse a controlled worker/API containment procedure that preserves pending database work, checks idempotency before resuming, and accounts for the current workers sharing the API process.

## Payment-provider requirement for Jordan

No provider is selected. Before payments are enabled, the business must validate current Jordan legal/entity eligibility, settlement currency, chargeback/refund support, PCI responsibilities, webhook verification, sanctions/KYC obligations, tax/invoicing, and production support directly with the chosen provider and legal counsel. Development billing simulation must remain visibly non-production and never create a record that resembles a captured payment.

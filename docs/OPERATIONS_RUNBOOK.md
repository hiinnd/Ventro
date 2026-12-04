# Operations runbook

## Ownership and observability

Assign named on-call ownership before any pilot. Retain structured API logs with request IDs; restrict log access because they are operationally sensitive. Add an error-monitoring service and alert routing before public access—neither is configured by this repository alone.

## Health checks

| Check                  | Expected response                              | Action on failure                                                               |
| ---------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------- |
| `GET /api/health/live` | 200; process alive                             | Inspect API deployment/ingress logs and roll back bad artifact if needed.       |
| `GET /api/health`      | 200; PostgreSQL and Redis ready                | Identify dependency failure; do not route write traffic while readiness is 503. |
| Web homepage           | 200 and correct locale redirect                | Inspect web logs, API proxy configuration, CDN/domain state.                    |
| Queue/SMTP             | jobs complete and messages visible in provider | Pause new deliveries, inspect retries/dead-letter state, do not resend blindly. |

## Incident response

1. Declare severity, incident lead, timestamp, and affected tenant/event.
2. Preserve request IDs, deployment revision, queue job IDs, and audit records.
3. Contain: disable unsafe feature flag or rollback the artifact. Do not delete records or logs.
4. Verify tenant boundaries, session security, and whether personal data was exposed.
5. Communicate only approved facts; notify affected users/regulators according to the approved privacy plan.
6. Document root cause, remediation, owner, and a regression test before closure.

## Backup and recovery

- Use managed PostgreSQL automated backups and point-in-time recovery; define retention with the data owner.
- Back up object-storage metadata and ensure object versioning/lifecycle rules align with certificates/uploads.
- Redis is not the system of record; PostgreSQL is. However, recover queue/rate-limit behavior deliberately after Redis loss.
- Rehearse a restore into an isolated environment before pilot. Validate sessions, migrations, audit data, tickets, attendance, certificates, and Passport privacy after restore.

### Local rehearsal recorded on 2026-12-04

`scripts/verify-backup-restore.mjs` passed against two newly created disposable databases using PostgreSQL17.12 clients and the existing17.11 local server. All39 table row counts/content hashes,13 migration names/checksums,125 indexes and123 constraints matched after restore. The verifier accepts only two exact equivalent locale-array cast forms emitted by these client/server versions; other constraint definitions must match. The real certificate worker generated the eligible synthetic fixture PDF before backup. Restored sessions, owner access, foreign-tenant denial, duplicate-scan rejection, guest ticket access, certificate download/byte identity/foreign-user denial/public verification, private Passport denial and authenticated payload decryption passed. A wrong encryption key was rejected.

Measured local dump time:923ms; restore:1579ms; complete rehearsal:35.547s. These synthetic-fixture timings are **not** a production RPO/RTO promise. Only the two owned databases were dropped; no existing project data was restored over or reset. The archive contains synthetic data and is ignored under `.local/phase12/restore/`.

To repeat locally after building the API and starting local PostgreSQL/Redis/Mailpit, set `PG_TOOLS_DIR` to an approved PostgreSQL17 client directory and run `node scripts/verify-backup-restore.mjs`. The verifier refuses production/non-loopback database URLs. Protect matching `AUTH_SECRET` versions alongside real backups: durable outbox and guest-access ciphertext require the correct key. Production key rotation/re-encryption, encrypted backup/PITR, managed-service permissions, scheduled restore and whole-infrastructure recovery remain BLOCKED until separately rehearsed. See [PHASE12_PRODUCTION_GATES.md](PHASE12_PRODUCTION_GATES.md).

The separate existing-development-database comparison did **not** match: three authentication/email table rows disappeared during concurrent development, with36 other table hashes and13 migrations unchanged. Existing startup/periodic retention is consistent with this, not definitive attribution. Do not confuse the successful two-fixture restore drill with proof that a live development database stayed frozen. Obtain retention approval and rehearse in a quiescent environment; do not restore old sessions/tokens to hide a comparison failure.

## Routine release checks

- Verify secret rotation status, certificate expiry, domain DNS/TLS, database capacity, Redis memory, SMTP reputation/bounces, backup success, error budget, and queue retries.
- Run migrations as a controlled job, not from every API replica.
- Review failed certificate/email jobs idempotently; never manually duplicate tickets, attendance, or certificates to “fix” a display issue.

## Pilot stop conditions

Stop registrations/check-in and switch to a documented manual fallback if tenant data crosses boundaries, QR validation accepts an invalid/revoked ticket, live-room authorization fails, certificate verification is incorrect, or availability/security monitoring is unavailable.

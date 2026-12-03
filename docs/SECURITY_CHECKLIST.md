# Security checklist

## Must be complete before pilot

- [ ] Production secrets are in a managed secret store, rotated from development values, and absent from logs/build artifacts.
- [ ] HTTPS, HSTS/ingress security headers, exact CORS origins, secure cookies, DNS ownership, and domain redirect policy are verified.
- [ ] Managed PostgreSQL/Redis/object storage are private, encrypted, least-privilege, and monitored.
- [ ] Production API/workers use a separate non-owner database login that passes the Phase 10 startup privilege check; migration ownership is confined to the release job and future-table grants are reviewed.
- [ ] `pnpm db:deploy` is reviewed and a backup/rollback plan exists.
- [ ] Error monitoring, structured-log access control, health alerts, and incident contacts are tested.
- [ ] File-upload policy includes size/type validation, object-access authorization, malware-scanning decision, and retention.
- [ ] Rate limits and abuse response are tuned from pilot traffic without weakening auth protections.
- [ ] Resolve F41/S02: trusted ingress client attribution and edge protection are verified without trusting spoofable browser forwarding headers; BFF peers currently share network buckets.
- [ ] Ingress/access logs, monitoring and support tooling redact guest/confirmation bearer query values; no-referrer does not clear browser history or upstream logs.
- [ ] Socket.IO ingress origin/cookie behavior and multi-replica adapter strategy are tested.
- [ ] Public certificate/Passport fields are reviewed with privacy owner; revoked certificates are tested again.
- [ ] Independent security review covers authentication, authorization, tenant isolation, CSRF/origin handling, API permissions, uploads, and WebSocket paths.

## Verified in local QA

- [x] Strict validation, safe errors, HTTP-only session design, Argon2id credentials, backend authorization, tenant tests, transactional uniqueness, and authenticated live-room checks are covered by code/tests.
- [x] No payment flow is enabled or presented as a real payment.
- [x] Phase 10 guest revocation/expiry/archive denial, stable-user rate budgets, retained recipient invitation protection and pre-authentication live handshake limits pass local regression tests.
- [x] Production privilege hook tested against actual PostgreSQL: privileged roles rejected, restricted runtime operations succeed, DDL/history reads denied in the fixture. Actual managed-service grants remain a production gate.
- [x] EN/AR production-artifact browsers verify literal stored markup, absent outgoing capability Referer, guest PDF headers and immediate revoked-ticket rejection.
- [x] Final complete/production dependency audits report zero known advisories; 136 API integration cases and nineteen selected browser regressions pass. Unknown/native/OS vulnerabilities and independent penetration testing are outside these checks.
- [x] Read-only main-database snapshots match all 39 table counts/content hashes and thirteen migration histories; no Phase 10 schema/migration change or data reset.

Local verification does not satisfy production configuration, penetration testing, compliance, or operations requirements.

Phase 10 findings, fixes, exact verification boundaries and remaining risks are maintained in [PHASE10_SECURITY.md](PHASE10_SECURITY.md), dated 2026-12-03. Do not infer production acceptance from a local checklist item.

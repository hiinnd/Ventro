# Phase 7 — Certificates and Event Passport

Date: 2026-11-29 (Asia/Amman). Baseline: `5250ec1` (Phase 6). This phase completes the existing certificate/Passport services and authorized controls, without replacing the application or redesigning its pages. Scoped local acceptance is complete, using actual services, browser workflows and rendered PDFs. Local acceptance does not authorize production launch.

## Preservation and authorized changes

The user explicitly approved the necessary issuance, revocation and download tools in the existing design. Organizer controls use the current `dash-panel`, `Input`, `Button`, `Modal`, event API and permission model. Existing Passport panels, layouts, brand assets, colors, themes, profile/privacy controls and navigation remain. All new labels support English and Arabic; existing public proof copy is localized.

The original PDF's A4 page, margins, hierarchy, colors and English Helvetica layout remain. Arabic text was unreadable with the default font, so the generator embeds IBM Plex Sans Arabic (the same family already used by the website), with its SIL Open Font License. One small server dependency, `bidi-js@1.0.3` (MIT), handles mixed-direction runs. No website font was changed. Arabic shaping bypasses PDFKit's per-word layout cache; server-owned identifiers/dates use LTR isolation so numeric UUIDs cannot appear in a different order. Text wrapping preserves graphemes and continues onto another page when necessary. Rendering uses the existing PDFKit service and locally bundled assets, with no remote font dependency.

No schema or migration was added or changed. Existing certificate IDs, relationships, migration history and project records remain. Tests create only guarded local databases, use namespaced queues, and remove only their own fixtures. No main-database seed, record cleanup or production deployment was performed.

## Feature classification

| Feature                                                  | Status                                     | Supporting evidence and limits                                                                                                                                                                                                       |
| -------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Eligibility and verified event/session attendance        | VERIFIED                                   | `apps/api/src/certificates/eligibility.ts`, `certificates.service.ts`; real staff scans and required sessions, negative source-state cases and worker checks passed in the nine certificate API scenarios.                           |
| Unique IDs, duplicate prevention and concurrent issuance | VERIFIED                                   | Existing certificate/verification UUIDs, unique registration/template constraint and tenant lock; two real API processes issue concurrently without duplicate records.                                                               |
| Bulk issuance and retry                                  | VERIFIED                                   | Thirty registrations exercise set-based issuance and pagination beyond 25, scoped/foreign cursors and FAILED retry preserving identity. Revoked intents stay revoked. Production capacity is unverified.                             |
| PDF generation and Arabic/English output                 | VERIFIED                                   | Four final worker PDFs (five pages), embedded-font and bounds assertions, and visual inspection passed. An additional numeric-UUID/date/decimal/mixed-parentheses regression passed against the production renderer.                 |
| Public verification, private download and revocation     | VERIFIED                                   | API and EN/AR browser lifecycle passed; account ownership is required for PDF access, including against organizer/foreign-user requests. Revocation invalidates download, proof and Passport.                                        |
| Certificate notification email                           | VERIFIED                                   | Actual Redis/BullMQ generation and local Mailpit capture for account and guest awards; notification intent commits only with stored GENERATED PDF. External provider/inbox delivery remains deferred.                                |
| Participant history and organizer tools                  | VERIFIED                                   | Final EN/light desktop and AR/dark mobile browser scenarios pass through existing pages, real issuance, PDF download, history, refresh, public verification, sharing and revocation. Main-content WCAG 2 A/AA automated checks pass. |
| Passport evidence and learning hours                     | VERIFIED                                   | Staff-recorded event/session proof and valid certificates only; counts/credit remain accurate across pages. Existing sum of certificate credits is preserved; repeat issuance cannot duplicate a template award.                     |
| Default privacy, independent opt-ins and public sharing  | VERIFIED                                   | API and browser checks cover the master opt-in, five writable flags, current owner status, private/unpublished event exclusion, independent categories and denial before streamed success.                                           |
| Production deployment, capacity and external email       | BLOCKED on environment/operator acceptance | Local results do not establish managed ingress, provider/inbox handling, production load, failover or restore behavior.                                                                                                              |

## Server eligibility and integrity

- New issuance requires a currently published, completed event, an active organization, a CONFIRMED registration and a nonrevoked ticket. Account registrations require a currently active, verified account. Guest registrations retain the existing relationship and can receive an award after authorized attendance; no second authentication system is introduced.
- A staff-recorded event check-in or same-event session attendance is always required. `requiresEventCheckIn=true` additionally requires event-level check-in. Setting it false permits session-only evidence; it never turns enrollment alone into verified attendance. Every configured required session must belong to that event and have an attendance record for the same ticket. Malformed historical rule JSON fails closed.
- Template creation rejects blank names, invalid hours, duplicate/foreign session IDs and unauthorized actors. Learning hours remain the existing organizer-assigned value (0–1000), not an inferred attendance-duration or external-accreditation claim.
- Issuance derives recipient, event, organization, credit and identifiers from persisted relations. Frontend-supplied achievements, identities, status or credit cannot be stored through Passport settings or issuance. Only the five privacy booleans are writable in the Passport service/DTO.
- A single set-based issuance statement creates missing intents or retries eligible FAILED rows; existing GENERATED/PENDING/REVOKED rows are retained. IDs are preserved on retry, and revoked rows are never resurrected. No synchronous attendee loop performs per-person eligibility queries.
- Workers retain the existing bounded retries, durable reconciliation and claim fencing. Final writes recheck current eligibility and condition on PENDING, nonrevocation and the claim token. PDF storage, GENERATED state and email intent commit together. A later revocation cannot be overwritten by a stale renderer.
- Generated-certificate validity also requires current source eligibility and coherent event/template/registration/organization relationships, plus issued time and stored PDF. Disabling future template issuance does not revoke an existing award; explicit certificate revocation does. Historical awards may remain valid after unpublishing an event, while cancellation, ticket/registration invalidation or organization archival makes them invalid. Private/unpublished events are omitted from public Passport listings regardless of a participant's flags.

## Access and privacy

Owner/Event Manager roles use the existing event permissions for management. Check-in Staff can attest attendance through the existing protected scan endpoint, but cannot issue/revoke certificates. Current verified-session and tenant checks apply to every protected operation. Platform Admin has no implicit tenant access.

Participant history and download use the authenticated account's registration relationship. An organizer can view permitted issuance metadata but does not gain the participant's private PDF download permission. Download and source validation occur in one database read; a matching ID in a frontend request grants no ownership.

Public certificate verification deliberately exposes a minimal authenticity record to a holder of the unguessable verification UUID, not the PDF or recipient email. Passport visibility does not grant private PDF access. Unissued PENDING/FAILED records are not publicly verified; a revoked unissued intent returns an invalid result without participant/event/issuer details. This is database-backed authenticity, not a cryptographic PDF signature.

Passport is private by default. `profileVisible` gates the entire public route; the other four flags independently control certificates, completed events, attendance and hours. Public profiles require an active verified owner. A staff-recorded session can verify participation even when no event-level check-in was required. Registration alone, future events and inactive/revoked/cancelled sources cannot create an achievement. Completion dates use event end time; attendance retains its actual record time. Learning hours retain the existing sum of valid certificate credits. Separate templates may represent separate learning awards; repeated issuance of the same template does not add a second certificate or repeat its credit.

History and Passport detail lists are cursor-paged (default 25, maximum 100) with stable time/UUID ordering. Cursors are scoped to the authorized account/event. Counts and hours are database aggregates independent of the selected page. Public reads skip categories that the owner has not opted to share. Certificate/Passport responses use no-store semantics; the Next proxy checks private/missing public proofs before streaming a successful page.

The certificate relay now allowlists exact resources, methods and query fields, bounds incoming JSON by UTF-8 bytes, checks origin/CSRF, forwards only the existing cookie, validates successful JSON contracts, bounds upstream time and rejects redirects. PDF streaming is allowed only on the authorized download route with an expected PDF content type and a safe filename. Public proof lookups have a separate application rate budget; the pre-existing F41/S02 shared-network session-limit issue remains open.

## Existing UI integration

- The organizer certificate section keeps Passport and adds event/session-aware rules, eligible issuance/retry, paged status and reason-confirmed revocation with the existing modal. No mock data or successful-generation statistic is fabricated; queued and generated are distinct states.
- The participant certificate page retains Passport and adds real status history and protected PDF links. Refresh/pending polling updates the history; successful changes refresh the Passport summary without discarding unsaved privacy choices. Loading another Passport certificate page also preserves those choices. Abort controllers, timers and event listeners clean up.
- Public verification and Passport keep their existing page structure and localize all new copy. The public Passport renders only authorized categories and provides continuation links; it never displays a private PDF link.

## Verification log

Evidence files are under ignored `.local/phase7/`; these are local execution records, not production telemetry. `.exit` files capture native exit codes, including when PowerShell labels native stderr as `NativeCommandError`.

| Check                                                       | Result                                                                                                                                                                                                                              | Evidence                                                                                     |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Final application `pnpm check`                              | PASS, exit 0: brand integrity, Prettier, ESLint, workspace type checking, **37 API + 38 web unit tests**, API and Next production builds, after the final pagination/privacy merge                                                  | `check-delivery.log`, `.exit`; earlier successful `check-post-qa.log`, `.exit`               |
| Complete API integration suite                              | PASS, exit 0: **97/97**, ten files, actual PostgreSQL/Redis/Mailpit                                                                                                                                                                 | `integration-final.log`, `.exit`                                                             |
| Certificate API after the final PDF correction              | PASS, exit 0: **9/9**, two actual API worker processes, including guest notices, concurrent issuance, eligibility, ownership, revocation, thirty-row paging and FAILED retry                                                        | `certificates-final-renderer.log`, `.exit`                                                   |
| Certificate browser lifecycle after PDF corrections         | PASS, exit 0: **2/2**, English/light desktop and Arabic/dark mobile, real APIs and downloads; automated WCAG 2 A/AA scan of organizer/participant main content found zero violations; no horizontal overflow                        | `browser-certificates-final-source.log`, `.exit`; `ui-{en,ar}-{organizer,participant}.png`   |
| Browser follow-up after pagination/privacy correction       | Both accepted across runs: English passed in the exit-1 two-case run; Arabic failed at registration HTTP 500, then its complete isolated workflow passed, exit 0. Both locale/theme main-content scans and overflow assertions pass | `browser-certificates-delivery.log`, `.exit`; `browser-certificate-ar-delivery.log`, `.exit` |
| Existing authentication and organizations                   | PASS, exit 0: **13/13** browser scenarios                                                                                                                                                                                           | `browser-auth-organizations.log`, `.exit`                                                    |
| Existing integration boundaries, ticket camera and realtime | **8 passed** in an exit-1 grouped run: its event-workflow fixture hit the existing two-second PostgreSQL query deadline before UI execution, with three dependants unrun                                                            | `browser-events-realtime.log`, `.exit`                                                       |
| Existing event workflows, isolated reruns                   | All four accepted across runs: three passed in an exit-1 run where English login received an API 500; the English full workflow then passed alone, exit 0                                                                           | `browser-event-workflows-final.log`, `.exit`; `browser-event-workflow-en-final.log`, `.exit` |
| Final actual worker PDF output                              | PASS, exit 0: four PDFs/five pages, all extracted word bounds within page margins, identifiers present, Arabic font embedded; all five rendered pages inspected visually                                                            | `pdf-render-final.log`, `.exit`; `pdf-qa/final-renders/results.json`                         |
| Numeric technical-token PDF regression                      | PASS, exit 0: fixed numeric UUID, ISO date, decimal credit and mixed Arabic/Latin parentheses preserve exact values; rendered page inspected visually                                                                               | `numeric-qa-final.log`, `.exit`; `pdf-qa/numeric-regression-result.json`                     |
| Existing project database, read only                        | Twelve existing migrations, zero certificates and zero historical Arabic certificates requiring review in this local database; no schema/data writes                                                                                | `main-readonly-result.json`                                                                  |

The complete 97-test API run preceded the final Arabic mirrored-parenthesis binding correction and a dashboard description copy correction; the subsequent nine certificate API scenarios, root check, actual PDF QA and two browser lifecycles validated those corrections. Final review then extended the existing unsaved-privacy merge to Passport pagination as well as refresh; `check-delivery` and both browser workflows pass on that final source across the runs described above. Existing event regressions used the already-built application before that pagination-only correction. No authorization, timeout or rate setting was changed. Existing `pg` overlapping-query and Node deprecation warnings remain warnings, not failed tests. Automated main-content accessibility scans do not establish whole-site/manual accessibility compliance; new certificate controls were exercised in two locale/theme/device combinations, not every physical device or combination. Thirty-row cursors/counts/credits were tested at API level; browser lifecycle cases use one certificate and do not constitute a multi-page UI capacity test.

Earlier failures are retained rather than counted as passes:

- Two original certificate/email integration scenarios passed (`existing-certificate-tests.log`, exit 0). The initial new run passed 7/8 because its fixture attempted public enrollment into a private event; correcting the fixture to enroll before restricting visibility produced 8/8. No private-event authorization was weakened.
- Initial compilation exposed PDFKit stream and OpenType feature-array typing problems, and format checking caught nested SQL formatting. These were fixed before the final successful root check.
- PDF visual QA exposed Arabic per-word ordering, numeric UUID/date direction and mixed parentheses issues. Explicit shaping, isolated server-owned technical values and the installed bidi library's actual mirroring API fixed these defects. A negative numeric regression artifact records the parentheses failure before the final fix.
- Early browser fixtures used a default-private event and an overlong email local part. The fixtures were corrected without changing application validation. A public-page Arabic text selector was scoped to main content to exclude an existing global demonstration label; the actual public proof value remains asserted.
- The old event-workflow isolated rerun passed two cases and failed both full workflows at an unscoped Verify locator: the preserved Passport and new history each legitimately contain the same certificate verification link. The test now scopes to the existing Verified certificates panel and asserts the exact persisted verification UUID before navigation. No UI was removed to satisfy the locator. Subsequent results are recorded above.
- After the selector correction, the four-case run passed the Arabic full workflow and both form-builder scenarios; the English workflow stopped before certificates because login received an API 500. The API recorded a `PrismaClientKnownRequestError` and an email-outbox availability warning; this is not enough evidence to identify an exact database root cause. That failure and its trace are retained under `browser-event-login-failure/`. A fresh English-only run passed the complete workflow, exit 0. Application authentication behavior was not changed to obtain that pass.
- After the one-line pagination/privacy correction, the final two-case certificate follow-up passed English; Arabic received HTTP 500 on account registration before certificate generation. The API recorded a generic `Error` and a preceding `Certificate dispatch temporarily unavailable` warning, which do not identify the exact root cause. The failed run and trace remain under `browser-certificate-registration-failure/`. The Arabic-only follow-up then passed the complete lifecycle in 30.9 seconds (39.5 seconds overall), exit 0. No registration rule or worker timeout was changed.
- **All 27 scoped browser scenarios were accepted across runs** (two new certificate, thirteen auth/organization, eight boundary/camera/realtime and four event workflows). This is not a claim that one combined 27-case execution passed. The grouped fixture query timeout and later login 500 remain recorded failures. Production query/transaction/rate limits were not relaxed and rate counters were not cleared. F41/S02 and dependency availability remain production gates.

Commands used (with the existing local environment and isolated test infrastructure):

```powershell
pnpm check
pnpm --filter @ventro/api test:integration
pnpm --filter @ventro/api exec vitest run --config vitest.integration.config.mts test/certificates.integration.ts
node scripts/verify-integrations.mjs --realtime certificates-passport.spec.ts
node scripts/verify-integrations.mjs --realtime auth.spec.ts auth-rbac.spec.ts organizations.spec.ts
node scripts/verify-integrations.mjs --realtime integration-boundaries.spec.ts ticket-checkin.spec.ts realtime-engagement.spec.ts event-workflows.spec.ts
node scripts/verify-integrations.mjs event-workflows.spec.ts
node scripts/verify-integrations.mjs event-workflows.spec.ts --grep 'organizer, guest and account workflow preserves real persistence and eligibility: en'
```

Actual native invocation used `pnpm.cmd` from the existing `.tools` installation on Windows. Separate root checks, API integration runs and browser harnesses ran sequentially to avoid adding deliberate contention; the root scripts retain their existing workspace scheduling. Only the owned fixture databases/processes are cleaned up by the harness; the existing project database is not reset.

## Exact changed files

Thirty-two files relative to the Phase 6 baseline:

```text
apps/api/package.json
apps/api/src/assets/fonts/IBMPlexSansArabic-Regular.ttf
apps/api/src/assets/fonts/OFL.txt
apps/api/src/assets/fonts/README.md
apps/api/src/auth/auth.guards.ts
apps/api/src/auth/email.service.ts
apps/api/src/certificates/bidi-js.d.ts
apps/api/src/certificates/certificate.pdf.ts
apps/api/src/certificates/certificates.controller.ts
apps/api/src/certificates/certificates.dto.ts
apps/api/src/certificates/certificates.service.ts
apps/api/src/certificates/eligibility.ts
apps/api/test/certificates.integration.ts
apps/web/src/app/[locale]/certificates/page.tsx
apps/web/src/app/[locale]/certificates/verify/[verificationId]/page.tsx
apps/web/src/app/[locale]/passports/[slug]/page.tsx
apps/web/src/app/api/certificates/[[...path]]/route.ts
apps/web/src/components/certificates/history.tsx
apps/web/src/components/certificates/organizer-certificates.tsx
apps/web/src/components/certificates/passport.tsx
apps/web/src/components/dashboard/shell.tsx
apps/web/src/lib/certificates/proxy.ts
apps/web/src/lib/certificates/public.ts
apps/web/src/proxy.ts
apps/web/test/certificates-boundary.test.ts
apps/web/test/ui/certificates-passport.spec.ts
apps/web/test/ui/event-workflows.spec.ts
docs/FINAL_AUDIT.md
docs/PHASE7_CERTIFICATES_PASSPORT.md
packages/types/src/certificates.ts
packages/types/src/index.ts
pnpm-lock.yaml
```

## Remaining production gates

1. Accept the actual HTTPS cookie/ingress/rate topology, including retained F41/S02; test production-sized certificate batches, PDF CPU/memory, query latency and queue contention. Thirty-row pagination/idempotency and two local API processes are functional evidence, not a capacity benchmark.
2. Verify managed Redis persistence/recovery, operational alerts, secrets/key rotation and backup/restore. External SMTP/staging/inbox acceptance remains deferred by the user; Mailpit proves capture only.
3. Previously stored PDFs are preserved rather than silently rewritten. Existing historical Arabic artifacts require operator review; the corrected renderer applies to newly generated/retried awards. The ticket PDF's separate Arabic limitation is not closed by a certificate-only fix. Full Unicode coverage beyond the supported Latin/Arabic font and physical-device acceptance are not claimed.
4. Guest certificate notices retain public verification; private account history/download requires the existing account ownership relationship. No new guest certificate-capability flow, private-event enrollment policy, accreditation system, PDF signing service or unrelated product phase was fabricated.
5. Keep the wider audit's unfinished billing/notification/product work and operator/privacy-policy acceptance explicit. This phase does not authorize a production launch.

# Phase 7 — Certificates and Event Passport

Date: 2026-11-29 (Asia/Amman). Baseline: `5250ec1` (Phase 6). This phase completes the existing certificate/Passport services and authorized controls, without replacing the application or redesigning its pages. Final acceptance is pending the checks listed below; source files alone are not verification.

## Preservation and authorized changes

The user explicitly approved the necessary issuance, revocation and download tools in the existing design. Organizer controls use the current `dash-panel`, `Input`, `Button`, `Modal`, event API and permission model. Existing Passport panels, layouts, brand assets, colors, themes, profile/privacy controls and navigation remain. All new labels support English and Arabic; existing public proof copy is localized.

The original PDF's A4 page, margins, hierarchy, colors and English Helvetica layout remain. Arabic text was unreadable with the default font, so the generator embeds IBM Plex Sans Arabic (the same family already used by the website), with its SIL Open Font License. One small server dependency, `bidi-js@1.0.3` (MIT), handles mixed-direction runs. No website font was changed. Arabic shaping bypasses PDFKit's per-word layout cache; server-owned identifiers/dates use LTR isolation so numeric UUIDs cannot appear in a different order. Text wrapping preserves graphemes and continues onto another page when necessary. Rendering uses the existing PDFKit service and locally bundled assets, with no remote font dependency.

No schema or migration was added or changed. Existing certificate IDs, relationships, migration history and project records remain. Tests create only guarded local databases, use namespaced queues, and remove only their own fixtures. No main-database seed, record cleanup or production deployment was performed.

## Feature classification

| Feature                                                  | Status                                                        | Supporting evidence and limits                                                                                                                                                                          |
| -------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Eligibility and verified event/session attendance        | VERIFIED in initial API scenarios; final regression pending   | `apps/api/src/certificates/eligibility.ts`, `certificates.service.ts`; registration alone is insufficient, all required sessions must match the event, active sources are rechecked by workers.         |
| Unique IDs, duplicate prevention and concurrent issuance | VERIFIED in initial API scenarios; final regression pending   | Existing certificate/verification UUIDs, unique registration/template constraint and tenant lock; two real API processes issue concurrently without duplicate records.                                  |
| Bulk issuance and retry                                  | IMPLEMENTED BUT NOT VERIFIED on final source                  | Set-based SQL replaces the attendee N+1 loop; durable PENDING intents use the existing reconciler. Added FAILED-retry assertions and scoped cursor checks await the final run.                          |
| PDF generation and Arabic/English output                 | IMPLEMENTED BUT NOT VERIFIED on final source                  | Actual worker PDFs were generated in EN/AR. Visual QA exposed word-order and numeric-token issues; the corrected final renderer requires fresh artifacts and inspection.                                |
| Public verification, private download and revocation     | VERIFIED in initial API scenarios; browser acceptance pending | Shared database validity predicate; account ownership is required for PDF access, including against organizer/foreign-user requests. Revocation remains authoritative.                                  |
| Certificate notification email                           | VERIFIED locally in initial API scenarios                     | Actual Redis/BullMQ generation and Mailpit capture; notification intent commits only with stored GENERATED PDF. Staging/provider/inbox delivery remains deferred by the user.                           |
| Participant history and organizer tools                  | IMPLEMENTED BUT NOT VERIFIED on final source                  | New controls on the existing pages and typed allowlisted relay; final EN/AR browser lifecycle pending.                                                                                                  |
| Passport evidence and learning hours                     | VERIFIED in initial API scenarios; final regression pending   | Staff-recorded event/session proof, completed events and valid certificates only; existing per-certificate credits are preserved, with repeat issuance prevented by the registration/template identity. |
| Default privacy, independent opt-ins and public sharing  | VERIFIED in initial API scenarios; browser acceptance pending | Master profile opt-in, five writable flags, active verified owner, private/unpublished event exclusion, no hidden-detail queries when flags are off.                                                    |
| Production deployment, capacity and external email       | BLOCKED on environment/operator acceptance                    | Local results do not establish managed ingress, provider/inbox handling, production load, failover or restore behavior.                                                                                 |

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
- The participant certificate page retains Passport and adds real status history and protected PDF links. Refresh/pending polling updates the history; successful changes refresh the Passport summary without discarding unsaved privacy choices. Abort controllers, timers and event listeners clean up.
- Public verification and Passport keep their existing page structure and localize all new copy. The public Passport renders only authorized categories and provides continuation links; it never displays a private PDF link.

## Verification log

- Two existing focused certificate/email integration scenarios passed against real PostgreSQL/Redis/Mailpit, exit 0 (`.local/phase7/existing-certificate-tests.log`, `.exit`).
- New focused API run: 7/8 passed. The remaining fixture attempted public enrollment into a private event, which the existing registration endpoint correctly rejects. The fixture now enrolls first, then restricts event visibility to verify disclosure controls. Subsequent run: **8/8 passed**, exit 0 (`certificates-integration-rerun.log`, `.exit`). These results preceded the final Arabic layout correction and additional FAILED-retry assertions.
- Initial PDF compilation identified a PDFKit stream typing mismatch, then an OpenType feature-array type mismatch; both were corrected. PDF visual review exposed the per-word cache and numeric UUID/date direction problems, which were addressed without replacing the template. Final rendering and production checks remain pending.
- An initial full check caught a formatting issue in a nested SQL template. Formatting was corrected; final `pnpm check`, expanded API regression, web boundary tests and actual EN/AR browser acceptance are recorded here when complete.

## Exact changed files

- `apps/api/package.json`, `pnpm-lock.yaml` (one direct server dependency).
- `apps/api/src/assets/fonts/IBMPlexSansArabic-Regular.ttf`, `OFL.txt`, `README.md`.
- `apps/api/src/certificates/certificates.service.ts`, `certificates.controller.ts`, `certificates.dto.ts`; new `eligibility.ts`, `certificate.pdf.ts`, `bidi-js.d.ts`.
- `apps/api/src/auth/auth.guards.ts` (separate public-proof read budget), `email.service.ts` (same certificate-validity predicate before notification).
- `packages/types/src/certificates.ts`, `packages/types/src/index.ts`.
- `apps/web/src/lib/certificates/proxy.ts`, `public.ts`; `apps/web/src/app/api/certificates/[[...path]]/route.ts`.
- `apps/web/src/app/[locale]/certificates/page.tsx`, `certificates/verify/[verificationId]/page.tsx`, `passports/[slug]/page.tsx`.
- `apps/web/src/components/certificates/passport.tsx`; new `history.tsx`, `organizer-certificates.tsx`; `components/dashboard/shell.tsx`, `src/proxy.ts`.
- `apps/api/test/certificates.integration.ts`, `apps/web/test/certificates-boundary.test.ts`, `apps/web/test/ui/certificates-passport.spec.ts`.
- This report and `docs/FINAL_AUDIT.md`.

## Remaining production gates

1. Accept the actual HTTPS cookie/ingress/rate topology, including retained F41/S02; test production-sized certificate batches, PDF CPU/memory, query latency and queue contention. Thirty-row pagination/idempotency and two local API processes are functional evidence, not a capacity benchmark.
2. Verify managed Redis persistence/recovery, operational alerts, secrets/key rotation and backup/restore. External SMTP/staging/inbox acceptance remains deferred by the user; Mailpit proves capture only.
3. Previously stored PDFs are preserved rather than silently rewritten. Existing historical Arabic artifacts require operator review; the corrected renderer applies to newly generated/retried awards. The ticket PDF's separate Arabic limitation is not closed by a certificate-only fix. Full Unicode coverage beyond the supported Latin/Arabic font and physical-device acceptance are not claimed.
4. Guest certificate notices retain public verification; private account history/download requires the existing account ownership relationship. No new guest certificate-capability flow, private-event enrollment policy, accreditation system, PDF signing service or unrelated product phase was fabricated.
5. Keep the wider audit's unfinished billing/notification/product work and operator/privacy-policy acceptance explicit. This phase does not authorize a production launch.

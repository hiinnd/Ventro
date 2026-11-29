# Phase 5 — email, QR tickets and check-in

Implementation: 2026-11-25; final local acceptance: 2026-11-29 (Asia/Amman). Baseline: `a0ab1d9`.

Scope: complete the existing registration/ticket/email/check-in infrastructure. Website layouts, ticket/PDF design, branding assets, translations, themes and navigation are preserved. The check-in component receives resource-cleanup and request-deduplication fixes only. No new public page or authentication system is introduced.

Phase 4 local acceptance completed first: 64 backend integration cases, the repository check/build, 19 aggregate browser passes and two successful focused full-workflow reruns. See [PHASE4_EVENTS_REGISTRATION.md](PHASE4_EVENTS_REGISTRATION.md). Earlier selector failures are retained in the evidence.

## Implementation and evidence paths

| Workflow                                                                                     | Implementation                                                                    | Verification status                                                           |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Guest/account registration → ticket → encrypted outbox                                       | `apps/api/src/registrations/registrations.service.ts`, `auth/email.service.ts`    | VERIFIED locally within the acceptance below                                  |
| Branded confirmation, reminder, update, cancellation, certificate, verification/reset emails | `apps/api/src/auth/email.templates.ts`, `src/assets/ventro-logo.svg`              | VERIFIED locally: templates and acceptance below                              |
| Redis/BullMQ retry, durable reconciliation and provider acceptance                           | `apps/api/src/auth/email.service.ts`, `redis/redis.service.ts`                    | VERIFIED locally within the acceptance below                                  |
| Ticket access, PDF and check-in permissions/duplicates/audit                                 | `apps/api/src/ticketing/ticketing.service.ts`, `ticketing.controller.ts`          | VERIFIED locally within the acceptance below                                  |
| Event email producers                                                                        | `apps/api/src/events/events.service.ts`, `EmailCampaign` model                    | VERIFIED locally within the acceptance below                                  |
| Certificate generation recovery → notification                                               | `apps/api/src/certificates/certificates.service.ts`                               | VERIFIED locally within the acceptance below                                  |
| Camera cleanup and pending requests                                                          | `apps/web/src/components/ticketing/check-in-panel.tsx`                            | VERIFIED in browser lifecycle tests; physical camera acceptance not performed |
| Non-destructive schema upgrade                                                               | `apps/api/prisma/migrations/20261125000000_email_delivery_workflow/migration.sql` | VERIFIED: legacy upgrade and local record/history preservation                |
| External provider/staging/inbox delivery                                                     | Environment/operator acceptance                                                   | BLOCKED: user explicitly selected local verification and deferred staging     |

## Email content

All existing transactional message kinds now render responsive table-based HTML and plain-text alternatives. English uses LTR; Arabic uses RTL. User/event/organization text is escaped, action links accept credential-free HTTP(S) only, and the worker disables Nodemailer URL/file fetching. Images are loaded from owned assets/database bytes, never arbitrary remote URLs.

Registration confirmation contains participant and event names, organizer, date/time formatted in the event's IANA time zone, the explicit zone identifier, venue or online instructions, ticket ID, actual CID QR, secure ticket button and visible fallback URL, support address and footer. The logo is the existing VENTRO SVG rasterized to CID PNG for mail compatibility. The optional event cover is resized from stored media; a damaged optional cover does not prevent important mail. Reply-To uses the organizer's validated contact, configured support mailbox, or SMTP sender.

The QR contains only `ventro:ticket:<random UUID credential>`. It contains no participant name/email. It is still a private admission capability, not a public identifier. Cancellation and certificate messages do not include an admission QR.

Templates were rendered and visually inspected in Chromium at 680px and 375px in EN/AR. All four layouts had no horizontal overflow. Evidence: `.local/phase5/email-previews/`, `email-preview.log`, `email-preview.exit`. This is browser HTML review, not Gmail/Outlook/Apple Mail acceptance. The preview cover is a synthetic test fixture; no website imagery was changed.

## Delivery semantics and recovery

- Registration and certificate email intents commit in the same PostgreSQL transaction as the successful domain operation. Event updates/cancellation create a durable campaign in the mutation transaction; fan-out processes at most ten recipients per transaction, so event saving does not iterate through the attendee list.
- Unique dedupe keys, BullMQ job IDs, `FOR UPDATE SKIP LOCKED`, attempt bounds, a renewable 60-second lease and a per-claim UUID fence prevent ordinary concurrent/replayed jobs from sending repeatedly or overwriting a newer claim's state.
- SMTP errors retain encrypted intent for exponential retries, from two seconds up to five minutes, with at most eight claimed attempts. Both database deadlines and BullMQ backoff apply. Exhausted Redis jobs are removed; durable database state can recreate lost jobs. Exhausted payload material is cleared while sanitized failure metadata remains until retention cleanup.
- `SENT` means the SMTP transaction returned a successful 2xx response with the intended recipient accepted and not rejected. `providerAcceptedAt`, `providerMessageId` and the three-digit response code record this evidence. `providerMessageId` is Nodemailer's SMTP Message-ID, not an independently verified provider delivery/webhook identifier. Raw SMTP responses/recipients/bodies are not logged. Historical SENT rows are not backfilled with invented acceptance evidence.
- A provider can accept a message just before the process/database fails to record it. SMTP has no transaction shared with PostgreSQL. Delivery is therefore **at least once** in that ambiguous window; a stable Message-ID is not a guarantee of provider deduplication or exactly-once inbox delivery.
- Workers recheck current recipient/account preferences, source registration/ticket/event status, token expiry/consumption and certificate validity before preparing mail. Obsolete messages are cancelled and their encrypted payloads cleared. Revocation after preparation can still race an SMTP handoff; the check-in server remains authoritative and rejects revoked credentials.
- Queue names include the existing `AUTH_RATE_NAMESPACE`, isolating independent environments/tests. All replicas of one deployment must use the same namespace and database. Pending outbox/certificate rows reconcile after Redis loss/restart.
- Certificate PENDING rows are durable generation intents, with bounded retries, leases and fenced final writes. Rendering cannot overwrite revocation. Successful PDF storage and notification intent commit together. Existing authorized issuance can retry an eligible FAILED certificate without changing its identity or design.

## Reminders and guest links

The scheduler checks once per minute for published, active-organization events within `EMAIL_REMINDER_HOURS` (default 24, supported 1–168 hours). A reminder campaign is unique per event/start instant and covers registrations present when it is created. Later bookings receive their confirmation; they are not sent a second immediate reminder for an already completed campaign. Rescheduling creates a new reminder opportunity and invalidates an unsent reminder for the old start. This is one scheduled reminder, not an organizer-configurable multi-message campaign UI.

New guest registrations retain the existing hash-checked, ticket-scoped 256-bit link and 30-day lifetime. An AES-GCM encrypted copy, bound to ticket ID and checked against its stored hash, allows later transactional mail to reuse a still-valid link. Claiming a guest registration into a verified account, ticket revocation and event cancellation clear the encrypted copy. Expired copies are cleaned up.

For an active guest ticket whose capability has already expired, a subsequent eligible transactional message reissues a fresh random 30-day capability using compare-and-swap. The expired capability remains invalid; a still-valid original link is never rotated. Historical unexpired guest links without an encrypted copy cannot be reconstructed: messages instruct those guests to use their original confirmation or contact the organizer. Unknown historical guest language defaults to English; account registrations are backfilled from the existing user's supported locale.

This uses the existing guest-ticket API and pages. It does not implement an unsolicited guest-to-account merge, a new recovery page or a second login system. Bearer query-string exposure at ingress/history and key rotation remain production gates.

## Check-in and UI preservation

Existing check-in validates a ticket's event/tenant, published event status, confirmed registration and revocation state. Current staff permissions are checked server-side. PostgreSQL uniqueness rejects duplicate event check-in and duplicate session attendance, including concurrent scans. Session IDs must belong to the scanned event. Existing audit actions and PDF downloads remain.

The camera now stops previous streams before reopening, stops on event change/unmount, discards a delayed permission result after Stop and ignores detector results from an older camera session. A ref prevents simultaneous UI scan requests. Buttons, labels, markup and styling are retained. Browser media APIs are simulated only for lifecycle tests; real device/camera/browser support and offline operation are not claimed.

## Configuration and upgrade

Existing SMTP/Redis settings remain. `SUPPORT_EMAIL` is optional and defaults to `SMTP_FROM`; an organizer contact takes precedence for event mail. `EMAIL_REMINDER_HOURS` defaults to 24. SMTP credentials must be configured as a pair, or both omitted for a trusted relay. Production retains HTTPS, SMTP TLS and sender checks; these checks do not verify DNS authentication or actual mailbox ownership.

The additive migration preserves earlier migration files and records, adds nullable acceptance/link metadata, locale, campaign state and certificate recovery fields/indexes. A legacy-row upgrade test checks preservation of ticket credentials/hashes and old outbox contents without fabricating acceptance timestamps.

Deployment order: stop/drain old API email/certificate workers, back up and apply the migration, then start the updated API replicas with consistent namespace/configuration. Old binaries must not consume the newly introduced email kinds during a mixed-version rollout. Do not purge existing queues as a substitute for database reconciliation. Staging rollout/rollback/restore acceptance is still required before production.

## Verification log

- Initial focused integration: 8/9 passed. One diagnostic assertion expected `ECONNREFUSED`; Nodemailer correctly wrapped it as `ESOCKET`. The assertion now accepts either documented connection-failure classification while still requiring no acceptance timestamp, retained encrypted intent, backoff and actual recovery.
- Initial template unit run: 5/7 passed; two assertions incorrectly required a CTA on the password-changed security notice. Corrected to assert no action link for that notice. Subsequent focused run: **7/7 passed**.
- `pnpm check` passed (exit 0): brand integrity, formatting, ESLint, workspace type checks, **37 API + 27 web unit tests**, and API/Next.js production builds (`.local/phase5/check.log`, `.exit`). Follow-up test type checking and focused lint passed after later edits.
- **75 scoped integration scenarios accepted across runs:** 74 passed in the resumed aggregate; a contention-sensitive permission-revocation case passed its focused rerun after moving only fixture lock control to a native PostgreSQL client. The aggregate itself exited 1; that timeout and earlier timer/assertion failures remain documented. Production query deadlines and authorization assertions were not relaxed (`integration-final.log`, `auth-barrier-rerun.log`, exit 0 for the rerun).
- **23/23 browser tests passed**, exit 0, including EN/AR camera cleanup and the prior organizer/guest/account/auth/tenant flows (`browser-final.log`, `.exit`). No external inbox or physical camera acceptance is claimed.
- Legacy-row migration upgrade passed (`migration-test.log`, `.exit`). Local deployment preserved fingerprints across the 33 pre-existing tables and all prior migration records, increasing migration count from 10 to 11 (`local-migration-result.json`). No prior migration file was changed.

## Remaining production blockers

1. External staging SMTP acceptance and test inbox checks are deferred by the user. Configure a real support mailbox, sender domain, SPF/DKIM/DMARC, provider acceptance/bounce monitoring and alerting. Mailpit proves local capture only.
2. Actual email-client rendering and physical camera/browser compatibility remain unverified. Existing Arabic ticket/certificate PDF fidelity is not changed by this phase.
3. Production HTTPS/ingress redaction, managed secrets and encryption-key rotation, backups/restore, Redis persistence/failover, queue/fan-out load/latency and operational alerts require acceptance. Existing guest ownership/abuse/recovery policy and query-string bearer privacy findings remain.
4. SMTP ambiguity cannot provide exactly-once delivery. No inbox/delivered/bounce webhook status is fabricated. The wider audit's billing, notification inbox and other product gaps remain outside this phase.

## Changed files

Application/configuration: `.env.example`; `apps/api/nest-cli.json`; `apps/api/package.json`; `pnpm-lock.yaml`; `apps/api/prisma/schema.prisma`; `apps/api/prisma/migrations/20261125000000_email_delivery_workflow/migration.sql`; `apps/api/src/assets/ventro-logo.svg`; `apps/api/src/auth/{auth.service.ts,email.service.ts,email.templates.ts}`; `apps/api/src/config/environment.ts`; `apps/api/src/events/events.service.ts`; `apps/api/src/registrations/registrations.service.ts`; `apps/api/src/ticketing/ticketing.service.ts`; `apps/api/src/certificates/certificates.service.ts`; `apps/web/src/components/ticketing/check-in-panel.tsx`.

Tests: `apps/api/test/{email-templates.test.ts,email-workflow.integration.ts,email-migration.integration.ts,environment.test.ts,registrations.integration.ts,auth.integration.ts}`; `apps/web/test/ui/ticket-checkin.spec.ts`. The existing certificate race fixture pauses its isolated certificate queue, supplies the new constructor dependencies and establishes actual attendance/eligibility before forcing revocation during rendering. The permission-revocation race fixture uses a native PostgreSQL client to control the blocker without expiring its own Prisma fixture transaction; production deadlines and the permission assertion remain. Phase 4 test corrections carried forward in `apps/web/test/ui/{auth.spec.ts,event-workflows.spec.ts}`.

Documentation: this file; `docs/FINAL_AUDIT.md`; `docs/PHASE4_EVENTS_REGISTRATION.md`; `docs/REGISTRATIONS.md`.

Only one new dependency: **jsqr 1.4.0, API development dependency**, for independent decoding of the actual delivered QR PNG in integration tests. No frontend or production runtime library was added. No deployment was performed.

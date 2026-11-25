# Phase 4 — event management and registration

Date: 2026-11-24 (Asia/Amman). Baseline: Phase 3 commit `02a9166`.

This phase uses the existing Event Builder, registration tables/services and Next.js relays. No dependencies, schema, migration history, styles, images, fonts or layouts were changed. The optional individual-cancellation scope question did not authorize a new control: registration management retains the current listing, search, filters, export, form editing and event-wide cancellation UI.

## Repairs

- Event edits, state changes, cover writes and form publication use the same event row lock as registration. Capacity edits count confirmed bookings after acquiring that lock and reject reductions below existing bookings. Registrations re-read schedule, schema and capacity after waiting.
- Guest and account requests continue through the same `RegistrationsService.submit`, validation, transaction, registration/answer/ticket creation and encrypted email outbox. Account identity comes from the current locked session/user. Lock order is actor → organization → event; the organization lock is shared for registration.
- Existing unique indexes on `(eventId, userId)` and `(eventId, attendeeEmail)` are retained and directly exercised. Emails are canonicalized, duplicate constraints return conflicts, and ended events/expired deadlines reject registration.
- Cancellation atomically changes confirmed registrations to `CANCELLED` and revokes tickets. History and answers remain. The existing confirmation layout now shows persisted cancellation instead of returning an unexplained 404.
- Draft dates can be explicitly cleared; required published schedule fields cannot. DTOs reject invalid null strings/arrays, blank speaker/session names, invalid dates, missing offsets and out-of-range speaker references. Drafts may omit essentials, but agenda entries being stored must have valid names/times.
- Speaker identities survive edits, and removing a speaker adjusts session selections. Existing session-attendance/reference protections remain. Duplication copies schedule, speakers/sessions, cover and a draft form without copying registrations or credentials.
- Cover decoding accepts only bounded static PNG/JPEG/WebP images. Cancelled events reject cover edits; archived organizations do not serve public cover media.
- Shared form validation rejects invalid/duplicate/reserved keys, blank labels/options, duplicate options, malformed or wrongly typed rules, unknown dependencies and cycles. Visibility uses only valid visible values; hidden stale values cannot trigger other fields and are not stored. Unknown answer keys are rejected.
- Required whitespace, email syntax, calendar dates, finite numbers, bounded phone syntax and checkbox membership are validated. Arabic/Persian phone digits are supported. Optional unchecked consent is `false`; an empty number is missing rather than zero. Phone syntax is not proof of carrier assignment or ownership.
- The existing form editor uses stable internal identities, preserving input focus while typing keys. Renames update dependent rules, generated keys avoid collisions, and identity-only forms can be published. Answered field IDs and existing removal/retype protections remain. Saving a live form edits its current schema atomically; no versioned form-draft product was introduced.
- Deterministic ID tie-breakers make paging/export stable when timestamps tie. Existing filtered CSV export retains authorization and formula escaping.
- The registration BFF now allowlists resources/methods/queries, bounds streamed UTF-8 bytes before decoding, validates success responses and PDF content types, sanitizes errors, and preserves CSRF/cookie/no-store/timeout/redirect protections. The existing organization relay shares the bounded reader. This addresses the registration portion of F38, not every other relay.

## Verification

The final backend integration aggregate passed **64/64 tests in five files**, exit code 0 (`.local/phase4/integration.log` and `.exit`). This includes the 11 new workflow cases and the existing 53 auth/organization/registration/ticket/engagement/certificate regressions. It used actual isolated PostgreSQL databases/migrations, Redis, Mailpit, HTTP and Socket.IO; application timeouts and rate limits were not relaxed. Initial focused checks also passed 10 backend scenarios and 9 validation/relay unit cases.

`pnpm check` passed with exit code 0 (`.local/phase4/check.log` and `.exit`): brand integrity, formatting, ESLint, all workspace type checks, **29 API + 27 web unit tests**, and API/Next.js production builds. Browser acceptance completed on **2026-11-25**: 19 scenarios passed in the aggregate run (`browser-final.log`); the two complete workflows then passed after correcting test selectors and waiting for the actual save response (`browser-workflows-final.log`, exit 0). This is acceptance of all 21 scoped scenarios across runs, not a claim that the aggregate run itself passed. Earlier locator failures and a stopped local PostgreSQL instance remain in the logs. No application changes were needed for those reruns. Native exit codes are captured explicitly rather than inferring failure from PowerShell's handling of Prisma stderr.

The final suites include organizer lifecycle/cover/form operations, database constraints, concurrent mixed-method last-seat requests, capacity edits during booking, deadline/cancellation/schema changes while requests wait, Mailpit ticket delivery, scoped/expired guest access and cancellation/history consistency. Browser coverage uses existing controls in English and Arabic for the builder, conditional/identity-only forms, guest email/QR/PDF access, account registrations/tickets, filtered CSV, unpublish/republish, certificate/Passport access and cancellation. Certificate eligibility uses a controlled fixture clock advance after a real authorized check-in; no real-world event attendance is claimed.

| Requested feature                                             | Current verification status             |
| ------------------------------------------------------------- | --------------------------------------- |
| Create/edit/draft/publish/unpublish/cancel                    | VERIFIED locally within the scope above |
| Covers, capacity, deadlines, speakers/sessions                | VERIFIED locally within the scope above |
| Custom forms and typed conditional validation                 | VERIFIED locally within the scope above |
| Guest registration/confirmation/ticket access                 | VERIFIED locally within the scope above |
| Account registration, My Registrations/My Tickets             | VERIFIED locally within the scope above |
| Existing history/certificate/Passport access                  | VERIFIED locally within the scope above |
| Authorized listing/search/filter/paging/export                | VERIFIED locally within the scope above |
| Duplicate, overbooking, deadline and invalid-input prevention | VERIFIED locally within the scope above |

## Remaining boundaries and production gates

- Individual registration cancellation has no existing UI control and was not added. It needs a separately authorized UI extension if required beyond the current tools and event-wide cancellation.
- Public registration remains limited to published public events. Private participant access and guest-to-account claiming/recovery were not added. Email equality alone does not attach a guest record to an account.
- Guest email ownership is not proven before reserving a seat. Production abuse controls, recovery policy and bearer-link ingress/history redaction remain open. Existing bearer links are hashed, scoped and expiring but still use query parameters.
- Local registration confirmation is not external inbox acceptance. Event reminder/update/cancellation email producers, managed SMTP/domain authentication and bounce handling remain outside these results.
- Certificate-management UI, durable job recovery, Arabic PDF fidelity, camera/offline checks, notification/billing gaps and the other audit gates remain open. Certificate PDF access is tested through the existing authorized API and verification link; no new download control was added. Previously issued certificates retain their separate revocation operation.
- Production HTTPS, ingress/client-IP policy, key rotation, backup/restore, monitoring, contention/load and failover need acceptance. Prior local dependency timeouts are retained as limitations.
- No deployment was performed. Phase 5 begins only after this local acceptance.

## Phase 4 files

- `apps/api/src/events/event.dto.ts`
- `apps/api/src/events/events.service.ts`
- `apps/api/src/registrations/registration.dto.ts`
- `apps/api/src/registrations/registrations.service.ts`
- `packages/types/src/index.ts`
- `packages/types/src/registration.ts`
- `apps/web/src/components/events/events-panel.tsx`
- `apps/web/src/components/registrations/form-builder.tsx`
- `apps/web/src/components/registrations/public-registration.tsx`
- `apps/web/src/app/[locale]/registrations/confirmation/page.tsx`
- `apps/web/src/app/api/registrations/[[...path]]/route.ts`
- `apps/web/src/lib/http/body.ts`
- `apps/web/src/lib/registrations/proxy.ts`
- `apps/web/src/lib/organizations/proxy.ts`
- `apps/api/test/event-workflows.integration.ts`
- `apps/web/test/registration-validation.test.ts`
- `apps/web/test/registration-boundary.test.ts`
- `apps/web/test/ui/event-workflows.spec.ts`
- `apps/web/test/ui/auth.spec.ts` (scope a duplicate verification badge to the profile)
- `docs/EVENTS.md`
- `docs/REGISTRATIONS.md`
- `docs/FINAL_AUDIT.md`
- `docs/PHASE4_EVENTS_REGISTRATION.md`

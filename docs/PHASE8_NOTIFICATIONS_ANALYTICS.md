# Phase 8 — Notifications and analytics

Date: 2026-11-30 (Asia/Amman). Initial baseline: `5924ba6`. Existing uncommitted Phase 8 groundwork was inspected and preserved; its initial diff and untracked files were backed up under ignored `.local/phase8/inherited*`. This phase uses the existing Next/Nest/PostgreSQL/Prisma/Redis/BullMQ architecture. No dependency, database schema or migration was added. Scoped local acceptance is complete. Production deployment and external provider acceptance remain unverified or deferred.

## Preservation and authorized controls

The user explicitly approved necessary controls in the existing notification window and analytics page, plus an account notification button, using the current design. Existing organization setup/invitation notices and their links/refresh action remain. The analytics placeholder now uses the existing dashboard cards, chart component, tables, selectors and pagination; Overview is retained. Account, dashboard, branding, CSS, images, fonts, themes and responsive architecture were not redesigned.

## Notifications

- The existing PostgreSQL `Notification` and `NotificationPreference` models are the source of the personal inbox, unread count, scoped cursor pages and four email preferences. Writes project only `registrationEmail`, `eventEmail`, `certificateEmail` and `invitationEmail`; verification, recovery and security mail cannot be disabled by this form.
- Protected `/notifications` endpoints check the current verified actor, existing session and write origin/CSRF. Reading, marking one item read/unread and marking all read are always scoped to the authenticated recipient. An organization filter narrows that recipient's history; it does not confer another recipient's access. Foreign cursors/notification IDs are rejected. No second authentication system was introduced.
- Registrations, reminders, event updates/cancellations, certificates and invitations use persisted notification intents. Disabling a category's email does not disable its in-app notification. Guests retain email/ticket capabilities; a matching account email does not grant historical guest ownership.
- Existing durable outbox jobs, claim fencing, reconciliation, bounded attempts and exponential backoff remain. Email preferences are checked before send, including a verified invitation recipient who opted out after queuing. Successful SMTP acceptance commits the outbox's acceptance metadata and the matching notification's `emailedAt` together. This proves provider handoff, not inbox delivery.
- Stable unique dedupe keys prevent duplicate inbox records and ordinary replays of campaign/invitation intents. SMTP remains at least once: a crash after provider acceptance but before local commit can still cause a repeat. No exactly-once external delivery guarantee is claimed.
- Reminder discovery now takes the event lock before capturing its audience timestamp. Registration that follows an existing reminder campaign also joins that campaign's per-registration intent, including after the original fan-out completed. Both paths share the same dedupe key. Changed/cancelled schedules retain the existing send-time checks.
- Personal delivery history exposes only safe attempt/state/timestamp/failure-code metadata from the existing seven-day outbox window, with scoped cursor pagination. It excludes encrypted payloads, credentials, raw capabilities, token hashes, recipients and provider message IDs. Longer history, organization-wide recipient delivery monitoring, bounce webhooks and inbox tracking are not represented as implemented.
- The same inbox component is mounted in the existing organizer modal and from the verified account page. It supports all/unread filters, read/unread, mark-all, pagination, preference persistence and delivery history. Open inbox/history views poll every 15 seconds on the first page while visible; summaries poll every 30 seconds. Timers, listeners and pending writes clean up on unmount. This uses HTTP polling, not a new realtime transport.

## Analytics definitions

All displayed counts derive from PostgreSQL. No frontend placeholder/random values substitute for failed requests. A failed or malformed response displays an error rather than fabricated zeroes.

| Metric                            | Definition                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Period                            | Last 7/30/90 calendar days, including today, in the organization's configured timezone; ends at the server-generated observation time. Day series include actual zero-count days.                                                                                                                                                                          |
| Submitted/cancelled registrations | Registration records created in the period for the selected organization's events, including recorded cancellations. Future-created rows are excluded.                                                                                                                                                                                                     |
| Confirmed cohort                  | Currently CONFIRMED registrations created in the period, excluding cancelled events. Confirmed cohort metrics need not equal all submitted records minus cancelled rows when historical event/registration states are inconsistent.                                                                                                                        |
| Verified attendance / percentage  | Distinct cohort registrations with a nonrevoked ticket and staff-recorded same-event check-in or session attendance. One registration is counted once even if both exist. Percentage divides by the confirmed cohort, with zero for an empty denominator.                                                                                                  |
| Event check-ins / trend           | Event-level scans for the cohort with a valid ticket; session scans do not become extra event check-ins. Scans before registration or after the observation time are excluded.                                                                                                                                                                             |
| Session attendance                | Same-event session attendance records for the cohort, not distinct people or learning hours.                                                                                                                                                                                                                                                               |
| Poll participation                | Distinct `(event, registered account)` voters in LIVE/CLOSED polls with valid matching options. Eligible denominator: active verified accounts in the cohort with a usable ticket and at least one LIVE/CLOSED poll in their event. Multiple option selections and multiple polls do not count a person twice within one event.                            |
| Poll selections / questions       | Valid stored option selections and questions by eligible cohort accounts. Draft poll selections are excluded. These are cohort engagement metrics, not every historical staff action.                                                                                                                                                                      |
| Certificate issuance              | Currently valid GENERATED awards for the cohort, using Phase 7's shared eligibility predicate and an issued timestamp. Revoked or invalid-source awards are excluded. Multiple legitimate templates count as separate awards.                                                                                                                              |
| Current capacity utilization      | All-time currently confirmed registrations in noncancelled, capacity-limited events divided by their configured positive capacity. Draft/unpublished limited events are included; unlimited/cancelled events are excluded. It is independent of the selected registration period. No limited capacity gives “not applicable”, not a fabricated percentage. |
| Organization event statistics     | Current event status counts over all dates; optional event filter applies. Comparison pages contain 25 rows, while metrics remain independent of the selected page.                                                                                                                                                                                        |

Analytics and event filters use the existing `dashboard:read` tenant permission. Owners/managers cannot inspect another tenant by changing an event UUID; staff/participant roles do not gain analytics through frontend routing. Queries are parameterized and aggregate a bounded response without loading stored PDF bytes. Local functional fixtures are not a production-sized load benchmark.

## Authorized exports

The existing attendee CSV button now uses a protected server export with the existing `events:read` permission and current tenant/event checks. It exports matching names, emails, status, registration time and form answers, preserving the existing filename and bilingual headers. Search/status filters apply to all matching rows, including those beyond the first UI page.

The export uses one bounded registration read instead of repeated offset pages, caps at 5,000 rows and 8 MiB UTF-8, and rejects oversize results rather than silently truncating. Larger exports require narrower existing filters; streaming/background bulk export is not claimed. Every cell is quoted and spreadsheet formula prefixes are neutralized. The response has no-store, attachment and nosniff headers; audit metadata records event ID/count, not exported PII. A separate export rate budget limits expensive requests without weakening existing session/query/transaction limits. The browser aborts superseded/unmounted downloads and prevents duplicate in-flight clicks.

## Verification

Evidence is retained under ignored `.local/phase8/`. Native `.exit` files record actual exit codes; PowerShell can label native stderr as `NativeCommandError` even when the captured exit code is zero.

| Check                                                | Observed result and evidence                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Root checks                                          | PASS, exit 0 twice: brand integrity, format, lint, workspace types, **39 API + 43 web unit tests**, API and Next production builds (`check-initial`, `check-final`).                                                                                                                                                                          |
| Complete API integration suite                       | PASS, exit 0: **107/107 in 11 files**, real guarded PostgreSQL databases, Redis and Mailpit (`integration-final`). Includes the previous auth/tenant/event/registration/ticket/realtime/certificate suites, SMTP failure/recovery, retry exhaustion, leases and obsolete deliveries.                                                          |
| Final focused API suite                              | PASS, exit 0: **11/11**, two real API processes, after the final aggregate/projection correction (`notifications-analytics-final`). API build/test type checking also pass (`capacity-fix-check`).                                                                                                                                            |
| Final new browser lifecycle                          | PASS, exit 0: **2/2**, EN/light desktop and AR/dark 390px mobile, actual APIs/DB/SMTP (`browser-new-final`). Preferences, read states, polling without page reload, provider history, registration/scan/vote/award metrics and protected CSV download pass.                                                                                   |
| Existing auth and organizations                      | PASS, exit 0: **13/13**, including EN/AR and both themes (`browser-auth-final`).                                                                                                                                                                                                                                                              |
| Existing dashboard                                   | PASS on rerun, exit 0: **4/4**, Overview cards/charts, keyboard navigation, both themes, loading/error recovery, switching, roles and tenant isolation (`browser-dashboard-rerun`).                                                                                                                                                           |
| Existing organizer/guest/account event workflows     | PASS on rerun, exit 0: **4/4**, both languages and form builder (`browser-events-rerun`).                                                                                                                                                                                                                                                     |
| Existing integration boundaries, camera and realtime | PASS, exit 0: **8/8**, guest/account persistence, paged export, QR scanning/camera cleanup and multiple Socket.IO clients/reconnection (`browser-live-boundaries-final`).                                                                                                                                                                     |
| Existing certificates and Passport                   | PASS, exit 0: **2/2**, real issuance, download, sharing/privacy and revocation (`browser-certificates-final`).                                                                                                                                                                                                                                |
| Accessibility and visual QA                          | New analytics main content and inbox/preferences/history dialogs have zero automated WCAG 2 A/AA violations in both tested locale/theme/device combinations; analytics/inbox document-overflow assertions pass. All eight final screenshots were inspected (`screenshots/analytics-{en,ar}.png`, `inbox-*`, `preferences-*`, `deliveries-*`). |
| Original project records/migrations                  | PASS: read-only before/after fingerprints and counts match for **35 public tables and all 12 migrations** (`main-before`, `main-after`, `main-preservation-result.json`). No main seed, data update or migration was performed.                                                                                                               |

**All 33 distinct scoped browser scenarios were accepted across separate runs.** This is not a claim that one combined 33-case execution passed. The original five-group run retained two failing groups, and their corrected reruns passed. Automated scans do not establish whole-site/manual accessibility or every physical device. New controls were tested in EN/light desktop and AR/dark mobile; the existing auth/dashboard regressions additionally cover both themes.

The 107-case aggregate preceded the final narrow event projection and removal of 32-bit SUM casts. The subsequent eleven focused API scenarios validate the final backend, including all ten new notification/analytics cases and the added capacity boundary. Frontend source is unchanged since its final browser acceptance. A single final 108-case aggregate is not claimed.

Final formatting, whole-workspace ESLint, web route/type generation and `git diff --check` also passed after the final changes (`final-static-checks.log`, `.exit`).

Earlier failures and corrections remain explicit:

- Initial formatting caught missing braces in new test helpers before execution. Initial web type checking caught an inferred empty query-array type; the route descriptor now declares its contract.
- The first API run passed 5/7, then 7/8. Fixtures omitted metadata required for a published event, and initially searched for an organization name in a fixed invitation subject. Correct fixtures preserve publication validation and inspect the actual captured body/subject. The next new API run passed 10/10 (`notifications-analytics-third`).
- Both first browser cases stopped at a nonexistent poll path in the new test. Only the test request changed to the existing `engagement/events/:eventId/polls` endpoint. Its failed traces are preserved under `browser-wrong-poll-route/`. The corrected run passed 2/2 before the final spacing follow-up.
- Visual QA found new filter/totals content touching card edges. Existing heading/inner containers fixed this without any CSS change. Final screenshots and both browser cases pass afterward.
- The old dashboard assertion expected Analytics to remain planned. It now checks actual empty analytics while retaining Sessions as planned. Its first rerun then found an ambiguous substring metric locator: the label also occurred in explanatory text. Exact label scoping fixes the test; the original run failed one case and left three serial dependants unrun.
- The old event run passed 3/4; Arabic inspected event text before navigation completed, matching old Passport/history content twice. The test now waits for the exact verification UUID URL and scopes to the public valid-certificate main content. Both full workflows and both form-builder cases then passed 4/4.
- A valid-capacity boundary fixture (2,200 events at the allowed 1,000,000 capacity each) reproduced HTTP 500 before the SUM correction (`capacity-before-fix`, exit 1). Keeping the PostgreSQL aggregate wide now returns **2,200,000,000** without overflow/truncation; the final 11/11 run covers it. This is a functional arithmetic boundary, not a production load benchmark.
- Existing pg overlapping-query/Node deprecation warnings remain recorded. No database/query/transaction timeout, other rate policy or role permission was weakened, and rate counters were not cleared to get a pass.

Commands used with the existing Windows pnpm.cmd installation and local isolated services:

```powershell
pnpm check
pnpm --filter @ventro/api test:integration
pnpm --filter @ventro/api exec vitest run --config vitest.integration.config.mts test/notifications-analytics.integration.ts
node scripts/verify-integrations.mjs notifications-analytics.spec.ts
node scripts/verify-integrations.mjs --realtime auth.spec.ts auth-rbac.spec.ts organizations.spec.ts
node scripts/verify-integrations.mjs --realtime dashboard.spec.ts
node scripts/verify-integrations.mjs event-workflows.spec.ts
node scripts/verify-integrations.mjs --realtime integration-boundaries.spec.ts ticket-checkin.spec.ts realtime-engagement.spec.ts
node scripts/verify-integrations.mjs --realtime certificates-passport.spec.ts
```

## Remaining production gates

1. Scoped local Phase 8 acceptance is complete; no subsequent phase was started. Accept the retained operational/deployment gates before production use.
2. Investigate the wider audit's retained dependency/query/login availability failures and F41/S02 ingress/shared-network rate topology. Verify production-sized analytics, exports, recipient fan-out, managed Redis recovery and queue contention with the real deployment.
3. External SMTP/staging/inbox acceptance remains explicitly deferred by the user. Local Mailpit acceptance does not prove Gmail/Outlook placement, bounces or delivery webhooks. Keep backup/restore, alerts, secrets/key rotation and operational acceptance open.
4. Preserve the broader audit's unfinished billing/notification operations and other product gates. This phase does not deploy or authorize a production launch.

## Changed files

36 paths relative to the initial baseline, including preserved/finished inherited groundwork:

```text
apps/api/src/auth/auth.guards.ts
apps/api/src/auth/email.service.ts
apps/api/src/organizations/analytics.ts
apps/api/src/organizations/dashboard.dto.ts
apps/api/src/organizations/dashboard.service.ts
apps/api/src/organizations/notifications.controller.ts
apps/api/src/organizations/notifications.dto.ts
apps/api/src/organizations/notifications.service.ts
apps/api/src/organizations/organization.controller.ts
apps/api/src/organizations/organization.module.ts
apps/api/src/registrations/export.ts
apps/api/src/registrations/registration.dto.ts
apps/api/src/registrations/registrations.controller.ts
apps/api/src/registrations/registrations.service.ts
apps/api/test/attendee-export.test.ts
apps/api/test/notifications-analytics.integration.ts
apps/web/src/app/api/notifications/[[...path]]/route.ts
apps/web/src/components/auth/auth-form.tsx
apps/web/src/components/dashboard/analytics.tsx
apps/web/src/components/dashboard/controls.tsx
apps/web/src/components/dashboard/shell.tsx
apps/web/src/components/notifications/inbox.tsx
apps/web/src/components/registrations/organizer-registrations.tsx
apps/web/src/lib/dashboard/navigation.ts
apps/web/src/lib/notifications/proxy.ts
apps/web/src/lib/organizations/proxy.ts
apps/web/src/lib/registrations/proxy.ts
apps/web/test/notifications-analytics-boundary.test.ts
apps/web/test/ui/dashboard.spec.ts
apps/web/test/ui/event-workflows.spec.ts
apps/web/test/ui/notifications-analytics.spec.ts
docs/FINAL_AUDIT.md
docs/PHASE8_NOTIFICATIONS_ANALYTICS.md
packages/types/src/analytics.ts
packages/types/src/index.ts
packages/types/src/notifications.ts
```

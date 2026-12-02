# Phase 9 — Platform administration and subscription foundation

Date: 2026-12-02. Scope: the existing Next.js/NestJS/PostgreSQL/Prisma/Redis application. Payments remain disabled. Verification results are recorded below after execution; file existence alone is not verification.

## Inspection and authorization

Before this phase the platform provided an administrator-only, read-only organization directory and a local audited administrator provisioning CLI. There were no subscription/provider/invoice models, report intake, or support-request management modules to connect. Existing authentication, tenant access transactions, CSRF guards, Redis rate policies, audit service, UI components and API relay were reused. No second authentication system or payment dependency was added.

The user authorized necessary controls in the current platform page, organization settings and account, using the existing design. The user also authorized a configurable foundation quota catalog without prices, checkout or invented payment success. No existing page, stylesheet, brand asset, navigation entry, theme, animation or functional section was removed or redesigned. The obsolete pricing-preview sentence was corrected without changing its layout or proposed package names.

## Implemented behavior and limits

### Platform administration

- `apps/api/src/organizations/platform.controller.ts` and `platform.service.ts`: database-backed platform statistics; searchable, paginated users and organizations; account disable/reactivate; organization archive/restore; event moderation; report/support review; subscription overview/manual grants; restricted audit access.
- Every endpoint uses the existing session, verified-email, origin/CSRF, Redis rate and Platform Admin guards. Services revalidate the live session and administrator role while holding the actor lock. Platform role changes remain outside invitations and browser-submitted account updates. Platform privileges do not create tenant membership or permit ordinary tenant API access.
- Administrative mutations serialize before actor locks; status changes lock the target user. Self-disable and disabling the last active owner of an active organization are rejected. Disabling an account increments the credential version and revokes its sessions and recovery/verification credentials; reactivation does not resurrect old sessions.
- Organization archive/restore holds the same organization lock used by tenant writes and registrations. Archival suspends tenant/public-event access and clears active workspace selections while retaining members, events, tickets and history. Restore requires an active verified owner. Archival is not event cancellation or deletion.
- Moderation atomically unpublishes a published event and stores a persistent moderation block. Organizer publication rejects blocked events. A database constraint also rejects `PUBLISHED` with an active block. Clearing the block does not automatically republish an event or revive cancelled events. Existing registrations and tickets remain stored.
- Audit listing projects only ID, actor ID, organization ID, action, request ID and timestamp. It excludes network hashes and arbitrary historical metadata. Audit reads and administrative changes are themselves audited. Existing retention policy still applies; this is not an immutable external compliance archive.

### Support and reported content

- `account-support.controller.ts`: verified accounts submit support requests, read only their own request history/replies and report an event by its actual VENTRO link. Actor IDs always come from the session.
- Support retries with identical open content return the existing request. At most ten open/in-review requests per account are allowed. Reports require a published, accessible event; private events require registration or membership. Reports are unique per reporter/event, with at most twenty open/in-review reports per account. No invented reported content or support activity is seeded into application data.
- Administrators search/filter queues and save review state plus response/note. Reporting does not itself hide an event: moderation is a separate audited decision. Report intake currently covers event content; it is not a separate per-question/per-comment reporting system. Replies are available in the requester's account; support email delivery and a helpdesk integration are not claimed.

### Subscription foundation

`apps/api/src/billing/*` defines Free, Pro and Business access policies. The validated `BILLING_PLAN_LIMITS` JSON environment setting must contain all three plans, ordered non-decreasing quotas and no extra settings. Deploy the same catalog to every API instance. Defaults are **provisional operational settings, not approved commercial terms**:

| Effective plan | Concurrently published events | Organization members | Confirmed registrations per event |
| -------------- | ----------------------------: | -------------------: | --------------------------------: |
| Free           |                            10 |                   25 |                               500 |
| Pro            |                           100 |                  100 |                             5,000 |
| Business       |                         1,000 |                  250 |                         1,000,000 |

- Missing subscription rows resolve to Free; no mass subscription backfill or existing-record rewrite is required.
- All existing core capabilities remain entitled on all plans: forms, guest/account registration, QR tickets, live engagement, certificates, Passport, analytics and attendee export. No existing feature is replaced with a mock or newly placed behind a premium-only flag.
- Publication and invitation acceptance enforce quotas inside existing organization transactions. Registration checks the effective plan under the existing organization shared lock and event write lock, including guest registrations and concurrent requests across API processes. Event capacity, deadline, validation, duplicates and authorization checks continue to apply independently. Draft creation is not billed or metered.
- Lowering a quota, downgrading or expiring a grant retains existing data. Operations that add usage above the effective quota are rejected; history, existing memberships and participant records remain available. Published-event usage includes all events still marked published, including past events; unpublish old events to release that quota. Pending invitations do not reserve membership slots; acceptance checks the current limit again.
- Administrators grant access manually with a reason, expiry and expected revision. Pro/Business grants require an expiry within 366 days. Optimistic revision checks reject stale concurrent updates. The states are ACTIVE, TRIALING, PAST_DUE, CANCELLED and EXPIRED. ACTIVE/TRIALING grants remain effective until expiry; CANCELLED retains access until its recorded expiry. PAST_DUE/EXPIRED resolve to Free immediately. Exact expiry is evaluated on access and does not depend on a background job. The recorded state and effective plan are separate values.
- Owners view effective plan, configured quotas, actual usage and access-change history. They can cancel continuation of an existing manual grant, preserving access until its expiry; repeated cancellation does not duplicate history. Plan changes are requested through account support. Owners cannot submit a self-upgrade or mark a payment successful.
- `OrganizationSubscription` and append-only application-level `SubscriptionChange` records represent **manual access**, with no price, currency, provider payment ID or paid/success field. History contains genuine access changes, not invoices. No provider financial transactions exist to display. The API explicitly returns `paymentsEnabled: false`, `provider: null`, `source: MANUAL`.

## Database and rollout

Migration: `apps/api/prisma/migrations/20261202000000_platform_billing_foundation/migration.sql`.

It adds four tables, three enums and two event moderation columns with safe empty defaults, foreign keys, indexes and check constraints. Existing migration files are preserved. It does not delete/reset application records, rewrite ticket credentials, change certificate templates or create paid subscriptions. Existing records above Free quotas should be reviewed before deployment; provision an appropriate manual grant or configure an approved limit where needed.

The final drift check also identified ten pre-existing live-engagement foreign keys whose original `20261114093000_live_engagement/migration.sql` uses PostgreSQL's `NO ACTION` update behavior while the Prisma declarations omitted an explicit update action. The schema now explicitly declares `onUpdate: NoAction` for those same ten relations. This matches the existing database and migration behavior; no existing foreign key or historical migration was rewritten. The final live-database/schema diff reports **No difference detected**, exit 0. The diagnostic diff SQL saved under `.local/phase9/schema-drift.sql` was never applied.

Deploy the migration before running the new API; old API binaries can coexist with the added tables/columns, but quota policy is only consistently enforced once all API instances use the updated binary and catalog. Take a tested backup before production migration. Database constraints supplement service checks; arbitrary direct database writes are not a supported entitlement-management API.

## Verification results

`pnpm check` passed (exit 0): brand integrity, formatting, lint, workspace type checks, **42 API + 46 web unit tests**, API build and Next.js production build. After the final frontend label binding/error-token and directory-refresh corrections, workspace lint, web type checking, web unit tests (**46/46**) and the production frontend build passed again. The final migration-only run also passed after serializing its single-client snapshot reads.

The complete API integration suite passed **123/123 tests across 13 files**, exit 0 (`.local/phase9/integration-all.log`, `.exit`). This includes existing authentication, organization/RBAC, event/registration, email/ticketing, live engagement, certificates/Passport, notification/analytics and migration tests plus fourteen new administration/plan cases and the new migration test. New cases include guest quota races, authenticated registration rejection at the same quota and successful account registration after an authorized manual upgrade. Two actual API processes share the isolated PostgreSQL/Redis fixture.

That complete run preceded the final declaration-only `NoAction` alignment. After regeneration and a fresh API build/type check, all **28/28 affected integration cases in four files** passed (`delivery-affected`): engagement, engagement migration, platform/billing and platform/billing migration. The account-disable case was then strengthened with actual unexpired reset/verification token rows and another user's live session; **the one selected case passed**, with thirteen other cases intentionally not selected (`delivery-account-tokens`). These reruns overlap the full 123 and are not extra distinct tests.

The additive migration was applied to the **local development** database (exit 0). Read-only before/after snapshots over every original application column confirm unchanged row counts and hashes in all 34 legacy application tables, with all twelve original migration names/checksums retained. The database now has 39 public tables including migration history and thirteen applied migrations (`.local/phase9/main-preservation.log`, `.exit`). No subscriptions, reports, support requests or payment records were inserted into the main database by tests. Browser/API fixtures use guarded, separately owned databases.

The production browser suite passed **17/17** (`.local/phase9/browser-all.log`, exit 0): nine existing authentication cases, four existing organization cases and four new administration cases. The four administration cases were then extended to click owner cancellation and verify continued Pro access until expiry, and passed **4/4** again (`browser-final`, exit 0). This is seventeen distinct accepted cases across the final runs, not twenty-one distinct cases. EN/light and EN/dark use desktop; AR/light and AR/dark use 390px mobile/RTL. Tests exercise account disable, manual grant/revision denial, owner plan/history, support intake/reply/privacy, event reporting/moderation/review, organization archive/restore, directory refresh and audit access. Scoped WCAG 2 A/AA scans of the main sections/dialogs and no-horizontal-overflow assertions pass. Twelve final screenshots under `.local/phase9/screenshots` capture the grant, owner settings and platform views; representative English and Arabic screenshots were visually inspected. No website image or brand asset was replaced.

Initial failed attempts are retained in local logs: a cold fixture query timeout, an unsupported void-valued advisory-lock projection (fixed by selecting an integer from the lock function), incorrect public/private/password-hash fixture assumptions, and required-label text matching in the initial browser test. Failed/skipped attempts are not counted as successful verification. The production database deadlines and rate policies were not relaxed. Existing pg overlapping-query and terminal color warnings are not payment/provider or runtime verification.

Commands used (the root `check` covers brand, format, lint, types, unit tests and builds):

```text
pnpm check
pnpm --filter @ventro/api test:integration
pnpm lint
pnpm --filter @ventro/web typecheck
pnpm --filter @ventro/web test
pnpm --filter @ventro/web build
pnpm --filter @ventro/api exec vitest run --config vitest.integration.config.mts test/platform-billing-migration.integration.ts
node scripts/verify-integrations.mjs platform-billing.spec.ts auth.spec.ts auth-rbac.spec.ts organizations.spec.ts
node scripts/verify-integrations.mjs platform-billing.spec.ts
pnpm db:deploy
pnpm --filter @ventro/api typecheck
pnpm --filter @ventro/api exec prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
pnpm --filter @ventro/api exec vitest run --config vitest.integration.config.mts test/engagement.integration.ts test/engagement-migration.integration.ts test/platform-billing.integration.ts test/platform-billing-migration.integration.ts
pnpm --filter @ventro/api exec vitest run --config vitest.integration.config.mts test/platform-billing.integration.ts -t "protects self-administration"
```

No production, payment-provider, external inbox or new Lighthouse benchmark verification is implied by these local checks. Previous performance/reliability launch gates remain open.

## Exact changed files

New files:

```text
apps/api/prisma/migrations/20261202000000_platform_billing_foundation/migration.sql
apps/api/src/billing/billing.module.ts
apps/api/src/billing/billing.policy.ts
apps/api/src/billing/billing.service.ts
apps/api/src/organizations/account-support.controller.ts
apps/api/src/organizations/platform.controller.ts
apps/api/src/organizations/platform.dto.ts
apps/api/src/organizations/platform.service.ts
apps/api/test/billing-policy.test.ts
apps/api/test/platform-billing-migration.integration.ts
apps/api/test/platform-billing.integration.ts
apps/web/src/app/api/reports/route.ts
apps/web/src/app/api/support/route.ts
apps/web/src/components/platform/account-support.tsx
apps/web/src/components/platform/billing-panel.tsx
apps/web/src/components/platform/foundation-client.tsx
apps/web/src/components/platform/platform-tools.tsx
apps/web/test/platform-billing-boundary.test.ts
apps/web/test/ui/platform-billing.spec.ts
docs/PHASE9_PLATFORM_BILLING.md
packages/types/src/platform.ts
```

Updated files:

```text
.env.example
apps/api/prisma/schema.prisma
apps/api/src/app.module.ts
apps/api/src/config/environment.ts
apps/api/src/events/events.service.ts
apps/api/src/organizations/organization.module.ts
apps/api/src/organizations/organization.service.ts
apps/api/src/registrations/registrations.service.ts
apps/web/src/app/api/platform/[[...path]]/route.ts
apps/web/src/components/auth/auth-form.tsx
apps/web/src/components/marketing/pages.tsx
apps/web/src/components/organizations/workspace.tsx
apps/web/src/lib/organizations/proxy.ts
docs/FINAL_AUDIT.md
docs/LAUNCH_READINESS_REPORT.md
docs/PROJECT_STATE.md
docs/QA_REPORT.md
packages/types/src/index.ts
```

No libraries were added; package manifests, lockfile, stylesheets, brand files and original migration files are unchanged. Local logs, screenshots and preservation snapshots under `.local/phase9` are ignored evidence, not application source or public assets.

## Payment provider prerequisites — deliberately outstanding

There is no selected, verified supported payment provider, payment SDK, checkout, payment-method vault, webhook endpoint, provider subscription sync, invoice issuer or financial ledger in this foundation. Do not enable real collection or show successful payment from a redirect, frontend request or manual access grant.

Before a future payment phase:

1. Select and verify a provider against the actual business entity, operating jurisdiction, supported settlement currencies, payout accounts, recurring billing, refunds/disputes and operational support. No current provider eligibility is asserted here.
2. Approve commercial prices, limits, trial/grace/cancellation behavior, tax/invoice requirements and customer terms. Current catalog values are configurable foundation defaults.
3. Add server-owned provider/customer/subscription/payment/invoice references with database uniqueness, a durable provider-event inbox, verified webhook signatures, replay protection, idempotency, out-of-order event handling and reconciliation. Browser redirects must not activate paid access.
4. Use hosted/tokenized payment collection where supported; never store raw card data in VENTRO. Configure secrets through deployment secret storage; do not submit them through support or commit them.
5. Verify sandbox lifecycle, declines, retries, cancellation, expired trials, refunds, disputes and reconciliation; then verify staging provider acceptance with evidence before a separately authorized production enablement. External SMTP staging remains deferred per the user's earlier decision.

Other launch gates remain: trusted production administrator provisioning and external security review, managed infrastructure, backups/restore rehearsal, monitoring, secret rotation, abuse controls and the prior performance/reliability findings. Platform access currently uses the existing password/session system; MFA or step-up authorization is not claimed. Local coverage is not a production load or penetration test.

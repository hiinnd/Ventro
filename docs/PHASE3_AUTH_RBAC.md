# Phase 3 — authentication, organizations and RBAC

Date: 2026-11-24 (Asia/Amman). Baseline: `e0bb975313475446826a700a3eb2d719850bc64d`.

This phase preserves the existing Next.js/NestJS cookie authentication system, PostgreSQL data model, migrations, dependencies, translations and visual design. It does not authorize a deployment or a subsequent phase.

## Findings and focused repairs

1. **High — authorization could become stale between checking a live event role and writing poll/Q&A data.** `apps/api/src/engagement/engagement.service.ts` now performs current-session validation, organization locking, live membership/permission checks, domain writes and audit writes in one transaction. Organizer reads require `events:read`; poll mutations and moderation require `events:write`. Room access still requires a published event in an active organization and either current organization membership or a confirmed account registration. Private query helpers cannot be called as unprotected public service methods.
2. **High — protected personal registration/ticket operations relied on the guard's earlier session snapshot.** `apps/api/src/auth/auth.service.ts` centralizes the existing organization transaction check as `requireSession`. It locks the actor, checks the session ID/hash/user, idle/absolute expiry, credential version, account status and optional email verification against current database state. Organizations reuse it; account registration validates it before taking the event lock; account receipts, registrations and ticket reads use the existing verified-actor transaction. Guest access continues to use scoped, expiring hashed bearer credentials.
3. **Medium — a previously authenticated unverified account could request verification mail after its session was logged out or rotated.** Resending now uses the same current-session transaction check before rotating verification tokens or queuing encrypted mail.
4. **Medium — the dashboard switcher omitted Check-in Staff memberships.** Its existing API now includes these memberships; choosing one opens the existing Attendees page. Participants remain excluded from organizer workspace options. Existing modal descriptions in both languages now describe the available roles. Layout, styling, components and authentication pages are unchanged.

## Existing role policy retained

The authoritative constants remain `packages/types/src/index.ts`; no role or permission was added.

| Role               | Tenant access                                                                                                                                              |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Platform Admin     | Separate global role. Limited platform directory only; no implicit tenant or event management privileges.                                                  |
| Organization Owner | Organization/settings, team/invitations/roles, dashboard, event lifecycle and check-in according to existing permissions.                                  |
| Event Manager      | Dashboard, team directory, event read/write/publish and check-in; cannot manage organization settings, invitations or membership roles.                    |
| Check-in Staff     | Organization profile and check-in read/write; cannot manage events, registration forms, polls, questions or teams.                                         |
| Participant        | Organization profile only through membership; personal registrations/tickets/certificates and authorized live-room participation remain separately scoped. |

Session `activeOrganizationId` is a navigation preference. Every tenant request checks the addressed organization and current role. Membership removal clears stale selections. Switching does not transfer permissions from another membership.

## Inspected controls retained

- Argon2id password storage and bounded hashing; generic registration/recovery responses; strict DTO validation and mass-assignment rejection.
- Random opaque sessions stored as hashes; session rotation, logout, password-reset credential versioning, session caps and idle/absolute expiry.
- Single-use, expiring verification/reset/invitation tokens; invitation acceptance bound to the verified recipient and current active owner issuer; last-owner protection and serialized membership mutations.
- HTTP-only, host-only cookies, SameSite=Lax; production Secure and `__Host-` prefix; server-side session and verification guards.
- Strict Origin/Host/custom-header CSRF checks at the applicable API and BFF boundaries; Redis-backed throttling; safe error responses and log redaction.
- Real transactional encrypted email outbox, BullMQ delivery and local SMTP verification; existing live-room payload validation and recipient authorization rechecks.
- Existing tenant transaction checks for events, forms, organizer registrations, check-in, certificates, Passport and dashboard read models. Optional AI access uses the existing tenant permission boundary.

## Verification

The final API integration rerun passed **53/53 tests in four files**, with exit code 0 and no unhandled errors (`.local/phase3/integration-recheck.log` and `.exit`). It used isolated databases with actual migrations, PostgreSQL, Redis, SMTP/Mailpit, HTTP and Socket.IO. No production timeout or rate-limit policy was relaxed.

New passing regressions exercise stale service contexts after logout, rotation, idle/absolute expiry, credential changes, disablement and loss of verification; rejected calls leave no poll/registration records. Further cases cover stale Platform Admin privileges, a role change committed while poll creation waits for its organization lock, exact live-engagement roles, and socket eviction after logout.

The final `pnpm check` completed with **exit code 0** (`.local/phase3/check-final.log` and `.exit`): brand integrity, formatting, ESLint, all workspace type checks, **29 API + 18 web unit tests**, and API/Next.js production builds passed. Exit codes are explicitly captured because Windows PowerShell can otherwise report native stderr messages from Prisma as shell errors despite successful child commands.

Browser acceptance passed **17/17 tests**, exit code 0 (`.local/phase3/browser.log` and `.exit`). It covered the seven authentication scenarios, four organization scenarios, two new role-aware switching/expired-session scenarios, and four existing integration-boundary scenarios. Actual browser flows include signup, verification, profile changes, renewal, logout, recovery, real invitation email, role changes/removal, limited Platform Admin access, guest tickets/check-in, form save/export and Passport persistence. Existing suites check English/Arabic, RTL/LTR, light/dark, mobile/desktop and accessibility. The new switching cases include English desktop/light and Arabic mobile/dark. The harness removed its dedicated fixture database; existing project records were preserved.

Executed against the final application/test source:

```powershell
pnpm.cmd --filter @ventro/api test:integration
pnpm.cmd check
node scripts/verify-integrations.mjs auth.spec.ts organizations.spec.ts auth-rbac.spec.ts integration-boundaries.spec.ts
```

Only documentation changed after these checks; it receives a final focused formatting and diff check. No subsequent phase or deployment was started.

Earlier aggregate runs failed: one had a startup Redis 503 and a child-cleanup timeout; another had PostgreSQL query timeouts, Redis-related 503 responses and a secondary unhandled test assertion. Authentication setup now waits for real readiness, child cleanup is bounded, and the concurrency regression always settles its work and observes the lock through the administrative connection before the application's query deadline. The latter run also exposed intermittent dependency latency in this Windows environment. A short latency sample subsequently returned mostly 1–2 ms after connecting, but this does not establish load capacity or remove the production contention/availability gate.

## Feature status within the executed local scope

| Feature                                                                | Status                              | Supporting evidence and boundary                                                                                                                                                                                       |
| ---------------------------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend registration, login and logout                                 | VERIFIED                            | `apps/api/test/auth.integration.ts`: real requests, unique accounts, password hashing, cookie sessions, restart and logout behavior.                                                                                   |
| Email verification and password reset                                  | VERIFIED                            | The same suite uses real Mailpit delivery and tests replacement, expiry, single use, concurrent consumption and session revocation.                                                                                    |
| Session validity, verification and credential checks                   | VERIFIED                            | Stale service-context matrix plus existing invalid-cookie, expiry, disabled-account and reset cases. `AuthService.requireSession` rejects before protected work.                                                       |
| Cookie settings and local browser policy                               | VERIFIED within local scope         | `apps/api/test/auth-security.test.ts` verifies production flags, host prefix, scope and bounds; local HTTP integration/browser tests check real cookies. Deployed HTTPS acceptance remains blocked below.              |
| Organizations, memberships, team invitations and role management       | VERIFIED                            | `apps/api/test/organizations.integration.ts`: current membership, all four tenant roles, verified recipient, owner issuer, expiring/single-use invitations, last-owner races, private logos and strict input.          |
| Platform Admin boundary                                                | VERIFIED locally                    | Limited directory and operator-tool tests, plus the fresh-role regression using an authenticated snapshot after global privilege revocation. No implicit tenant privilege.                                             |
| Switching and tenant selection                                         | VERIFIED                            | Organization tests cover persisted session selection, renewal and tenant denial; new English/Arabic browser cases verify staff routing and expired-session rejection. Dashboard options do not grant organizer rights. |
| Personal registration and ticket authorization                         | VERIFIED                            | `auth.integration.ts` rejects stale contexts at read/write/download boundaries; `registrations.integration.ts` preserves valid account/guest operations and scoped receipts.                                           |
| Live engagement authorization                                          | VERIFIED                            | Exact role/tenant denials, blocked-request role revocation, participant access, duplicate votes and authenticated Socket.IO delivery/eviction. This closes tested F31 behavior; moderation completeness remains F34.   |
| Existing related backend workflows                                     | VERIFIED within regression coverage | The 53-test aggregate includes event/form lifecycle, registration, ticket/check-in, certificate and Passport cases. It does not claim all missing product capabilities are complete.                                   |
| Current localized browser acceptance                                   | VERIFIED                            | All 17 authentication, organization, staff-switching and integration-boundary scenarios passed against the isolated production preview. Scope and environmental limits remain explicit above.                          |
| Production ingress, HTTPS cookies, SMTP/domain and operator acceptance | BLOCKED                             | Deployment/provider/operator inputs and acceptance evidence are unavailable; local tests cannot substitute for them.                                                                                                   |
| Production load, contention and failover                               | IMPLEMENTED BUT NOT VERIFIED        | Local dependency timeouts were observed in earlier runs. No production deadline was relaxed and no capacity claim is made.                                                                                             |

## Remaining production gates

- Production HTTPS, actual Secure-cookie acceptance, trusted ingress/client-IP policy and shared-network rate limits need deployment acceptance. Unit checks of cookie options and local HTTP browser flows cannot establish deployed TLS behavior.
- Managed SMTP/domain authentication, external mailbox delivery, bounce handling and operational alerting remain outside local Mailpit evidence.
- Platform Admin provisioning in production needs a reviewed operator procedure. The current role tool deliberately supports local environments only; there is no newly added public privilege-grant endpoint.
- Tenant isolation remains application-enforced; PostgreSQL row-level security was not added. New protected operations must use the shared authorization boundary.
- Authorization transactions serialize on user/organization rows. These changes are correctness regressions, not a claim of multi-replica load capacity; contention, ingress, restore and failover still need production-scale testing.
- Public-launch blockers in `FINAL_AUDIT.md`, including certificate-job recovery, incomplete moderation behavior, private participant access and unfinished product/operations capabilities, remain open unless explicitly closed by later evidence. No SSO, MFA, custom-role editor or replacement authentication system was introduced.

## Changed files

- `apps/api/src/auth/auth.service.ts`
- `apps/api/src/organizations/organization.service.ts`
- `apps/api/src/organizations/dashboard.service.ts`
- `apps/api/src/engagement/engagement.module.ts`
- `apps/api/src/engagement/engagement.service.ts`
- `apps/api/src/engagement/engagement.controller.ts`
- `apps/api/src/engagement/engagement.gateway.ts`
- `apps/api/src/registrations/registrations.service.ts`
- `apps/api/src/ticketing/ticketing.service.ts`
- `apps/web/src/components/dashboard/controls.tsx`
- `apps/api/test/auth.integration.ts`
- `apps/api/test/organizations.integration.ts`
- `apps/api/test/registrations.integration.ts`
- `apps/web/test/ui/auth-rbac.spec.ts`
- `docs/AUTHENTICATION.md`
- `docs/ORGANIZATIONS.md`
- `docs/FINAL_AUDIT.md`
- `docs/PHASE3_AUTH_RBAC.md`

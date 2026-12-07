# Organization verification — implementation and QA

Date: 2026-12-07 (Asia/Amman). Scope: the final organization verification business rules. This report does not supersede unrelated production gates or certify every platform feature.

## Implemented behavior

- Existing approval service extended with information requests, rejection, suspension, reinstatement, documented reasons, confirmed admin decisions and version/conflict checks.
- Type-specific institutional details/evidence, encrypted private storage, owner/admin-only access, secure file validation, CSRF protection, retention and deletion of expired payloads.
- Central backend approval restrictions plus the direct engagement path; ordinary attendee authentication and free registration remain independent.
- Existing organization settings/admin modal extended with necessary bilingual functional controls. Approved-only public profile and server-derived badge. No design-system, CSS, image, animation or technology-stack changes by this work.
- Status notifications reuse the existing in-app/outbox/BullMQ infrastructure. No real payment processing enabled.

Detailed policy and operational requirements: [ORGANIZATION_VERIFICATION.md](ORGANIZATION_VERIFICATION.md).

## Validation ledger

| Check | Executed result |
| --- | --- |
| Prisma client generation | PASSED |
| API build | PASSED; final checks below will record any later source changes |
| Dedicated real-HTTP approval/evidence integration | PASSED: 9/9, no skips; PostgreSQL/Redis/Mailpit; final dedicated run 87.87 seconds |
| API unit suite | PASSED: 14 files, 87 tests; includes a new evidence encryption/scope/tamper test and environment validation. A dependency-double HTTP fixture logged retention cleanup failure; the double has since been updated and is being rechecked. |
| Full integration regression | RUNNING / not yet acceptance evidence |
| Browser verification (English/Arabic, desktop/mobile, light/dark) | PENDING |
| Final frontend type check, production build and lint | PENDING |
| Local backup and restored upgrade rehearsal | PASSED: old records and original applied migration checksums matched after restoring/upgrading an owned isolated database |
| Local additive migration | PASSED: both pending migrations applied; all original table projections and the original 13 applied checksums preserved; 15 migrations now applied. No reset, record deletion or historical migration edit. |

Private execution logs and JSON exits are under `.local/org-verification/`; they are ignored and must not be published. Local evidence encryption key was generated in ignored environment configuration without exposing its value. Tests explicitly force Mailpit and blank SMTP credentials; no test mail is sent through the configured Gmail account.

The dedicated integration covers real account registration/verification and authorized admin bootstrap; self-approval/cross-tenant rejection; required dossier/evidence; direct publication by approved organizations; private file permissions; revoked admin and expired session rejection; malicious/oversize file rejection; idempotent uploads; additional-information requests; competing decisions; every nonapproved status; suspension persistence through owner edits; admin reinstatement; public projection/badge gating; and expiry/purge preserving historical approval. Existing attendee regression adds an attendee who owns an unverified organization and still registers for a free event.

Earlier failed attempts are retained, not counted as passes: PostgreSQL initially offline (9 tests never ran); an invitation-rate-budget test setup issue; transient 503 during an existing cover-image transaction under concurrent local load and dependent fixture failures; an expired-session test initially selected a different login session; and a unit attempt lost compiled output during a concurrent build. The final dedicated run passed after correcting fixtures/serializing execution without weakening runtime authorization, rate limits or credential validation.

## Changed files for this work

Some files already had staged edits and also received concurrent event-moderation/free-launch changes. Existing staged changes were preserved. The list below identifies files edited for organization verification; it is not an attribution of every line in the working tree.

| Area | Exact paths |
| --- | --- |
| Environment | `.env.example`; ignored local `.env` (dedicated key only) |
| Schema / new safe migration | `apps/api/prisma/schema.prisma`; `apps/api/prisma/migrations/20261207000100_organization_verification/migration.sql` |
| Existing approval workflow | `apps/api/src/organizations/approval.dto.ts`; `apps/api/src/organizations/approval.policy.ts`; `apps/api/src/organizations/approval.service.ts` |
| Organization / admin integration | `apps/api/src/organizations/organization.controller.ts`; `apps/api/src/organizations/organization.guards.ts`; `apps/api/src/organizations/organization.module.ts`; `apps/api/src/organizations/organization.service.ts`; `apps/api/src/organizations/platform.dto.ts`; `apps/api/src/organizations/platform.service.ts` |
| Private encryption / public safe projection | `apps/api/src/organizations/verification-crypto.ts`; `apps/api/src/organizations/public-organization.controller.ts` |
| Configuration / engagement authorization | `apps/api/src/config/environment.ts`; `apps/api/src/engagement/engagement.service.ts` |
| Existing status email infrastructure | `apps/api/src/auth/email.service.ts`; `apps/api/src/auth/email.templates.ts` |
| Frontend functional tools | `apps/web/src/components/organizations/verification-panel.tsx`; `apps/web/src/components/organizations/workspace.tsx`; `apps/web/src/components/platform/platform-tools.tsx` |
| Frontend routes / contracts | `apps/web/src/lib/organizations/approval-label.ts`; `apps/web/src/lib/organizations/proxy.ts`; `apps/web/src/proxy.ts`; `apps/web/src/app/[locale]/organizers/[slug]/page.tsx` |
| Shared contracts | `packages/types/src/approvals.ts`; `packages/types/src/organization-verification.ts`; `packages/types/src/index.ts` |
| API tests | `apps/api/test/approvals.integration.ts`; `apps/api/test/organizations.integration.ts`; `apps/api/test/registrations.integration.ts`; `apps/api/test/verification-crypto.test.ts`; `apps/api/test/environment.test.ts`; `apps/api/test/http.test.ts`; `apps/api/test/email-templates.test.ts` |
| Frontend tests / safe harness | `apps/web/test/organization-boundary.test.ts`; `apps/web/test/ui/publication-approvals.spec.ts`; `scripts/verify-integrations.mjs` |
| Documentation | `docs/ORGANIZATION_VERIFICATION.md`; `docs/ORGANIZATION_VERIFICATION_QA.md`; `docs/ORGANIZATION_EVENT_APPROVALS.md`; release-summary pointers in project/QA/audit/readiness docs |

No dependency additions, destructive database operations, deployment or paid transactions. Private scripts only create/drop explicitly owned disposable test databases and preserve a local backup.

## Remaining release requirements

- Staging verification against a real mail provider, sender-domain authentication and inbox receipt evidence remain unverified; Mailpit acceptance proves local delivery only.
- Production must configure the dedicated evidence key, runtime table privileges, secure backups/key recovery, expiry monitoring, backup retention/deletion and approved institutional-review/retention procedures. Key rotation/re-encryption automation is not implemented.
- Evidence is image-only; PDF support and automated registry/fraud checks are not implemented. Manual verification is mandatory; the badge is not a guarantee of event quality.
- Existing unrelated Phase12 production blockers remain. This task does not deploy the product or assert full production readiness.

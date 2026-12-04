# Authentication and Gmail SMTP update — 2026-12-04

Scope: the requested password rules, visibility controls, home navigation and confirmation-email configuration. Existing branding, layouts and application services remain in use. No database schema, migration history, account records or password hashes were changed by this implementation. Integration fixtures create their own disposable databases.

## Implemented changes

- Newly chosen registration/reset passwords require 8–12 Unicode characters, including a letter, a digit and a punctuation/symbol character, without whitespace/control characters. Frontend and backend share the same expression. Existing credentials retain their previous login behavior; users are not locked out by the new creation policy.
- Password and confirmation inputs have independent accessible reveal buttons, localized in Arabic/English with direction-aware placement. Existing form IDs, labels, validation and autocomplete remain connected to the actual inputs.
- Login and registration have a localized home button using the existing button component and locale routes.
- Gmail configuration is staged in the ignored `.env.smtp.local`. The helper verifies TLS/SMTP authentication before applying only SMTP settings to `.env`; missing/invalid credentials leave the active configuration unchanged. It neither sends email nor logs raw provider errors/secrets. The user subsequently selected `ventro.jor@gmail.com`; its TLS/SMTP authentication passed and its SMTP settings were saved to ignored `.env`.
- Account-verification and password-reset emails now have a centered original CID PNG logo, localized account labels, explicit single-use link validity, a clear action and an explanation for unexpected messages. The existing plain-text alternatives, secure single-use links, queue/outbox and Arabic RTL remain in use. The sender display name is VENTRO. Website UI is unaffected by these email-only changes.
- Integration/browser fixtures force or require local Mailpit, preventing synthetic test recipients from being sent through a future real SMTP account. Existing Nodemailer, Redis/BullMQ, outbox retries and email templates are reused; no dependencies were added.

## Email diagnosis and remaining prerequisite

At diagnosis the development environment had no SMTP overrides, so the existing defaults used Mailpit on 127.0.0.1:1025. Its inbox at http://127.0.0.1:8025 captures local messages and does not forward them to Gmail.

**VERIFIED:** Gmail TLS/SMTP authentication for `ventro.jor@gmail.com` succeeded; the helper applied only SMTP settings. The local API was subsequently started from the fresh build, loading the updated environment. The SMTP setup check itself sent no message. Real provider message acceptance and recipient inbox delivery remain **IMPLEMENTED BUT NOT VERIFIED**. See [Gmail setup](GMAIL_SMTP_SETUP.md) for credential rotation and the fresh resend procedure. Old Mailpit SENT messages must not be replayed in bulk. An App Password disclosed in chat must be replaced before production use; no credential value remains in source, reports or test fixtures.

No public deployment URL was supplied. `AUTH_APP_URL` retains its existing local default, http://127.0.0.1:3000. Links are usable on this machine; external recipients on other devices require an approved deployed HTTPS origin. No deployment was performed.

## Verification evidence

- **VERIFIED:** shared types build, API production build and web type checking passed.
- **VERIFIED:** the final root-workspace unit run passed **25 tests / 3 files** in **14.92 seconds**, covering password policy, authentication security and email templates; 14 exercise the new policy and legacy-login validation.
- **VERIFIED:** lint passed for the files involved in this change.
- Development browser run on the original port: 8 failed after the development preview stopped responding (`ERR_CONNECTION_REFUSED`); this was not a successful run.
- Owned isolated development preview: **7 passed, 1 failed** across Arabic/English, light/dark and desktop/mobile. The failure was the first English/light login case waiting 15 seconds for home navigation while the home route was still compiling (server recorded a 25.5-second cold render). The other seven cases passed visibility, value preservation, keyboard activation, independent confirmation controls, client-side rejection and home navigation checks. This run alone does not verify all eight cases.
- **VERIFIED:** five targeted API integration scenarios passed using real local PostgreSQL, Redis and Mailpit: registration/queued verification mail, legacy long-password login, single-use verification/resend, reset/session revocation and new-account team invitation. The first combined run returned 1 passed/36 skipped with the auth suite setup failing when Prisma migration deployment exceeded its 60-second child-process budget. The isolated auth retry passed all four selected scenarios (13 intentionally filtered out) in 70.09 seconds without changing deadlines. The invitation scenario passed in the first run. These results do not claim that the full integration suite was rerun.
- **VERIFIED:** after the email changes, the final isolated auth integration run passed **6 selected scenarios / 13 intentionally filtered out** in **77.12 seconds**: the four authentication scenarios above plus Arabic and English MIME checks for both verification and reset messages. The MIME checks verified the VENTRO sender name, real single-use links, plain text, RTL/LTR and a decodable 630×130 inline PNG logo. The invitation case passed separately, making seven distinct targeted integration scenarios. An earlier post-template attempt failed during the same 60-second Prisma setup budget (19 skipped); it is not counted as successful.
- **VERIFIED:** four generated email previews passed original-logo loading and horizontal-overflow checks (both email kinds in English/desktop and Arabic/390px mobile). The English verification and Arabic mobile reset screenshots were visually inspected. The first parallel preview attempt timed out taking an Arabic screenshot; the final serial preview run passed all four. These are Chromium previews, not verified rendering in every email client.
- **VERIFIED:** API test TypeScript checking and shared UI TypeScript checking passed. The final API production build after the email text changes also passed.
- **VERIFIED:** the normal root-workspace `pnpm --filter @ventro/web build` passed with Turbopack, including TypeScript and route generation. Two earlier builds inside the isolated dependency-junction snapshot (Turbopack and Webpack) did not finish and were stopped; they are not successful runs. No application build configuration or dependency was changed.
- **VERIFIED:** the final production-build Playwright run passed **8/8 cases** in **1.2 minutes**, covering Arabic/English, light/dark and desktop/mobile password visibility, keyboard activation, independent confirmation controls, invalid-password rejection, home links and overflow checks. Root production preview screenshots were inspected. The owned QA preview was stopped afterward.
- **VERIFIED:** final focused formatting and lint passed. Root API build and API-test TypeScript checking also passed after the last email changes.
- **VERIFIED:** the local application is running on loopback ports 3000/4000. Readiness checks passed for API health, English login and Arabic registration. These GET checks did not create an account or request real-recipient email. The app is a local production-build preview, not an external deployment.
- **VERIFIED:** an accidentally embedded App Password was found in the SMTP helper's validation error message and removed without changing unrelated edits. The final scan found **0** configured-SMTP-credential matches across **418** tracked/unignored repository files and **57** public production assets. SMTP configuration validated, and all non-SMTP environment values matched the pre-change snapshot.
- No Lighthouse scores, external SMTP acceptance or confirmed inbox delivery are claimed by this focused update. Earlier platform audit findings remain applicable.

Private command logs and browser artifacts are under ignored `.local/auth-mail/` and are not intended for publication.

## Files changed for this request

- `packages/types/src/password.ts`, `packages/types/src/index.ts`
- `apps/api/src/auth/auth.dto.ts`, `apps/api/test/password-policy.test.ts`
- `apps/api/src/auth/email.templates.ts`, `apps/api/src/auth/email.service.ts`
- `apps/web/src/components/auth/auth-form.tsx`, `packages/ui/src/icon.tsx`
- `apps/api/test/auth.integration.ts`, `apps/api/test/organizations.integration.ts`
- `apps/api/test/organization-browser-fixtures.mjs`, `apps/api/vitest.integration.config.mts`
- `apps/web/test/ui/auth.spec.ts`, `apps/web/test/ui/auth-controls.spec.ts`
- `scripts/verify-integrations.mjs`, `scripts/configure-gmail-smtp.mjs`
- `docs/GMAIL_SMTP_SETUP.md`, `docs/AUTH_EMAIL_UPDATE.md`
- Ignored local configuration: `.env.smtp.local`, `.env` (SMTP fields only; never commit credentials).

Concurrent changes to organization services, API infrastructure and marketing motion are outside this request; they have not been reverted or attributed to these fixes.

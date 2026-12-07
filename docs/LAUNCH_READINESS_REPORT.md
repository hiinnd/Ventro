# VENTRO launch-readiness report

## Organization verification update — 2026-12-07

Current business rules: [ORGANIZATION_VERIFICATION.md](ORGANIZATION_VERIFICATION.md). Exact tests, migration preservation evidence, changed files and remaining gates: [ORGANIZATION_VERIFICATION_QA.md](ORGANIZATION_VERIFICATION_QA.md). Ordinary attendees require no admin approval; restricted organizer operations require an approved organization. No per-event approval queue or paid transactions. Historical QA below does not substitute for the new verification ledger, and this update does not certify an external production launch.


## Current launch decision — Phase 12, 2026-12-04

**BLOCKED / NO-GO for an external controlled pilot or public launch.** No deployment or paid transactions were authorized or performed. Local implementation/tests are necessary evidence, not operating approval.

Read the current [final QA ledger](PHASE12_FINAL_QA.md) and [production gates with owners/evidence](PHASE12_PRODUCTION_GATES.md). They supersede older milestone gate lists below. Notifications/analytics and administration/manual subscription foundations now have connected implementations; actual payments remain INCOMPLETE and disabled.

Required first: resolve the observed registration500/support availability/live-update failures and obtain a green complete production-artifact browser run on a representative host. Current immutable-artifact result is63 passed/5 failed; the corrected event/admin follow-up is1 passed/4 failed/3 not run.136 API integration cases pass, but that does not override failed end-to-end acceptance.

Other pilot gates: approved HTTPS/domain/ingress/client attribution; private managed DB/Redis/restricted runtime credentials; verified SMTP sender/DNS/staging; monitoring/on-call; encrypted backup/PITR/matching-key recovery; trusted production admin provisioning; legal/privacy/support acceptance; capacity/physical-device checks. External mail verification remains user-deferred/BLOCKED. Guest private certificate download and event-specific staff assignment need scope decisions. Fresh mobile Performance60–74 misses90 (desktop96–99; A97–100; BP100; SEO69; max CLS0.03349). Prepared CI/configuration/docs do not mean remote execution or provisioned services.

Data-preservation acceptance is also INCOMPLETE: the main read-only comparison found three auth/email tables each1→0 during concurrent development.36 other table hashes and13 migrations match. Existing cleanup is consistent with the changes, but exact attribution is not established. Approve the implemented retention policy and rehearse with quiescent inputs; no reset/restore was used to manufacture equality.

Order: resolve or explicitly accept product gaps → provision and verify the operational gates after approval → run protected CI and full HTTPS staging journeys → approve the controlled pilot separately. Indexing, optional AI and payments remain disabled until their independent gates are complete.

## Historical Phase 16 snapshot

**Status: NOT READY FOR PUBLIC LAUNCH.** No production deployment, custom domain, payment integration, or real-world access was performed or confirmed.

## Technical status

The local QA suite, strict typing, linting, production builds, migrations, unit tests, integration tests, and focused browser regressions passed as recorded in [QA_REPORT.md](QA_REPORT.md). The audit also found a material mobile-performance gap and unconfigured production operations. Therefore Phase 16 is preparation/documentation only.

## Open launch gates

1. Fix and re-measure mobile performance/Arabic CLS against an agreed budget.
2. Finish Phase 12 notification delivery and preference experiences; verify retries with Mailpit/staging SMTP.
3. Finish or formally scope-defer Phase 13 administration/billing. Payments stay off.
4. Complete the deployment, security, privacy, backup/restore, monitoring, and incident requirements in the companion documents.
5. Approve legal operator/contact/policies, support process, pricing/terms if offered, and external security review.

## Controlled Jordan university-workshop pilot

### Goal

Validate organizer onboarding, event creation/publishing, participant registration, QR check-in, live engagement, certificate generation, and feedback in a limited real setting—not a public commercial launch.

### Scope and safeguards

- One named university/workshop partner, one organization, one training event, a small pre-agreed participant cap, named check-in staff, and a tested manual fallback list.
- Separate pilot/staging environment, pilot-only email sender, HTTPS domain, managed backups, staff access only, and no real payments.
- Explain participant data use, Passport visibility, certificate verification, and feedback collection before registration. Collect the minimum data.
- Rehearse organizer creation, registration deadline/capacity, ticket display, revoked-ticket denial, offline/manual fallback, polls/Q&A moderation, certificate eligibility, and support escalation.

### Success measures

- Organizer completes onboarding and publishes without engineering intervention.
- Sample participants complete registration and receive a valid ticket.
- Staff accept each valid QR only once and reject invalid/revoked tickets.
- Authorized participants can vote/ask questions; unauthorized event-room access is rejected.
- Eligible attendees receive a verifiable certificate; Passport privacy settings behave as selected.
- Capture organizer/staff/participant usability feedback and prioritize defects before expanding access.

### Pilot exit decision

The product owner, engineering owner, privacy owner, and workshop partner review incidents, support load, conversion/completion, performance, accessibility, and feedback. Public launch is a separate decision after all critical issues are resolved or explicitly accepted.

## Phase 9 readiness addendum — 2026-12-02

The current Platform Admin and subscription foundation is documented in [PHASE9_PLATFORM_BILLING.md](PHASE9_PLATFORM_BILLING.md), with verified status in [FINAL_AUDIT.md](FINAL_AUDIT.md). The older “administration/billing incomplete” gate now distinguishes implemented local administration/manual entitlement management from the still-unimplemented financial provider lifecycle. Phase 8 notification/analytics evidence is recorded separately in [PHASE8_NOTIFICATIONS_ANALYTICS.md](PHASE8_NOTIFICATIONS_ANALYTICS.md).

**Overall launch verdict remains NOT READY.** Payments stay disabled. A verified provider, approved commercial/tax/invoice requirements, secure provider-event handling and reconciliation are required before collecting money. Trusted production administrator provisioning, managed deployment/monitoring, secrets, backups/restore, external review, prior performance/reliability gates and the user-deferred external email staging remain outstanding. Local verification is not approval to deploy or launch.

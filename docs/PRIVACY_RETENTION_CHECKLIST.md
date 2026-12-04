# Privacy and data-retention checklist

## Observed implementation — 2026-12-04

The existing cleanup in `apps/api/src/auth/email.service.ts` is active behavior, not an approved business policy: it runs at dispatch tick0 and periodically. It deletes sessions expired more than one day ago; verification/reset tokens expired or used more than one day ago; terminal outbox rows created more than seven days ago; completed campaigns older than seven days; and audit rows older than90 days. It also clears expired guest ciphertext and cancels/clears expired pending/processing/failed outbox payloads. No new retention rule was introduced in Phase12.

During concurrent development, the read-only Phase12 before/after comparison found EmailOutbox, EmailVerificationToken and Session each1→0;36 other table hashes and13 migration histories match. Existing cleanup is consistent with those changes, but exact attribution is not proven. No main reset/restore was performed. Do not claim all records remained unchanged or recreate expired credentials to force a matching snapshot.

Before pilot, the privacy/security owner must approve the actual implementation's retention, audit preservation/incident hold and matching-key backup recovery. This checklist does not decide an appropriate legal retention period. Rehearse preservation in a quiescent isolated environment, as required by [PHASE12_PRODUCTION_GATES.md](PHASE12_PRODUCTION_GATES.md).

## Decisions required from the business/legal owner

- [ ] Identify data controller/legal operator, Jordan/MENA processing basis, privacy contact, and approved English/Arabic policy text.
- [ ] Define retention/deletion schedules for accounts, sessions, audit logs, invitations, registration answers, tickets/check-ins, questions/polls, certificates, Passports, uploads, backups, and email-delivery records.
- [ ] Define user rights workflow for access, correction, deletion, export, objection, and consent withdrawal.
- [ ] Approve processor agreements for hosting, email, monitoring, storage, AI, and payment providers.
- [ ] Establish breach assessment/notification ownership and timelines with counsel.

## Product safeguards to retain

- Passport visibility remains opt-in; do not reveal private profile, attendance, or certificate data without the applicable setting.
- QR payloads must remain opaque and exclude personal data.
- Audit logs and certificates require controlled retention: they can be security/legal evidence but must not be kept indefinitely by default.
- AI must remain disabled unless the provider, input classes, consent, retention, and review workflow are approved. Never transmit participant personal data without authorization.
- Pilot exports and feedback should use the minimum necessary data, restricted access, and a deletion date.

No retention period is assumed by this checklist; implementation must follow approved policy and applicable legal advice.

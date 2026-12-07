# Organization verification — current business rules

Policy date: 2026-12-07. Uses the existing `ApprovalService`, organization approval fields, Platform Admin, audit log, notification and email outbox. No second approval or authentication system. No deployment or payments authorized by this work.

## Attendees and publication

Ordinary attendees use normal registration, email verification, login, public browsing, free event registration and private tickets without administrator approval, including when they own an unverified organization. Organization creation creates a private unverified draft, without organizer publishing rights. Owners complete the institutional dossier and submit the existing approval request.

Only an active, email-verified `PLATFORM_ADMIN`, rechecked against the current database session and role, can decide. The existing operator-selected administrator bootstrap is unchanged; a mailbox name alone does not create a user, verify email or log anyone in.

Approved organizations publish directly after normal event/form validation, quota and moderation checks. **No per-event approval queue.** Event approval columns remain historical. Existing publication/change notices and platform event moderation remain. Public events/registration/live access require an approved, non-archived organization and an unblocked published event.

## Required dossier

All requests require institutional/legal name, uppercase country code, existing profile description (at least 20 characters), public reference website and contact email.

| Organization type                     | Additional details                                          | Required private evidence                         |
| ------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------- |
| Company, training provider, nonprofit | Organization registration number                            | Institutional registration certificate            |
| Educational institution               | Institutional affiliation / authorization                   | Institutional affiliation or authorization letter |
| Community, other organization         | Authorizing/sponsoring institution or community affiliation | Institutional organizer authorization letter      |

Do not collect personal identity cards, student IDs, passwords, payment credentials or unrelated personal information. Reviewers assess institutional legitimacy manually; uploading a file never verifies a claim automatically. Country input validates two uppercase letters, not jurisdiction-specific registry legitimacy. No registry integration, OCR or automated fraud adjudication is claimed.

## Status transitions

| State                 | Owner actions                                                   | Restricted operations / public badge |
| --------------------- | --------------------------------------------------------------- | ------------------------------------ |
| NOT_SUBMITTED, LEGACY | Complete profile/evidence, submit                               | Denied / absent                      |
| PENDING               | View; corrections invalidate the submitted review               | Denied / absent                      |
| INFORMATION_REQUIRED  | Read reason, correct, resubmit                                  | Denied / absent                      |
| REJECTED              | Read reason, correct, resubmit                                  | Denied / absent                      |
| SUSPENDED             | Read reason, supply evidence; cannot self-resubmit or unsuspend | Denied / absent                      |
| APPROVED              | Organizer operations within existing tenant RBAC                | Allowed / present                    |

Admins can approve pending requests, reject pending/information requests, request information, suspend, or explicitly reinstate a suspended organization after revalidating unexpired evidence. Decisions require a 5–500-character reason, explicit confirmation and the current version. Identity/evidence changes, submissions and decisions advance the version; stale/concurrent decisions conflict. Unchanged uploads/submissions remain idempotent.

Identity/reference/contact/logo/ownership/evidence changes invalidate approved or pending review. Rejected/information-required/suspended states and documented reasons survive owner edits. Legacy archive/event-suspension actions also suspend verification; **unarchiving does not restore approval**. Existing approved records are retained; migrations never invent approvals.

Backend approval checks cover event creation/editing/publication/forms, registration management/export, check-in, certificates, dashboard analytics, billing and AI organizer operations. Direct engagement organizer access is covered separately. Private settings/status remediation and access removal remain available. New invitations and role grants require approval. Attendee operations use the independent verified-account path.

## Private evidence and retention

- Static PNG/JPEG/WebP up to 2 MiB; Sharp decoding limited to 16 megapixels, normalized PNG at most 2400 pixels per side, stripped metadata. PDF, SVG, HTML, animated and undecodable files are rejected. No new dependencies.
- AES-256-GCM encrypted PostgreSQL binary payloads, using a separate 32-byte hex `ORGANIZATION_VERIFICATION_KEY`. Versioned authenticated data binds organization and document UUIDs. Missing key fails closed for uploads/downloads without blocking attendee authentication.
- Never public uploads or organization-list projections, logs, notification bodies or email attachments. Only current verified owners of the specific organization and current platform administrators may download. Other tenants/roles, expired sessions and revoked admin roles are denied.
- Attachment UUID filenames, `private, no-store`, `nosniff`, sandbox/no-resource CSP. Existing CSRF/origin/rate guards protect writes. Upload authorization is checked before decoding and again under the organization lock when saving.
- One active file per evidence kind, three kinds total. Replacement/owner removal deletes the old encrypted payload, retains minimal audit metadata and invalidates approved/pending review.
- Defaults: `ORGANIZATION_VERIFICATION_PENDING_DAYS=180`, `ORGANIZATION_VERIFICATION_DECISION_DAYS=90`, configurable 1–365 days. Decisions shorten expiry; resubmission does not extend an existing file. Replacement evidence starts a new pending period.
- Expired files are inaccessible immediately. Bounded startup/hourly cleanup deletes up to 100 expired payloads per run. Failures log no payloads. Large backlogs need more runs/operator monitoring. Metadata/decision history remains. Automatic expiry does not revoke a prior approval; reinstatement/new approval needs fresh evidence.
- These are product defaults, not a legal compliance determination. Operators must approve jurisdictional rules, backup expiry/deletion, access reviews, monitoring, incident handling and key recovery/rotation. Keep the key in managed secrets and recover it separately from encrypted backups. Replacing the key without controlled re-encryption makes old evidence unreadable; automated rotation is not included.

## Interfaces and notifications

Necessary controls use existing organization settings, Platform Admin modal, shared components/classes, bilingual copy and themes. No CSS/design-system or animation edits. Approved-only public profile: `/{locale}/organizers/{slug}`, backed by `GET /api/v1/public/organizations/{slug}`. Public projection includes only name, description, slug, website, identifier and server-derived verification flag. Registration numbers and evidence remain private. Suspension removes public access and badge.

Existing in-app notices and encrypted PostgreSQL email outbox/BullMQ handle status notices and retries. Pending requests notify eligible admins and acknowledge the owner's request. Decisions notify current active verified owners, with reasons. Worker permission/version/state checks cancel obsolete or unauthorized mail. Local Mailpit/provider acceptance does not prove real inbox delivery. Staging/provider/domain authentication remain release gates.

Exact validation results and changed-file inventory: [ORGANIZATION_VERIFICATION_QA.md](ORGANIZATION_VERIFICATION_QA.md).

# Organization and event publication approvals

> **Superseded policy, 2026-12-07:** current rules are in [ORGANIZATION_VERIFICATION.md](ORGANIZATION_VERIFICATION.md). There is no per-event approval queue. Unverified organizations cannot perform restricted organizer operations, including creating event drafts. The historical implementation description below is retained for audit history and is not the current specification.

This change retains the existing authentication system and workspace design. Ordinary participants can register normally. Organization membership and publication approval are separate: an owner can prepare drafts while the organization is awaiting review, but cannot make an event public without administrator approval.

## Selected administrator

The operator selected **ventro.jor@gmail.com**. No other mailbox is authorized by this selection. The local server setting `PLATFORM_ADMIN_BOOTSTRAP_EMAIL` reserves this exact normalized mailbox. It does not create an account, set a password, mark an email verified, or create a session.

When that mailbox completes the existing email verification flow, `AuthService.verifyEmail` atomically consumes the valid, unexpired token, verifies the active account, assigns `PLATFORM_ADMIN`, and records `PLATFORM_ROLE_CHANGED` with source `VERIFIED_OPERATOR_BOOTSTRAP`. Other addresses remain ordinary users. Registration input cannot supply a platform role. Invalid, expired, already consumed, or disabled-account credentials cannot activate this grant.

An already active, verified account can instead be provisioned with the existing local operator command:

```powershell
pnpm platform:admin --grant ventro.jor@gmail.com
```

The command refuses nonexistent or unverified accounts. Keep the bootstrap setting empty in environments where no mailbox has been explicitly authorized. To withdraw a pending authorization, clear this setting; to revoke an assigned role, use the existing revoke command as well. There is no public role-assignment endpoint.

## Review workflow

1. The organization owner saves a meaningful description, a public reference website, and a contact email, then uses **Request approval** in the existing organization settings page.
2. The organization becomes `PENDING`. Active, verified platform administrators receive deduplicated in-app and queued email notices linking to Platform Admin.
3. An administrator reviews the public identity and contact reference, records a reason, confirms the review, and approves or requests corrections. A normal owner, manager, participant, or foreign tenant cannot make this decision.
4. An approved organization's organizer prepares the existing Event Builder and registration form. The former publish operation submits the event for review; it does not claim publication. Draft form preparation remains available before event approval.
5. Platform Admin displays the submitted description, organization reference, contact details, schedule, location, speakers, sessions, registration fields, and uploaded cover through a protected image endpoint. Approval rechecks event validation, organization approval, moderation state, and subscription quota under the organization/event locks before publishing.
6. A rejection leaves the event unavailable to the public and exposes the reason in the organizer workspace. Corrections can be submitted again.

Public listing, detail, cover, registration form and registration submission require an approved event in an approved, non-archived organization. Check-in, participant engagement, poll launch and new certificate issuance also enforce publication approval. Public Passport results require approval; previously earned private history and stored ticket/certificate records are retained.

## Revision and concurrency controls

- Each submission has an increasing `approvalVersion`. Review decisions must name the current pending version; stale and competing decisions return conflict responses.
- Changes to organization identity/reference/contact/logo or its owners invalidate organization approval. Accepting an owner invitation or transferring ownership cannot retain another owner's prior approval. Platform Admin can inspect the current owners and their confirmed account emails. Locale and time zone alone do not change its identity review.
- Changes to event claims, category, visibility, capacity, deadline, schedule, speakers, sessions, cover or registration fields invalidate the previous event approval and unpublish a published revision. Identical saves retain the review.
- Requests, decisions and invalidations are recorded in the existing audit log. Participant update campaigns are queued after the revised event is approved. Cancellation remains available and continues using the existing cancellation workflow.
- Archive and moderation blocks override publication approval. Approval never silently removes a moderation block.
- `LEGACY` is an explicitly unreviewed database state and grants no publication access. Only `APPROVED` is accepted by the publication policy.

## Notifications and email

`APPROVAL_REQUESTED` and `APPROVAL_DECIDED` reuse the existing PostgreSQL notification/outbox, Redis and BullMQ delivery infrastructure. Keys include target, version, status and recipient, so repeating a pending request does not duplicate notices. Requests go to eligible platform administrators; decisions go to active, verified organization owners. These are transactional review notices.

The worker revalidates the target revision, current state and recipient permissions before sending. Obsolete or unauthorized queued notices are cancelled. Arabic RTL and English LTR templates reuse the existing VENTRO inline logo, escaped HTML, plain text and protected workspace links. Delivery history records provider acceptance and failures; acceptance is not proof of inbox delivery.

## Database and operational boundaries

Migration `20261205000000_publication_approval` adds review fields, enums, indexes and nullable reviewer/requester relations. It does not delete data or rewrite historical migrations, and never labels existing organizations/events as approved. Existing unreviewed content must be submitted for review. At the inspected local baseline there were no events, registrations or tickets to interrupt.

Manual review reduces publication abuse; it is not an identity guarantee. Administrators still need to check references and event claims, respond to reports through the existing moderation tools, and protect their own accounts. Actual hosting, HTTPS, monitoring, backup recovery, staging email and production administrator provisioning remain separate launch gates. No deployment or paid transaction was enabled.

Execution results and remaining acceptance gates are recorded in the final audit and QA reports. A file or an implemented endpoint alone is not verification evidence.

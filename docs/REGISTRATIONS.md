# Dynamic registration

Phase 8 persists a per-event `RegistrationForm`, ordered `FormField` records, `Registration`, and `RegistrationAnswer`. Form schemas are validated server-side: keys are unique, choice fields require options, and conditional rules must refer to known fields.

Registration submission validates the published public event and published form inside a database transaction. The event row is locked with `FOR UPDATE` before the registration deadline and confirmed-capacity count are read. The database has a unique `(eventId, userId)` constraint; this and the lock prevent duplicate registrations and capacity overbooking under concurrent requests.

Answers are validated only against visible form fields. Required text, email, number, date, consent, select/radio and checkbox values are all enforced on the backend. Organizer reads remain tenant-authorized through the event's organization, while an attendee can retrieve only their own registrations.

## Confirmation, ticket, and email

VENTRO supports two explicit paths. **Guest registration** requires the attendee's name and email but no session; it creates an accountless registration and delivers the ticket/QR by email. **VENTRO Account registration** requires a verified session; it links the registration to that account so its tickets, certificates, and Event Passport remain available together. Existing session-based clients default to the account path for compatibility; anonymous requests must explicitly choose `GUEST`.

Every successful registration transaction creates its ticket. Account registration also records an in-app `REGISTRATION_CONFIRMED` notification and a preference-aware encrypted `EmailOutbox` entry. A guest has no account notification or account ticket page: the confirmation screen accurately tells them to retain the email. An account attendee can immediately open their ticket and QR code at `/[locale]/tickets`.

The localized EN/AR confirmation email has the event, date/time, location type, and an inline QR image. Account emails add an account-ticket link; guest emails intentionally do not contain account access. Its QR payload is only the ticket's opaque UUID credential (`ventro:ticket:<credential>`): it contains no attendee name, email, or other personal data. The credential is still checked server-side by the authorized check-in flow. If an account holder disables `NotificationPreference.registrationEmail`, the ticket remains available in the account but no email is queued; guest tickets always queue their delivery email.

Development delivery uses Mailpit. The existing leased SMTP outbox worker retries transient delivery failures and clears encrypted payload material after successful handoff. A production SMTP provider/domain is still an operational configuration requirement; a queued local email is not represented as a real external delivery.

## Phase 4 update — 2026-11-24

Guest and account methods use the same transaction, typed form validation, capacity/deadline decision, answer/ticket creation and outbox. Current account identity is re-read under the session lock. A shared organization lock precedes the event lock; edits/state changes use the corresponding locks. Both `(eventId, userId)` and canonical `(eventId, attendeeEmail)` uniqueness are database-enforced. Conflicts do not create a second ticket.

Schema validation now checks choice uniqueness, rule shape/type/targets and cycles. Visibility is evaluated from validated visible values, including typed consent/number/checkbox conditions. Hidden stale answers cannot drive dependencies and are not stored; unknown answers are rejected. Dates, email, phone syntax, finite numbers, required whitespace and unchecked optional consent are checked consistently on server and client. An empty numeric input no longer becomes zero. Empty custom forms are valid because registration identity is collected separately.

The current form editor keeps focus while typing keys, updates renamed dependencies and preserves existing answered field identities. Saving a published schema updates it atomically; this is not a separate versioned draft. Listing/export uses stable tie-breakers. The BFF allowlists routes and queries, checks response contracts and bounds UTF-8 request bytes before JSON decoding. Cancelled registrations retain accessible, truthful confirmation/history states and revoked tickets.

The existing management UI is preserved: list/search/status/pagination/CSV and event-wide cancellation; no individual cancellation button was introduced. Public registration still requires a public published event. Guest ownership proof/claim/recovery, long-link redaction, external provider acceptance and other launch gates remain explicit in [PHASE4_EVENTS_REGISTRATION.md](PHASE4_EVENTS_REGISTRATION.md).

## Phase 5 email update — 2026-11-25

Registration now saves the participant's locale and commits a deduplicated confirmation intent referencing the registration. HTML and plain text include participant/organizer, the explicit IANA time zone, venue/online instructions, ticket identifier, logo, optional cover, actual CID QR and secure ticket access. Guest copy no longer assumes an account. Provider acceptance metadata is distinct from inbox delivery.

The existing guest capability is additionally encrypted at rest for later transactional messages, remains hash-checked and scoped to its ticket, and is cleared on account claiming/revocation/cancellation. A still-valid link is reused. An already-expired active guest capability can be reissued by an eligible transactional email; its expired predecessor stays invalid. Historical valid links without encrypted material retain original-confirmation fallback. This is not a new guest recovery page or account system.

Event changes/cancellation, scheduled reminders and completed certificate generation now produce durable email intents. Status/preference checks, bounded retries, renewable/fenced email leases, certificate reconciliation and SMTP acceptance evidence are described with test results and rollout limits in [PHASE5_EMAIL_TICKETS_CHECKIN.md](PHASE5_EMAIL_TICKETS_CHECKIN.md). Website and ticket designs remain unchanged. External staging verification is deferred by the user's instruction.

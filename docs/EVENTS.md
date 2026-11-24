# Event management

Phase 7 introduces organization-owned events, categories, speakers, agenda sessions, and cover media. All organizer endpoints use the authenticated session and the organization in the URL is verified against a live membership on the server; it is never accepted as a client authority claim.

`OWNER` and `EVENT_MANAGER` may create and edit drafts. Both may publish when server-side completeness and scheduling checks pass. Only an Owner may unpublish or cancel, so a published program cannot silently disappear through a lower-privilege account.

Public discovery reads only `PUBLISHED` + `PUBLIC` events. Drafts, private events, unpublished events, and cancelled events have no public representation. Every state change, duplicate, draft save, and cover update writes an organization audit entry within the corresponding transaction.

The initial cover storage follows the bounded organization-logo model: a PNG/JPEG/WebP upload is decoded, re-encoded as PNG, constrained to a 1600×900 cover and 700 KiB, then stored as bytes in PostgreSQL. Object storage can replace this bounded path later without changing event authorization.

Publishing rejects incomplete essentials, invalid dates, registration deadlines after the start, missing required venue/online location, sessions outside the event window, overlapping sessions, and session end-before-start values. Draft saving retains partial work; public visibility alone never publishes an event.

## Phase 4 update — 2026-11-24

Event mutations and form publication now take the same event lock used by booking. Capacity reductions cannot undercut confirmed registrations. Cancelling an event also cancels its confirmed registrations and revokes its tickets in that transaction, retaining historical records and answers. Unpublishing hides public access without erasing registrations.

Draft date clearing is explicit; published schedule requirements remain enforced. Speaker IDs survive edits and builder session selections follow speaker removal. Duplication copies schedule, speakers/sessions, cover and a draft form; attendee data and credentials are never copied. Covers reject SVG/unsupported/animated inputs, and archived organizations cannot expose public cover media.

No visual redesign or schema/migration change was made. [PHASE4_EVENTS_REGISTRATION.md](PHASE4_EVENTS_REGISTRATION.md) records the final acceptance evidence and exact limits; initial implementation or historical QA alone is not proof of current functionality.

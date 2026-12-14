# Release v0.4.0 runbook (draft, slice 1)

Applies after every v0.3.0 step (`docs/RELEASE-v0.3.0.md`) is live.

## 1. Migrations

| #   | File                               | When          | What                                                                                                                                                                                                                                                   |
| --- | ---------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `20261214090000_followup_composer` | before deploy | Follow-up drafts per lead + channel (email, WhatsApp, SMS, LinkedIn), draft versions, outcome events, reminders; backfills old drafts and sent/replied markers; replaces `save_followup_draft`. Additive for the old build. Needs `lock_session_tree`. |

Step 1 drops and re-adds the `followup_drafts` channel check and swaps its unique index from `(session_id)` to `(session_id, channel)`; `followup_drafts` is small, run it with the file's `lock_timeout = '5s'` in one transaction. Its new foreign keys briefly lock writes to `sessions`, `bookings` (trigger) and `auth.users`. The file has a `BEGIN ROLLBACK` header; rolling back keeps only the oldest draft per lead.

The v0.3 build keeps working on the new schema: it never reads the new tables, `save_followup_draft` keeps its signature, and `mark_followup_sent` still updates `followup_drafts.sent_at`.

## 2. Kill switch

`FOLLOWUP_COMPOSER_ENABLED` (default off). Off: the v0.3 Reach by dock, no Today reminders, and `POST /api/sessions/[id]/followup/compose` answers 404. Turn it on per environment after the migration; turn it off to fall back during an event. Reminders already set stay in the database and reappear when it is on again.

## 3. Not in this slice

Reminder email (waits for Resend DNS), legal pack (Art. 14 notice, PECR opt-out line), refine spend ledger (uses the per-rep daily count `followupRefine`, 60/day).

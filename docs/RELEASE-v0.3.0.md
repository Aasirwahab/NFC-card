# Release v0.3.0 (from live v0.2.2)

Nothing here has been run against the hosted database. Every step is for a human to do, in order.

## 1. Migrations

Fifteen new files since the `v0.2.2` tag, all in `supabase/migrations/`. Apply them in the order below, one at a time (see section 4 on history drift). Every file starts with `set local lock_timeout = '5s'` where it alters a busy table: if one fails on the timeout, rerun it. Check constraints are added `NOT VALID` and validated in `20261209092000`; backfills run in batches.

| #   | File                                                   | When                                    | Notes                                                                                                                                                                                                                                                                                                                                  |
| --- | ------------------------------------------------------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `20261208090000_showcase_revoke_grants`                | before deploy                           | Revokes API-role writes on showcase tables. App uses the service role, so v0.2.2 is unaffected.                                                                                                                                                                                                                                        |
| 2   | `20261208100000_early_access_retention`                | before deploy                           | Replaces `purge_expired_sessions`; purges unapproved pilot requests idle 12 months (approved rows kept).                                                                                                                                                                                                                               |
| 3   | `20261208110000_pitch_ratings_session_owner`           | before deploy                           | Drops and recreates one RLS policy (second layer only).                                                                                                                                                                                                                                                                                |
| 4   | `20261208120000_prospect_visit_token`                  | before deploy                           | Adds nullable `sessions.prospect_visit_token_hash` (constraint NOT VALID).                                                                                                                                                                                                                                                             |
| 5   | `20261208141000_prospect_removal_notice`               | before deploy                           | New table `prospect_removals` and `prospect_remove_session`.                                                                                                                                                                                                                                                                           |
| 6   | `20261208160000_unlinked_bookings_retention`           | before deploy                           | Replaces `purge_expired_sessions`; also purges unlinked bookings after 12 months.                                                                                                                                                                                                                                                      |
| 7   | `20261208170000_enrichment_revision_lifecycle`         | before deploy                           | Replaces `save_session_details` (and related). Grants preserved.                                                                                                                                                                                                                                                                       |
| 8   | `20261208170001_serialize_booking_deliveries`          | before deploy                           | Replaces `record_booking` and `purge_expired_sessions`. Grants preserved.                                                                                                                                                                                                                                                              |
| 9   | `20261209090000_grandfather_pitch_approvals`           | before deploy                           | Defines `enable_review_before_live(uuid)` (renamed from `grandfather_pitch_approvals` by lane Q; the file name is unchanged). service_role only. Called when a rep turns on "review before live".                                                                                                                                      |
| 10  | `20261209091000_prospect_requests_international_phone` | before deploy                           | Replaces the contact-format check (NOT VALID) to accept E.164 numbers. Existing rows are not scanned until step 11.                                                                                                                                                                                                                    |
| 11  | `20261209092000_validate_prospect_constraints`         | before deploy, right after 10 (and 4)   | `VALIDATE CONSTRAINT` for the two NOT VALID constraints. Scans rows without blocking writes.                                                                                                                                                                                                                                           |
| 12  | `20261209093000_prospect_request_alert_index`          | before deploy, and before step 14       | Builds the partial index on unalerted open requests. Out of timestamp order on purpose: it must exist before the alert backfill runs.                                                                                                                                                                                                  |
| 13  | `20261209094000_prospect_erasure_state`                | before deploy                           | Adds `sessions.erasure_requested_at`, `cards.prospect_details_removed`, `card_leads.visitor_token_hash`, notice columns (`status`, `session_id`, `visitor_token_hash`) and the `erased_booking_uids` tombstone table. Old code ignores all of it.                                                                                      |
| 14  | `20261208140000_prospect_request_alert_sent`           | **immediately before deploy (minutes)** | Adds `alert_sent_at`, backfills it, adds `queue_request_alerts`. See the cutover order below.                                                                                                                                                                                                                                          |
| 15  | `20261209095000_prospect_erasure_functions`            | **immediately before deploy, with 14**  | Replaces `delete_session`, `prospect_remove_session`, `replace_prospect_request`, `record_booking`, `purge_expired_sessions`; drops and recreates `save_card_lead` with a new argument; adds `restore_prospect_removal`. Old code calling the old `save_card_lead` fails until the new build is live, so keep the gap to deploy short. |

Timestamp order puts 14 before 9 to 13; apply in the order of the table (it is only the alert pair, 14 and 15, that are time-critical).

Alert cutover order: (a) deploy nothing yet, and drain the old workers (no `notify_contact` jobs running or queued: `select count(*) from jobs where type = 'notify_contact' and status in ('queued','running')` is 0); (b) apply 12 and 13; (c) apply 14 and 15 back to back; (d) promote the new deployment at once. Migration 14 treats a request as already alerted if a `request_alert_sent` event exists for its session after the request was created (old events have no `consent_at`), so an old worker that was still draining would otherwise cause a repeat email. Requests older than the cutover with no such event stay open and are alerted by the new sweep.

After deploy: check `select count(*) from prospect_requests where alert_sent_at is null and status = 'open'` is 0 or small and falling.

## 2. Environment and settings

Check these in Vercel (Production) before promoting. Settings only reach a build made after they were saved, so redeploy after changing any.

- `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`: required in production. Rate limits, daily spend budgets and the once-a-day claim depend on it. The app now degrades (per-instance caps) on an outage, but must not boot without it.
- `ALLOWED_ORIGINS`: optional. Comma-separated https URLs. The app URL and its www/apex twin are always allowed for POST `/visit` and `/remove`. Add any other custom domain here. Previews are not allowed.
- `CONTROLLER_CONFIRMED` is a code constant in `app/(marketing)/privacy/page.tsx`, not an env var. Zaid supplies the registered company name; a developer sets `CONTROLLER` to it, flips the constant to `true`, and redeploys.
- Email: `RESEND_API_KEY`, `EMAIL_FROM` (a verified sender) and `STAFF_EMAILS` must be set. Without them no alert, notice or staff email goes out.
- Models: real `MODEL_PITCH`, `MODEL_CHAT` and `MODEL_VISION` ids (not placeholders), each checked against the provider.
- `CAL_WEBHOOK_SECRET`: set, and at least 32 characters (UNVERIFIED that code enforces a length; the schema only requires it to be a string). Without it `/api/webhooks/cal` answers 503 and bookings are not linked. It must match the secret in Cal.com.
- Supabase Auth settings: add `https://<app domain>/update-password/confirm` (and the www twin, if used) to Authentication, URL Configuration, Redirect URLs. Without it forgot-password links fail.
- `NEXT_PUBLIC_APP_URL`: the canonical domain, https.

## 3. Pre-deploy backup

Do this immediately before migration 14, and before the first migration if they are not applied together.

- Supabase Pro: confirm a daily backup from the last 24 hours exists (Dashboard, Database, Backups), or take a point-in-time marker.
- Otherwise: `pg_dump "$DIRECT_DB_URL" --format=custom --file=insignar-pre-v0.3.0.dump` from a trusted machine (the connection string is a secret: do not paste it into notes).
- Record the current Vercel production deployment URL (the v0.2.2 build) for rollback.

## 4. Hosted migration-history drift

The versions recorded in the hosted `supabase_migrations.schema_migrations` differ from the filenames in git for 18 migrations. Do not run `supabase db push`: it will try to reapply or refuse.

Either:

1. Apply the files above one by one through the Supabase MCP `apply_migration` or the SQL editor, checking each result. Record them in the history table by hand only if you want `db push` to work later.
2. Or reconcile first: `supabase migration list` against the linked project, then `supabase migration repair --status applied <version>` for each hosted-only version that git names differently (and `--status reverted` for ones that exist only on the hosted side), until the lists match. Then `supabase db push --dry-run` must list only the new files.

## 5. Smoke test (after deploy, production URL)

1. `GET /api/health` is 200.
2. Open a real prospect page `/c/<code>` on both the apex and www hosts. It loads, and the visit call (POST `/visit`) is not 403.
3. Submit a callback request on the page. The rep gets exactly one alert email. Reload: no second alert within 2 minutes (cron cycle).
4. "Remove my details" on that page: 200, the page shows it removed, the rep sees a pending removal notice with a Restore action.
5. Book through Cal.com: the booking links to the session (webhook 200, no 503).
6. Ask the chat a question on a prospect page: an answer returns.
7. Phone card: open a phone card, submit the share form; the lead reaches the rep.
8. Rep sign-in, then forgot password: the email link opens `/update-password/confirm` and sets a password. This needs Supabase custom SMTP or an email hook (the built-in mailer is too limited), `/update-password/confirm` in the redirect URLs, and the link opened in the same browser that asked for it.
9. Rep capture: scan a card (vision) or save a note (AI budgets work).
10. Inbox delivery: the rep alert, a removal notice and a staff email each arrive in a real inbox, not spam.
11. A real pitch: register a card for a real company; the pitch generates with the real `MODEL_PITCH`.
12. A non-UK request: submit a callback request with a non-UK E.164 number; it is accepted and alerts the rep.
13. Removal grace: press "Remove my details" on a test page; it disappears at once, the rep sees a pending notice, "Restore" brings it back, and a second removal can be left to the purge after seven days.
14. Logs: no `redis_degraded`, `rate_limit_unavailable` or `budget_limiter_unavailable` events.

## 6. Rollback

- App: Vercel, Deployments, find the v0.2.2 production deployment, Instant Rollback (or "Promote"). Do this first; it takes seconds.
- Database: the new tables and columns are additive and old code ignores them, but two things are not clean rollbacks: step 15 drops the old `save_card_lead` signature, and several steps replace functions. A rollback of the app leaves the new DB behaviour in place unless you restore the old definitions. Restore sources:
  - `purge_expired_sessions`: `20261208170001_serialize_booking_deliveries.sql`.
  - `record_booking`: `20261208170001_serialize_booking_deliveries.sql`.
  - `delete_session`: `20260928090000_followup_and_retention.sql`.
  - `prospect_remove_session` (3 arguments): `20261208141000_prospect_removal_notice.sql`.
  - `replace_prospect_request`: `20261114110000_prospect_requests.sql`.
  - `save_card_lead` (10 arguments, needed by v0.2.2 code): `20261204110000_card_leads.sql` (drop the 11-argument one first).
  - `save_session_details` and related (step 7): the migration its header names. Step 3 policy: `20260922090000_rep_pitch_review.sql`. Step 1: its header has the `grant`. Step 10 constraint: recreate the previous `prospect_requests_contact_format` from the migration that defined it.
- Sessions already marked pending erasure stay hidden, and the purge (if the new `purge_expired_sessions` stays) still deletes them after seven days. Restoring the old purge function stops that, leaving them hidden indefinitely.
- Steps 2, 6 and 15 may delete data (pilot requests idle 12 months, unlinked bookings older than 12 months, sessions pending erasure over seven days) when the purge cron next runs. That cannot be undone except from the backup in section 3.
- Additive objects have `drop` statements in their file headers, and are only needed for a clean schema; leaving them is harmless.

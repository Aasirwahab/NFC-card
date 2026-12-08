# Release v0.3.0 (from live v0.2.2)

Nothing here has been run against the hosted database. Every step is for a human to do, in order.

## 1. Migrations

Ten new files since the `v0.2.2` tag, all in `supabase/migrations/`. Apply in filename order, one at a time (see section 4 on history drift).

| #   | File                                           | When                                                 | Notes                                                                                                                                                                                                                                                                         |
| --- | ---------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `20261208090000_showcase_revoke_grants`        | before deploy                                        | Revokes API-role writes on showcase tables. App uses the service role, so v0.2.2 is unaffected.                                                                                                                                                                               |
| 2   | `20261208100000_early_access_retention`        | before deploy                                        | `create or replace purge_expired_sessions`; also purges pilot requests idle 12 months (approved rows kept).                                                                                                                                                                   |
| 3   | `20261208110000_pitch_ratings_session_owner`   | before deploy                                        | Drops and recreates one RLS policy (second layer only; app writes via service role).                                                                                                                                                                                          |
| 4   | `20261208120000_prospect_visit_token`          | before deploy                                        | Adds nullable column `sessions.prospect_visit_token_hash` (constraint added NOT VALID, then validated).                                                                                                                                                                       |
| 5   | `20261208141000_prospect_removal_notice`       | before deploy                                        | New table `prospect_removals` and function `prospect_remove_session`.                                                                                                                                                                                                         |
| 6   | `20261208160000_unlinked_bookings_retention`   | before deploy                                        | `create or replace purge_expired_sessions`; also purges unlinked bookings after 12 months.                                                                                                                                                                                    |
| 7   | `20261208170000_enrichment_revision_lifecycle` | before deploy                                        | `create or replace save_session_details` (and related). Grants preserved.                                                                                                                                                                                                     |
| 8   | `20261208170001_serialize_booking_deliveries`  | before deploy                                        | `create or replace record_booking`. Grants preserved.                                                                                                                                                                                                                         |
| 9   | `20261209090000_grandfather_pitch_approvals`   | before deploy                                        | New function, explicitly revoked from `public, anon, authenticated`, granted to `service_role`. Only called when a rep turns on "review before live".                                                                                                                         |
| 10  | `20261208140000_prospect_request_alert_sent`   | **immediately before the deploy, minutes not hours** | Adds `prospect_requests.alert_sent_at`, backfills existing rows as already alerted, adds `queue_request_alerts` and an index. If applied hours early, the old code keeps writing requests with null `alert_sent_at`, and the new cron then re-alerts them (duplicate emails). |

File order is by timestamp, so migration 10 sorts before 5. It is safe to apply it out of order, last, because it touches different objects. Apply it right before promoting the deployment, and run the migrations 1-9 earlier.

After deploy: nothing further to apply. Check `select count(*) from prospect_requests where alert_sent_at is null and status = 'open'` is 0 or small and falling.

## 2. Environment and settings

Check these in Vercel (Production) before promoting. Settings only reach a build made after they were saved, so redeploy after changing any.

- `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`: required in production. Rate limits, daily spend budgets and the once-a-day claim depend on it. The app now degrades (per-instance caps) on an outage, but must not boot without it.
- `ALLOWED_ORIGINS`: optional. Comma-separated https URLs. The app URL and its www/apex twin are always allowed for POST `/visit` and `/remove`. Add any other custom domain here. Previews are not allowed.
- `CONTROLLER_CONFIRMED`: confirm it is set to the value the legal/privacy work requires. UNVERIFIED: this branch has no reference to it, so its definition lives in another lane; check where it is read before release.
- `CAL_WEBHOOK_SECRET`: set, and at least 32 characters (UNVERIFIED that code enforces a length; the schema only requires it to be a string). Without it `/api/webhooks/cal` answers 503 and bookings are not linked. It must match the secret in Cal.com.
- Supabase Auth settings: add `https://<app domain>/update-password/confirm` (and the www twin, if used) to Authentication, URL Configuration, Redirect URLs. Without it forgot-password links fail.
- `NEXT_PUBLIC_APP_URL`: the canonical domain, https.

## 3. Pre-deploy backup

Do this immediately before migration 10, and before the first migration if they are not applied together.

- Supabase Pro: confirm a daily backup from the last 24 hours exists (Dashboard, Database, Backups), or take a point-in-time marker.
- Otherwise: `pg_dump "$DIRECT_DB_URL" --format=custom --file=insignar-pre-v0.3.0.dump` from a trusted machine (the connection string is a secret: do not paste it into notes).
- Record the current Vercel production deployment URL (the v0.2.2 build) for rollback.

## 4. Hosted migration-history drift

The versions recorded in the hosted `supabase_migrations.schema_migrations` differ from the filenames in git for 18 migrations. Do not run `supabase db push`: it will try to reapply or refuse.

Either:

1. Apply the ten files above one by one through the Supabase MCP `apply_migration` or the SQL editor, checking each result. Record them in the history table by hand only if you want `db push` to work later.
2. Or reconcile first: `supabase migration list` against the linked project, then `supabase migration repair --status applied <version>` for each hosted-only version that git names differently (and `--status reverted` for ones that exist only on the hosted side), until the lists match. Then `supabase db push --dry-run` must list only the ten new files.

## 5. Smoke test (after deploy, production URL)

1. `GET /api/health` is 200.
2. Open a real prospect page `/c/<code>` on both the apex and www hosts. It loads, and the visit call (POST `/visit`) is not 403.
3. Submit a callback request on the page. The rep gets exactly one alert email. Reload: no second alert within 2 minutes (cron cycle).
4. "Remove my details" on that page: 200, the page shows it removed, the rep sees the removal notice.
5. Book through Cal.com: the booking links to the session (webhook 200, no 503).
6. Ask the chat a question on a prospect page: an answer returns.
7. Phone card: open a phone card, submit the share form; the lead reaches the rep.
8. Rep sign-in, then forgot password: the email link opens `/update-password/confirm` and sets a password.
9. Rep capture: scan a card or save a note (AI budgets work).
10. Logs: no `redis_degraded`, `rate_limit_unavailable` or `budget_limiter_unavailable` events.

## 6. Rollback

- App: Vercel, Deployments, find the v0.2.2 production deployment, Instant Rollback (or "Promote"). Do this first; it takes seconds.
- Database: all ten migrations are additive for v0.2.2 code, which does not read the new objects, so the old app runs on the new schema. Nothing needs undoing for a rollback.
- Not purely additive (these change behaviour that old code also triggers):
  - Migrations 2, 6, 7, 8 replace functions (`purge_expired_sessions`, `save_session_details`, `record_booking`). Undo by recreating the previous definition from the file the migration names in its header (the earlier migration that defined it).
  - Migration 3 replaces an RLS policy: recreate it from `20260922090000_rep_pitch_review.sql`.
  - Migration 1 revokes grants: its own header has the `grant` to undo it.
  - Migration 2 and 6 may delete data (pilot requests idle 12 months, unlinked bookings older than 12 months) when the purge cron next runs. That cannot be undone except from the backup in section 3. Old purge code would not have deleted them.
- Additive objects (4 `prospect_visit_token_hash`, 5 `prospect_removals`, 9 function, 10 `alert_sent_at`) have `drop` statements in their file headers, and are only needed if you want a clean schema; leaving them is harmless.

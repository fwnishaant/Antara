# Deploying ANTARA (Supabase + Vercel, free tiers)

This guide takes the app from a fresh clone to a public URL with a real database, a protected
dashboard, a read-only demo login, and real Razorpay **test** checkout. Every service used here
has a free tier; no card is needed.

> Without any of this, `npm run dev` still works: no keys means in-memory data, no login, and the
> built-in payment simulator.

## 1. Supabase (database + login)

1. Create a project at [supabase.com](https://supabase.com) (sign in with GitHub). Pick the
   region closest to your users, and set the same region for the server in `vercel.json`
   (`"regions": ["bom1"]` matches Supabase's Mumbai region). If they differ, every database query
   crosses the world and pages feel slow. When asked, keep **Enable Data API** on, leave
   **Grant API access to new tables automatically** off, and turn **Enable RLS on new tables** on.
2. **Create the tables**: open *SQL Editor → New query*, paste the whole of
   `supabase/migrations/20261205000000_phase3_schema.sql`, click **Run**, and confirm the warning
   about destructive operations. Expect "Success. No rows returned".
   Then do the same with `supabase/migrations/20261210000000_phase4.sql` (Phase 4: experiment
   report, live-stream index, recovery-claim fixes), then
   `supabase/migrations/20261211000000_phase4_minors.sql` (safer number casts in the report, an
   events index), then `supabase/migrations/20261212000000_phase6.sql` (Phase 6: the
   `purge_old_data` retention function), then `supabase/migrations/20261213000000_phase6_minors.sql`
   (a purge that one malformed date can't stop). All are safe to run again.
3. **Keys**: *Project Settings → Data API* (Project URL) and *Project Settings → API Keys*
   (publishable key `sb_publishable_…`, secret key `sb_secret_…`). Put them in `.env.local`:

   ```
   NEXT_PUBLIC_SUPABASE_URL=https://<project-id>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_...
   SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
   ```

   The secret key bypasses row level security: keep it in `.env.local` and Vercel only.

## 2. Secrets the app generates for itself

```
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

Run it twice and put the results in `.env.local`:

```
DEMO_VIEWER_PASSWORD=<first value>    # password of the shared read-only demo account
CRON_SECRET=<second value>            # protects the nightly reset
```

## 3. Accounts

1. **Your merchant login**: Supabase → *Authentication → Users → Add user → Create new user*,
   your email and a strong password, **Auto Confirm User** on.
2. In the project folder:

   ```
   npm run auth:setup                                  # creates the demo viewer account
   npm run auth:setup -- --merchant you@example.com    # makes your user the merchant
   ```

   Both print a line starting with `ok:`.

## 4. First data load

Start the app (`npm run dev`) and, in a second terminal, run `npm run db:seed`. It calls the
app's own reset route with `CRON_SECRET` and fills the database with the demo seed data.
`/api/health` should now report `"storage": "supabase"`.

## 5. Vercel

1. Sign in at [vercel.com](https://vercel.com) with GitHub, **Add New → Project**, import the
   repository. Framework: Next.js (detected).
2. **Environment Variables** — add each of these (values from `.env.local`):

   | Name | Notes |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | publishable key |
   | `SUPABASE_SERVICE_ROLE_KEY` | secret key — server only |
   | `DEMO_VIEWER_PASSWORD` | |
   | `CRON_SECRET` | Vercel sends it to the cron route automatically |
   | `GEMINI_API_KEY` | optional — live AI |
   | `AI_MODE` | `live` to start with AI on |
   | `NEXT_PUBLIC_APP_URL` | your Vercel URL, e.g. `https://antara.vercel.app` |
   | `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Razorpay **test** keys (step 6) |
   | `RAZORPAY_WEBHOOK_SECRET` | step 6 |
   | `DEMO_MODE` | leave unset (or `true`) for this demo; `false` for a store with real data (see 4) |

3. **Deploy**. Then reseed against the live URL once: `npm run db:seed -- https://<your-app>.vercel.app`.
4. The nightly job is configured in `vercel.json` (`30 21 * * *` UTC = 03:00 IST). Vercel's
   free plan runs cron jobs once a day. In demo mode, which is the default when `DEMO_MODE` is unset,
   it **erases everything and reseeds the demo data**. For a store with real data, set
   `DEMO_MODE=false`: the job then never resets and only deletes data past its retention window.

## 6. Razorpay test mode (real checkout popup)

1. [dashboard.razorpay.com](https://dashboard.razorpay.com) → switch to **Test Mode** →
   *Account & Settings → API Keys → Generate Test Key*. Copy the key id (`rzp_test_…`) and secret
   into Vercel.
2. *Account & Settings → Webhooks → Add New Webhook*:
   - URL: `https://<your-app>.vercel.app/api/webhooks/razorpay`
   - Secret: any long random string — put the same value in Vercel as `RAZORPAY_WEBHOOK_SECRET`
   - Events: `payment.captured`, `payment.failed`, `payment_link.paid`
3. Redeploy (Vercel → Deployments → ⋯ → Redeploy) so the new variables apply.

With test keys the storefront opens the real Razorpay test checkout (use Razorpay's test cards
or UPI ids). The `/demo` scenarios keep working: their orders use the built-in simulator and are
tagged **Simulated** on the dashboard. Never use `rzp_live_` keys for this demo — demo tools are
switched off next to real-money keys.

## 7. Abandoned-checkout sweep (GitHub Actions)

Vercel's free plan runs cron jobs only once a day, so the 10-minute sweep runs from
`.github/workflows/abandoned-sweep.yml`. In the GitHub repository:

1. *Settings → Secrets and variables → Actions → New repository secret*:
   - `APP_URL`: the deployed site, e.g. `https://antara.vercel.app` (no trailing slash)
   - `CRON_SECRET`: the same value as `CRON_SECRET` in Vercel
2. *Actions → Abandoned checkout sweep → Run workflow* once. The run's log should end with
   `{"data":{"checked":…}}`. After that it runs about every 10 minutes (GitHub may start
   scheduled runs a few minutes late, and pauses schedules in repositories with no activity for
   60 days).

Without the secrets the workflow skips itself; the merchant can still run the sweep from
*Dashboard → Orders → Run abandoned-checkout sweep*.

`.github/workflows/reconcile.yml` uses the same two secrets: once an hour it asks Razorpay about
unpaid orders and records any payment Razorpay already captured (a lost webhook). Nothing else to
set up; the Orders page has a button for the same check. Without Razorpay keys it does nothing.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Every page errors, health 500, logs say `Could not find the table` | Step 1.2 (migration) was not run on this project. |
| `/dashboard` keeps sending you to `/login` after signing in | Cookies blocked, or `NEXT_PUBLIC_SUPABASE_ANON_KEY` does not match the project. |
| "The demo account is not set up yet" | Run `npm run auth:setup` with `DEMO_VIEWER_PASSWORD` set, and set the same value in Vercel. |
| Signed in but every change says "read-only demo" | Your user has no merchant role: `npm run auth:setup -- --merchant <your email>`. |
| `npm run db:seed` prints HTTP 401 | `CRON_SECRET` in `.env.local` differs from the deployment's. |
| Webhooks rejected | `RAZORPAY_WEBHOOK_SECRET` differs from the one in the Razorpay dashboard. |
| Experiment page errors, logs say `experiment_totals` not found | The Phase 4 migration (step 1.2) was not run. |
| Sweep workflow fails with HTTP 401 | The GitHub `CRON_SECRET` differs from Vercel's. |
| Nightly job logs say `purge_old_data` not found (with `DEMO_MODE=false`) | The Phase 6 migration (step 1.2) was not run. |
| Dashboard shows "Reconnecting…" all the time | A proxy is buffering `/api/stream`; pages still refresh every 4 s. |

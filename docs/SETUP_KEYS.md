# Getting API Keys for ANTARA (all free)

ANTARA runs with **no keys at all** (demo mode). Each key below switches one part from the built-in simulator to the real service. Add them when the phase that needs them arrives.

| Key | Needed from | What it turns on |
|---|---|---|
| Razorpay test keys | Phase 1 (optional) | Real Razorpay checkout popup, real payment links |
| Razorpay webhook secret | Phase 3 (after deploy) | Real `payment.captured` / `payment.failed` / `payment_link.paid` events |
| Gemini API key | Phase 2 | Live AI agent decisions |
| Supabase URL + keys | Phase 3 | Persistent Postgres database + merchant login |
| Vercel | Phase 3 | Public demo link for your resume |

> **Golden rules**
> - Keys go **only** in `.env.local` (local) or Vercel → Settings → Environment Variables (deployed). `.env.local` is in `.gitignore`; never paste keys into code, commits, screenshots, or chat.
> - Use **test/free** keys only. Razorpay keys must start with `rzp_test_`.
> - After editing `.env.local`, stop and restart `npm run dev` — Next.js reads env files at startup.
> - If a key ever leaks (pushed to GitHub, shared in a screenshot), regenerate it immediately in that service's dashboard.

---

## 1. Razorpay — test mode keys (≈5 min)

Test mode uses fake money; no business documents/KYC are needed to use test keys.

1. Go to **https://dashboard.razorpay.com/signup** and sign up with your email + phone (verify the OTPs).
2. When asked about your business you can skip / choose the minimal options — you only need the dashboard.
3. In the dashboard, make sure the mode toggle (top bar) says **Test Mode**.
4. Open **Account & Settings → API Keys** (in some layouts: **Settings → API Keys**).
5. Click **Generate Test Key**. A dialog shows **Key Id** (`rzp_test_…`) and **Key Secret**.
6. **Copy the secret now** — Razorpay shows it only once. (If lost, click *Regenerate*.)
7. Put them in `.env.local`:
   ```env
   RAZORPAY_KEY_ID=rzp_test_xxxxxxxxxxxxxx
   RAZORPAY_KEY_SECRET=xxxxxxxxxxxxxxxxxxxxxxxx
   ```
8. Restart `npm run dev`. `GET http://localhost:3000/api/health` should now report Razorpay as live.

**Test payment details** (test mode only):
- Card: `4111 1111 1111 1111`, any future expiry, any CVV, any name. On the bank page choose **Success** or **Failure**.
- UPI: `success@razorpay` (succeeds) or `failure@razorpay` (fails).

## 2. Razorpay — webhook secret (≈5 min, after the app has a public URL)

Razorpay must reach your server, so `localhost` won't work. Do this after deploying to Vercel (section 5). For local testing you can use a tunnel such as `ngrok http 3000` and use its `https://…` URL.

1. Make up a strong random secret, e.g. in PowerShell:
   ```powershell
   -join ((48..57)+(97..122) | Get-Random -Count 32 | % {[char]$_})
   ```
2. Dashboard (Test Mode) → **Account & Settings → Webhooks → + Add New Webhook**.
3. **Webhook URL:** `https://<your-app>.vercel.app/api/webhooks/razorpay`
4. **Secret:** paste the secret from step 1.
5. **Active events:** tick `payment.captured`, `payment.failed`, `payment_link.paid`.
6. Save, then add to `.env.local` and to Vercel env vars:
   ```env
   RAZORPAY_WEBHOOK_SECRET=<the same secret>
   ```

## 3. Google Gemini API key (≈2 min)

1. Go to **https://aistudio.google.com** and sign in with a Google account.
2. Click **Get API key → Create API key** (create it in a new or existing Google Cloud project when asked).
3. Copy the key (older keys start with `AIza…`, newer ones with `AQ.…`). Keep it private: paste it only into `.env.local`, never into chat, screenshots or code.
4. In `.env.local`:
   ```env
   GEMINI_API_KEY=<your key>
   AI_MODE=live
   ```
5. Restart `npm run dev`. `AI_MODE=live` turns the AI switch on at startup; you can flip it any time in **Dashboard → Settings → AI Agent Execution Mode** (switching on without a key is refused).
6. Check: `GET /api/health` shows `"ai": "live"`, and new agent actions show a **Gemini** badge.

The model defaults to `gemini-3.5-flash` (`GEMINI_MODEL` overrides it). The key is sent in the `x-goog-api-key` header, never in a URL. The free tier has per-minute and per-day limits; ANTARA also caps itself at `GEMINI_MAX_CALLS_PER_MINUTE` (default 20). Whenever Gemini is off, slow, over the limit or returns an answer that fails validation, the agents answer with their built-in rules and the UI labels that answer **Rules**.

Optional live check (makes one real Gemini call): `GEMINI_LIVE_TEST=1 npx vitest run src/server/ai/live.test.ts`.

## 4. Supabase — database + auth (≈5 min)

1. Go to **https://supabase.com** → **Start your project** → sign in with GitHub.
2. **New project**: name `antara`, set a strong **database password** (save it in a password manager), pick the region closest to you (e.g. Mumbai), **Free** plan.
3. Wait ~2 minutes for provisioning.
4. Open **Project Settings → API** (newer dashboards: **Project Settings → API Keys** and **Data API**):
   - **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
   - **anon / publishable** key → `NEXT_PUBLIC_SUPABASE_ANON_KEY` (safe for the browser)
   - **service_role / secret** key → `SUPABASE_SERVICE_ROLE_KEY` (**server only — full database access; never expose it**)
5. In `.env.local`:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=...
   SUPABASE_SERVICE_ROLE_KEY=...
   ```
6. Phase 3 will provide the SQL migration and `npm run seed` to create tables and demo data.

## 5. Vercel — public deployment (≈5 min)

1. Go to **https://vercel.com/signup** → **Continue with GitHub**.
2. **Add New → Project →** import `fwnishaant/Antara`.
3. Framework is auto-detected as Next.js. Expand **Environment Variables** and add every variable from your `.env.local` **except** that `NEXT_PUBLIC_APP_URL` should be your Vercel URL. Keep `DEMO_MODE=true`. Note: the guided demo tools (`/demo` scenarios, demo reset, payment simulator) switch themselves off whenever real Razorpay keys are set, so they can never create real Razorpay objects or wipe real orders; deploy without Razorpay keys if you want the public demo page to work.
4. **Deploy.** Every push to `main` redeploys automatically.
5. Go back to section 2 and register the webhook with this URL.

---

### Quick check

After adding keys, open `http://localhost:3000/api/health` — each integration reports whether it is live or in demo mode.

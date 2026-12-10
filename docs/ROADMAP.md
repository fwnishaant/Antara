# Roadmap: from demo to production

Antara today is a complete, deployed system running on free tiers: real Postgres, real auth, a
real model, Razorpay in test mode. "Production" here means a real merchant could run their store
on it: real money moves, shoppers are actually contacted, more than one store can use it, and
someone is told when something breaks.

Each item says what exists today, why it matters for a real launch, and a rough size
(S: days, M: one to two weeks, L: several weeks).

## Payments

| Item | Today | Why it matters | Size |
|---|---|---|---|
| Live Razorpay keys | Test mode only; live keys are refused by the demo tools | Real money needs KYC, a live account and a settlement flow | M |
| Refunds and partial refunds | Not supported | Every real store issues refunds; the state machine needs `refunded` states | M |
| Webhook coverage | `payment.captured`, `payment.failed`, payment link paid | Disputes, refunds and settlement events need handling too | S |
| Reconciliation job | **Done (Phase 6):** hourly; repairs only payments Razorpay already captured | Catches missed webhooks | S |

## Delivering recovery links

| Item | Today | Why it matters | Size |
|---|---|---|---|
| Send by email | Links are created and shown to the merchant, not sent | Recovery only works if the shopper receives the link | M |
| SMS / WhatsApp | None | The highest-converting channels in India | M |
| Consent and opt-out | None | Required before contacting shoppers; also protects the experiment's fairness | S |
| Delivery tracking | None | Opened / clicked / paid, so the lift can be broken down by channel | S |

## Multiple merchants

| Item | Today | Why it matters | Size |
|---|---|---|---|
| Tenancy | One store per deployment | A product serves many stores from one deployment | L |
| Row level security per merchant | RLS blocks the browser keys entirely; the server is trusted | With tenants, the database itself must stop one store reading another's data | M |
| Onboarding | Seed data and a settings page | A merchant needs to connect their catalog, Razorpay account and domain | L |
| Catalog import | Seeded products | CSV or Shopify/WooCommerce import | M |

## Observability

| Item | Today | Why it matters | Size |
|---|---|---|---|
| Error tracking | `console.error` and Vercel logs | Errors need to reach a person, with context | S |
| Metrics and alerts | A health endpoint | Payment failures, webhook lag, sweep failures and AI fallback rate should page someone | M |
| Structured logs | Free text | Searchable logs per order and per session | S |

## AI cost and quality

| Item | Today | Why it matters | Size |
|---|---|---|---|
| Spend budget per merchant | A per-minute free-tier budget | Paid usage needs a monthly cap and per-store accounting | S |
| Evaluation set | **Done for the chat router (Phase 6):** 30 messages, rules 22/30 after whole-word matching (Phase 7); other agents not yet | A fixed set of shopper messages scored on each prompt or model change | M |
| Prompt versioning | **Done (Phase 6):** each decision records a hash of its task and system prompt | Each logged decision should name the prompt version that made it | S |
| Second provider | One provider behind one interface | A fallback model before falling back to rules | S |

## Data

| Item | Today | Why it matters | Size |
|---|---|---|---|
| Retention | **Done (Phase 6):** simulated events 7 days, others 90, money and experiment events kept; webhook ids 30 days | Storage cost and privacy law both need a retention window | S |
| API pagination | Lists page past the 1000-row cap internally but return everything | Large stores need cursor pagination end to end | M |
| Backups and restore drill | Supabase's default backups | A tested restore is the only backup that counts | S |
| Personal data handling | Names and emails in documents | Export and delete on request | M |

## The experiment

| Item | Today | Why it matters | Size |
|---|---|---|---|
| Peeking | **Done (Phase 7):** the verdict uses an always-valid confidence sequence | Checking a fixed-sample test repeatedly inflates false positives | M |
| Sample-ratio check | **Done (Phase 6):** chi-square at p < 0.001 on the Experiment page | A 20% holdout that receives 25% of traffic means the split is broken | S |
| Per-feature experiments | One holdout for all AI at once | Learn which agent earns its keep, not only whether all of them together do | L |
| Revenue per session | **Done (Phase 6):** with a 95% interval | One metric that combines both is what a merchant actually cares about | S |

## Security review

| Item | Today | Why it matters | Size |
|---|---|---|---|
| External review | Internal reviews per phase, tests on every route's auth | Real money and personal data justify an outside look | M |
| Secret rotation | Manual | Documented, rehearsed rotation of the Supabase, Razorpay, Gemini and cron secrets | S |
| Dependency updates | Manual | Automated update PRs with the test suite as the gate | S |

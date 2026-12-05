// Resets the database to the demo seed data through the app's own reset route (one code path).
// Usage: npm run db:seed            (against NEXT_PUBLIC_APP_URL, default http://localhost:3000)
//        npm run db:seed -- <url>   (e.g. your Vercel URL)
const base = (process.argv[2] || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
const secret = process.env.CRON_SECRET;
if (!secret) {
  console.error('CRON_SECRET is missing from .env.local');
  process.exit(1);
}
const res = await fetch(`${base}/api/cron/reset`, { headers: { Authorization: `Bearer ${secret}` } });
console.log(`${base}/api/cron/reset -> HTTP ${res.status}`);
process.exit(res.ok ? 0 : 1);

// One-time account setup for the dashboard login (run by the owner).
//
//   npm run auth:setup                          creates/updates the shared read-only demo viewer
//   npm run auth:setup -- --merchant you@x.com  gives an existing Supabase user the merchant role
//
// Reads NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and DEMO_VIEWER_PASSWORD from .env.local.
// Never prints a password or key.
import { createClient } from '@supabase/supabase-js';

const DEMO_VIEWER_EMAIL = 'demo-viewer@antara.demo';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !secret) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
  process.exit(1);
}
const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

async function findUser(email) {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`listing users failed: ${error.message}`);
    const hit = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
  return null;
}

async function setRole(userId, role) {
  const { error } = await db.from('profiles').upsert({ user_id: userId, role }, { onConflict: 'user_id' });
  if (error) throw new Error(`saving the ${role} role failed: ${error.message}`);
}

async function setupViewer() {
  const password = process.env.DEMO_VIEWER_PASSWORD;
  if (!password || password.length < 16) {
    throw new Error('DEMO_VIEWER_PASSWORD (16+ characters) is missing from .env.local');
  }
  let user = await findUser(DEMO_VIEWER_EMAIL);
  if (user) {
    const { error } = await db.auth.admin.updateUserById(user.id, { password });
    if (error) throw new Error(`updating the demo viewer failed: ${error.message}`);
  } else {
    const { data, error } = await db.auth.admin.createUser({ email: DEMO_VIEWER_EMAIL, password, email_confirm: true });
    if (error) throw new Error(`creating the demo viewer failed: ${error.message}`);
    user = data.user;
  }
  await setRole(user.id, 'viewer');
  console.log(`ok: demo viewer ${DEMO_VIEWER_EMAIL} is ready (role viewer)`);
}

async function setupMerchant(email) {
  const user = await findUser(email);
  if (!user) {
    throw new Error(`no Supabase user with email ${email}. Add it first: Supabase -> Authentication -> Users -> Add user`);
  }
  await setRole(user.id, 'merchant');
  console.log(`ok: ${email} is the merchant`);
}

const i = process.argv.indexOf('--merchant');
try {
  if (i !== -1) {
    const email = process.argv[i + 1];
    if (!email) throw new Error('usage: npm run auth:setup -- --merchant you@example.com');
    await setupMerchant(email);
  } else {
    await setupViewer();
  }
} catch (err) {
  console.error(`error: ${err.message}`);
  process.exit(1);
}

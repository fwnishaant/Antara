import { store } from '@/lib/db/store';
import { ok, route } from '@/server/http';

export const dynamic = 'force-dynamic';

export const GET = route(async () => ok(store.getOpportunities()));

import { repo } from '@/server/repo';
import { ok, route } from '@/server/http';
import { withRole } from '@/server/auth';

export const dynamic = 'force-dynamic';

export const GET = route(withRole('viewer', async () => ok({ actions: await repo.getActions(), events: await repo.getEvents() })));

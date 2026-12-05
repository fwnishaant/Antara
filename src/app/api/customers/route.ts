import { repo } from '@/server/repo';
import { ok, route } from '@/server/http';

export const dynamic = 'force-dynamic';

export const GET = route(async () => ok({ customers: await repo.getCustomers(), segments: await repo.getSegments() }));

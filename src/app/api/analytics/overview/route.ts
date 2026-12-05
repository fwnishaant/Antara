import { repo } from '@/server/repo';
import { ok, route } from '@/server/http';
import { withRole } from '@/server/auth';

export const dynamic = 'force-dynamic';

// Polled by the dashboard every few seconds, so it never calls the AI. Insights live at /api/analytics/insights.
export const GET = route(withRole('viewer', async () => ok({ analytics: await repo.getAnalytics() })));

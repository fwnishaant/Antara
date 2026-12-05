import { repo } from '@/server/repo';
import { HttpError, ok, route } from '@/server/http';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

export const GET = route(async (_req: Request, { params }: Ctx) => {
  const order = await repo.getOrderById(params.id);
  if (!order) throw new HttpError(404, 'NOT_FOUND', 'Order not found');
  return ok(order);
});

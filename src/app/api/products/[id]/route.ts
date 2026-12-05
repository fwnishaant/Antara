import { repo } from '@/server/repo';
import { HttpError, ok, route } from '@/server/http';
import { withRole } from '@/server/auth';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

export const GET = route(async (_req: Request, { params }: Ctx) => {
  const product = await repo.getProductById(params.id);
  if (!product) throw new HttpError(404, 'NOT_FOUND', 'Product not found');
  return ok(product);
});

export const DELETE = route(withRole('merchant', async (_req: Request, { params }: Ctx) => {
  if (!await repo.getProductById(params.id)) throw new HttpError(404, 'NOT_FOUND', 'Product not found');
  await repo.deleteProduct(params.id);
  return ok({ id: params.id });
}));

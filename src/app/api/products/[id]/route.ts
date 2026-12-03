import { store } from '@/lib/db/store';
import { HttpError, ok, route } from '@/server/http';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

export const GET = route(async (_req: Request, { params }: Ctx) => {
  const product = store.getProductById(params.id);
  if (!product) throw new HttpError(404, 'NOT_FOUND', 'Product not found');
  return ok(product);
});

export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  if (!store.getProductById(params.id)) throw new HttpError(404, 'NOT_FOUND', 'Product not found');
  store.deleteProduct(params.id);
  return ok({ id: params.id });
});

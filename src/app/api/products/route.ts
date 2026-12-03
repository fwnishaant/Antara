import { z } from 'zod';
import { store } from '@/lib/db/store';
import { ok, parseJson, route } from '@/server/http';
import type { Product } from '@/types';

export const dynamic = 'force-dynamic';

const CreateProductSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(1000),
    price: z.number().int().min(1).max(10_000_000),
    category: z.enum(['Electronics', 'Fashion', 'Fitness', 'Accessories', 'Home']),
    image: z.string().url(),
    inventory: z.number().int().min(0).max(100_000),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  })
  .strict();

export const GET = route(async () => ok(store.getProducts()));

export const POST = route(async (req: Request) => {
  const input = await parseJson(req, CreateProductSchema);
  const product: Product = {
    ...input,
    id: `prod_${Date.now().toString(36)}`,
    tags: input.tags ?? [],
    rating: 0,
    reviewsCount: 0,
    relatedProductIds: [],
    complementaryProductIds: [],
  };
  store.addProduct(product);
  return ok(product, 201);
});

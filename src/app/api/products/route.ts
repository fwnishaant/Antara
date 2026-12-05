import { z } from 'zod';
import { repo } from '@/server/repo';
import { uniqueId } from '@/server/repo/ids';
import { ok, parseJson, route } from '@/server/http';
import type { Product } from '@/types';
import { withRole } from '@/server/auth';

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

export const GET = route(async () => ok(await repo.getProducts()));

export const POST = route(withRole('merchant', async (req: Request) => {
  const input = await parseJson(req, CreateProductSchema);
  const product: Product = {
    ...input,
    id: uniqueId('prod'),
    tags: input.tags ?? [],
    rating: 0,
    reviewsCount: 0,
    relatedProductIds: [],
    complementaryProductIds: [],
  };
  await repo.addProduct(product);
  return ok(product, 201);
}));

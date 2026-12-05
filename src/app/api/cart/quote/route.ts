import { z } from 'zod';
import { repo } from '@/server/repo';
import { ok, parseJson, route } from '@/server/http';
import { CartLinesSchema, priceCart } from '@/server/pricing';
import { loadPricingDeps } from '@/server/pricing-deps';
import { enforceRateLimit } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

const QuoteSchema = z.object({ lines: CartLinesSchema });

/** Prices a cart with the same rules checkout uses, so what the shopper sees is what they pay. */
export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'checkout');
  const { lines } = await parseJson(req, QuoteSchema);
  const priced = priceCart(lines, await loadPricingDeps(lines));

  return ok({
    lines: priced.lines.map((l) => ({
      productId: l.product.id,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      lineTotal: l.lineTotal,
      aiInfluenced: l.aiInfluenced,
    })),
    subtotal: priced.subtotal,
    discount: priced.discount,
    total: priced.total,
  });
});

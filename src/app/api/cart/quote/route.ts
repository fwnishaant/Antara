import { z } from 'zod';
import { store } from '@/lib/db/store';
import { ok, parseJson, route } from '@/server/http';
import { CartLinesSchema, priceCart } from '@/server/pricing';

export const dynamic = 'force-dynamic';

const QuoteSchema = z.object({ lines: CartLinesSchema });

/** Prices a cart with the same rules checkout uses, so what the shopper sees is what they pay. */
export const POST = route(async (req: Request) => {
  const { lines } = await parseJson(req, QuoteSchema);
  const priced = priceCart(lines, {
    getProduct: (id) => store.getProductById(id),
    getAction: (id) => store.getActionById(id),
  });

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

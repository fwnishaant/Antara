import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { GrowthAgent } from '@/lib/agents/growthAgent';
import { store } from '@/lib/db/store';
import type { CartItem } from '@/types';

export const dynamic = 'force-dynamic';

// The browser sends ids only; products (and prices) are looked up on the server.
const GrowthRequestSchema = z.object({
  customerId: z.string().min(1).max(64).optional(),
  lines: z
    .array(z.object({ productId: z.string().min(1).max(64), quantity: z.number().int().min(1).max(10) }))
    .max(20),
});

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON' }, { status: 400 });
  }
  const parsed = GrowthRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'lines must be a list of { productId, quantity }' }, { status: 400 });

  const cartItems: CartItem[] = [];
  for (const line of parsed.data.lines) {
    const product = store.getProductById(line.productId);
    if (!product) return NextResponse.json({ error: `Unknown product ${line.productId}` }, { status: 400 });
    cartItems.push({ product, quantity: line.quantity });
  }

  try {
    const growthOutput = await GrowthAgent.evaluateGrowthIntervention(parsed.data.customerId ?? 'guest', cartItems);
    return NextResponse.json({ success: true, growthAction: growthOutput });
  } catch (err) {
    console.error('[api/ai/growth-action] failed', err);
    return NextResponse.json({ error: 'Growth analysis failed' }, { status: 500 });
  }
}

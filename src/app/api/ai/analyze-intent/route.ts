import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { IntentAgent } from '@/lib/agents/intentAgent';

export const dynamic = 'force-dynamic';

const IntentRequestSchema = z.object({
  customerId: z.string().min(1).max(64).optional(),
  searchQuery: z.string().max(300).optional(),
  viewedProductIds: z.array(z.string().max(64)).max(50).optional(),
});

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON' }, { status: 400 });
  }
  const parsed = IntentRequestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Invalid intent request' }, { status: 400 });

  try {
    const { customerId, searchQuery, viewedProductIds } = parsed.data;
    const intentData = await IntentAgent.analyzeIntent(customerId ?? 'guest', searchQuery, viewedProductIds ?? []);
    return NextResponse.json({ success: true, intent: intentData });
  } catch (err) {
    console.error('[api/ai/analyze-intent] failed', err);
    return NextResponse.json({ error: 'Intent analysis failed' }, { status: 500 });
  }
}

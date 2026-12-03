import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { RecoveryAgent } from '@/lib/agents/recoveryAgent';
import { RazorpayService } from '@/lib/razorpay';

export const dynamic = 'force-dynamic';

const PreviewSchema = z.object({
  customerId: z.string().min(1).max(64),
  cartValue: z.number().int().min(1).max(10_000_000),
  failureReason: z.string().max(200).optional(),
});

/**
 * Demo preview of the Recovery Agent. Real recoveries run from the payment lifecycle
 * (src/server/payments.ts). This public endpoint would otherwise create real Razorpay
 * links for arbitrary amounts, so it is disabled when live keys are configured.
 */
export async function POST(req: NextRequest) {
  if (RazorpayService.getMode() === 'live') {
    return NextResponse.json({ error: 'Recovery preview is disabled in live payment mode' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON' }, { status: 400 });
  }
  const parsed = PreviewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'customerId and cartValue are required' }, { status: 400 });
  }

  try {
    const { customerId, cartValue, failureReason } = parsed.data;
    const recovery = await RecoveryAgent.analyzeRecoveryOpportunity(customerId, cartValue, failureReason);
    return NextResponse.json({ success: true, recovery });
  } catch (err) {
    console.error('[api/ai/recovery] failed', err);
    return NextResponse.json({ error: 'Recovery preview failed' }, { status: 500 });
  }
}

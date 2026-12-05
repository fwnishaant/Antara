import { z } from 'zod';
import { RecoveryAgent } from '@/lib/agents/recoveryAgent';
import { RazorpayService } from '@/lib/razorpay';
import { HttpError, ok, parseJson, route } from '@/server/http';
import { withRole } from '@/server/auth';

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
export const POST = route(withRole('merchant', async (req: Request) => {
  if (RazorpayService.getMode() === 'live') {
    throw new HttpError(403, 'RECOVERY_PREVIEW_DISABLED', 'Recovery preview is disabled in live payment mode');
  }
  const { customerId, cartValue, failureReason } = await parseJson(req, PreviewSchema);
  return ok(await RecoveryAgent.analyzeRecoveryOpportunity(customerId, cartValue, failureReason));
}));

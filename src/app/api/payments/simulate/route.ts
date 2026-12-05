import crypto from 'crypto';
import { z } from 'zod';
import { repo } from '@/server/repo';
import { RazorpayService } from '@/lib/razorpay';
import { assertSimulatorAvailable } from '@/server/demo';
import { HttpError, ok, parseJson, route } from '@/server/http';
import { handlePaymentFailed, handlePaymentLinkPaid } from '@/server/payments';
import { enforceRateLimit } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * Demo-mode stand-in for Razorpay. It produces exactly what Razorpay would (a signed
 * payment, a failure, a paid recovery link) and then the normal code paths take over.
 * Disabled whenever real keys are configured or DEMO_MODE=false.
 */
const SimulateSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('success'), razorpayOrderId: z.string().min(1).max(64) }),
  z.object({ outcome: z.literal('failure'), razorpayOrderId: z.string().min(1).max(64) }),
  z.object({ outcome: z.literal('link_paid'), paymentLinkId: z.string().min(1).max(64) }),
]);

const demoPaymentId = () => `pay_demo_${crypto.randomBytes(7).toString('hex')}`;

export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'checkout');
  const input = await parseJson(req, SimulateSchema);
  assertSimulatorAvailable();

  // The simulator only ever acts on orders it created; a real Razorpay (test) order is off limits.
  const order =
    input.outcome === 'link_paid'
      ? await repo.getOrderByPaymentLinkId(input.paymentLinkId)
      : await repo.getOrderByRazorpayOrderId(input.razorpayOrderId);
  if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'No order matches this payment');
  if (!order.simulated) throw new HttpError(403, 'NOT_SIMULATED', 'Only simulated orders can be paid with the simulator');

  switch (input.outcome) {
    case 'success': {
      const paymentId = demoPaymentId();
      return ok({
        razorpay_order_id: input.razorpayOrderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: RazorpayService.signForSimulation(input.razorpayOrderId, paymentId),
      });
    }
    case 'failure':
      return ok(
        await handlePaymentFailed({
          razorpayOrderId: input.razorpayOrderId,
          razorpayPaymentId: demoPaymentId(),
          errorCode: 'BAD_REQUEST_ERROR',
          errorDescription: 'Simulated bank decline (demo mode)',
        })
      );
    case 'link_paid':
      return ok(await handlePaymentLinkPaid({ paymentLinkId: input.paymentLinkId, razorpayPaymentId: demoPaymentId() }));
  }
});

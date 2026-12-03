import crypto from 'crypto';
import { z } from 'zod';
import { store } from '@/lib/db/store';
import { RazorpayService } from '@/lib/razorpay';
import { assertDemoEnabled } from '@/server/demo';
import { HttpError, ok, parseJson, route } from '@/server/http';
import { handlePaymentFailed, handlePaymentLinkPaid } from '@/server/payments';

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

function assertSimulatorAvailable() {
  assertDemoEnabled();
  if (RazorpayService.getMode() === 'live') {
    throw new HttpError(403, 'SIMULATOR_DISABLED', 'The payment simulator is disabled when live Razorpay keys are configured');
  }
}

export const POST = route(async (req: Request) => {
  const input = await parseJson(req, SimulateSchema);
  assertSimulatorAvailable();

  switch (input.outcome) {
    case 'success': {
      if (!store.getOrderByRazorpayOrderId(input.razorpayOrderId)) {
        throw new HttpError(404, 'ORDER_NOT_FOUND', 'No order matches this payment');
      }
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
      return ok(handlePaymentLinkPaid({ paymentLinkId: input.paymentLinkId, razorpayPaymentId: demoPaymentId() }));
  }
});

import { z } from 'zod';
import { RazorpayService } from '@/lib/razorpay';
import { repo } from '@/server/repo';
import { HttpError, ok, parseJson, route } from '@/server/http';
import { finalizeCapturedPayment } from '@/server/payments';
import { enforceRateLimit } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

// Exactly what Razorpay Checkout hands to the `handler` callback.
const VerifySchema = z.object({
  razorpay_order_id: z.string().min(1).max(64),
  razorpay_payment_id: z.string().min(1).max(64),
  razorpay_signature: z.string().min(1).max(256),
});

export const POST = route(async (req: Request) => {
  await enforceRateLimit(req, 'checkout');
  const input = await parseJson(req, VerifySchema);

  const order = await repo.getOrderByRazorpayOrderId(input.razorpay_order_id);
  // Simulated orders were signed by the simulator; real ones only by Razorpay with the real secret.
  const simulated = order?.simulated === true;
  if (!RazorpayService.verifySignature(input.razorpay_order_id, input.razorpay_payment_id, input.razorpay_signature, { simulated })) {
    throw new HttpError(400, 'INVALID_SIGNATURE', 'Payment signature is invalid');
  }

  return ok(
    await finalizeCapturedPayment({
      razorpayOrderId: input.razorpay_order_id,
      razorpayPaymentId: input.razorpay_payment_id,
    })
  );
});

import crypto from 'crypto';
import { z } from 'zod';
import { repo } from '@/server/repo';
import { RazorpayService } from '@/lib/razorpay';
import { HttpError, ok, route } from '@/server/http';
import { finalizeCapturedPayment, handlePaymentFailed, handlePaymentLinkPaid } from '@/server/payments';

export const dynamic = 'force-dynamic';

const PaymentEntity = z.object({
  id: z.string(),
  order_id: z.string().nullish(),
  method: z.string().nullish(),
  error_code: z.string().nullish(),
  error_description: z.string().nullish(),
});

const WebhookSchema = z.object({
  event: z.string(),
  payload: z
    .object({
      payment: z.object({ entity: PaymentEntity }).optional(),
      payment_link: z.object({ entity: z.object({ id: z.string() }) }).optional(),
    })
    .passthrough(),
});

function malformed(): never {
  throw new HttpError(400, 'INVALID_PAYLOAD', 'Webhook payload is missing required fields');
}

async function handleEvent(event: z.infer<typeof WebhookSchema>) {
  const payment = event.payload.payment?.entity;

  switch (event.event) {
    case 'payment.captured':
      if (!payment?.order_id) return malformed();
      await finalizeCapturedPayment({
        razorpayOrderId: payment.order_id,
        razorpayPaymentId: payment.id,
        method: payment.method ?? undefined,
      });
      return { handled: event.event };

    case 'payment.failed':
      if (!payment?.order_id) return malformed();
      await handlePaymentFailed({
        razorpayOrderId: payment.order_id,
        razorpayPaymentId: payment.id,
        errorCode: payment.error_code ?? undefined,
        errorDescription: payment.error_description ?? undefined,
      });
      return { handled: event.event };

    case 'payment_link.paid': {
      const link = event.payload.payment_link?.entity;
      if (!link || !payment) return malformed();
      await handlePaymentLinkPaid({ paymentLinkId: link.id, razorpayPaymentId: payment.id });
      return { handled: event.event };
    }

    default:
      return { ignored: true };
  }
}

/**
 * Razorpay webhook receiver. Order of checks: signature (on the raw bytes) → JSON →
 * replay protection → handling. Known business outcomes (unknown order, already paid)
 * are acknowledged with 200 so Razorpay does not retry them forever.
 */
export const POST = route(async (req: Request) => {
  const rawBody = await req.text();
  const signature = req.headers.get('x-razorpay-signature') ?? '';
  if (!RazorpayService.verifyWebhookSignature(rawBody, signature)) {
    throw new HttpError(400, 'INVALID_SIGNATURE', 'Webhook signature is invalid');
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Webhook body is not valid JSON');
  }
  const parsed = WebhookSchema.safeParse(parsedJson);
  if (!parsed.success) malformed();

  const eventId =
    req.headers.get('x-razorpay-event-id') ?? `sha256_${crypto.createHash('sha256').update(rawBody).digest('hex')}`;
  if (await repo.hasProcessedWebhookEvent(eventId)) return ok({ duplicate: true });

  let result: Record<string, unknown>;
  try {
    result = await handleEvent(parsed.data);
  } catch (err) {
    if (err instanceof HttpError && err.code === 'ORDER_NOT_FOUND') result = { ignored: 'unknown_order' };
    else if (err instanceof HttpError && err.code === 'ALREADY_PAID') result = { ignored: 'already_paid' };
    else throw err; // real failure: not marked processed, so Razorpay's retry can succeed later
  }

  await repo.markWebhookEventProcessed(eventId);
  return ok(result);
});

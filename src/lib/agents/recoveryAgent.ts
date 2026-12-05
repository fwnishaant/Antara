import 'server-only';
import { z } from 'zod';
import { CommerceTools } from '@/lib/tools';
import { repo } from '@/server/repo';
import { metaOf, runDecision } from '@/server/ai/decision';
import type { DecisionMeta } from '@/server/ai/types';

/** The only incentives the store actually offers. The model must pick one of these verbatim. */
export const RECOVERY_INCENTIVES = [
  'Free Express Shipping + Priority Dispatch (Valid 15 Mins)',
  'No incentive — reminder only',
] as const;

export interface RecoveryAgentOutput {
  customerId: string;
  customerName: string;
  cartValue: number;
  failureReason: string;
  intentScore: number;
  recoveryProbability: number;
  recommendedAction: string;
  paymentLinkId: string;
  paymentUrl: string;
  incentiveOffer: string;
  expectedRecoveryValue: number;
  status: 'pending' | 'executed' | 'recovered';
  confidence: number;
  reasoning: string;
}

export type RecoveryAgentResult = RecoveryAgentOutput & { actionId: string; decision: DecisionMeta };

const recoverySchema = z
  .object({
    reasoning: z.string().min(1).max(300),
    recommendedAction: z.string().min(1).max(120),
    incentiveOffer: z.enum(RECOVERY_INCENTIVES),
    confidence: z.number().min(0).max(1),
  })
  .strict();

const recoveryJsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    reasoning: { type: 'string', maxLength: 300, description: 'why this recovery approach, one or two sentences' },
    recommendedAction: { type: 'string', maxLength: 120 },
    incentiveOffer: { type: 'string', enum: [...RECOVERY_INCENTIVES] },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: ['reasoning', 'recommendedAction', 'incentiveOffer', 'confidence'],
};

export class RecoveryAgent {
  public static async analyzeRecoveryOpportunity(
    customerId: string,
    cartValue: number,
    failureReason = 'Payment gateway timeout / bank auth failure',
    opts: { orderId?: string; timeoutMs?: number; maxAttempts?: number; deadlineAt?: number; simulated?: boolean } = {}
  ): Promise<RecoveryAgentResult> {
    const customer = await repo.getCustomerById(customerId);

    // The link is created first, by a tool, never from model output (an LLM could invent ids or URLs),
    // so a slow or failing model can never block recovery.
    const referenceId = opts.orderId ?? `recovery_${Date.now().toString(36)}`;
    const linkTool = await CommerceTools.createPaymentLink({
      customerId,
      amount: cartValue,
      description: `Complete your order${customer ? `, ${customer.name}` : ''}`,
      referenceId,
      notes: opts.orderId ? { orderId: opts.orderId } : undefined,
      simulated: opts.simulated,
    });
    const linkData = linkTool.data;

    const intentScore = customer ? customer.intentScore : 88;
    const recoveryProbability = intentScore > 80 ? 0.78 : 0.55;

    const result = await runDecision({
      task: 'recovery',
      systemPrompt:
        'You are the ANTARA Revenue Recovery Agent for an Indian online store. A payment failed and a payment link ' +
        'has already been created. Explain the recovery approach and pick one incentive from the allowed list. ' +
        'Answer only with JSON that matches the response schema.',
      prompt: [
        `Customer: ${customer ? `${customer.name}, intent score ${intentScore}` : 'guest checkout'}`,
        `Cart value: ₹${cartValue}`,
        `Failure reason from the gateway: ${failureReason.slice(0, 200)}`,
        `Allowed incentives: ${RECOVERY_INCENTIVES.join(' | ')}`,
      ].join('\n'),
      schema: recoverySchema,
      jsonSchema: recoveryJsonSchema,
      timeoutMs: opts.timeoutMs,
      maxAttempts: opts.maxAttempts,
      deadlineAt: opts.deadlineAt,
      fallback: () => ({
        reasoning: `Customer shows purchase intent (${intentScore}%) and the cart failed at the payment stage. A fresh payment link lets them finish in one tap.`,
        recommendedAction: 'Send a Razorpay Payment Link with priority dispatch',
        incentiveOffer: RECOVERY_INCENTIVES[0],
        confidence: 0.91,
      }),
    });
    const words = result.data;
    const decision = metaOf(result);

    const output: RecoveryAgentOutput = {
      customerId,
      customerName: customer?.name || 'Valued Shopper',
      cartValue,
      failureReason,
      intentScore,
      recoveryProbability,
      recommendedAction: words.recommendedAction,
      paymentLinkId: linkData.paymentLinkId,
      paymentUrl: linkData.paymentUrl,
      incentiveOffer: words.incentiveOffer,
      expectedRecoveryValue: cartValue,
      status: 'pending',
      confidence: words.confidence,
      reasoning: words.reasoning,
    };

    const logged = await CommerceTools.logAgentAction({
      agentId: 'recovery-agent',
      agentName: 'Revenue Recovery Agent',
      customerId,
      customerName: customer?.name || 'Shopper',
      title: `Generated Recovery Payment Link (₹${cartValue.toLocaleString('en-IN')})`,
      description: output.reasoning,
      reason: failureReason,
      confidence: Math.round(output.confidence * 100),
      actionType: 'recovery_link',
      expectedRevenue: cartValue,
      attributedRevenue: 0,
      status: 'executed',
      decision,
      metadata: {
        paymentLinkId: linkData.paymentLinkId,
        paymentUrl: linkData.paymentUrl,
        orderId: opts.orderId,
        cartValue,
        incentive: output.incentiveOffer,
        signals: ['Payment Failed', `Intent Score: ${intentScore}%`, `Recovery Prob: ${Math.round(recoveryProbability * 100)}%`],
      },
    });

    if (customer) {
      await repo.updateCustomer(customerId, { hasFailedPayment: true, failedPaymentAmount: cartValue });
    }

    await repo.recordEvent({
      type: 'AI_RECOVERY_TRIGGERED',
      customerId,
      customerName: customer?.name || 'Shopper',
      sessionId: `sess_${Date.now()}`,
      metadata: {
        paymentLinkId: linkData.paymentLinkId,
        paymentUrl: linkData.paymentUrl,
        orderId: opts.orderId,
        cartValue,
        reason: failureReason,
      },
    });

    return { ...output, actionId: logged.data.id, decision };
  }
}

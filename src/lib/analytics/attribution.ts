import { Order } from '@/types';

export interface AttributionRecord {
  orderId: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  totalOrderAmount: number;
  baseAmount: number;
  aiInfluencedAmount: number;
  attributionType: 'bundle' | 'upsell' | 'recovery' | 'discount_conversion' | 'none';
  aiActionId?: string;
  timestamp: string;
}

/**
 * Describes how much of an order's revenue is attributable to AI.
 * Pure: it reads the amounts the server priced at checkout (or set on recovery)
 * and never re-derives them from item positions or client input.
 */
export class RevenueAttributionEngine {
  public static calculateAttribution(order: Order): AttributionRecord {
    const recovered = order.status === 'recovered';
    const aiInfluencedAmount = recovered ? order.totalAmount : order.isAiAttributed ? order.aiInfluencedAmount : 0;

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      customerId: order.customerId,
      customerName: order.customerName,
      totalOrderAmount: order.totalAmount,
      baseAmount: order.totalAmount - aiInfluencedAmount,
      aiInfluencedAmount,
      attributionType: recovered ? 'recovery' : aiInfluencedAmount > 0 ? order.attributionType ?? 'bundle' : 'none',
      aiActionId: order.aiActionId,
      timestamp: new Date().toISOString(),
    };
  }
}

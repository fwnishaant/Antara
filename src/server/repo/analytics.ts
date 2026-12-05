import { INITIAL_ANALYTICS } from '@/lib/db/data';
import type { AnalyticsSummary } from '@/types';

/** Raw totals over paid orders (completed or recovered), computed by each repo. */
export interface AnalyticsTotals {
  totalRevenue: number;
  /** Σ over AI-attributed paid orders of (aiInfluencedAmount, or totalAmount when that is 0). */
  aiAttributedRevenue: number;
  /** Σ totalAmount over recovered orders. */
  recoveredRevenue: number;
  totalOrders: number;
  totalCustomers: number;
}

/**
 * Turns raw totals into the dashboard summary. A zero total falls back to the seeded
 * baseline figure, so a fresh demo store still shows a believable dashboard.
 */
export function summarizeAnalytics(t: AnalyticsTotals): AnalyticsSummary {
  const pct = t.totalRevenue > 0 ? Number(((t.aiAttributedRevenue / t.totalRevenue) * 100).toFixed(1)) : 0;
  return {
    ...INITIAL_ANALYTICS,
    totalRevenue: t.totalRevenue > 0 ? t.totalRevenue : INITIAL_ANALYTICS.totalRevenue,
    aiAttributedRevenue: t.aiAttributedRevenue > 0 ? t.aiAttributedRevenue : INITIAL_ANALYTICS.aiAttributedRevenue,
    aiRevenueContributionPercentage: pct > 0 ? pct : INITIAL_ANALYTICS.aiRevenueContributionPercentage,
    recoveredRevenue: t.recoveredRevenue > 0 ? t.recoveredRevenue : INITIAL_ANALYTICS.recoveredRevenue,
    totalOrders: t.totalOrders,
    totalCustomers: t.totalCustomers,
  };
}

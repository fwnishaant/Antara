import type { DecisionMeta } from '@/server/ai/types';

export type { DecisionMeta, DecisionSource, FallbackReason, AiCallLog } from '@/server/ai/types';

export type Currency = 'INR';

export interface Product {
  id: string;
  name: string;
  description: string;
  price: number;
  originalPrice?: number;
  category: 'Electronics' | 'Fashion' | 'Fitness' | 'Accessories' | 'Home';
  image: string;
  rating: number;
  reviewsCount: number;
  inventory: number;
  tags: string[];
  relatedProductIds: string[];
  complementaryProductIds: string[];
}

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  avatar?: string;
  intentScore: number; // 0-100
  intentCategory?: string;
  lifetimeValue: number;
  ordersCount: number;
  averageOrderValue: number;
  priceSensitivity: 'low' | 'medium' | 'high';
  viewedProductIds: string[];
  cartItemIds: string[];
  lastActive: string;
  segment: string;
  aiAttributedRevenue: number;
  hasFailedPayment?: boolean;
  failedPaymentAmount?: number;
}

export type EventType =
  | 'PRODUCT_VIEWED'
  | 'SEARCH_PERFORMED'
  | 'PRODUCT_ADDED_TO_CART'
  | 'CART_ABANDONED'
  | 'CHECKOUT_STARTED'
  | 'PAYMENT_CREATED'
  | 'PAYMENT_FAILED'
  | 'PAYMENT_CAPTURED'
  | 'ORDER_COMPLETED'
  | 'AI_RECOMMENDATION_SHOWN'
  | 'AI_RECOMMENDATION_ACCEPTED'
  | 'AI_OFFER_CREATED'
  | 'AI_RECOVERY_TRIGGERED'
  | 'AI_RECOVERY_SUCCESS'
  | 'AI_BUNDLE_ACCEPTED'
  | 'EXPERIMENT_EXPOSED';

export interface CommerceEvent {
  id: string;
  type: EventType;
  timestamp: string;
  customerId: string;
  customerName?: string;
  sessionId: string;
  metadata: Record<string, any>;
  /** Insertion order, set by the repo; the live-stream cursor. */
  seq?: number;
}

export type AgentId =
  | 'intent-agent'
  | 'recommendation-agent'
  | 'growth-agent'
  | 'recovery-agent'
  | 'analyst-agent';

export interface AgentInfo {
  id: AgentId;
  name: string;
  role: string;
  status: 'active' | 'learning' | 'standby';
  confidence: number; // percentage e.g. 92
  totalDecisions: number;
  attributedRevenue: number;
  description: string;
  iconName: string;
}

export interface AgentAction {
  id: string;
  agentId: AgentId;
  agentName: string;
  customerId: string;
  customerName: string;
  timestamp: string;
  title: string;
  description: string;
  reason: string;
  confidence: number;
  actionType: 'bundle_recommendation' | 'discount_offer' | 'recovery_link' | 'cross_sell' | 'personalized_nudge';
  expectedRevenue: number;
  attributedRevenue: number;
  status: 'pending' | 'executed' | 'accepted' | 'declined' | 'failed';
  /** Whether Gemini or the built-in rules made this decision. Absent on seed data. */
  decision?: DecisionMeta;
  metadata: {
    productIds?: string[];
    discountAmount?: number;
    paymentLinkId?: string;
    cartValue?: number;
    signals?: string[];
    [key: string]: any;
  };
}

/** What the browser sends for a cart line: ids and quantities only, never prices. */
export interface CartLineInput {
  productId: string;
  quantity: number;
  /** Id of the logged AI bundle action this line was added from, if any. */
  bundleActionId?: string;
}

export interface CartItem {
  product: Product;
  quantity: number;
  /** Price actually charged per unit (after any verified bundle discount). */
  unitPrice?: number;
  selectedColor?: string;
  selectedSize?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  items: CartItem[];
  totalAmount: number;
  baseAmount: number;
  aiInfluencedAmount: number;
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'recovered';
  paymentMethod: 'Razorpay UPI' | 'Razorpay Card' | 'Razorpay NetBanking' | 'Razorpay Payment Link';
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  paymentLinkId?: string;
  /** Set by the Recovery Agent when a payment for this order failed. */
  recovery?: {
    paymentLinkId: string;
    paymentUrl: string;
    incentiveOffer: string;
    intentScore: number;
  };
  /** The Recovery Agent action credited if the recovery link is paid. */
  recoveryActionId?: string;
  /** Recovery link creation: claimed by one server ('pending') or finished ('done'). */
  recoveryStatus?: 'pending' | 'done';
  recoveryClaimedAt?: string;
  /** Created by the payment simulator (demo tools), not by a real Razorpay checkout. */
  simulated?: boolean;
  /** The shopper's browser session, and the experiment and arm it was in, when the order was created. */
  sessionId?: string;
  experimentId?: string;
  arm?: Arm;
  /** Set by the abandoned-checkout sweep. */
  abandonedAt?: string;
  /** No AI recovery because the shopper is in the holdout group. */
  /** Why no recovery link was made: holdout shopper, or the customer paid a later order. */
  recoverySkipped?: 'holdout' | 'superseded';
  /** Failed abandoned-checkout sweep attempts, and the last error once the sweep gave up. */
  recoveryAttempts?: number;
  recoveryError?: string;
  createdAt: string;
  isAiAttributed: boolean;
  aiActionId?: string;
  attributionType?: 'bundle' | 'upsell' | 'recovery' | 'discount_conversion';
}

export interface PaymentTransaction {
  id: string;
  razorpayPaymentId: string;
  razorpayOrderId: string;
  orderId: string;
  customerName: string;
  amount: number;
  status: 'captured' | 'failed' | 'authorized' | 'refunded';
  method: string;
  errorCode?: string;
  errorDescription?: string;
  createdAt: string;
  isRecovery?: boolean;
  /** Recorded by the payment simulator (demo tools). */
  simulated?: boolean;
}

export interface Campaign {
  id: string;
  name: string;
  description: string;
  targetSegment: string;
  audienceSize: number;
  expectedRevenue: number;
  realizedRevenue: number;
  aiConfidence: number;
  status: 'active' | 'paused' | 'draft' | 'completed';
  offerType: string;
  createdAt: string;
}

export interface GrowthOpportunity {
  id: string;
  title: string;
  priority: 'high' | 'medium' | 'low';
  affectedCustomersCount: number;
  potentialRevenue: number;
  recommendedAction: string;
  aiConfidence: number;
  category: 'cart_recovery' | 'cross_sell' | 're_engagement' | 'pricing';
}

export interface CustomerSegment {
  id: string;
  name: string;
  customerCount: number;
  averageOrderValue: number;
  conversionRate: number;
  totalRevenue: number;
  description: string;
}

export interface SystemSettings {
  aiMode: 'demo' | 'live';
  autonomyLevel: 1 | 2 | 3; // 1: recommend only, 2: recommend + approval, 3: auto execute
  razorpayConnected: boolean;
  llmConnected: boolean;
  webhookConnected: boolean;
  merchantName: string;
  storeName: string;
  experiment: ExperimentConfig;
  /** A pending checkout idle longer than this is treated as abandoned. */
  abandonAfterMinutes: number;
}

export type Arm = 'treatment' | 'holdout';

export interface ExperimentConfig {
  id: string;
  /** 0–100: share of sessions that never see AI. */
  holdoutPercent: number;
  startedAt: string;
  /** Arms use a keyed hash (server secret), so they cannot be computed from the public id. Unset on experiments started before this existed. */
  keyed?: boolean;
}

export interface ArmTotals {
  /** Distinct exposed sessions. */
  sessions: number;
  /** Distinct sessions with a completed order. */
  converted: number;
  orders: number;
  revenue: number;
  /** Sum of squared order totals, for the AOV variance. */
  revenueSq: number;
}

export interface ExperimentTotals {
  treatment: ArmTotals;
  holdout: ArmTotals;
}

export interface LiftEstimate {
  diff: number;
  relative: number | null;
  /** Fixed-sample 95% interval: valid only if the report is read once, at a planned sample size. */
  ciLow: number;
  ciHigh: number;
  /** Always-valid 95% interval (a confidence sequence): valid however often the report is read. Null without data. */
  seqLow: number | null;
  seqHigh: number | null;
  /** True when the always-valid interval excludes zero. */
  significant: boolean;
}

/** Does the split between the arms match the configured holdout share? (chi-square, 1 df) */
export interface SampleRatioCheck {
  expectedHoldoutShare: number;
  /** null with no exposed sessions. */
  observedHoldoutShare: number | null;
  /** null when not judged (too few sessions, or a 0% / 100% holdout). */
  chiSquare: number | null;
  pValue: number | null;
  /** True when p < SRM_P_THRESHOLD: the split is broken and the numbers can't be trusted. */
  mismatch: boolean;
}

export interface ExperimentReport {
  experiment: ExperimentConfig;
  includeSimulated: boolean;
  enoughData: boolean;
  arms: Record<Arm, ArmTotals & { conversionRate: number; aov: number; revenuePerSession: number }>;
  conversionLift: LiftEstimate;
  aovLift: LiftEstimate;
  /** Revenue per exposed session: conversion and order value in one number. */
  rpsLift: LiftEstimate;
  sampleRatio: SampleRatioCheck;
}

export interface AnalyticsSummary {
  totalRevenue: number;
  aiAttributedRevenue: number;
  aiRevenueContributionPercentage: number;
  conversionRate: number;
  averageOrderValue: number;
  recoveredRevenue: number;
  activeAgentsCount: number;
  totalOrders: number;
  totalCustomers: number;
}

'use client';

import { apiSend } from './client';
import { getSessionId } from '@/lib/session';

export type ClientEventType =
  | 'PRODUCT_VIEWED'
  | 'SEARCH_PERFORMED'
  | 'PRODUCT_ADDED_TO_CART'
  | 'CHECKOUT_STARTED'
  | 'AI_RECOMMENDATION_SHOWN'
  | 'AI_BUNDLE_ACCEPTED';

type MetadataValue = string | number | boolean | string[];

/** Records a shopper behaviour event. Fire-and-forget: tracking must never break shopping. */
export function trackEvent(type: ClientEventType, metadata: Record<string, MetadataValue> = {}): void {
  apiSend('/api/events', 'POST', { type, sessionId: getSessionId(), metadata }).catch(() => {});
}

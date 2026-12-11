import { preload } from 'swr';
import { apiGet } from './client';

/** The reads each dashboard page makes first, so hovering its link can start them early. */
const PAGE_READS: Record<string, string[]> = {
  '/dashboard': ['/api/analytics/overview', '/api/agents/activity', '/api/opportunities'],
  '/dashboard/agents': ['/api/agents', '/api/settings'],
  '/dashboard/customers': ['/api/customers', '/api/products'],
  '/dashboard/products': ['/api/products'],
  '/dashboard/orders': ['/api/orders'],
  '/dashboard/payments': ['/api/payments'],
  '/dashboard/campaigns': ['/api/campaigns'],
  '/dashboard/analytics': ['/api/analytics/overview'],
  '/dashboard/experiment': ['/api/experiment?includeSimulated=false'],
  '/dashboard/activity': ['/api/agents/activity'],
  '/dashboard/settings': ['/api/settings'],
};

export function prefetchPaths(href: string): string[] {
  return PAGE_READS[href] ?? [];
}

/** Warms the SWR cache for a dashboard page; the page then renders its data on arrival. */
export function prefetchPage(href: string): void {
  for (const path of prefetchPaths(href)) {
    void preload(path, (p: string) => apiGet(p)).catch(() => undefined);
  }
}

import type { Arm } from '@/types';

/** What an AI route answers for a shopper in the experiment's holdout group (the server decides). */
export function holdoutResponse(data: unknown): data is { arm: 'holdout' } {
  return typeof data === 'object' && data !== null && (data as { arm?: unknown }).arm === 'holdout';
}

const ARM_KEY = 'antara_arm';

/** The arm the exposure call returned for this tab's session, if it ran (see recordExposure). */
export function knownArm(): Arm | null {
  try {
    const raw = window.sessionStorage.getItem(ARM_KEY);
    if (!raw) return null;
    const { arm } = JSON.parse(raw) as { arm?: Arm };
    return arm === 'holdout' || arm === 'treatment' ? arm : null;
  } catch {
    return null;
  }
}

function rememberArm(arm: Arm, experimentId: string): void {
  try {
    window.sessionStorage.setItem(ARM_KEY, JSON.stringify({ arm, experimentId, at: Date.now() }));
  } catch {
    // Private mode or storage blocked: the server still enforces the holdout.
  }
}

/** Re-asked this often, so a restarted experiment (new id, new arms) is picked up by open tabs. */
const EXPOSURE_REFRESH_MS = 10 * 60 * 1000;

/**
 * Tells the server this shopper session is in the store (the experiment's denominator) and learns
 * its arm. Called by storefront pages; at most once per tab every 10 minutes.
 */
export async function recordExposure(sessionId: string): Promise<void> {
  try {
    const raw = window.sessionStorage.getItem(ARM_KEY);
    if (raw && Date.now() - (JSON.parse(raw) as { at?: number }).at! < EXPOSURE_REFRESH_MS) return;
  } catch {
    // fall through and ask
  }
  try {
    const res = await fetch('/api/experiment/exposure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
    if (!res.ok) return;
    const { data } = (await res.json()) as { data: { arm: Arm; experimentId: string } };
    rememberArm(data.arm, data.experimentId);
  } catch {
    // Offline or rate limited: the shopper just isn't counted this time.
  }
}

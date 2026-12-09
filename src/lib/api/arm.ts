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

/** Fired on window when this tab learns its arm. */
export const ARM_EVENT = 'antara:arm';

/** `at` is when the exposure was recorded; 0 means the arm is known but no exposure was recorded yet. */
function rememberArm(arm: Arm, experimentId: string, at = Date.now()): void {
  try {
    window.sessionStorage.setItem(ARM_KEY, JSON.stringify({ arm, experimentId, at }));
  } catch {
    // Private mode or storage blocked: the server still enforces the holdout.
  }
  try {
    window.dispatchEvent(new Event(ARM_EVENT));
  } catch {
    // No window events (tests): nothing is listening.
  }
}

/**
 * This tab's arm: the remembered one, else asked of the server without recording an exposure (the
 * AI assistant waits for it, so a holdout shopper never sees the bubble). null if it can't be found.
 */
export async function lookUpArm(sessionId: string): Promise<Arm | null> {
  const known = knownArm();
  if (known) return known;
  try {
    const res = await fetch('/api/experiment/arm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
    if (!res.ok) return null;
    const { data } = (await res.json()) as { data: { arm: Arm; experimentId: string } };
    rememberArm(data.arm, data.experimentId, 0);
    return data.arm;
  } catch {
    return null;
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

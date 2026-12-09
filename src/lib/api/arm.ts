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

export function rememberArm(arm: Arm, experimentId: string): void {
  try {
    window.sessionStorage.setItem(ARM_KEY, JSON.stringify({ arm, experimentId }));
  } catch {
    // Private mode or storage blocked: the server still enforces the holdout.
  }
}

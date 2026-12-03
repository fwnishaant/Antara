const SESSION_KEY = 'antara_session';

let memorySession: string | null = null;

/** Anonymous id for this browser, used to group a shopper's events before they check out. */
export function getSessionId(): string {
  try {
    const existing = window.localStorage.getItem(SESSION_KEY);
    if (existing && existing.length >= 8) return existing;
    const created = `sess_${crypto.randomUUID()}`;
    window.localStorage.setItem(SESSION_KEY, created);
    return created;
  } catch {
    memorySession ??= `sess_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    return memorySession;
  }
}

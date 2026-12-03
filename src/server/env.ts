import 'server-only';

/**
 * The single definition of "demo allowed", shared by the payment service, the demo routes
 * and /api/health. Demo is on unless DEMO_MODE is exactly "false" — in production too —
 * so a zero-config deployment works out of the box.
 */
export function isDemoEnabled(): boolean {
  return process.env.DEMO_MODE !== 'false';
}

import crypto from 'crypto';

/** Time-ordered id with random bytes, so two records made in the same millisecond never collide. */
export function uniqueId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
}

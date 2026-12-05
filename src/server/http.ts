import 'server-only';
import { NextResponse } from 'next/server';
import type { z } from 'zod';

/** An error that is safe to show to API callers: it carries its own HTTP status and code. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    /** Extra response headers, e.g. Retry-After on a 429. */
    public readonly headers: Record<string, string> = {}
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json({ data }, { status });
}

export function fail(status: number, code: string, message: string, headers: Record<string, string> = {}): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status, headers });
}

/** Reads the request body as JSON and validates it; throws HttpError(400) on bad input. */
export async function parseJson<T>(req: Request, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Request body must be valid JSON');
  }

  const result = schema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
    throw new HttpError(400, 'VALIDATION_FAILED', `${where}${issue.message}`);
  }
  return result.data;
}

/** Converts a thrown error into a safe HTTP response, or null if it is not a known API error. */
function toKnownErrorResponse(err: unknown): NextResponse | null {
  if (err instanceof HttpError) return fail(err.status, err.code, err.message, err.headers);
  return null;
}

/**
 * Wraps a route handler so every failure becomes a `{ error }` response.
 * Unknown errors are logged server-side and returned as a generic 500 so internals never leak.
 */
export function route<A extends unknown[]>(handler: (...args: A) => Promise<NextResponse>) {
  return async (...args: A): Promise<NextResponse> => {
    try {
      return await handler(...args);
    } catch (err) {
      const known = toKnownErrorResponse(err);
      if (known) return known;
      console.error('[api] unhandled error', err);
      return fail(500, 'INTERNAL', 'Internal error');
    }
  };
}

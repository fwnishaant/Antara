import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { HttpError, ok, parseJson, route } from '@/server/http';

const jsonRequest = (body: string) =>
  new Request('http://localhost/api/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });

describe('ok', () => {
  it('wraps data in a data envelope', async () => {
    const res = ok({ a: 1 }, 201);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ data: { a: 1 } });
  });
});

describe('route', () => {
  it('maps HttpError to its status and code', async () => {
    const handler = route(async () => {
      throw new HttpError(404, 'NOT_FOUND', 'x');
    });
    const res = await handler();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'x' } });
  });

  it('hides unknown error details behind a generic 500', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = route(async () => {
      throw new Error('secret detail');
    });
    const res = await handler();
    const text = await res.text();
    expect(res.status).toBe(500);
    expect(text).not.toContain('secret detail');
    expect(JSON.parse(text)).toEqual({ error: { code: 'INTERNAL', message: 'Internal error' } });
    spy.mockRestore();
  });

  it('passes successful responses through', async () => {
    const handler = route(async (n: number) => ok(n * 2));
    expect(await (await handler(21)).json()).toEqual({ data: 42 });
  });
});

describe('parseJson', () => {
  const schema = z.object({ a: z.string() });

  it('rejects malformed JSON with INVALID_JSON', async () => {
    await expect(parseJson(jsonRequest('{'), schema)).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_JSON',
    });
  });

  it('rejects schema violations with VALIDATION_FAILED naming the field', async () => {
    const err = await parseJson(jsonRequest('{}'), schema).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(err.message).toContain('a');
  });

  it('returns parsed data when valid', async () => {
    await expect(parseJson(jsonRequest('{"a":"x"}'), schema)).resolves.toEqual({ a: 'x' });
  });
});

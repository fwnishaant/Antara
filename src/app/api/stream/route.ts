import { NextResponse } from 'next/server';
import { route } from '@/server/http';
import { withRole } from '@/server/auth';
import { repo } from '@/server/repo';
import { streamEvents } from '@/server/stream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function cursorFrom(req: Request): number | null {
  const raw = req.headers.get('last-event-id') ?? new URL(req.url).searchParams.get('cursor');
  if (raw === null || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** Live commerce events for the dashboard. With no cursor it starts at "now", so a page load does not replay history. */
export const GET = route(withRole('viewer', async (req: Request) => {
  const cursor = cursorFrom(req) ?? (await repo.latestEventSeq());
  return new NextResponse(streamEvents({ cursor, signal: req.signal }), {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}));

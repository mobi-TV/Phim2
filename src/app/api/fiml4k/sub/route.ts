import { NextRequest, NextResponse } from 'next/server';
import { FIML4K_ORIGIN, FIML4K_USER_AGENT, validateFiml4kPath } from '@/lib/fiml4k';

export const dynamic = 'force-dynamic';

/**
 * GET /api/fiml4k/sub?path=/api/subs/...
 * Strictly allowlisted WebVTT subtitle proxy for https://fiml4k.fun/api/subs/*
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const rawPath = (searchParams.get('path') || '').trim();
  const validPath = validateFiml4kPath(rawPath);

  if (!validPath || !validPath.startsWith('/api/subs/')) {
    return NextResponse.json({ ok: false, error: 'Invalid subtitle path' }, { status: 400 });
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const upstream = await fetch(`${FIML4K_ORIGIN}${validPath}`, {
      signal: controller.signal,
      cache: 'no-store',
      headers: {
        'User-Agent': FIML4K_USER_AGENT,
        Accept: 'text/vtt, text/plain, */*',
        Referer: `${FIML4K_ORIGIN}/`,
        Origin: FIML4K_ORIGIN,
      },
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      return NextResponse.json({ ok: false, error: 'Subtitle unavailable' }, { status: 404 });
    }

    const vttText = await upstream.text();
    return new NextResponse(vttText, {
      status: 200,
      headers: {
        'Content-Type': 'text/vtt; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      },
    });
  } catch {
    return NextResponse.json({ ok: false, error: 'Failed to load Film4K subtitle' }, { status: 502 });
  }
}

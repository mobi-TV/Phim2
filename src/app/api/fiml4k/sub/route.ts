import { NextRequest, NextResponse } from 'next/server';
import { FIML4K_MIRRORS, buildFiml4kFetchHeaders, validateFiml4kPath } from '@/lib/fiml4k';

export const dynamic = 'force-dynamic';

/**
 * GET /api/fiml4k/sub?path=/api/subs/...
 * Strictly allowlisted WebVTT subtitle proxy for https://fiml4k.fun/api/subs/* and https://film4k.pl/api/subs/*
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const rawPath = (searchParams.get('path') || '').trim();
  const validPath = validateFiml4kPath(rawPath);

  if (!validPath || !validPath.startsWith('/api/subs/')) {
    return NextResponse.json({ ok: false, error: 'Invalid subtitle path' }, { status: 400 });
  }

  try {
    for (const origin of FIML4K_MIRRORS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const upstream = await fetch(`${origin}${validPath}`, {
          signal: controller.signal,
          cache: 'no-store',
          headers: buildFiml4kFetchHeaders(origin, 'text/vtt, text/plain, */*'),
        });
        clearTimeout(timer);
        if (upstream.ok) {
          const vttText = await upstream.text();
          return new NextResponse(vttText, {
            status: 200,
            headers: {
              'Content-Type': 'text/vtt; charset=utf-8',
              'Cache-Control': 'public, max-age=3600',
            },
          });
        }
      } catch {
        clearTimeout(timer);
      }
    }
    return NextResponse.json({ ok: false, error: 'Subtitle unavailable' }, { status: 404 });
  } catch {
    return NextResponse.json({ ok: false, error: 'Failed to load Film4K subtitle' }, { status: 502 });
  }
}

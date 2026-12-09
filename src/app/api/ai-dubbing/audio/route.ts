import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const HIEUGAPHIM_ORIGIN = 'https://hieugaphim.fun';
const HIEUGAPHIM_HOST = 'hieugaphim.fun';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function validateAudioPath(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const s = raw.trim();
  if (
    !s.startsWith('/audio/') ||
    s.length > 1024 ||
    s.startsWith('//') ||
    s.includes('..') ||
    s.includes('@') ||
    /[\r\n\0\\]/.test(s)
  ) {
    return '';
  }
  try {
    const u = new URL(s, HIEUGAPHIM_ORIGIN);
    if (u.protocol !== 'https:' || u.hostname.toLowerCase() !== HIEUGAPHIM_HOST) return '';
    if (!u.pathname.startsWith('/audio/')) return '';
    return u.pathname + u.search;
  } catch {
    return '';
  }
}

/**
 * GET /api/ai-dubbing/audio?path=/audio/...
 * SSRF-locked Range-streaming proxy for HieuGaPhim AI Studio .m4a voiceover tracks.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const safePath = validateAudioPath(searchParams.get('path') || '');
  if (!safePath) {
    return NextResponse.json({ error: 'Invalid audio path' }, { status: 400 });
  }

  const upstreamHeaders: Record<string, string> = {
    'User-Agent': BROWSER_UA,
    Referer: `${HIEUGAPHIM_ORIGIN}/`,
  };
  const rangeHeader = request.headers.get('range');
  if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader.trim())) {
    upstreamHeaders.Range = rangeHeader.trim();
  }

  try {
    const upstream = await fetch(`${HIEUGAPHIM_ORIGIN}${safePath}`, {
      headers: upstreamHeaders,
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });

    if (!upstream.ok && upstream.status !== 206) {
      return NextResponse.json({ error: 'Audio stream unavailable' }, { status: upstream.status });
    }

    const resHeaders = new Headers();
    resHeaders.set('Content-Type', upstream.headers.get('content-type') || 'audio/mp4');
    resHeaders.set('Accept-Ranges', 'bytes');
    resHeaders.set('Cache-Control', 'public, max-age=3600');
    const contentLength = upstream.headers.get('content-length');
    if (contentLength) resHeaders.set('Content-Length', contentLength);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) resHeaders.set('Content-Range', contentRange);

    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: resHeaders,
    });
  } catch {
    return NextResponse.json({ error: 'Audio stream error' }, { status: 502 });
  }
}

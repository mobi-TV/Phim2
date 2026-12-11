import { NextRequest, NextResponse } from 'next/server';
import {
  HIEUGAPHIM_ORIGIN,
  getHieugaphimHeaders,
  validateHieugaphimAudioPath,
} from '@/lib/hieugaphim';

export const dynamic = 'force-dynamic';

/**
 * GET /api/ai-dubbing/audio?path=/audio/...
 * SSRF-locked Range-streaming proxy for HieuGaPhim AI Studio .m4a voiceover tracks.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const safePath = validateHieugaphimAudioPath(searchParams.get('path') || '');
  if (!safePath) {
    return NextResponse.json({ error: 'Invalid audio path' }, { status: 400 });
  }

  const upstreamHeaders: Record<string, string> = {
    ...getHieugaphimHeaders('/'),
    Accept: '*/*',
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

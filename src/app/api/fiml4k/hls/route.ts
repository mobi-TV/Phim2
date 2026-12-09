import { NextRequest, NextResponse } from 'next/server';
import {
  FIML4K_ORIGIN,
  FIML4K_USER_AGENT,
  resolveFreshFiml4kWatchSource,
  rewriteFiml4kMasterPlaylist,
  rewriteFiml4kMediaPlaylist,
  sanitizeFiml4kSlug,
  stripPngPolyglotPrefix,
  validateFiml4kPath,
} from '@/lib/fiml4k';

export const dynamic = 'force-dynamic';

/**
 * GET /api/fiml4k/hls
 * Mode 1: ?slug=<slug>&audio=vie|orig&s=<season>&e=<episode>&directParts=1
 * Mode 2: ?path=/api/hls/... or /api/parts/... (strictly allowlisted to https://fiml4k.fun)
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const rawSlug = (searchParams.get('slug') || '').trim();
  const rawPath = (searchParams.get('path') || '').trim();
  const audioParam = (searchParams.get('audio') || 'orig').trim().toLowerCase();
  const preferAudio: 'vie' | 'orig' = audioParam === 'vie' ? 'vie' : 'orig';
  const directParts = searchParams.get('directParts') === '1';

  let targetPath = '';

  if (rawPath) {
    targetPath = validateFiml4kPath(rawPath);
    if (!targetPath || (!targetPath.startsWith('/api/hls/') && !targetPath.startsWith('/api/parts/'))) {
      return NextResponse.json({ ok: false, error: 'Invalid or disallowed path' }, { status: 400 });
    }
  } else if (rawSlug) {
    const cleanSlug = sanitizeFiml4kSlug(rawSlug);
    if (!cleanSlug) {
      return NextResponse.json({ ok: false, error: 'Invalid slug' }, { status: 400 });
    }
    const season = Number.parseInt(searchParams.get('s') || '1', 10) || 1;
    const episodeRaw = Number.parseInt(searchParams.get('e') || '0', 10);
    const episode = Number.isFinite(episodeRaw) && episodeRaw > 0 ? episodeRaw : null;

    targetPath = await resolveFreshFiml4kWatchSource({
      slug: cleanSlug,
      season,
      episode,
      timeoutMs: 5500,
    });
    if (!targetPath) {
      return NextResponse.json({ ok: false, error: 'Stream not found on Film4K' }, { status: 404 });
    }
  } else {
    return NextResponse.json({ ok: false, error: 'Missing slug or path parameter' }, { status: 400 });
  }

  try {
    const upstreamUrl = `${FIML4K_ORIGIN}${targetPath}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    const upstream = await fetch(upstreamUrl, {
      signal: controller.signal,
      cache: 'no-store',
      headers: {
        'User-Agent': FIML4K_USER_AGENT,
        Accept: '*/*',
        Referer: `${FIML4K_ORIGIN}/`,
        Origin: FIML4K_ORIGIN,
      },
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      return NextResponse.json(
        { ok: false, error: `Upstream Film4K error (${upstream.status})` },
        { status: upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502 }
      );
    }

    // Binary segment (/api/parts/*) -> strip 67-byte PNG polyglot header -> return native fMP4
    if (targetPath.startsWith('/api/parts/')) {
      const rawBuf = new Uint8Array(await upstream.arrayBuffer());
      const unwrapped = stripPngPolyglotPrefix(rawBuf);
      const copy = new Uint8Array(unwrapped.byteLength);
      copy.set(unwrapped);
      return new NextResponse(copy.buffer, {
        status: 200,
        headers: {
          'Content-Type': 'video/mp4',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }

    // Playlist (.m3u8)
    const text = await upstream.text();
    if (!text.includes('#EXTM3U')) {
      return NextResponse.json({ ok: false, error: 'Invalid HLS playlist response' }, { status: 502 });
    }

    const isMaster = text.includes('#EXT-X-STREAM-INF:');
    const rewritten = isMaster
      ? rewriteFiml4kMasterPlaylist(text, { preferAudio, directParts })
      : rewriteFiml4kMediaPlaylist(text, { directParts });

    return new NextResponse(rewritten, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
    });
  } catch (err) {
    console.error('Film4K HLS proxy error:', err);
    return NextResponse.json({ ok: false, error: 'Failed to proxy Film4K stream' }, { status: 502 });
  }
}

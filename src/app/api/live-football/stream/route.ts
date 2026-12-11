import { NextRequest, NextResponse } from 'next/server';
import {
  COLA_TV_UA,
  getLiveFootballData,
  isAllowedLiveStreamHost,
  isSafePublicHttpUrl,
  registerAllowedStreamHost,
} from '@/lib/liveFootball';

export const dynamic = 'force-dynamic';

function buildProxyUrl(targetUrl: string, referer?: string, ua?: string): string {
  const params = new URLSearchParams();
  params.set('url', targetUrl);
  if (referer) params.set('ref', referer);
  if (ua && ua !== COLA_TV_UA) params.set('ua', ua);
  return `/api/live-football/stream?${params.toString()}`;
}

function resolveAbsoluteUrl(line: string, baseUrl: string): string {
  try {
    return new URL(line, baseUrl).toString();
  } catch {
    return line;
  }
}

function rewriteHlsPlaylist(
  playlistText: string,
  baseUrl: string,
  referer?: string,
  ua?: string
): string {
  const lines = playlistText.split(/\r?\n/);
  const out: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push(rawLine);
      continue;
    }

    // Rewrite URI="..." inside #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA, etc.
    if (trimmed.startsWith('#')) {
      if (trimmed.includes('URI="')) {
        const rewritten = trimmed.replace(/URI="([^"]+)"/g, (_m, uri) => {
          const abs = resolveAbsoluteUrl(uri, baseUrl);
          if (isSafePublicHttpUrl(abs)) {
            registerAllowedStreamHost(abs);
            return `URI="${buildProxyUrl(abs, referer, ua)}"`;
          }
          return `URI="${uri}"`;
        });
        out.push(rewritten);
      } else {
        out.push(rawLine);
      }
      continue;
    }

    // Media segment or variant playlist URI line
    const abs = resolveAbsoluteUrl(trimmed, baseUrl);
    if (isSafePublicHttpUrl(abs)) {
      registerAllowedStreamHost(abs);
      out.push(buildProxyUrl(abs, referer, ua));
    } else {
      out.push(rawLine);
    }
  }

  return out.join('\n');
}

export async function GET(request: NextRequest) {
  let timedOut = false;
  try {
    const { searchParams } = new URL(request.url);
    const rawTarget = (searchParams.get('url') || '').trim();
    const rawRef = (searchParams.get('ref') || '').trim();
    const rawUa = (searchParams.get('ua') || '').trim().replace(/[\r\n]/g, '').slice(0, 220);

    if (!rawTarget || !isSafePublicHttpUrl(rawTarget)) {
      return NextResponse.json({ error: 'Invalid stream URL' }, { status: 400 });
    }

    const parsedTarget = new URL(rawTarget);

    // Ensure dynamic allowlist is warm on cold server start
    if (!isAllowedLiveStreamHost(parsedTarget.hostname)) {
      await getLiveFootballData(false);
    }

    if (!isAllowedLiveStreamHost(parsedTarget.hostname)) {
      return NextResponse.json({ error: 'Stream host not allowed' }, { status: 403 });
    }

    const safeRef = rawRef && isSafePublicHttpUrl(rawRef) ? rawRef : undefined;
    const safeUa = rawUa || COLA_TV_UA;

    const upstreamHeaders: Record<string, string> = {
      'User-Agent': safeUa,
      Accept: '*/*',
    };
    if (safeRef) {
      upstreamHeaders['Referer'] = safeRef;
      try {
        upstreamHeaders['Origin'] = new URL(safeRef).origin;
      } catch {
        // ignore invalid origin
      }
    }

    const controller = new AbortController();
    const isRequestedFlv = parsedTarget.pathname.toLowerCase().includes('.flv');
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, isRequestedFlv ? 12000 : 8500);

    const onClientAbort = () => controller.abort();
    if (request.signal.aborted) {
      clearTimeout(timer);
      return new NextResponse(null, { status: 499 });
    }
    request.signal.addEventListener('abort', onClientAbort, { once: true });

    let upstream: Response;
    try {
      upstream = await fetch(rawTarget, {
        cache: 'no-store',
        redirect: 'follow',
        signal: controller.signal,
        headers: upstreamHeaders,
      });
    } catch (err) {
      clearTimeout(timer);
      request.signal.removeEventListener('abort', onClientAbort);
      throw err;
    }

    // Headers received — clear connection timeout so live streams stay open continuously
    clearTimeout(timer);

    if (!upstream.ok) {
      request.signal.removeEventListener('abort', onClientAbort);
      return NextResponse.json(
        { error: `Upstream returned ${upstream.status}` },
        { status: upstream.status === 404 ? 404 : 502 }
      );
    }

    const finalUrl = upstream.url && isSafePublicHttpUrl(upstream.url) ? upstream.url : rawTarget;
    if (finalUrl !== rawTarget) {
      registerAllowedStreamHost(finalUrl);
    }
    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const isPlaylist =
      contentType.includes('mpegurl') ||
      contentType.includes('m3u') ||
      parsedTarget.pathname.toLowerCase().endsWith('.m3u8');

    if (isPlaylist) {
      try {
        const text = await upstream.text();
        if (text.includes('#EXTM3U')) {
          const rewritten = rewriteHlsPlaylist(text, finalUrl, safeRef, safeUa);
          return new NextResponse(rewritten, {
            status: 200,
            headers: {
              'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          });
        }
      } finally {
        request.signal.removeEventListener('abort', onClientAbort);
      }
    }

    const isFlvStream =
      isRequestedFlv ||
      contentType.includes('flv') ||
      finalUrl.toLowerCase().includes('.flv');

    if (isFlvStream && upstream.body) {
      const reader = upstream.body.getReader();
      const passthrough = new ReadableStream<Uint8Array>({
        async pull(streamController) {
          try {
            const { done, value } = await reader.read();
            if (done) {
              request.signal.removeEventListener('abort', onClientAbort);
              streamController.close();
              return;
            }
            if (value) {
              streamController.enqueue(value);
            }
          } catch {
            request.signal.removeEventListener('abort', onClientAbort);
            try {
              streamController.close();
            } catch {
              // stream already closed
            }
          }
        },
        cancel() {
          request.signal.removeEventListener('abort', onClientAbort);
          controller.abort();
          reader.cancel().catch(() => {});
        },
      });

      return new Response(passthrough, {
        status: 200,
        headers: {
          'Content-Type': contentType.includes('flv') ? contentType : 'video/x-flv',
          'Cache-Control': 'no-store, no-transform',
          'X-Accel-Buffering': 'no',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    try {
      const body = await upstream.arrayBuffer();
      return new NextResponse(body, {
        status: 200,
        headers: {
          'Content-Type': upstream.headers.get('content-type') || 'video/mp2t',
          'Cache-Control': 'public, max-age=10',
        },
      });
    } finally {
      request.signal.removeEventListener('abort', onClientAbort);
    }
  } catch (error) {
    const errName = error instanceof Error ? error.name : '';
    if (errName === 'AbortError' || timedOut || request.signal.aborted) {
      return NextResponse.json(
        { error: timedOut ? 'Stream upstream timed out' : 'Client aborted stream request' },
        { status: timedOut ? 504 : 499 }
      );
    }
    return NextResponse.json({ error: 'Stream proxy unavailable' }, { status: 502 });
  }
}

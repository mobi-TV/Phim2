import { NextRequest, NextResponse } from 'next/server';
import {
  AURAFLIX_ORIGIN,
  AURAFLIX_USER_AGENT,
  isSafeVicdnEpisodeUrl,
} from '@/lib/auraflix';

export const dynamic = 'force-dynamic';

const AURAFLIX_PROXY_ORIGIN = 'https://auraflixproxy.auraflix.vip';
const EXTRACT_CACHE_TTL_MS = 5 * 60 * 1000;
const MIRROR_CACHE_TTL_MS = 15 * 60 * 1000;

interface CacheEntry<T> {
  val: T;
  exp: number;
}

const g = globalThis as typeof globalThis & {
  __auraflixExtractCache?: Map<string, CacheEntry<any>>;
  __auraflixExtractInFlight?: Map<string, Promise<any | null>>;
  __auraflixMirrorCache?: Map<string, CacheEntry<string | null>>;
};

const extractCache = g.__auraflixExtractCache || new Map<string, CacheEntry<any>>();
const extractInFlight = g.__auraflixExtractInFlight || new Map<string, Promise<any | null>>();
const mirrorCache = g.__auraflixMirrorCache || new Map<string, CacheEntry<string | null>>();

g.__auraflixExtractCache = extractCache;
g.__auraflixExtractInFlight = extractInFlight;
g.__auraflixMirrorCache = mirrorCache;

function getCache<T>(map: Map<string, CacheEntry<T>>, key: string): T | undefined {
  const hit = map.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.exp) {
    map.delete(key);
    return undefined;
  }
  return hit.val;
}

function setCache<T>(map: Map<string, CacheEntry<T>>, key: string, val: T, ttlMs: number, maxSize = 200): void {
  if (map.size >= maxSize) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
  map.set(key, { val, exp: Date.now() + ttlMs });
}

/**
 * Strictly allowlist ViCDN direct segment URLs for fallback proxying:
 * only `https://x<digits>.vicdn.cc/<safe-filename>`
 */
function validateSafeVicdnSegmentUrl(raw: string): string {
  const s = String(raw || '').trim();
  if (!s || s.length > 512 || /[\r\n\0\\]/.test(s)) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    if (!/^x\d+\.vicdn\.cc$/i.test(u.hostname)) return '';
    if (!/^\/[a-zA-Z0-9._-]{4,240}$/.test(u.pathname) || u.pathname.includes('..')) return '';
    return u.toString();
  } catch {
    return '';
  }
}

async function fetchExtractFromHost(origin: string, rawUrl: string, timeoutMs: number): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const extractUrl = `${origin}/api/vicdn/extract?url=${encodeURIComponent(rawUrl)}`;
    const upstream = await fetch(extractUrl, {
      signal: controller.signal,
      cache: 'no-store',
      headers: {
        'User-Agent': AURAFLIX_USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        Referer: `${AURAFLIX_ORIGIN}/`,
        Origin: AURAFLIX_ORIGIN,
      },
    });
    if (!upstream.ok) return null;
    const data = await upstream.json();
    if (!data || typeof data !== 'object') return null;
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchAuraFlixExtractCached(rawUrl: string): Promise<any | null> {
  const cached = getCache(extractCache, rawUrl);
  if (cached !== undefined) return cached;

  const existing = extractInFlight.get(rawUrl);
  if (existing) return existing;

  const promise = (async () => {
    try {
      // Primary extractor (12s timeout), then fallback proxy host (12s timeout)
      let data = await fetchExtractFromHost(AURAFLIX_ORIGIN, rawUrl, 12000);
      if (!data) {
        data = await fetchExtractFromHost(AURAFLIX_PROXY_ORIGIN, rawUrl, 12000);
      }
      if (data) {
        setCache(extractCache, rawUrl, data, EXTRACT_CACHE_TTL_MS, 200);
      }
      return data;
    } finally {
      extractInFlight.delete(rawUrl);
    }
  })();

  extractInFlight.set(rawUrl, promise);
  return promise;
}

/**
 * Probe whether an unthrottled Cloudflare Pages CDN mirror exists for a rate-limited `x<N>.vicdn.cc` stream:
 * `https://x103.vicdn.cc/mv-1301421-1-1-index10001.png`
 * -> `https://mv-1301421-1-1.x103-vicdn-cc.pages.dev/mv-1301421-1-1-index10001.png`
 */
async function resolveCloudflarePagesMirror(
  shardHost: string,
  epId: string,
  sampleFile: string
): Promise<string | null> {
  const cleanShard = shardHost.toLowerCase(); // e.g. x103.vicdn.cc
  const cleanEp = epId.toLowerCase(); // e.g. mv-1301421-1-1
  const cacheKey = `${cleanEp}@${cleanShard}`;
  const cached = getCache(mirrorCache, cacheKey);
  if (cached !== undefined) return cached;

  const mirrorOrigin = `https://${cleanEp}.${cleanShard.replace(/\./g, '-')}.pages.dev`;
  const probeUrl = `${mirrorOrigin}/${sampleFile}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    let res = await fetch(probeUrl, {
      method: 'HEAD',
      signal: controller.signal,
      cache: 'no-store',
      headers: { 'User-Agent': AURAFLIX_USER_AGENT },
    });
    if (res.status === 405) {
      res = await fetch(probeUrl, {
        method: 'GET',
        signal: controller.signal,
        cache: 'no-store',
        headers: { 'User-Agent': AURAFLIX_USER_AGENT, Range: 'bytes=0-31' },
      });
    }
    const ok = res.status === 200 || res.status === 206;
    const result = ok ? mirrorOrigin : null;
    setCache(mirrorCache, cacheKey, result, MIRROR_CACHE_TTL_MS, 300);
    return result;
  } catch {
    setCache(mirrorCache, cacheKey, null, 60 * 1000, 300);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Rewrite rate-limited `https://x<N>.vicdn.cc/...` segment URLs in an AuraFlix playlist:
 * 1) Upgrade to unthrottled Cloudflare Pages CDN mirror (`https://<epId>.x<N>-vicdn-cc.pages.dev/...`)
 *    which supports full burst downloads with ACAO: * and zero HTTP 403 throttling.
 * 2) If no Pages mirror exists for a rare episode, route segments through our SSRF-locked retry proxy.
 */
async function optimizeAuraFlixPlaylist(m3u8: string): Promise<string> {
  const match = m3u8.match(/https:\/\/(x\d+\.vicdn\.cc)\/([a-z0-9-]+?)-index([a-z0-9._-]*)/i);
  if (!match) return m3u8;

  const shardHost = match[1];
  const epId = match[2];
  const sampleFile = `${epId}-index${match[3] || '.png'}`;

  const mirrorOrigin = await resolveCloudflarePagesMirror(shardHost, epId, sampleFile);
  const hostPrefixRe = new RegExp(`https://${shardHost.replace(/\./g, '\\.')}/`, 'gi');

  if (mirrorOrigin) {
    return m3u8.replace(hostPrefixRe, `${mirrorOrigin}/`);
  }

  // Fallback: proxy individual unmirrored `x<N>.vicdn.cc` segments with automatic 403 backoff retry
  const lines = m3u8.replace(/\r\n/g, '\n').split('\n');
  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        if (!trimmed.includes('URI="')) return line;
        return trimmed.replace(/URI="([^"]+)"/g, (m, uri) => {
          const safe = validateSafeVicdnSegmentUrl(uri);
          return safe ? `URI="/api/auraflix/hls?seg=${encodeURIComponent(safe)}"` : m;
        });
      }
      const safe = validateSafeVicdnSegmentUrl(trimmed);
      return safe ? `/api/auraflix/hls?seg=${encodeURIComponent(safe)}` : line;
    })
    .join('\n');
}

async function handleSegmentProxy(rawSeg: string): Promise<NextResponse> {
  const segUrl = validateSafeVicdnSegmentUrl(rawSeg);
  if (!segUrl) {
    return NextResponse.json({ ok: false, error: 'Invalid segment URL' }, { status: 400 });
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, 350 * attempt + Math.floor(Math.random() * 200)));
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(segUrl, {
        signal: controller.signal,
        cache: 'no-store',
        headers: {
          'User-Agent': AURAFLIX_USER_AGENT,
          Accept: '*/*',
          Referer: 'https://vicdn.cc/',
        },
      });
      if (res.ok) {
        const buf = await res.arrayBuffer();
        return new NextResponse(buf, {
          status: 200,
          headers: {
            'Content-Type': res.headers.get('content-type') || 'video/mp2t',
            'Cache-Control': 'public, max-age=3600',
          },
        });
      }
      if (res.status !== 403 && res.status !== 429 && res.status < 500) {
        return NextResponse.json({ ok: false, error: `Segment error (${res.status})` }, { status: res.status });
      }
    } catch {
      // retry next attempt
    } finally {
      clearTimeout(timer);
    }
  }

  return NextResponse.json({ ok: false, error: 'AuraFlix segment temporarily unavailable' }, { status: 502 });
}

/**
 * GET /api/auraflix/hls?url=https://vicdn.cc/tv-345233-1-1&track=original
 * Mode 1: ?url=https://vicdn.cc/<epId>&track=<key> — extracts HLS playlist, caches it, and upgrades
 *         rate-limited `x<N>.vicdn.cc` segments to unthrottled Cloudflare Pages CDN mirrors.
 * Mode 2: ?seg=https://x<N>.vicdn.cc/<file> — SSRF-locked retry proxy fallback for rare unmirrored episodes.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const rawSeg = (searchParams.get('seg') || '').trim();
  if (rawSeg) {
    return handleSegmentProxy(rawSeg);
  }

  const rawUrl = (searchParams.get('url') || '').trim();
  const trackKey = (searchParams.get('track') || '').trim().toLowerCase();

  if (!isSafeVicdnEpisodeUrl(rawUrl)) {
    return NextResponse.json({ ok: false, error: 'Invalid AuraFlix ViCDN URL' }, { status: 400 });
  }

  const data = await fetchAuraFlixExtractCached(rawUrl);
  if (!data) {
    return NextResponse.json({ ok: false, error: 'Failed to load AuraFlix stream' }, { status: 502 });
  }

  const tracks: any[] = Array.isArray(data?.audioTracks) ? data.audioTracks : [];
  const chosen =
    (trackKey
      ? tracks.find((t) => String(t?.key || '').toLowerCase() === trackKey && t?.m3u8Content)
      : null) ||
    tracks.find((t) => typeof t?.m3u8Content === 'string' && t.m3u8Content.includes('#EXTM3U')) ||
    null;

  const rawM3u8 = chosen?.m3u8Content || (typeof data?.m3u8Content === 'string' ? data.m3u8Content : '');
  if (!rawM3u8 || !rawM3u8.includes('#EXTM3U')) {
    return NextResponse.json({ ok: false, error: 'AuraFlix HLS playlist unavailable' }, { status: 404 });
  }

  const optimizedM3u8 = await optimizeAuraFlixPlaylist(rawM3u8);

  return new NextResponse(optimizedM3u8, {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
      'Cache-Control': 'private, max-age=60',
    },
  });
}

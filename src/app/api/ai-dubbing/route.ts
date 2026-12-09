import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const HIEUGAPHIM_ORIGIN = 'https://hieugaphim.fun';
const HIEUGAPHIM_HOST = 'hieugaphim.fun';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface AiDubCacheEntry {
  data: any;
  expiry: number;
}

const gDubCache: Map<string, AiDubCacheEntry> =
  (globalThis as any).__nuiphimAiDubCache ||
  ((globalThis as any).__nuiphimAiDubCache = new Map());

const DUB_TTL_MS = 10 * 60 * 1000;

/**
 * Strictly validates that an audio path returned by HieuGaPhim stays confined to https://hieugaphim.fun/audio/
 */
function validateHieuGaAudioPath(rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  let s = rawUrl.trim();
  if (!s || s.length > 1024 || /[\r\n\0\\]/.test(s)) return '';

  if (s.startsWith('http://') || s.startsWith('https://')) {
    try {
      const parsed = new URL(s);
      if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== HIEUGAPHIM_HOST) {
        return '';
      }
      s = parsed.pathname + parsed.search;
    } catch {
      return '';
    }
  }

  if (!s.startsWith('/audio/') || s.startsWith('//') || s.includes('..') || s.includes('@')) {
    return '';
  }

  try {
    const check = new URL(s, HIEUGAPHIM_ORIGIN);
    if (check.hostname.toLowerCase() !== HIEUGAPHIM_HOST || !check.pathname.startsWith('/audio/')) {
      return '';
    }
    return check.pathname + check.search;
  } catch {
    return '';
  }
}

/**
 * GET /api/ai-dubbing?slug=...&episode=1&episodeName=...&originName=...&name=...&year=2026
 * Proxies HieuGaPhim's AI Studio 48kHz dubbing track lookup with strict input & host validation.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const rawSlug = (searchParams.get('slug') || '').trim().slice(0, 200);
  if (!rawSlug || !/^[a-zA-Z0-9_-]+$/.test(rawSlug)) {
    return NextResponse.json({ ok: false, available: false, error: 'Invalid slug' }, { status: 400 });
  }

  const epNum = Number.parseInt((searchParams.get('episode') || '1').trim(), 10);
  const episode = Number.isInteger(epNum) && epNum >= 1 && epNum <= 2000 ? String(epNum) : '1';
  const episodeName = (searchParams.get('episodeName') || '').trim().slice(0, 80);
  const originName = (searchParams.get('originName') || '').trim().slice(0, 200);
  const name = (searchParams.get('name') || '').trim().slice(0, 200);
  const yearRaw = Number.parseInt((searchParams.get('year') || '').trim(), 10);
  const year = Number.isInteger(yearRaw) && yearRaw >= 1900 && yearRaw <= 2100 ? String(yearRaw) : '';

  const cacheKey = `${rawSlug}:${episode}`;
  const now = Date.now();
  const cached = gDubCache.get(cacheKey);
  if (cached && now < cached.expiry) {
    return NextResponse.json(cached.data);
  }

  try {
    const upstreamParams = new URLSearchParams({
      slug: rawSlug,
      episode,
    });
    if (episodeName) upstreamParams.set('episodeName', episodeName);
    if (originName) upstreamParams.set('originName', originName);
    if (name) upstreamParams.set('name', name);
    if (year) upstreamParams.set('year', year);

    const res = await fetch(`${HIEUGAPHIM_ORIGIN}/api/ai-dubbing?${upstreamParams.toString()}`, {
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'User-Agent': BROWSER_UA,
        Referer: `${HIEUGAPHIM_ORIGIN}/movie/${encodeURIComponent(rawSlug)}`,
      },
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      const emptyPayload = { ok: false, available: false, slug: rawSlug, episode };
      return NextResponse.json(emptyPayload);
    }

    const raw = await res.json();
    const safeAudioPath = validateHieuGaAudioPath(String(raw?.audioUrl || ''));
    const available = Boolean(raw?.available && safeAudioPath);

    const payload = {
      ok: available,
      available,
      slug: rawSlug,
      episode: String(raw?.episode || episode),
      availableEpisodes: Array.isArray(raw?.availableEpisodes)
        ? raw.availableEpisodes.map((e: any) => String(e)).slice(0, 500)
        : [],
      title: String(raw?.title || '').slice(0, 200),
      voice: String(raw?.voice || 'HieuGaPhim AI Studio 48kHz').slice(0, 200),
      delay: typeof raw?.delay === 'number' && Number.isFinite(raw.delay) ? raw.delay : 0,
      adOffset: typeof raw?.adOffset === 'number' && Number.isFinite(raw.adOffset) ? raw.adOffset : 0,
      adStart: typeof raw?.adStart === 'number' && Number.isFinite(raw.adStart) ? raw.adStart : 0,
      audioUrl: available ? `/api/ai-dubbing/audio?path=${encodeURIComponent(safeAudioPath)}` : '',
    };

    if (gDubCache.size > 300) gDubCache.clear();
    gDubCache.set(cacheKey, { data: payload, expiry: now + (available ? DUB_TTL_MS : 2 * 60 * 1000) });

    return NextResponse.json(payload);
  } catch {
    return NextResponse.json({ ok: false, available: false, slug: rawSlug, episode });
  }
}

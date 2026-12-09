import { MovieServer } from '@/types/movie';

export const FIML4K_ORIGIN = 'https://fiml4k.fun';
export const FIML4K_HOST = 'fiml4k.fun';
export const FIML4K_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface CacheEntry<T> {
  val: T;
  exp: number;
}

const searchCache = new Map<string, CacheEntry<Fiml4kNormalizedItem[]>>();
const watchCache = new Map<string, CacheEntry<any>>();
const masterInfoCache = new Map<string, CacheEntry<Fiml4kMasterInfo>>();

const SEARCH_TTL_MS = 5 * 60 * 1000;
const WATCH_TTL_MS = 5 * 60 * 1000;
const MASTER_INFO_TTL_MS = 8 * 60 * 1000;

let consecutiveFailures = 0;
let circuitOpenUntil = 0;

function isCircuitOpen(): boolean {
  if (Date.now() < circuitOpenUntil) return true;
  if (circuitOpenUntil > 0) {
    circuitOpenUntil = 0;
    consecutiveFailures = 0;
  }
  return false;
}

function noteSuccess() {
  consecutiveFailures = 0;
  circuitOpenUntil = 0;
}

function noteFailure() {
  consecutiveFailures += 1;
  if (consecutiveFailures >= 4) {
    circuitOpenUntil = Date.now() + 30 * 1000;
  }
}

function getCache<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() > entry.exp) {
    map.delete(key);
    return null;
  }
  return entry.val;
}

function setCache<T>(map: Map<string, CacheEntry<T>>, key: string, val: T, ttlMs: number, maxSize = 200) {
  if (map.size >= maxSize) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
  map.set(key, { val, exp: Date.now() + ttlMs });
}

function removeVietnameseTones(str: string): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function normalizeTitleKey(str: string): string {
  return removeVietnameseTones(str)
    .toLowerCase()
    .replace(/['’`":.,!?()[\]{}\-–—_/\\|+&]/g, ' ')
    .replace(/\b(the|a|an|season|phan|tap|movie|film|part|vietsub|thuyet minh|long tieng|4k|uhd|1080p|hd)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugifyText(str: string): string {
  return removeVietnameseTones(str)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function sanitizeFiml4kSlug(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .replace(/^fiml4k_/i, '')
    .split(':')[0]
    .toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,160}$/.test(clean)) return '';
  return clean;
}

/**
 * STRICT SSRF-SAFE PATH VALIDATOR
 * Only permits relative paths on https://fiml4k.fun under /api/hls/, /api/parts/, or /api/subs/.
 */
export function validateFiml4kPath(rawInput: string): string {
  if (!rawInput || typeof rawInput !== 'string') return '';
  let s = rawInput.trim();
  if (!s || s.length > 1024 || /[\r\n\0\\]/.test(s)) return '';

  if (s.startsWith('http://') || s.startsWith('https://')) {
    try {
      const parsed = new URL(s);
      if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== FIML4K_HOST) {
        return '';
      }
      s = parsed.pathname + parsed.search;
    } catch {
      return '';
    }
  }

  if (!s.startsWith('/')) return '';
  if (s.startsWith('//') || s.includes('..') || s.includes('@')) return '';

  try {
    const check = new URL(s, FIML4K_ORIGIN);
    if (check.hostname.toLowerCase() !== FIML4K_HOST) return '';
    const p = check.pathname;
    if (!p.startsWith('/api/hls/') && !p.startsWith('/api/parts/') && !p.startsWith('/api/subs/')) {
      return '';
    }
    return check.pathname + check.search;
  } catch {
    return '';
  }
}

export interface Fiml4kNormalizedItem {
  slug: string;
  type: 'movie' | 'series';
  name: string;
  originName: string;
  year: string;
  quality: string;
  viDub: boolean;
  viSubs: boolean;
  maxHeight: number;
}

export interface Fiml4kMasterInfo {
  hasVieAudio: boolean;
  hasOrigAudio: boolean;
  maxHeight: number;
  videoCodec: string;
  vttTracks: { lang: string; name: string; vttPath: string }[];
}

function normalizeFiml4kItem(item: any): Fiml4kNormalizedItem | null {
  if (!item || !item.slug) return null;
  const slug = sanitizeFiml4kSlug(item.slug);
  if (!slug) return null;

  const isSeries = item.mediaType === 'tv' || Number(item.epTotal || 0) > 1 || Number(item.epCount || 0) > 1;
  const viTitle = String(item.title?.vi || '').trim();
  const enTitle = String(item.title?.en || '').trim();
  const name = viTitle || enTitle || slug;
  const originName = enTitle || viTitle || slug;
  const rawRes = String(item.maxRes || '').toUpperCase();
  const maxHeight = Number(item.maxHeight || 0);
  const is4k = rawRes.includes('4K') || rawRes.includes('2160') || maxHeight >= 2000;

  return {
    slug,
    type: isSeries ? 'series' : 'movie',
    name,
    originName,
    year: item.year ? String(item.year) : '',
    quality: is4k ? '4K' : rawRes || '1080p',
    viDub: Boolean(item.viDub),
    viSubs: Boolean(item.viSubs),
    maxHeight,
  };
}

async function fetchFiml4kJson(pathname: string, params: Record<string, string | number> = {}, timeoutMs = 4800): Promise<any | null> {
  if (isCircuitOpen()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const u = new URL(pathname, FIML4K_ORIGIN);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') u.searchParams.set(k, String(v));
    }
    const res = await fetch(u.toString(), {
      signal: controller.signal,
      cache: 'no-store',
      headers: {
        'User-Agent': FIML4K_USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        Referer: `${FIML4K_ORIGIN}/`,
        Origin: FIML4K_ORIGIN,
      },
    });
    clearTimeout(timer);
    if (res.status >= 200 && res.status < 300) {
      const data = await res.json();
      if (data && typeof data === 'object') {
        noteSuccess();
        return data;
      }
    } else if (res.status >= 500 || res.status === 429) {
      noteFailure();
    }
    return null;
  } catch {
    clearTimeout(timer);
    noteFailure();
    return null;
  }
}

async function fetchFiml4kText(validPath: string, timeoutMs = 4000): Promise<string | null> {
  const safePath = validateFiml4kPath(validPath);
  if (!safePath) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${FIML4K_ORIGIN}${safePath}`, {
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
    if (!res.ok) return null;
    return await res.text();
  } catch {
    clearTimeout(timer);
    return null;
  }
}

export async function searchFiml4k(keyword: string, limit = 10, timeoutMs = 4200): Promise<Fiml4kNormalizedItem[]> {
  const cleanKw = String(keyword || '').trim();
  if (!cleanKw || cleanKw.length < 2) return [];
  const cacheKey = `q:${cleanKw.toLowerCase()}`;
  const cached = getCache(searchCache, cacheKey);
  if (cached) return cached.slice(0, limit);

  const data = await fetchFiml4kJson('/api/home', { q: cleanKw, page: 1 }, timeoutMs);
  let list = Array.isArray(data?.list) ? data.list : [];

  if (list.length === 0) {
    const noTone = removeVietnameseTones(cleanKw).trim();
    if (noTone && noTone.toLowerCase() !== cleanKw.toLowerCase()) {
      const data2 = await fetchFiml4kJson('/api/home', { q: noTone, page: 1 }, timeoutMs);
      list = Array.isArray(data2?.list) ? data2.list : [];
    }
  }

  const items = list.map(normalizeFiml4kItem).filter(Boolean) as Fiml4kNormalizedItem[];
  if (items.length > 0) setCache(searchCache, cacheKey, items, SEARCH_TTL_MS);
  return items.slice(0, limit);
}

export async function fetchFiml4kWatchData(slugOrId: string, forceRefresh = false, timeoutMs = 4800): Promise<any | null> {
  const slug = sanitizeFiml4kSlug(slugOrId);
  if (!slug) return null;

  if (!forceRefresh) {
    const cached = getCache(watchCache, slug);
    if (cached) return cached;
  }

  const data = await fetchFiml4kJson(`/api/watch/${encodeURIComponent(slug)}`, {}, timeoutMs);
  if (!data || !data.movie) return null;
  setCache(watchCache, slug, data, WATCH_TTL_MS, 200);
  return data;
}

function pickEpisodeEntry(episodes: any[], seasonNum?: number, episodeNum?: number | null): any | null {
  if (!Array.isArray(episodes) || episodes.length === 0) return null;
  const s = Math.max(1, Number(seasonNum) || 1);
  const e = Number(episodeNum || 0);

  if (Number.isFinite(e) && e > 0) {
    const exact = episodes.find((ep) => (Number(ep.season) || 1) === s && Number(ep.episode) === e);
    if (exact) return exact;
    const byEpOnly = episodes.find((ep) => Number(ep.episode) === e);
    if (byEpOnly) return byEpOnly;
    return null;
  }

  const sorted = [...episodes].sort((a, b) => {
    const sd = (Number(a.season) || 1) - (Number(b.season) || 1);
    return sd !== 0 ? sd : (Number(a.episode) || 0) - (Number(b.episode) || 0);
  });
  return sorted[0] || null;
}

function extractHlsSourcePath(sourcesArr: any[], fallbackHlsUrl = ''): string {
  if (Array.isArray(sourcesArr)) {
    for (const s of sourcesArr) {
      const u = s?.url || s?.hls || s?.src || '';
      if (typeof u === 'string' && u.includes('/api/hls/') && u.includes('.m3u8')) {
        return validateFiml4kPath(u);
      }
    }
  }
  if (fallbackHlsUrl && typeof fallbackHlsUrl === 'string') {
    return validateFiml4kPath(fallbackHlsUrl);
  }
  return '';
}

export async function resolveFreshFiml4kWatchSource(opts: {
  slug: string;
  season?: number;
  episode?: number | null;
  forceRefresh?: boolean;
  timeoutMs?: number;
}): Promise<string> {
  const cleanSlug = sanitizeFiml4kSlug(opts.slug);
  if (!cleanSlug) return '';

  const watch = await fetchFiml4kWatchData(cleanSlug, Boolean(opts.forceRefresh), opts.timeoutMs || 5000);
  if (!watch || !watch.movie) return '';

  const isSeries = watch.movie.mediaType === 'tv' || (Array.isArray(watch.episodes) && watch.episodes.length > 0);
  if (isSeries && Array.isArray(watch.episodes) && watch.episodes.length > 0) {
    const ep = pickEpisodeEntry(watch.episodes, opts.season || 1, opts.episode);
    if (!ep) return '';
    return extractHlsSourcePath(ep.sources);
  }
  return extractHlsSourcePath(watch.sources, watch.movie.hlsUrl);
}

export async function inspectFiml4kMasterPlaylist(masterPath: string, cacheKey: string, timeoutMs = 3200): Promise<Fiml4kMasterInfo | null> {
  const cached = getCache(masterInfoCache, cacheKey);
  if (cached) return cached;

  const text = await fetchFiml4kText(masterPath, timeoutMs);
  if (!text || !text.includes('#EXTM3U')) return null;

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let hasVieAudio = false;
  let hasOrigAudio = false;
  let maxHeight = 0;
  let videoCodec = '';
  const subtitlePlaylists: { lang: string; name: string; uri: string }[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('#EXT-X-MEDIA:') && line.includes('TYPE=AUDIO')) {
      const lang = (line.match(/LANGUAGE="([^"]+)"/i)?.[1] || '').toLowerCase();
      const name = (line.match(/NAME="([^"]+)"/i)?.[1] || '').toLowerCase();
      if (lang === 'vie' || lang === 'vi' || /\b(vie|viet|thuyet minh|long tieng)\b/i.test(name)) {
        hasVieAudio = true;
      } else {
        hasOrigAudio = true;
      }
    } else if (line.startsWith('#EXT-X-MEDIA:') && line.includes('TYPE=SUBTITLES')) {
      const lang = (line.match(/LANGUAGE="([^"]+)"/i)?.[1] || 'vie').toLowerCase();
      const name = line.match(/NAME="([^"]+)"/i)?.[1] || 'Subtitle';
      const uri = line.match(/URI="([^"]+)"/i)?.[1];
      if (uri) subtitlePlaylists.push({ lang, name, uri });
    } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
      if (resMatch) {
        const h = parseInt(resMatch[2], 10);
        if (h > maxHeight) maxHeight = h;
      }
      const codecMatch = line.match(/CODECS="([^"]+)"/i);
      if (codecMatch && !videoCodec) videoCodec = codecMatch[1];
    }
  }

  const pickedSubs = subtitlePlaylists
    .sort((a, b) => {
      const aVie = a.lang === 'vie' || a.lang === 'vi' || /vi[eệ]t/i.test(a.name) ? 1 : 0;
      const bVie = b.lang === 'vie' || b.lang === 'vi' || /vi[eệ]t/i.test(b.name) ? 1 : 0;
      return bVie - aVie;
    })
    .slice(0, 2);

  const vttTracks: { lang: string; name: string; vttPath: string }[] = [];
  const subSettled = await Promise.allSettled(
    pickedSubs.map(async (sub) => {
      const subText = await fetchFiml4kText(sub.uri, 2400);
      if (!subText) return null;
      const vttLine = subText
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith('#') && /\.vtt(\?|$)/i.test(l));
      if (!vttLine) return null;
      const validVtt = validateFiml4kPath(vttLine);
      if (!validVtt) return null;
      return {
        lang: sub.lang === 'vi' ? 'vie' : sub.lang || 'vie',
        name: sub.name,
        vttPath: validVtt,
      };
    })
  );

  for (const r of subSettled) {
    if (r.status === 'fulfilled' && r.value) vttTracks.push(r.value);
  }

  const info: Fiml4kMasterInfo = { hasVieAudio, hasOrigAudio, maxHeight, videoCodec, vttTracks };
  setCache(masterInfoCache, cacheKey, info, MASTER_INFO_TTL_MS, 250);
  return info;
}

function isStrictMatch(targetTitle: string, targetOrigin: string, targetYear: number | string | undefined, cand: Fiml4kNormalizedItem): boolean {
  const tYr = parseInt(String(targetYear || '').slice(0, 4), 10);
  const cYr = parseInt(String(cand.year || '').slice(0, 4), 10);
  if (tYr >= 1950 && cYr >= 1950 && Math.abs(tYr - cYr) > 1) return false;

  const targets = [normalizeTitleKey(targetTitle), normalizeTitleKey(targetOrigin)].filter((x) => x.length >= 2);
  const cands = [normalizeTitleKey(cand.name), normalizeTitleKey(cand.originName)].filter((x) => x.length >= 2);
  if (targets.length === 0 || cands.length === 0) return false;

  for (const t of targets) {
    for (const c of cands) {
      if (t === c) return true;
      if (t.length >= 5 && c.length >= 5 && (t.includes(c) || c.includes(t))) {
        const ratio = Math.min(t.length, c.length) / Math.max(t.length, c.length);
        if (ratio >= 0.7) return true;
      }
    }
  }
  return false;
}

export async function findFiml4kWatchMatch(opts: {
  slug?: string;
  title?: string;
  originName?: string;
  year?: number | string;
  mediaType?: 'movie' | 'series';
}): Promise<{ resolvedSlug: string; watch: any } | null> {
  if (isCircuitOpen()) return null;

  let resolvedSlug = sanitizeFiml4kSlug(opts.slug || '');
  let watch: any = null;

  if (resolvedSlug) {
    watch = await fetchFiml4kWatchData(resolvedSlug, false, 4500);
    if (watch?.movie && opts.year) {
      const tYr = parseInt(String(opts.year).slice(0, 4), 10);
      const cYr = parseInt(String(watch.movie.year || '').slice(0, 4), 10);
      if (tYr >= 1950 && cYr >= 1950 && Math.abs(tYr - cYr) > 1) {
        watch = null;
        resolvedSlug = '';
      }
    }
  }

  if (!watch && opts.originName) {
    const enSlug = sanitizeFiml4kSlug(slugifyText(opts.originName));
    if (enSlug && enSlug !== resolvedSlug) {
      const w2 = await fetchFiml4kWatchData(enSlug, false, 3600);
      if (w2?.movie) {
        const norm2 = normalizeFiml4kItem(w2.movie);
        if (norm2 && isStrictMatch(opts.title || '', opts.originName, opts.year, norm2)) {
          watch = w2;
          resolvedSlug = enSlug;
        }
      }
    }
  }

  if (!watch && (opts.originName || opts.title)) {
    const queries = Array.from(
      new Set([opts.originName, opts.title].map((q) => String(q || '').trim()).filter((q) => q.length >= 2))
    );
    for (const q of queries) {
      const results = await searchFiml4k(q, 8, 3800);
      const matched = results.find((item) => {
        if (opts.mediaType === 'series' && item.type !== 'series') return false;
        return isStrictMatch(opts.title || '', opts.originName || '', opts.year, item);
      });
      if (matched?.slug) {
        const w3 = await fetchFiml4kWatchData(matched.slug, false, 4500);
        if (w3?.movie) {
          watch = w3;
          resolvedSlug = matched.slug;
          break;
        }
      }
    }
  }

  if (!watch || !watch.movie || !resolvedSlug) return null;
  return { resolvedSlug, watch };
}

/**
 * Fetch Film4K (fiml4k.fun) episodes formatted as MovieServer[] for WatchClient.
 * Uses local SSRF-safe proxy /api/fiml4k/hls so audio track selection & PNG-polyglot fMP4 unwrapping work seamlessly.
 */
export async function fetchFiml4kEpisodesForWatch(
  slug: string,
  opts?: {
    title?: string;
    originName?: string;
    year?: number;
    mediaType?: 'movie' | 'series';
    episode?: string;
  }
): Promise<MovieServer[]> {
  const match = await findFiml4kWatchMatch({
    slug,
    title: opts?.title,
    originName: opts?.originName,
    year: opts?.year,
    mediaType: opts?.mediaType,
  });
  if (!match) return [];

  const { resolvedSlug, watch } = match;
  const m = watch.movie;
  const episodesRaw: any[] = Array.isArray(watch.episodes) ? [...watch.episodes] : [];
  const isSeries = m.mediaType === 'tv' || episodesRaw.length > 0;

  let sampleMasterPath = '';
  if (isSeries) {
    const firstEp = pickEpisodeEntry(episodesRaw, 1, opts?.episode ? parseInt(opts.episode.replace(/\D/g, ''), 10) : 1);
    if (!firstEp) return [];
    sampleMasterPath = extractHlsSourcePath(firstEp.sources);
  } else {
    sampleMasterPath = extractHlsSourcePath(watch.sources, m.hlsUrl);
  }
  if (!sampleMasterPath) return [];

  const masterInfo = await inspectFiml4kMasterPlaylist(
    sampleMasterPath,
    `${resolvedSlug}:${isSeries ? 's1' : 'movie'}`,
    3000
  );

  const maxH = masterInfo?.maxHeight || Number(m.maxHeight || 0);
  const is4k = maxH >= 2000 || /4k|2160/i.test(String(m.maxRes || ''));
  const qualLabel = is4k ? '4K' : maxH >= 1000 ? '1080p' : String(m.maxRes || '1080p');
  const hasDub = Boolean(masterInfo?.hasVieAudio || m.viDub);
  const movieName = String(m.title?.vi || m.title?.en || opts?.title || resolvedSlug).trim();

  const buildProxyHls = (audioMode: 'vie' | 'orig', s?: number, e?: number) => {
    const qs = new URLSearchParams({
      slug: resolvedSlug,
      audio: audioMode,
      directParts: '1',
    });
    if (s && e) {
      qs.set('s', String(s));
      qs.set('e', String(e));
    }
    return `/api/fiml4k/hls?${qs.toString()}`;
  };

  const servers: MovieServer[] = [];

  if (isSeries) {
    episodesRaw.sort((a, b) => {
      const sd = (Number(a.season) || 1) - (Number(b.season) || 1);
      return sd !== 0 ? sd : (Number(a.episode) || 0) - (Number(b.episode) || 0);
    });

    const buildSeriesData = (audioMode: 'vie' | 'orig') =>
      episodesRaw.map((ep, idx) => {
        const sNum = Number(ep.season) || 1;
        const eNum = Number(ep.episode) || idx + 1;
        return {
          name: `Tập ${eNum}`,
          slug: `tap-${eNum}`,
          filename: `${movieName} - S${String(sNum).padStart(2, '0')}E${String(eNum).padStart(2, '0')}`,
          link_embed: '',
          link_m3u8: buildProxyHls(audioMode, sNum, eNum),
        };
      });

    if (hasDub) {
      servers.push({
        server_name: `Film4K • Thuyết Minh (${qualLabel})`,
        server_data: buildSeriesData('vie'),
      });
    }
    servers.push({
      server_name: `Film4K • Vietsub (${qualLabel})`,
      server_data: buildSeriesData('orig'),
    });
  } else {
    if (hasDub) {
      servers.push({
        server_name: `Film4K • Thuyết Minh (${qualLabel})`,
        server_data: [
          {
            name: 'Full',
            slug: 'full',
            filename: `${movieName} - Thuyết Minh (${qualLabel})`,
            link_embed: '',
            link_m3u8: buildProxyHls('vie'),
          },
        ],
      });
    }
    servers.push({
      server_name: `Film4K • Vietsub (${qualLabel})`,
      server_data: [
        {
          name: 'Full',
          slug: 'full',
          filename: `${movieName} - Vietsub (${qualLabel})`,
          link_embed: '',
          link_m3u8: buildProxyHls('orig'),
        },
      ],
    });
  }

  return servers;
}

/**
 * Rewrite master.m3u8 to route through /api/fiml4k/hls, select preferred audio (vie vs orig),
 * and keep Stereo AAC variants prioritized for Chrome/Safari MSE compatibility.
 */
export function rewriteFiml4kMasterPlaylist(
  content: string,
  opts: { preferAudio?: 'vie' | 'orig'; directParts?: boolean } = {}
): string {
  const preferAudio = opts.preferAudio === 'vie' ? 'vie' : 'orig';
  const extraSuffix = opts.directParts ? '&directParts=1' : '';
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');

  const audioLines: string[] = [];
  const subLines: string[] = [];
  const headerLines: string[] = [];
  const variantPairs: { inf: string; uri: string }[] = [];

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#EXT-X-MEDIA:') && trimmed.includes('TYPE=AUDIO')) {
      audioLines.push(trimmed);
    } else if (trimmed.startsWith('#EXT-X-MEDIA:') && trimmed.includes('TYPE=SUBTITLES')) {
      subLines.push(trimmed);
    } else if (trimmed.startsWith('#EXT-X-STREAM-INF:')) {
      const nextUri = (lines[i + 1] || '').trim();
      if (nextUri && !nextUri.startsWith('#')) {
        variantPairs.push({ inf: trimmed, uri: nextUri });
        i += 1;
      }
    } else if (trimmed.startsWith('#')) {
      if (!trimmed.startsWith('# f4k ')) headerLines.push(trimmed);
    }
  }

  const proxyPathUrl = (rawUri: string) => {
    const valid = validateFiml4kPath(rawUri);
    if (!valid) return rawUri;
    return `/api/fiml4k/hls?path=${encodeURIComponent(valid)}${extraSuffix}`;
  };

  const setAttr = (line: string, attr: string, value: string) => {
    const re = new RegExp(`\\b${attr}=(YES|NO)`, 'i');
    if (re.test(line)) return line.replace(re, `${attr}=${value}`);
    return `${line},${attr}=${value}`;
  };

  const isVieTrack = (line: string) => {
    const lang = (line.match(/LANGUAGE="([^"]+)"/i)?.[1] || '').toLowerCase();
    const name = (line.match(/NAME="([^"]+)"/i)?.[1] || '').toLowerCase();
    return lang === 'vie' || lang === 'vi' || /\b(vie|viet|thuyet minh|long tieng)\b/i.test(name);
  };

  const groups = new Map<string, string[]>();
  for (const al of audioLines) {
    const gid = al.match(/GROUP-ID="([^"]+)"/i)?.[1] || 'aud';
    if (!groups.has(gid)) groups.set(gid, []);
    groups.get(gid)!.push(al);
  }

  const rewrittenAudio: string[] = [];
  for (const grpLines of groups.values()) {
    let chosenIdx =
      preferAudio === 'vie'
        ? grpLines.findIndex(isVieTrack)
        : grpLines.findIndex((l) => !isVieTrack(l));
    if (chosenIdx < 0) chosenIdx = 0;

    grpLines.forEach((al, idx) => {
      let out = setAttr(al, 'DEFAULT', idx === chosenIdx ? 'YES' : 'NO');
      out = setAttr(out, 'AUTOSELECT', idx === chosenIdx ? 'YES' : 'NO');
      out = out.replace(/URI="([^"]+)"/, (_, u) => `URI="${proxyPathUrl(u)}"`);
      rewrittenAudio.push(out);
    });
  }

  const chosenSubIdx = preferAudio !== 'vie' ? subLines.findIndex(isVieTrack) : -1;
  const rewrittenSubs = subLines.map((sl, idx) => {
    let out = setAttr(sl, 'DEFAULT', idx === chosenSubIdx ? 'YES' : 'NO');
    out = setAttr(out, 'AUTOSELECT', idx === chosenSubIdx ? 'YES' : 'NO');
    out = out.replace(/URI="([^"]+)"/, (_, u) => `URI="${proxyPathUrl(u)}"`);
    return out;
  });

  const sortedVariants = [...variantPairs].sort((a, b) => {
    const aStereo = /AUDIO="aud"/i.test(a.inf) || /mp4a/i.test(a.inf) ? 1 : 0;
    const bStereo = /AUDIO="aud"/i.test(b.inf) || /mp4a/i.test(b.inf) ? 1 : 0;
    return bStereo - aStereo;
  });
  const stereoOnly = sortedVariants.filter((v) => /AUDIO="aud"/i.test(v.inf) || /mp4a/i.test(v.inf));
  const finalVariants = stereoOnly.length > 0 ? stereoOnly : sortedVariants;

  const outLines = [
    ...(headerLines.length > 0 ? headerLines : ['#EXTM3U', '#EXT-X-VERSION:7']),
    ...rewrittenAudio.filter((l) => !(stereoOnly.length > 0 && /GROUP-ID="aud-(?:ac3|ec3)"/i.test(l))),
    ...rewrittenSubs,
  ];

  for (const v of finalVariants) {
    outLines.push(v.inf);
    outLines.push(proxyPathUrl(v.uri));
  }

  return outLines.join('\n') + '\n';
}

/**
 * Rewrite media playlists (v.m3u8, a*.m3u8, s*.m3u8).
 * - fiml4k.fun /api/subs/* -> /api/fiml4k/sub
 * - fiml4k.fun /api/parts/* -> direct fiml4k.fun when directParts=1 (unwrapped by hls.js PngUnwrapLoader) or proxied via /api/fiml4k/hls
 * - External CDN segment URLs (e.g. tiktokcdn.com with ACAO: *) remain direct and are unwrapped in-browser by PngUnwrapLoader.
 */
export function rewriteFiml4kMediaPlaylist(content: string, opts: { directParts?: boolean } = {}): string {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];

  const rewriteUri = (rawUri: string): string | null => {
    const valid = validateFiml4kPath(rawUri);
    if (!valid) return null;
    if (valid.startsWith('/api/subs/')) {
      return `/api/fiml4k/sub?path=${encodeURIComponent(valid)}`;
    }
    if (opts.directParts && valid.startsWith('/api/parts/')) {
      return `${FIML4K_ORIGIN}${valid}`;
    }
    return `/api/fiml4k/hls?path=${encodeURIComponent(valid)}`;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('# f4k ')) continue;

    if (trimmed.startsWith('#')) {
      if (trimmed.includes('URI="')) {
        out.push(
          trimmed.replace(/URI="([^"]+)"/, (match, rawUri) => {
            const nextUrl = rewriteUri(rawUri);
            return nextUrl ? `URI="${nextUrl}"` : match;
          })
        );
      } else {
        out.push(trimmed);
      }
    } else {
      const nextUrl = rewriteUri(trimmed);
      out.push(nextUrl || trimmed);
    }
  }

  return out.join('\n') + '\n';
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Strips the tiny (~67 byte) PNG polyglot prefix ending at IEND+CRC from fMP4 segments.
 */
export function stripPngPolyglotPrefix(buf: Uint8Array): Uint8Array {
  if (!buf || buf.length < 16) return buf;
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== PNG_SIG[i]) return buf;
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let off = 8;
  while (off + 12 <= buf.length && off <= 16384) {
    const chunkLen = view.getUint32(off, false);
    const next = off + 12 + chunkLen;
    if (next > buf.length) return buf;
    if (buf[off + 4] === 73 && buf[off + 5] === 69 && buf[off + 6] === 78 && buf[off + 7] === 68) {
      return buf.subarray(next);
    }
    off = next;
  }
  return buf;
}

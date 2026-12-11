/**
 * HIEUGAPHIM SOURCE ADAPTER (https://hieugaphim.fun/)
 * - Catalog & filterable Studio AI-Dubbed Movies (/api/ai-dubbing/movies, all pages cached)
 * - BXH Hot Trending (/api/bxh)
 * - Full Explore Backing (KKPhim + OPhim + Studio AI overlay across 50+ pages)
 * - TopPhim Search & Stream Resolver (/api/tophim, /api/motchill)
 * - Pre-rendered Studio AI Dubbing Audio Resolver (/api/ai-dubbing & /audio/*.m4a, including multi-part parts[])
 * - Strict SSRF allowlist validation, TTL caches & circuit breaker
 */

import { MovieItem } from '@/types/movie';

export const HIEUGAPHIM_ORIGIN = 'https://hieugaphim.fun';
export const HIEUGAPHIM_HOST = 'hieugaphim.fun';
export const HIEUGAPHIM_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const KKPHIM_ORIGIN = 'https://phimapi.com';
const OPHIM_ORIGIN = 'https://ophim1.com';

export function buildHieugaphimDailyCookie(): string {
  const today = new Date().toISOString().slice(0, 10);
  return `xgc_daily_pass=${today}`;
}

export function getHieugaphimHeaders(refererPath = '/'): Record<string, string> {
  return {
    'User-Agent': HIEUGAPHIM_USER_AGENT,
    Accept: 'application/json, text/plain, */*',
    Referer: `${HIEUGAPHIM_ORIGIN}${refererPath}`,
    Origin: HIEUGAPHIM_ORIGIN,
    'x-client-platform': 'web',
    Cookie: buildHieugaphimDailyCookie(),
  };
}

// TTL Cache
const CACHE_TTL = {
  catalog: 3 * 60 * 1000,
  search: 2 * 60 * 1000,
  aiDub: 90 * 1000,
  pool: 10 * 60 * 1000,
  bxh: 8 * 60 * 1000,
};

interface CacheEntry<T> {
  val: T;
  exp: number;
}

const gHg = globalThis as any;
const memCache: Map<string, CacheEntry<any>> =
  gHg.__nuiphimHgCache || (gHg.__nuiphimHgCache = new Map());
const inflightPool: Map<string, Promise<any>> =
  gHg.__nuiphimHgInflight || (gHg.__nuiphimHgInflight = new Map());

function cacheGet<T>(key: string): T | null {
  const entry = memCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.exp) {
    memCache.delete(key);
    return null;
  }
  return entry.val as T;
}

function cacheSet<T>(key: string, val: T, ttlMs: number) {
  if (memCache.size > 400) {
    const oldestKey = memCache.keys().next().value;
    if (oldestKey) memCache.delete(oldestKey);
  }
  memCache.set(key, { val, exp: Date.now() + ttlMs });
}

// Circuit breaker
let consecutiveFailures = 0;
let circuitOpenUntil = 0;

function recordSuccess() {
  consecutiveFailures = 0;
  circuitOpenUntil = 0;
}

function recordFailure() {
  consecutiveFailures += 1;
  if (consecutiveFailures >= 5) {
    circuitOpenUntil = Date.now() + 25 * 1000;
  }
}

function isCircuitOpen(): boolean {
  return circuitOpenUntil > Date.now();
}

export function sanitizeHieugaphimSlug(raw: unknown): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^hieugaphim_/, '')
    .replace(/[^a-z0-9-]/g, '');
  if (!cleaned || cleaned.length > 140) return '';
  return cleaned;
}

export function slugifyVietnamese(str: unknown): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 140);
}

export function sanitizeHieugaphimEpisode(raw: unknown): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^tap[-_\s]*/i, '')
    .replace(/[^a-z0-9_-]/g, '');
  if (!cleaned || cleaned.length > 32) return 'full';
  return cleaned;
}

/**
 * Strictly validates that an upstream audio path belongs ONLY to https://hieugaphim.fun/audio/...
 * Prevents SSRF, path traversal, scheme injection, or open-proxy abuse.
 */
export function validateHieugaphimAudioPath(rawPath: unknown): string {
  if (!rawPath || typeof rawPath !== 'string') return '';
  let candidate = rawPath.trim();
  if (!candidate || candidate.length > 1024 || /[\r\n\0\\]/.test(candidate)) return '';

  if (/^https?:\/\//i.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== HIEUGAPHIM_HOST) {
        return '';
      }
      candidate = `${parsed.pathname}${parsed.search || ''}`;
    } catch {
      return '';
    }
  }

  if (!candidate.startsWith('/audio/') || candidate.startsWith('//')) return '';
  if (candidate.includes('..') || candidate.includes('@')) return '';

  const [pathOnly, queryOnly] = candidate.split('?');
  if (!/^\/audio\/[A-Za-z0-9._\-/%]+\.(?:m4a|mp3|mp4|aac|ogg|wav)$/i.test(pathOnly)) {
    return '';
  }
  if (queryOnly && !/^[A-Za-z0-9._\-=&%]+$/.test(queryOnly)) {
    return '';
  }
  try {
    const verify = new URL(queryOnly ? `${pathOnly}?${queryOnly}` : pathOnly, HIEUGAPHIM_ORIGIN);
    if (verify.protocol !== 'https:' || verify.hostname.toLowerCase() !== HIEUGAPHIM_HOST) return '';
    if (!verify.pathname.startsWith('/audio/')) return '';
    return verify.pathname + verify.search;
  } catch {
    return '';
  }
}

function isBrokenSyntheticPosterUrl(url: string): boolean {
  // HieuGaPhim synthesizes fake 404 URLs like https://phimimg.com/upload/vod/20260101/<slug>-poster.jpg when poster is missing
  return /phimimg\.com\/upload\/vod\/\d{8}\/[^/]+-(poster|thumb)\.(?:jpg|jpeg|webp)$/i.test(url);
}

function normalizeImageUrl(raw: unknown): string {
  let s = String(raw || '').replace(/&amp;/g, '&').trim();
  if (!s) return '';
  // Unwrap wsrv.nl image proxy URLs back to direct TMDB/CDN URLs
  if (/^https?:\/\/(?:images\.)?wsrv\.nl\//i.test(s)) {
    try {
      const u = new URL(s);
      const inner = u.searchParams.get('url');
      if (inner && /^https?:\/\//i.test(inner)) {
        s = inner;
      }
    } catch {
      // keep original
    }
  }
  if (!/^https?:\/\//i.test(s)) {
    s = `https://phimimg.com/${s.replace(/^\/+/, '')}`;
  }
  if (isBrokenSyntheticPosterUrl(s)) return '';
  return s;
}

function isSeriesItem(item: any): boolean {
  const rawType = String(item?.type || '').toLowerCase();
  if (rawType === 'series' || rawType === 'hoathinh' || rawType === 'tvshows') return true;
  const epTotal = parseInt(String(item?.episode_total || '1').replace(/\D/g, ''), 10);
  if (Number.isFinite(epTotal) && epTotal > 1) return true;
  const epCur = String(item?.episode_current || '').toLowerCase();
  if (/tập\s*\d+/i.test(epCur) && !/\b(full|1\/1)\b/i.test(epCur)) return true;
  return false;
}

function hasReadableLatinTitle(str: unknown): boolean {
  const stripped = String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .trim();
  return /[a-z0-9]{2,}/i.test(stripped);
}

async function fetchJsonSafe(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 5000
): Promise<{ status: number; data: any } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers,
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { status: res.status, data: null };
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  } catch {
    clearTimeout(timer);
    return null;
  }
}

export interface HieugaphimMovieItem extends MovieItem {
  hasStudioAiDub?: boolean;
  dubbedEpisodes?: string[];
}

function normalizeCatalogItem(
  item: any,
  { forceStudioAi = true }: { forceStudioAi?: boolean } = {}
): HieugaphimMovieItem | null {
  if (!item || !item.slug) return null;
  const slug = sanitizeHieugaphimSlug(item.slug);
  if (!slug) return null;

  const rawName = String(item.name || '').trim();
  const rawOrigin = String(item.origin_name || item.original_name || '').trim();
  const name = hasReadableLatinTitle(rawName)
    ? rawName
    : hasReadableLatinTitle(rawOrigin)
    ? rawOrigin
    : '';
  if (!name) return null;

  const isSeries = isSeriesItem(item);
  const poster = normalizeImageUrl(item.poster_url || item.thumb_url);
  const background = normalizeImageUrl(item.thumb_url || item.poster_url);
  if (!poster && !background) return null;

  const yearNum = parseInt(String(item.year || '').slice(0, 4), 10);
  const safeYear = Number.isFinite(yearNum) && yearNum >= 1950 ? yearNum : undefined;

  const rawCategories = Array.isArray(item.category)
    ? item.category
    : Array.isArray(item.genres)
    ? item.genres
    : [];
  const categories = rawCategories
    .map((c: any, idx: number) => {
      const cName = typeof c === 'string' ? c.trim() : String(c?.name || '').trim();
      const cSlug =
        typeof c === 'string' ? slugifyVietnamese(c) : String(c?.slug || slugifyVietnamese(cName)).trim();
      if (!cName) return null;
      return { id: String(c?.id || `hg_g_${idx}`), name: cName, slug: cSlug || slugifyVietnamese(cName) };
    })
    .filter((c: any): c is { id: string; name: string; slug: string } => Boolean(c));

  const rawCountries = Array.isArray(item.country) ? item.country : [];
  const countries = rawCountries
    .map((c: any, idx: number) => {
      const cName = typeof c === 'string' ? c.trim() : String(c?.name || '').trim();
      const cSlug =
        typeof c === 'string' ? slugifyVietnamese(c) : String(c?.slug || slugifyVietnamese(cName)).trim();
      if (!cName) return null;
      return { id: String(c?.id || `hg_c_${idx}`), name: cName, slug: cSlug || slugifyVietnamese(cName) };
    })
    .filter((c: any): c is { id: string; name: string; slug: string } => Boolean(c));

  const dubbedEpisodes: string[] = Array.isArray(item.dubbed_episodes)
    ? item.dubbed_episodes.map(String)
    : [];
  const quality = String(item.quality || 'FHD').toUpperCase();
  const epCurrent = String(item.episode_current || (isSeries ? 'Đang cập nhật' : 'Full')).trim();
  const hasStudioAiDub = Boolean(forceStudioAi || item.hasStudioAiDub || dubbedEpisodes.length > 0);
  const rawLang = String(item.lang || (hasStudioAiDub ? 'Thuyết Minh AI' : 'Vietsub')).trim();
  const lang = hasStudioAiDub
    ? /ai/i.test(rawLang)
      ? 'Thuyết Minh AI'
      : `${rawLang} • TM AI`
    : rawLang || 'Vietsub';

  const isAnim =
    String(item?.type || '').toLowerCase() === 'hoathinh' ||
    categories.some((c) => c.slug.includes('hoat-hinh') || c.slug.includes('anime'));

  return {
    _id: `hieugaphim_${slug}`,
    name,
    slug,
    origin_name: rawOrigin || name,
    poster_url: poster || background,
    thumb_url: background || poster,
    year: safeYear,
    quality,
    lang,
    episode_current: epCurrent,
    episode_total: String(item.episode_total || (isSeries ? '' : '1')),
    type: isAnim ? 'hoathinh' : isSeries ? 'series' : 'single',
    category: categories,
    country: countries,
    content: hasStudioAiDub
      ? `Thuyết Minh AI Studio (HieuGaPhim) • ${quality}${safeYear ? ` • ${safeYear}` : ''}${
          dubbedEpisodes.length > 0 ? ` • Đã có TM AI: ${dubbedEpisodes.slice(0, 6).join(', ')}` : ''
        }`
      : String(item.content || '').trim() || `HieuGaPhim • ${rawOrigin || name} • ${quality} • ${lang}`,
    source: 'hieugaphim',
    sources: ['hieugaphim'],
    sourceCount: 1,
    hasStudioAiDub,
    dubbedEpisodes,
    modified: item.updated_at || item.modified?.time ? { time: String(item.updated_at || item.modified?.time) } : undefined,
  };
}

export interface StudioAiDubPool {
  items: HieugaphimMovieItem[];
  slugSet: Set<string>;
  bySlug: Map<string, HieugaphimMovieItem>;
  byNormTitle: Map<string, HieugaphimMovieItem>;
}

const EMPTY_POOL: StudioAiDubPool = {
  items: [],
  slugSet: new Set(),
  bySlug: new Map(),
  byNormTitle: new Map(),
};

/**
 * Loads ALL pre-rendered Studio AI-dubbed movies from HieuGaPhim (all pages, cached 10m).
 * Used for both fast Studio AI tagging across all catalogs and fuzzy title-to-slug resolution.
 */
export async function getStudioAiDubPool(timeoutMs = 5000): Promise<StudioAiDubPool> {
  const cacheKey = 'hg_studio_ai_pool_v3';
  const cached = cacheGet<StudioAiDubPool>(cacheKey);
  if (cached) return cached;
  if (isCircuitOpen()) return EMPTY_POOL;

  const existing = inflightPool.get(cacheKey);
  if (existing) return existing;

  const promise = (async (): Promise<StudioAiDubPool> => {
    try {
      const hdrs = getHieugaphimHeaders('/explore?lang=thuyet-minh-ai');
      const p1Resp = await fetchJsonSafe(`${HIEUGAPHIM_ORIGIN}/api/ai-dubbing/movies?page=1&limit=36`, hdrs, timeoutMs);
      if (!p1Resp || p1Resp.status !== 200 || !Array.isArray(p1Resp.data?.items)) {
        recordFailure();
        return EMPTY_POOL;
      }
      recordSuccess();

      const totalPages = Math.min(6, Math.max(1, Number(p1Resp.data?.pagination?.totalPages) || 1));
      const rawAll: any[] = [...p1Resp.data.items];

      if (totalPages > 1) {
        const extraReqs = [];
        for (let p = 2; p <= totalPages; p++) {
          extraReqs.push(
            fetchJsonSafe(`${HIEUGAPHIM_ORIGIN}/api/ai-dubbing/movies?page=${p}&limit=36`, hdrs, timeoutMs)
          );
        }
        const settled = await Promise.all(extraReqs);
        for (const r of settled) {
          if (r && r.status === 200 && Array.isArray(r.data?.items)) {
            rawAll.push(...r.data.items);
          }
        }
      }

      const items: HieugaphimMovieItem[] = [];
      const slugSet = new Set<string>();
      const bySlug = new Map<string, HieugaphimMovieItem>();
      const byNormTitle = new Map<string, HieugaphimMovieItem>();
      const needsPosterRepair: any[] = [];

      const registerItem = (norm: HieugaphimMovieItem) => {
        if (slugSet.has(norm.slug)) return;
        slugSet.add(norm.slug);
        bySlug.set(norm.slug, norm);
        items.push(norm);

        const nKey = slugifyVietnamese(norm.name);
        const oKey = slugifyVietnamese(norm.origin_name);
        if (nKey && !byNormTitle.has(nKey)) byNormTitle.set(nKey, norm);
        if (oKey && !byNormTitle.has(oKey)) byNormTitle.set(oKey, norm);
      };

      // Pass 1: register all items that already have verified real poster URLs
      for (const raw of rawAll) {
        const norm = normalizeCatalogItem(raw, { forceStudioAi: true });
        if (norm) {
          registerItem(norm);
        } else if (raw?.slug && raw?.name && needsPosterRepair.length < 12) {
          needsPosterRepair.push(raw);
        }
      }

      // Pass 2: repair items that had HieuGaPhim's fake 20260101 404 poster via KKPhim/TopPhim lookup
      if (needsPosterRepair.length > 0) {
        const simpleHdrs = { 'User-Agent': HIEUGAPHIM_USER_AGENT, Accept: 'application/json' };
        const repaired = await Promise.all(
          needsPosterRepair.map(async (raw) => {
            const slug = sanitizeHieugaphimSlug(raw.slug);
            if (!slug || slugSet.has(slug)) return null;

            const nKey = slugifyVietnamese(raw.name);
            const oKey = slugifyVietnamese(raw.origin_name || '');
            // Skip duplicate slugs whose title already exists in pool with a valid poster
            if ((nKey && byNormTitle.has(nKey)) || (oKey && byNormTitle.has(oKey))) {
              return null;
            }

            const queryName = String(raw.name || '').split('/')[0].trim();
            if (queryName.length < 2) return null;

            const [kkRes, tpRes] = await Promise.all([
              fetchJsonSafe(
                `${KKPHIM_ORIGIN}/v1/api/tim-kiem?keyword=${encodeURIComponent(queryName)}&limit=3`,
                simpleHdrs,
                2200
              ),
              fetchJsonSafe(
                `${HIEUGAPHIM_ORIGIN}/api/tophim?action=search&keyword=${encodeURIComponent(queryName)}&limit=3`,
                hdrs,
                2200
              ),
            ]);

            const matchBest = (list: any[]): { poster: string; thumb: string } | null => {
              if (!Array.isArray(list)) return null;
              const wantKey = slugifyVietnamese(queryName);
              for (const cand of list) {
                const cNameKey = slugifyVietnamese(cand?.name || '');
                const cOrigKey = slugifyVietnamese(cand?.origin_name || cand?.original_name || '');
                const matchesTitle =
                  (wantKey && cNameKey && (cNameKey.includes(wantKey) || wantKey.includes(cNameKey))) ||
                  (wantKey && cOrigKey && (cOrigKey.includes(wantKey) || wantKey.includes(cOrigKey)));
                if (!matchesTitle) continue;
                const p = normalizeImageUrl(cand?.poster_url || cand?.thumb_url);
                const t = normalizeImageUrl(cand?.thumb_url || cand?.poster_url);
                if (p || t) return { poster: p || t, thumb: t || p };
              }
              return null;
            };

            const foundArt =
              matchBest(kkRes?.data?.data?.items || []) ||
              matchBest(tpRes?.data?.items || []);

            if (!foundArt) return null;
            return normalizeCatalogItem(
              {
                ...raw,
                poster_url: foundArt.poster,
                thumb_url: foundArt.thumb,
              },
              { forceStudioAi: true }
            );
          })
        );

        for (const fixed of repaired) {
          if (fixed) registerItem(fixed);
        }
      }

      const pool: StudioAiDubPool = { items, slugSet, bySlug, byNormTitle };
      if (items.length > 0) {
        cacheSet(cacheKey, pool, CACHE_TTL.pool);
      }
      return pool;
    } catch {
      recordFailure();
      return EMPTY_POOL;
    } finally {
      inflightPool.delete(cacheKey);
    }
  })();

  inflightPool.set(cacheKey, promise);
  return promise;
}

/**
 * Fetches HieuGaPhim's BXH hot trending list (/api/bxh) and enriches against Studio AI pool.
 */
export async function fetchHieugaphimBxh(timeoutMs = 4200): Promise<HieugaphimMovieItem[]> {
  const cacheKey = 'hg_bxh_enriched_v1';
  const cached = cacheGet<HieugaphimMovieItem[]>(cacheKey);
  if (cached) return cached;
  if (isCircuitOpen()) return [];

  try {
    const resp = await fetchJsonSafe(
      `${HIEUGAPHIM_ORIGIN}/api/bxh`,
      getHieugaphimHeaders('/'),
      Math.min(timeoutMs, 3500)
    );
    const rawList = Array.isArray(resp?.data?.items)
      ? resp.data.items
      : Array.isArray(resp?.data?.data)
      ? resp.data.data
      : Array.isArray(resp?.data)
      ? resp.data
      : [];
    if (!resp || resp.status !== 200 || rawList.length === 0) return [];
    recordSuccess();

    const pool = await getStudioAiDubPool(Math.min(timeoutMs, 3000));
    const out: HieugaphimMovieItem[] = [];
    const seen = new Set<string>();

    for (const row of rawList.slice(0, 24)) {
      const slug = sanitizeHieugaphimSlug(row?.movie_slug || row?.slug || '');
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);

      const inPool = pool.bySlug.get(slug);
      if (inPool) {
        out.push(inPool);
        continue;
      }

      const poster = normalizeImageUrl(row?.poster_url || row?.thumb_url || '');
      if (!poster) continue;
      const norm = normalizeCatalogItem(
        {
          slug,
          name: row?.movie_name || row?.name || slug,
          origin_name: row?.origin_name || '',
          poster_url: poster,
          thumb_url: normalizeImageUrl(row?.thumb_url || poster),
          year: row?.year || '',
          type: row?.type || 'single',
          quality: row?.quality || 'FHD',
          lang: row?.lang || 'Vietsub',
          episode_current: row?.episode_current || 'Full',
        },
        { forceStudioAi: false }
      );
      if (norm) out.push(norm);
    }

    if (out.length > 0) {
      cacheSet(cacheKey, out, CACHE_TTL.bxh);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Fetches HieuGaPhim's broad Explore catalog backing (mirrors hieugaphim.fun/explore which aggregates
 * KKPhim + OPhim + overlays Studio AI Dubbing flags) so Kho HieuGaPhim has 50+ full pages.
 */
async function fetchHieugaphimExploreBacking({
  page = 1,
  limit = 24,
  type = '',
  year = '',
  cat = '',
  country = '',
  studioSlugSet = new Set<string>(),
  timeoutMs = 4500,
}: {
  page?: number;
  limit?: number;
  type?: string;
  year?: string;
  cat?: string;
  country?: string;
  studioSlugSet?: Set<string>;
  timeoutMs?: number;
} = {}): Promise<HieugaphimMovieItem[]> {
  const safePage = Math.max(1, Math.min(50, Number(page) || 1));
  const cacheKey = `hg_explore_${safePage}_${limit}_${type}_${year}_${cat}_${country}`;
  const cached = cacheGet<HieugaphimMovieItem[]>(cacheKey);
  if (cached) return cached;

  let apiPath = 'danh-sach/phim-moi-cap-nhat';
  if (cat) apiPath = `the-loai/${cat}`;
  else if (country) apiPath = `quoc-gia/${country}`;
  else if (year) apiPath = `nam/${year}`;
  else if (type === 'phim-le') apiPath = 'danh-sach/phim-le';
  else if (type === 'phim-bo') apiPath = 'danh-sach/phim-bo';
  else if (type === 'hoat-hinh' || type === 'anime') apiPath = 'danh-sach/hoat-hinh';
  else if (type === 'tvshows' || type === 'tv-shows') apiPath = 'danh-sach/tv-shows';

  const kkUrl =
    apiPath === 'danh-sach/phim-moi-cap-nhat'
      ? `${KKPHIM_ORIGIN}/danh-sach/phim-moi-cap-nhat?page=${safePage}`
      : `${KKPHIM_ORIGIN}/v1/api/${apiPath}?page=${safePage}&limit=${Math.min(24, limit)}`;
  const opPath = apiPath.startsWith('nam/')
    ? `nam-phat-hanh/${apiPath.replace('nam/', '')}`
    : apiPath;
  const opUrl = `${OPHIM_ORIGIN}/v1/api/${opPath}?page=${safePage}`;

  const simpleHdrs = { 'User-Agent': HIEUGAPHIM_USER_AGENT, Accept: 'application/json' };
  const [opRes, kkRes] = await Promise.all([
    fetchJsonSafe(opUrl, simpleHdrs, Math.min(timeoutMs, 3500)),
    fetchJsonSafe(kkUrl, simpleHdrs, Math.min(timeoutMs, 3500)),
  ]);

  const rawItems: any[] = [];
  // OPhim first to add maximum fresh diversity alongside KKPhim
  if (opRes && opRes.status === 200) {
    const list = opRes.data?.data?.items || opRes.data?.items || [];
    if (Array.isArray(list)) {
      const imgBase = opRes.data?.data?.APP_DOMAIN_CDN_IMAGE || 'https://img.ophim.live';
      for (const it of list) {
        const thumb =
          it.thumb_url && !/^https?:/i.test(it.thumb_url)
            ? `${imgBase}/uploads/movies/${it.thumb_url.replace(/^\/+/, '')}`
            : it.thumb_url;
        const poster =
          it.poster_url && !/^https?:/i.test(it.poster_url)
            ? `${imgBase}/uploads/movies/${it.poster_url.replace(/^\/+/, '')}`
            : it.poster_url;
        rawItems.push({ ...it, thumb_url: thumb, poster_url: poster });
      }
    }
  }
  if (kkRes && kkRes.status === 200) {
    const list = kkRes.data?.data?.items || kkRes.data?.items || [];
    if (Array.isArray(list)) rawItems.push(...list);
  }

  const seen = new Set<string>();
  const out: HieugaphimMovieItem[] = [];
  for (const raw of rawItems) {
    const slug = sanitizeHieugaphimSlug(raw?.slug || '');
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const hasAi = studioSlugSet.has(slug);
    const norm = normalizeCatalogItem(raw, { forceStudioAi: hasAi });
    if (!norm || !norm.poster_url) continue;
    out.push(norm);
    if (out.length >= limit) break;
  }

  if (out.length > 0) {
    cacheSet(cacheKey, out, CACHE_TTL.catalog);
  }
  return out;
}

function matchesFilterItem(
  item: HieugaphimMovieItem,
  {
    type = '',
    year = '',
    cat = '',
    country = '',
    animeOnly = false,
    excludeAnime = false,
  }: {
    type?: string;
    year?: string;
    cat?: string;
    country?: string;
    animeOnly?: boolean;
    excludeAnime?: boolean;
  } = {}
): boolean {
  if (!item) return false;
  if (type === 'phim-le' && item.type === 'series') return false;
  if (type === 'phim-bo' && item.type !== 'series') return false;
  if (year && String(item.year || '') !== String(year)) return false;

  const genresSlug = (item.category || []).map((c) => slugifyVietnamese(c.slug || c.name));
  const countrySlug = (item.country || []).map((c) => slugifyVietnamese(c.slug || c.name)).join(' ');
  const isAnim =
    item.type === 'hoathinh' ||
    genresSlug.some((g) => g.includes('hoat-hinh') || g.includes('anime')) ||
    /hoạt hình|anime/i.test(`${item.name} ${item.content || ''}`);

  if (animeOnly && !isAnim) return false;
  if (excludeAnime && isAnim) return false;

  if (cat) {
    const wantCat = slugifyVietnamese(cat);
    if (wantCat && !genresSlug.some((g) => g.includes(wantCat) || wantCat.includes(g))) {
      return false;
    }
  }
  if (country) {
    const wantCountry = slugifyVietnamese(country);
    if (wantCountry && wantCountry !== 'au-my' && !countrySlug.includes(wantCountry)) {
      return false;
    }
    if (wantCountry === 'au-my' && !/au-my|my|anh|phap|canada|uc/.test(countrySlug)) {
      return false;
    }
  }
  return true;
}

/**
 * Fetches HieuGaPhim catalog:
 * - includeExploreBacking: true -> Dedicated Kho HieuGaPhim (Studio AI hits leading Pages 1-3 + 50-page Explore backing)
 * - includeExploreBacking: false -> Multi-source blending across all categories (Studio AI + BXH + optional Explore backing)
 */
export async function fetchHieugaphimCatalog({
  page = 1,
  limit = 24,
  type = '',
  year = '',
  cat = '',
  country = '',
  category = '',
  includeExploreBacking = true,
  timeoutMs = 5000,
}: {
  page?: number;
  limit?: number;
  type?: string;
  year?: string;
  cat?: string;
  country?: string;
  category?: string;
  includeExploreBacking?: boolean;
  timeoutMs?: number;
} = {}): Promise<{
  items: HieugaphimMovieItem[];
  hasMore: boolean;
  totalPages: number;
  total: number;
}> {
  const safePage = Math.max(1, Math.min(50, Number(page) || 1));
  const safeLimit = Math.max(1, Math.min(40, Number(limit) || 24));
  const cleanCat = String(category || '').toLowerCase().replace(/^cat_/, '').replace(/_/g, '-');

  let safeType = ['phim-le', 'phim-bo', 'hoat-hinh', 'anime', 'tv-shows', 'tvshows'].includes(type) ? type : '';
  if (!safeType) {
    if (cleanCat.includes('phim-le')) safeType = 'phim-le';
    else if (cleanCat.includes('phim-bo')) safeType = 'phim-bo';
    else if (cleanCat.includes('hoat-hinh') || cleanCat.includes('anime')) safeType = 'hoat-hinh';
    else if (cleanCat.includes('tv-shows')) safeType = 'tv-shows';
  }

  const safeCat = String(cat || '').trim().toLowerCase();
  const safeCountry = String(country || '').trim().toLowerCase();
  const yrMatch = String(year || '').match(/\b((?:19|20)\d{2})\b/);
  const safeYear = yrMatch ? yrMatch[1] : '';

  const animeOnly = safeType === 'hoat-hinh' || safeType === 'anime';
  const excludeAnime = !animeOnly && Boolean(cleanCat && !cleanCat.includes('hieugaphim'));

  const cacheKey = `hg_cat_v3_${safePage}_${safeLimit}_${safeType}_${safeYear}_${safeCat}_${safeCountry}_${
    includeExploreBacking ? 1 : 0
  }_${excludeAnime ? 1 : 0}_${cleanCat}`;
  const cached = cacheGet<{
    items: HieugaphimMovieItem[];
    hasMore: boolean;
    totalPages: number;
    total: number;
  }>(cacheKey);
  if (cached) return cached;

  try {
    const pool = await getStudioAiDubPool(Math.min(timeoutMs, 4200));
    const filteredStudio = pool.items.filter((it) =>
      matchesFilterItem(it, {
        type: safeType === 'hoat-hinh' || safeType === 'anime' ? '' : safeType,
        year: safeYear,
        cat: safeCat,
        country: safeCountry,
        animeOnly,
        excludeAnime,
      })
    );

    if (!includeExploreBacking) {
      const wantDubOnly = Boolean(
        cleanCat.includes('thuyet-minh') || cleanCat.includes('long-tieng')
      );
      const bxhItems =
        safePage === 1 && !safeCat && !safeCountry && !safeYear
          ? await fetchHieugaphimBxh(Math.min(timeoutMs, 2400)).catch(() => [])
          : [];
      const combined: HieugaphimMovieItem[] = [];
      const seen = new Set<string>();
      const tryPush = (it: HieugaphimMovieItem) => {
        if (!it || !it.slug || seen.has(it.slug)) return;
        if (
          !matchesFilterItem(it, {
            type: safeType === 'hoat-hinh' || safeType === 'anime' ? '' : safeType,
            year: safeYear,
            cat: safeCat,
            country: safeCountry,
            animeOnly,
            excludeAnime,
          })
        ) {
          return;
        }
        if (
          wantDubOnly &&
          !it.hasStudioAiDub &&
          !/thuy[eế]t\s*minh|l[oồ]ng\s*ti[eế]ng/i.test(String(it.lang || ''))
        ) {
          return;
        }
        seen.add(it.slug);
        combined.push(it);
      };

      for (const it of filteredStudio) tryPush(it);
      for (const it of bxhItems) tryPush(it);

      if (combined.length < Math.min(safeLimit, 12)) {
        const exploreBack = await fetchHieugaphimExploreBacking({
          page: safePage,
          limit: safeLimit + 8,
          type: safeType,
          year: safeYear,
          cat: safeCat,
          country: safeCountry,
          studioSlugSet: pool.slugSet,
          timeoutMs: Math.min(timeoutMs, 3200),
        }).catch(() => []);
        for (const it of exploreBack) {
          tryPush(it);
          if (combined.length >= safeLimit) break;
        }
      }

      const pageItems = combined.slice(0, safeLimit);
      const result = {
        items: pageItems,
        hasMore: pageItems.length >= 8 && safePage < 50,
        totalPages: pageItems.length >= 8 ? 50 : safePage,
        total: combined.length,
      };
      if (pageItems.length > 0) cacheSet(cacheKey, result, CACHE_TTL.catalog);
      return result;
    }

    // Mode A: Dedicated Kho HieuGaPhim — leads with Studio AI-dubbed hits across Pages 1–3 + 50-page Explore backing
    const seen = new Set<string>();
    const merged: HieugaphimMovieItem[] = [];

    const studioPerFirstPages = 16;
    if (safePage <= 3 && filteredStudio.length > 0) {
      const sStart = (safePage - 1) * studioPerFirstPages;
      const sSlice = filteredStudio.slice(sStart, sStart + studioPerFirstPages);
      for (const it of sSlice) {
        if (!seen.has(it.slug)) {
          seen.add(it.slug);
          merged.push(it);
        }
      }
    }

    if (merged.length < safeLimit) {
      const exploreItems = await fetchHieugaphimExploreBacking({
        page: safePage,
        limit: safeLimit + 8,
        type: safeType,
        year: safeYear,
        cat: safeCat,
        country: safeCountry,
        studioSlugSet: pool.slugSet,
        timeoutMs,
      }).catch(() => []);

      for (const it of exploreItems) {
        if (!it || seen.has(it.slug)) continue;
        seen.add(it.slug);
        merged.push(it);
        if (merged.length >= safeLimit) break;
      }
    }

    const result = {
      items: merged.slice(0, safeLimit),
      hasMore: merged.length >= 12 && safePage < 50,
      totalPages: merged.length >= 12 ? 50 : safePage,
      total: Math.max(merged.length, 1200),
    };
    if (result.items.length > 0) {
      cacheSet(cacheKey, result, CACHE_TTL.catalog);
    }
    return result;
  } catch {
    recordFailure();
    return { items: [], hasMore: false, totalPages: 1, total: 0 };
  }
}

/**
 * Searches HieuGaPhim: combines full Studio AI-dubbed pool matching + live /api/tophim search.
 */
export async function searchHieugaphim(
  keyword: string,
  limit = 18,
  page = 1,
  timeoutMs = 4200
): Promise<HieugaphimMovieItem[]> {
  const kw = String(keyword || '').trim();
  if (!kw || kw.length < 2) return [];

  const cacheKey = `hg_search_${kw.toLowerCase()}_${limit}_${page}`;
  const cached = cacheGet<HieugaphimMovieItem[]>(cacheKey);
  if (cached) return cached;
  if (isCircuitOpen()) return [];

  const normKw = slugifyVietnamese(kw).replace(/-/g, ' ');
  const results: HieugaphimMovieItem[] = [];
  const seen = new Set<string>();

  try {
    const [studioPool, tophimResp] = await Promise.all([
      getStudioAiDubPool(Math.min(timeoutMs, 3200)),
      fetchJsonSafe(
        `${HIEUGAPHIM_ORIGIN}/api/tophim?action=search&keyword=${encodeURIComponent(kw)}&limit=${Math.min(30, limit)}`,
        getHieugaphimHeaders('/'),
        timeoutMs
      ),
    ]);

    const studioSlugSet = studioPool?.slugSet || new Set<string>();

    // 1. Prioritize exact/partial matches from full Studio AI-dubbed pool
    for (const item of studioPool?.items || []) {
      const hay = slugifyVietnamese(`${item.name} ${item.origin_name || ''} ${item.slug}`).replace(/-/g, ' ');
      if (hay.includes(normKw)) {
        if (!seen.has(item.slug)) {
          seen.add(item.slug);
          results.push(item);
        }
      }
    }

    // 2. Append TopPhim search matches (skipping placeholder "PĐ." items with broken names)
    if (tophimResp && tophimResp.status === 200 && Array.isArray(tophimResp.data?.items)) {
      recordSuccess();
      for (const raw of tophimResp.data.items) {
        const name = String(raw?.name || '').trim();
        if (!name || name.length < 2 || /^(pđ\.|pd\.|vietsub|tm)$/i.test(name)) continue;
        const sClean = sanitizeHieugaphimSlug(raw?.slug || '');
        const norm = normalizeCatalogItem(
          {
            ...raw,
            lang: raw.lang || 'Song Ngữ',
          },
          { forceStudioAi: studioSlugSet.has(sClean) }
        );
        if (!norm || seen.has(norm.slug)) continue;
        seen.add(norm.slug);
        results.push(norm);
        if (results.length >= limit) break;
      }
    }

    cacheSet(cacheKey, results, CACHE_TTL.search);
    return results;
  } catch {
    recordFailure();
    return results;
  }
}

export interface HieugaphimAiDubPart {
  start_sec: number;
  end_sec: number;
  rawAudioPath: string;
  audioUrl: string;
}

export interface HieugaphimAiDubResult {
  ok: boolean;
  available: boolean;
  slug: string;
  episode: string;
  availableEpisodes: string[];
  title: string;
  voice: string;
  delay: number;
  adOffset: number;
  adStart: number;
  rawAudioPath?: string;
  audioUrl: string;
  parts: HieugaphimAiDubPart[];
  reason?: string;
}

/**
 * Checks whether HieuGaPhim has a pre-rendered Studio AI Dubbing audio track (.m4a)
 * for a given movie slug & episode, with cross-source fuzzy slug resolution (year/season stripped + Studio AI pool lookup)
 * and safe local proxy rewriting.
 */
export async function fetchHieugaphimAiDubTrack(
  rawSlug: string,
  rawEpisode = 'full',
  {
    altSlugs = [],
    episodeName = '',
    originName = '',
    name = '',
    year = '',
    proxyBase = '/api/ai-dubbing/audio',
    timeoutMs = 4500,
  }: {
    altSlugs?: string[];
    episodeName?: string;
    originName?: string;
    name?: string;
    year?: string;
    proxyBase?: string;
    timeoutMs?: number;
  } = {}
): Promise<HieugaphimAiDubResult> {
  const primarySlug = sanitizeHieugaphimSlug(rawSlug);
  const epNorm = sanitizeHieugaphimEpisode(rawEpisode);

  const slugCandidates: string[] = [];
  const pushCand = (raw: string) => {
    const clean = sanitizeHieugaphimSlug(raw) || slugifyVietnamese(raw);
    if (!clean || clean.length < 2) return;
    if (!slugCandidates.includes(clean)) slugCandidates.push(clean);
    const noYear = clean.replace(/-(?:19|20)\d{2}$/, '');
    if (noYear && noYear.length >= 2 && noYear !== clean && !slugCandidates.includes(noYear)) {
      slugCandidates.push(noYear);
    }
    const noPart = clean.replace(/-(?:phan|season|tap)-\d+$/, '');
    if (noPart && noPart.length >= 2 && noPart !== clean && !slugCandidates.includes(noPart)) {
      slugCandidates.push(noPart);
    }
  };

  if (primarySlug) pushCand(primarySlug);
  if (name) pushCand(name);
  if (originName) pushCand(originName);
  for (const s of altSlugs) {
    pushCand(s);
    if (slugCandidates.length >= 6) break;
  }

  // Resolve mismatched cross-source slugs against cached Studio AI pool immediately
  try {
    const pool = await getStudioAiDubPool(1800);
    if (pool && pool.items.length > 0) {
      for (const cand of [...slugCandidates]) {
        const matched = pool.bySlug.get(cand) || pool.byNormTitle.get(cand);
        if (matched?.slug && !slugCandidates.includes(matched.slug)) {
          slugCandidates.unshift(matched.slug);
        }
      }
    }
  } catch {
    // non-blocking
  }

  const finalCandidates = slugCandidates.slice(0, 6);
  const emptyRes = (reason?: string): HieugaphimAiDubResult => ({
    ok: false,
    available: false,
    slug: primarySlug,
    episode: epNorm,
    availableEpisodes: [],
    title: '',
    voice: '',
    delay: 0,
    adOffset: 0,
    adStart: 0,
    audioUrl: '',
    parts: [],
    reason,
  });

  if (finalCandidates.length === 0) return emptyRes('invalid_slug');

  const cacheKey = `hg_aidub_${finalCandidates.join('|')}_${epNorm}_${proxyBase}`;
  const cached = cacheGet<HieugaphimAiDubResult>(cacheKey);
  if (cached) return cached;
  if (isCircuitOpen()) return emptyRes('circuit_open');

  const epCandidates: string[] = [];
  if (epNorm) epCandidates.push(epNorm);
  if (/^\d+$/.test(epNorm)) {
    const unpadded = String(parseInt(epNorm, 10));
    if (!epCandidates.includes(unpadded)) epCandidates.push(unpadded);
    if (unpadded === '1' && !epCandidates.includes('full')) epCandidates.push('full');
  } else if (epNorm === 'full') {
    epCandidates.push('1');
  }

  const probeOne = async (slug: string, ep: string): Promise<HieugaphimAiDubResult | null> => {
    try {
      const qs = new URLSearchParams({ slug, episode: ep });
      if (episodeName) qs.set('episodeName', episodeName);
      if (originName) qs.set('originName', originName);
      if (name) qs.set('name', name);
      if (year) qs.set('year', year);

      const resp = await fetchJsonSafe(
        `${HIEUGAPHIM_ORIGIN}/api/ai-dubbing?${qs.toString()}`,
        getHieugaphimHeaders(`/movie/${slug}`),
        timeoutMs
      );
      if (resp && resp.status === 200 && resp.data && typeof resp.data === 'object') {
        recordSuccess();
        const raw = resp.data;
        if (raw.available && raw.audioUrl) {
          const safePath = validateHieugaphimAudioPath(raw.audioUrl);
          if (safePath) {
            const parts: HieugaphimAiDubPart[] = Array.isArray(raw.parts)
              ? raw.parts
                  .map((pt: any): HieugaphimAiDubPart | null => {
                    const ptPath = validateHieugaphimAudioPath(pt?.audio_url || pt?.audioUrl || '');
                    if (!ptPath) return null;
                    return {
                      start_sec: Number(pt.start_sec) || 0,
                      end_sec: Number(pt.end_sec) || 0,
                      rawAudioPath: ptPath,
                      audioUrl: `${proxyBase}?path=${encodeURIComponent(ptPath)}`,
                    };
                  })
                  .filter((p: HieugaphimAiDubPart | null): p is HieugaphimAiDubPart => Boolean(p))
              : [];

            return {
              ok: true,
              available: true,
              slug,
              episode: String(raw.episode || ep),
              availableEpisodes: Array.isArray(raw.availableEpisodes)
                ? raw.availableEpisodes.map(String).slice(0, 500)
                : [],
              title: String(raw.title || slug).slice(0, 200),
              voice: String(raw.voice || 'Trúc Ly (AI Studio)').slice(0, 200),
              delay: Number.isFinite(Number(raw.delay)) ? Number(raw.delay) : 0.4,
              adOffset: Number.isFinite(Number(raw.adOffset)) ? Number(raw.adOffset) : 0,
              adStart: Number.isFinite(Number(raw.adStart)) ? Number(raw.adStart) : 0,
              rawAudioPath: safePath,
              audioUrl: `${proxyBase}?path=${encodeURIComponent(safePath)}`,
              parts,
            };
          }
        }
        return {
          ...emptyRes(),
          slug,
          episode: ep,
          availableEpisodes: Array.isArray(raw.availableEpisodes)
            ? raw.availableEpisodes.map(String).slice(0, 500)
            : [],
        };
      }
    } catch {
      recordFailure();
    }
    return null;
  };

  let bestPartial: HieugaphimAiDubResult | null = null;
  for (const slug of finalCandidates) {
    for (const ep of epCandidates) {
      const res = await probeOne(slug, ep);
      if (res && res.available) {
        cacheSet(cacheKey, res, CACHE_TTL.aiDub);
        return res;
      }
      if (res && res.availableEpisodes.length > 0 && !bestPartial) {
        bestPartial = res;
      }
      if (res && res.availableEpisodes.length === 0) {
        break;
      }
    }
  }

  const notFound = bestPartial || emptyRes();
  cacheSet(cacheKey, notFound, 45 * 1000);
  return notFound;
}

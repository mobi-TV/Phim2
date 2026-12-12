import { MovieDetailResponse, MovieItem, MovieServer } from '@/types/movie';

export const FIML4K_ORIGIN = 'https://fiml4k.fun';
export const FIML4K_HOST = 'fiml4k.fun';
export const FIML4K_MIRRORS = ['https://fiml4k.fun', 'https://film4k.pl'] as const;
export const FIML4K_ALLOWED_HOSTS = new Set(['fiml4k.fun', 'film4k.pl']);
export const FIML4K_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface CacheEntry<T> {
  val: T;
  exp: number;
}

const catalogCache = new Map<string, CacheEntry<Fiml4kCatalogResult>>();
const catalogInFlight = new Map<string, Promise<Fiml4kCatalogResult>>();
const searchCache = new Map<string, CacheEntry<Fiml4kNormalizedItem[]>>();
const searchInFlight = new Map<string, Promise<Fiml4kNormalizedItem[]>>();
const searchMovieCache = new Map<string, CacheEntry<MovieItem[]>>();
const watchCache = new Map<string, CacheEntry<any>>();
const watchInFlight = new Map<string, Promise<any>>();
const masterInfoCache = new Map<string, CacheEntry<Fiml4kMasterInfo>>();

const CATALOG_TTL_MS = 12 * 60 * 1000;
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

function setCache<T>(map: Map<string, CacheEntry<T>>, key: string, val: T, ttlMs: number, maxSize = 250) {
  if (map.size >= maxSize) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
  map.set(key, { val, exp: Date.now() + ttlMs });
}

export const GENRE_SLUG_TO_FIML4K: Record<string, string> = {
  'hanh-dong': 'Phim Hành Động',
  'phieu-luu': 'Phim Phiêu Lưu',
  'hoat-hinh': 'Phim Hoạt Hình',
  'hai-huoc': 'Phim Hài',
  'hinh-su': 'Phim Hình Sự',
  'tai-lieu': 'Phim Tài Liệu',
  'chinh-kich': 'Phim Chính Kịch',
  'tam-ly': 'Phim Chính Kịch',
  'gia-dinh': 'Phim Gia Đình',
  'gia-tuong': 'Phim Giả Tượng',
  'vien-tuong': 'Phim Khoa Học Viễn Tưởng',
  'khoa-hoc': 'Phim Khoa Học Viễn Tưởng',
  'khoa-hoc-vien-tuong': 'Phim Khoa Học Viễn Tưởng',
  'lich-su': 'Phim Lịch Sử',
  'co-trang': 'Phim Lịch Sử',
  'kinh-di': 'Phim Kinh Dị',
  'am-nhac': 'Phim Nhạc',
  'bi-an': 'Phim Bí Ẩn',
  'tinh-cam': 'Phim Lãng Mạn',
  'lang-man': 'Phim Lãng Mạn',
  'gay-can': 'Phim Gây Cấn',
  'giat-gan': 'Phim Gây Cấn',
  'chien-tranh': 'Phim Chiến Tranh',
  'mien-tay': 'Phim Miền Tây',
  'vo-thuat': 'Phim Hành Động',
};

export const COUNTRY_SLUG_TO_FIML4K: Record<string, string> = {
  'han-quoc': 'han-quoc',
  'trung-quoc': 'trung-quoc',
  'nhat-ban': 'nhat-ban',
  'thai-lan': 'thai-lan',
  'viet-nam': 'viet-nam',
  'dai-loan': 'dai-loan',
  'hong-kong': 'hong-kong',
  'an-do': 'an-do',
  anh: 'vuong-quoc-anh',
  phap: 'phap',
  duc: 'duc',
  'tay-ban-nha': 'tay-ban-nha',
  'au-my': 'my',
  my: 'my',
};

function removeVietnameseTones(str: string): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function stripSeasonAndYearSuffix(str: string): string {
  return String(str || '')
    .replace(/\[(?:mùa|mua|phần|phan|season|part)\s*\d+\]/gi, ' ')
    .replace(/\((?:19|20)\d{2}\)/g, ' ')
    .replace(/[-–—:]?\s*(?:season|phần|phan|mùa|mua|part|tập|tap)\s*\d+\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTitleKey(str: string): string {
  return removeVietnameseTones(stripSeasonAndYearSuffix(str))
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

function hasReadableLatinTitle(str: string): boolean {
  const stripped = removeVietnameseTones(String(str || '')).trim();
  return /[a-z0-9]{2,}/i.test(stripped);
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
 * Optionally resolves relative URIs (e.g. `s1.m3u8`) against a validated basePath.
 */
export function validateFiml4kPath(rawInput: string, basePath?: string): string {
  if (!rawInput || typeof rawInput !== 'string') return '';
  let s = rawInput.trim();
  if (!s || s.length > 1024 || /[\r\n\0\\]/.test(s)) return '';

  if (s.startsWith('http://') || s.startsWith('https://')) {
    try {
      const parsed = new URL(s);
      if (parsed.protocol !== 'https:' || !FIML4K_ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
        return '';
      }
      s = parsed.pathname + parsed.search;
    } catch {
      return '';
    }
  } else if (!s.startsWith('/') && basePath && basePath.startsWith('/')) {
    try {
      const resolved = new URL(s, `${FIML4K_ORIGIN}${basePath}`);
      if (!FIML4K_ALLOWED_HOSTS.has(resolved.hostname.toLowerCase())) return '';
      s = resolved.pathname + resolved.search;
    } catch {
      return '';
    }
  }

  if (!s.startsWith('/')) return '';
  if (s.startsWith('//') || s.includes('..') || s.includes('@')) return '';

  try {
    const check = new URL(s, FIML4K_ORIGIN);
    if (!FIML4K_ALLOWED_HOSTS.has(check.hostname.toLowerCase())) return '';
    const p = check.pathname;
    if (!p.startsWith('/api/hls/') && !p.startsWith('/api/parts/') && !p.startsWith('/api/subs/')) {
      return '';
    }
    return check.pathname + check.search;
  } catch {
    return '';
  }
}

/**
 * STRICT SSRF-SAFE EXTERNAL SEGMENT VALIDATOR
 * Only permits Film4K's official edge CDN segment URLs: https://film4k.pl/tt/<token>
 */
export function validateFiml4kExternalPartUrl(rawInput: string): string {
  if (!rawInput || typeof rawInput !== 'string') return '';
  const s = rawInput.trim();
  if (!s || s.length > 1024 || /[\r\n\0\\]/.test(s)) return '';
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'https:') return '';
    if (parsed.hostname.toLowerCase() !== 'film4k.pl') return '';
    if (!parsed.pathname.startsWith('/tt/') || parsed.pathname.includes('..') || parsed.username || parsed.password) {
      return '';
    }
    return parsed.toString();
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

export interface Fiml4kCatalogResult {
  items: MovieItem[];
  total: number;
  totalPages: number;
  more: boolean;
}

export interface Fiml4kCatalogOptions {
  category?: string;
  page?: number;
  limit?: number;
  year?: string | number;
  country?: string;
  genre?: string;
  res?: string;
  type?: 'movie' | 'tv' | '';
  sort?: string;
  dubOnly?: boolean;
  timeoutMs?: number;
}

function normalizeFiml4kItem(item: any): Fiml4kNormalizedItem | null {
  if (!item || !item.slug) return null;
  const slug = sanitizeFiml4kSlug(item.slug);
  if (!slug) return null;

  const isSeries = item.mediaType === 'tv' || Number(item.epTotal || 0) > 1 || Number(item.epCount || 0) > 1;
  const viTitle = String(item.title?.vi || '').trim();
  const enTitle = String(item.title?.en || '').trim();
  const name = (hasReadableLatinTitle(viTitle) ? viTitle : '') || (hasReadableLatinTitle(enTitle) ? enTitle : '') || slug;
  const originName = (hasReadableLatinTitle(enTitle) ? enTitle : '') || name;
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

/**
 * Normalize a raw fiml4k.fun `/api/home` or `/api/watch` movie item into our app's `MovieItem`
 */
export function normalizeFiml4kToMovieItem(item: any): MovieItem | null {
  if (!item || !item.slug) return null;
  const slug = sanitizeFiml4kSlug(item.slug);
  if (!slug) return null;

  const pickStr = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const viTitle = pickStr(item.title?.vi) || (typeof item.title === 'string' ? pickStr(item.title) : '');
  const enTitle = pickStr(item.title?.en);
  const cleanVi = hasReadableLatinTitle(viTitle) ? viTitle : '';
  const cleanEn = hasReadableLatinTitle(enTitle) ? enTitle : '';
  const name = cleanVi || cleanEn;
  if (!name) return null;
  const originName = cleanEn || cleanVi;

  const posterRaw = pickStr(item.poster?.vi) || pickStr(item.poster?.en) || pickStr(item.poster) || pickStr(item.backdrop);
  const backdropRaw = pickStr(item.backdrop) || posterRaw;

  const isSeries = item.mediaType === 'tv' || Number(item.epTotal || 0) > 1 || Number(item.epCount || 0) > 1;
  const genresRaw: string[] = Array.isArray(item.genres?.vi) && item.genres.vi.length > 0
    ? item.genres.vi
    : Array.isArray(item.genres?.en)
    ? item.genres.en
    : [];

  const categories = genresRaw.map((g, idx) => {
    const cleanName = String(g || '').replace(/^Phim\s+/i, '').trim() || String(g || '');
    return {
      id: `f4k_g_${idx}`,
      name: cleanName,
      slug: slugifyText(cleanName),
    };
  });

  const isAnim = categories.some((c) => /hoat-hinh|animation|anime/i.test(`${c.slug} ${c.name}`));

  const countryName = pickStr(item.country?.vi) || pickStr(item.country?.en);
  const countrySlugRaw = pickStr(item.countrySlug) || slugifyText(countryName);
  const mappedCountrySlug =
    countrySlugRaw === 'my'
      ? 'au-my'
      : countrySlugRaw === 'vuong-quoc-anh'
      ? 'anh'
      : countrySlugRaw;

  const epCount = Number(item.epCount || 0);
  const epTotal = Number(item.epTotal || 0);
  let episodeCurrent = 'Full';
  if (isSeries) {
    if (epCount > 0 && epTotal > 0) {
      episodeCurrent = epCount >= epTotal ? `Hoàn Tất (${epCount}/${epTotal})` : `Tập ${epCount}/${epTotal}`;
    } else if (epCount > 0) {
      episodeCurrent = `Tập ${epCount}`;
    } else {
      episodeCurrent = 'Đang cập nhật';
    }
  }

  const rawRes = String(item.maxRes || '').toUpperCase();
  const is4k = rawRes.includes('4K') || rawRes.includes('2160') || Number(item.maxHeight || 0) >= 2000;
  const quality = is4k ? '4K' : rawRes || '1080p';

  const hasDub = Boolean(item.viDub);
  const hasSub = Boolean(item.viSubs);
  const lang = hasDub && hasSub ? 'Thuyết Minh + Vietsub' : hasDub ? 'Thuyết Minh' : 'Vietsub';
  const score = Number(item.score || 0);
  const yearNum = Number(item.year) || new Date().getFullYear();

  const tmdbRaw = item.tmdbId ?? item.tmdb?.id;
  const tmdbId = tmdbRaw && /^\d{1,10}$/.test(String(tmdbRaw).trim()) ? String(tmdbRaw).trim() : undefined;
  const imdbRaw = item.imdbId ?? item.imdb?.id;
  const imdbId = imdbRaw && /^tt\d{4,12}$/i.test(String(imdbRaw).trim()) ? String(imdbRaw).trim().toLowerCase() : undefined;

  return {
    _id: `film4k_${slug}`,
    name,
    slug,
    origin_name: originName,
    poster_url: posterRaw,
    thumb_url: backdropRaw || posterRaw,
    year: yearNum,
    quality,
    lang,
    episode_current: episodeCurrent,
    episode_total: epTotal > 0 ? String(epTotal) : isSeries ? '' : '1',
    type: isAnim ? 'hoathinh' : isSeries ? 'series' : 'single',
    category: categories,
    country: countryName ? [{ id: 'f4k_c', name: countryName, slug: mappedCountrySlug }] : [],
    content: pickStr(item.overview?.vi) || pickStr(item.overview?.en),
    rating: score > 0 ? Number(score.toFixed(1)) : undefined,
    chieurap: !isSeries && yearNum >= 2024 && score >= 6.8,
    ...(tmdbId ? { tmdbId } : {}),
    ...(imdbId ? { imdbId } : {}),
    source: 'film4k',
    sources: ['film4k'],
    sourceCount: 1,
    modified: item.updatedAt ? { time: new Date(item.updatedAt).toISOString() } : undefined,
  };
}

function getConfiguredFiml4kOrigins(): string[] {
  const origins: string[] = [...FIML4K_MIRRORS];
  const customProxy = typeof process !== 'undefined' ? (process.env.FIML4K_PROXY_URL || '').trim() : '';
  if (customProxy && /^https?:\/\//i.test(customProxy)) {
    origins.unshift(customProxy.replace(/\/+$/, ''));
  }
  return origins;
}

export function buildFiml4kFetchHeaders(origin: string, accept = 'application/json, text/plain, */*'): Record<string, string> {
  return {
    'User-Agent': FIML4K_USER_AGENT,
    Accept: accept,
    'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
    Referer: `${origin}/`,
  };
}

async function fetchFiml4kJson(pathname: string, params: Record<string, string | number> = {}, timeoutMs = 5200): Promise<any | null> {
  if (isCircuitOpen()) return null;
  const origins = getConfiguredFiml4kOrigins();
  const perOriginTimeout = Math.max(2400, Math.min(timeoutMs, Math.ceil(timeoutMs / (origins.length > 1 ? 1.35 : 1))));

  let sawHardBlock = false;
  for (const origin of origins) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), perOriginTimeout);
    try {
      const u = new URL(pathname, origin);
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== '') u.searchParams.set(k, String(v));
      }
      const res = await fetch(u.toString(), {
        signal: controller.signal,
        cache: 'no-store',
        headers: buildFiml4kFetchHeaders(origin, 'application/json, text/plain, */*'),
      });
      clearTimeout(timer);
      if (res.status >= 200 && res.status < 300) {
        const data = await res.json();
        if (data && typeof data === 'object' && !data.error) {
          noteSuccess();
          return data;
        }
      } else if (res.status === 403) {
        sawHardBlock = true;
      } else if (res.status >= 500 || res.status === 429) {
        noteFailure();
      }
    } catch {
      clearTimeout(timer);
    }
  }
  if (sawHardBlock) noteFailure();
  return null;
}

async function fetchFiml4kText(validPath: string, timeoutMs = 4500): Promise<string | null> {
  const safePath = validateFiml4kPath(validPath);
  if (!safePath) return null;
  const origins = getConfiguredFiml4kOrigins();
  const perOriginTimeout = Math.max(2200, Math.min(timeoutMs, Math.ceil(timeoutMs / (origins.length > 1 ? 1.35 : 1))));

  for (const origin of origins) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), perOriginTimeout);
    try {
      const res = await fetch(`${origin}${safePath}`, {
        signal: controller.signal,
        cache: 'no-store',
        headers: buildFiml4kFetchHeaders(origin, '*/*'),
      });
      clearTimeout(timer);
      if (res.ok) {
        return await res.text();
      }
    } catch {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * Full server-side filtered Film4K catalog fetcher (`/api/home`)
 * Supports pagination, movie/tv type, genre mapping, country mapping, year, 4K resolution, views sort, and dubOnly.
 */
export async function fetchFiml4kCatalog(opts: Fiml4kCatalogOptions = {}): Promise<Fiml4kCatalogResult> {
  const safePage = Math.max(1, Number(opts.page) || 1);
  const limit = Math.max(1, Number(opts.limit) || 24);
  const timeoutMs = opts.timeoutMs || 4500;
  const cleanCat = String(opts.category || '').toLowerCase().replace(/^cat_/, '').replace(/_/g, '-');

  const params: Record<string, string | number> = { page: safePage };

  if (opts.type === 'movie' || opts.type === 'tv') {
    params.type = opts.type;
  } else if (cleanCat.includes('phim-le') || cleanCat.includes('chieu-rap')) {
    params.type = 'movie';
  } else if (cleanCat.includes('phim-bo')) {
    params.type = 'tv';
  }

  if (opts.res) {
    params.res = opts.res;
  } else if (cleanCat === 'fiml4k-4k' || cleanCat === 'phim-4k') {
    params.res = '4K';
  }

  if (opts.genre) {
    const gKey = opts.genre.toLowerCase().trim();
    params.genre = GENRE_SLUG_TO_FIML4K[gKey] || opts.genre;
  } else if (cleanCat.includes('hoat-hinh') || cleanCat.includes('anime')) {
    params.genre = 'Phim Hoạt Hình';
  } else if (GENRE_SLUG_TO_FIML4K[cleanCat]) {
    params.genre = GENRE_SLUG_TO_FIML4K[cleanCat];
  }

  if (opts.country) {
    const cKey = opts.country.toLowerCase().trim();
    params.country = COUNTRY_SLUG_TO_FIML4K[cKey] || cKey;
  } else if (COUNTRY_SLUG_TO_FIML4K[cleanCat]) {
    params.country = COUNTRY_SLUG_TO_FIML4K[cleanCat];
  }

  if (opts.year) {
    const yrMatch = String(opts.year).match(/\b(19|20)\d{2}\b/);
    if (yrMatch) params.year = yrMatch[0];
  }

  if (opts.sort) {
    params.sort = opts.sort;
  } else if (cleanCat.includes('bxh') || cleanCat.includes('chieu-rap')) {
    params.sort = 'views';
  }

  const wantDubOnly = Boolean(
    opts.dubOnly || cleanCat.includes('thuyet-minh') || cleanCat.includes('long-tieng')
  );

  const cacheKey = `cat:${JSON.stringify(params)}:dub=${wantDubOnly ? 1 : 0}:lim=${limit}`;
  const cached = getCache(catalogCache, cacheKey);
  if (cached) return cached;
  const inflight = catalogInFlight.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<Fiml4kCatalogResult> => {
    try {
      let rawItems: any[] = [];
      let total = 0;
      let more = false;

      if (wantDubOnly) {
        const p1 = (safePage - 1) * 2 + 1;
        const p2 = p1 + 1;
        const [r1, r2] = await Promise.all([
          fetchFiml4kJson('/api/home', { ...params, page: p1 }, timeoutMs),
          fetchFiml4kJson('/api/home', { ...params, page: p2 }, timeoutMs),
        ]);
        const l1 = Array.isArray(r1?.list) ? r1.list : [];
        const l2 = Array.isArray(r2?.list) ? r2.list : [];
        rawItems = [...l1, ...l2].filter((x) => x && x.viDub === true);
        total = Number(r1?.total || rawItems.length);
        more = Boolean(r2?.more || r1?.more);
      } else {
        const data = await fetchFiml4kJson('/api/home', params, timeoutMs);
        if (!data) return { items: [], total: 0, totalPages: 1, more: false };
        rawItems = Array.isArray(data.list) ? data.list : [];
        total = Number(data.total || rawItems.length);
        more = Boolean(data.more);
      }

      const seen = new Set<string>();
      const items: MovieItem[] = [];
      for (const raw of rawItems) {
        const norm = normalizeFiml4kToMovieItem(raw);
        if (!norm || seen.has(norm.slug)) continue;
        seen.add(norm.slug);
        items.push(norm);
        if (items.length >= limit) break;
      }

      const totalPages = Math.max(1, Math.ceil((total || items.length) / 24));
      const out: Fiml4kCatalogResult = { items, total, totalPages, more };
      if (items.length > 0) setCache(catalogCache, cacheKey, out, CATALOG_TTL_MS, 250);
      return out;
    } finally {
      catalogInFlight.delete(cacheKey);
    }
  })();

  catalogInFlight.set(cacheKey, task);
  return task;
}

export async function searchFiml4k(keyword: string, limit = 12, timeoutMs = 4200, page = 1): Promise<Fiml4kNormalizedItem[]> {
  const cleanKw = String(keyword || '').trim();
  if (!cleanKw || cleanKw.length < 2) return [];
  const safePage = Math.max(1, Number(page) || 1);
  const cacheKey = `q:${cleanKw.toLowerCase()}:p${safePage}`;
  const cached = getCache(searchCache, cacheKey);
  if (cached) return cached.slice(0, limit);
  const inflight = searchInFlight.get(cacheKey);
  if (inflight) {
    const res = await inflight;
    return res.slice(0, limit);
  }

  const task = (async () => {
    try {
      const data = await fetchFiml4kJson('/api/home', { q: cleanKw, page: safePage }, timeoutMs);
      let list = Array.isArray(data?.list) ? data.list : [];

      if (list.length === 0) {
        const noTone = removeVietnameseTones(cleanKw).trim();
        if (noTone && noTone.toLowerCase() !== cleanKw.toLowerCase()) {
          const data2 = await fetchFiml4kJson('/api/home', { q: noTone, page: safePage }, timeoutMs);
          list = Array.isArray(data2?.list) ? data2.list : [];
        }
      }

      const items = list.map(normalizeFiml4kItem).filter(Boolean) as Fiml4kNormalizedItem[];
      if (items.length > 0) setCache(searchCache, cacheKey, items, SEARCH_TTL_MS);
      return items;
    } finally {
      searchInFlight.delete(cacheKey);
    }
  })();

  searchInFlight.set(cacheKey, task);
  const res = await task;
  return res.slice(0, limit);
}

/**
 * Search Film4K and return full normalized `MovieItem[]` (for global search results)
 */
export async function searchFiml4kMovies(keyword: string, limit = 24, page = 1, timeoutMs = 4200): Promise<MovieItem[]> {
  const cleanKw = String(keyword || '').trim();
  if (!cleanKw || cleanKw.length < 2) return [];
  const safePage = Math.max(1, Number(page) || 1);
  const cacheKey = `qm:${cleanKw.toLowerCase()}:p${safePage}`;
  const cached = getCache(searchMovieCache, cacheKey);
  if (cached) return cached.slice(0, limit);

  const data = await fetchFiml4kJson('/api/home', { q: cleanKw, page: safePage }, timeoutMs);
  let list = Array.isArray(data?.list) ? data.list : [];

  if (list.length === 0) {
    const noTone = removeVietnameseTones(cleanKw).trim();
    if (noTone && noTone.toLowerCase() !== cleanKw.toLowerCase()) {
      const data2 = await fetchFiml4kJson('/api/home', { q: noTone, page: safePage }, timeoutMs);
      list = Array.isArray(data2?.list) ? data2.list : [];
    }
  }

  const items = list
    .map(normalizeFiml4kToMovieItem)
    .filter((m: MovieItem | null): m is MovieItem => Boolean(m));
  if (items.length > 0) setCache(searchMovieCache, cacheKey, items, SEARCH_TTL_MS);
  return items.slice(0, limit);
}

export async function fetchFiml4kWatchData(slugOrId: string, forceRefresh = false, timeoutMs = 4800): Promise<any | null> {
  const slug = sanitizeFiml4kSlug(slugOrId);
  if (!slug) return null;

  if (!forceRefresh) {
    const cached = getCache(watchCache, slug);
    if (cached) return cached;
    const inflight = watchInFlight.get(slug);
    if (inflight) return inflight;
  }

  const task = (async () => {
    try {
      const data = await fetchFiml4kJson(`/api/watch/${encodeURIComponent(slug)}`, {}, timeoutMs);
      if (!data || !data.movie) return null;
      setCache(watchCache, slug, data, WATCH_TTL_MS, 200);
      return data;
    } finally {
      watchInFlight.delete(slug);
    }
  })();

  watchInFlight.set(slug, task);
  return task;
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

export function extractFiml4kHlsSourcePath(sourcesArr: any[], fallbackHlsUrl = ''): string {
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
    return extractFiml4kHlsSourcePath(ep.sources);
  }
  return extractFiml4kHlsSourcePath(watch.sources, watch.movie.hlsUrl);
}

/**
 * Inspect Film4K master.m3u8 to extract audio tracks, resolution, codec,
 * and ALL Vietnamese + English `.vtt` subtitle paths (up to 4 tracks so bilingual VI+EN always succeeds).
 */
export async function inspectFiml4kMasterPlaylist(masterPath: string, cacheKey: string, timeoutMs = 3600): Promise<Fiml4kMasterInfo | null> {
  const cached = getCache(masterInfoCache, cacheKey);
  if (cached) return cached;

  const safeMaster = validateFiml4kPath(masterPath);
  if (!safeMaster) return null;

  const text = await fetchFiml4kText(safeMaster, timeoutMs);
  if (!text || !text.includes('#EXTM3U')) return null;

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let hasVieAudio = false;
  let hasOrigAudio = false;
  let maxHeight = 0;
  let videoCodec = '';
  const subtitlePlaylists: { lang: string; name: string; uri: string; isVie: boolean; isEng: boolean }[] = [];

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
      if (uri) {
        const isVie = lang === 'vie' || lang === 'vi' || /vi[eệ]t|\bvi\b/i.test(name);
        const isEng = lang === 'eng' || lang === 'en' || /english|\beng\b/i.test(name);
        subtitlePlaylists.push({ lang, name, uri, isVie, isEng });
      }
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

  // Pick up to 2 Vietnamese tracks + up to 2 English tracks (total max 4) so bilingual & backup VTTs are never lost!
  const vieSubs = subtitlePlaylists.filter((s) => s.isVie).slice(0, 2);
  const engSubs = subtitlePlaylists.filter((s) => !s.isVie && s.isEng).slice(0, 2);
  const otherSubs = subtitlePlaylists.filter((s) => !s.isVie && !s.isEng).slice(0, 1);
  const pickedSubs = [...vieSubs, ...engSubs, ...otherSubs].slice(0, 4);

  const vttTracks: { lang: string; name: string; vttPath: string }[] = [];
  const seenVttPaths = new Set<string>();
  const subSettled = await Promise.allSettled(
    pickedSubs.map(async (sub) => {
      const resolvedSubPath = validateFiml4kPath(sub.uri, safeMaster);
      if (!resolvedSubPath) return null;
      const subText = await fetchFiml4kText(resolvedSubPath, 2600);
      if (!subText) return null;
      const vttLine = subText
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith('#') && (/\.vtt(\?|$)/i.test(l) || l.includes('/api/subs/')));
      if (!vttLine) return null;
      const validVtt = validateFiml4kPath(vttLine, resolvedSubPath);
      if (!validVtt) return null;
      return {
        lang: sub.isVie ? 'vie' : sub.isEng ? 'eng' : sub.lang || 'vie',
        name: sub.name,
        vttPath: validVtt,
      };
    })
  );

  for (const r of subSettled) {
    if (r.status === 'fulfilled' && r.value && !seenVttPaths.has(r.value.vttPath)) {
      seenVttPaths.add(r.value.vttPath);
      vttTracks.push(r.value);
    }
  }

  const info: Fiml4kMasterInfo = { hasVieAudio, hasOrigAudio, maxHeight, videoCodec, vttTracks };
  setCache(masterInfoCache, cacheKey, info, MASTER_INFO_TTL_MS, 250);
  return info;
}

function isStrictMatch(
  targetTitle: string,
  targetOrigin: string,
  targetYear: number | string | undefined,
  cand: Fiml4kNormalizedItem,
  targetMediaType?: 'movie' | 'series'
): boolean {
  if (targetMediaType) {
    const candIsSeries = cand.type === 'series';
    if (targetMediaType === 'movie' && candIsSeries) return false;
    if (targetMediaType === 'series' && !candIsSeries) return false;
  }

  const tYr = parseInt(String(targetYear || '').slice(0, 4), 10);
  const cYr = parseInt(String(cand.year || '').slice(0, 4), 10);
  const yearDiff = tYr >= 1950 && cYr >= 1950 ? Math.abs(tYr - cYr) : 0;
  if (yearDiff > 2) return false;

  const targets = [normalizeTitleKey(targetTitle), normalizeTitleKey(targetOrigin)].filter((x) => x.length >= 2);
  const cands = [normalizeTitleKey(cand.name), normalizeTitleKey(cand.originName)].filter((x) => x.length >= 2);
  if (targets.length === 0 || cands.length === 0) return false;

  for (const t of targets) {
    for (const c of cands) {
      if (t === c && yearDiff <= 2) return true;
      if (yearDiff <= 1 && t.length >= 5 && c.length >= 5 && (t.includes(c) || c.includes(t))) {
        const ratio = Math.min(t.length, c.length) / Math.max(t.length, c.length);
        if (ratio >= 0.75) return true;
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
    if (watch?.movie) {
      const normDirect = normalizeFiml4kItem(watch.movie);
      const isDirectTv =
        watch.movie.mediaType === 'tv' || (Array.isArray(watch.episodes) && watch.episodes.length > 2);
      const typeMismatch =
        (opts.mediaType === 'movie' && isDirectTv) ||
        (opts.mediaType === 'series' && !isDirectTv);
      const titleMismatch =
        Boolean((opts.title || opts.originName) && normDirect) &&
        !isStrictMatch(opts.title || '', opts.originName || '', opts.year, normDirect!, opts.mediaType);

      if (typeMismatch || titleMismatch) {
        watch = null;
        resolvedSlug = '';
      }
    }
  }

  // Try English slugified originName (cleaned of Season / Year suffixes first!)
  if (!watch && opts.originName) {
    const slugCandidates = Array.from(
      new Set([
        sanitizeFiml4kSlug(slugifyText(stripSeasonAndYearSuffix(opts.originName))),
        sanitizeFiml4kSlug(slugifyText(opts.originName)),
      ].filter((s) => s && s !== resolvedSlug))
    );
    for (const enSlug of slugCandidates) {
      const w2 = await fetchFiml4kWatchData(enSlug, false, 3600);
      if (w2?.movie) {
        const norm2 = normalizeFiml4kItem(w2.movie);
        if (norm2 && isStrictMatch(opts.title || '', opts.originName, opts.year, norm2, opts.mediaType)) {
          watch = w2;
          resolvedSlug = enSlug;
          break;
        }
      }
    }
  }

  // Fallback: Search Film4K by cleaned originName & title
  if (!watch && (opts.originName || opts.title)) {
    const queries = Array.from(
      new Set(
        [
          stripSeasonAndYearSuffix(opts.originName || ''),
          opts.originName || '',
          stripSeasonAndYearSuffix(opts.title || ''),
          opts.title || '',
        ]
          .map((q) => String(q || '').trim())
          .filter((q) => q.length >= 2)
      )
    ).slice(0, 3);

    for (const q of queries) {
      const results = await searchFiml4k(q, 10, 3800);
      const matched = results.find((item) => {
        return isStrictMatch(opts.title || '', opts.originName || '', opts.year, item, opts.mediaType);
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
 * Fetch full MovieDetailResponse directly from Film4K `/api/watch/:slug`
 * (gives rich metadata, overview, rating, genres, country, AND playable streams for Film4K-only titles)
 */
export async function fetchFiml4kDetailResponse(slugOrId: string): Promise<MovieDetailResponse | null> {
  const cleanSlug = sanitizeFiml4kSlug(slugOrId);
  if (!cleanSlug) return null;

  const watch = await fetchFiml4kWatchData(cleanSlug, false, 4800);
  if (!watch || !watch.movie) return null;

  const baseMovie = normalizeFiml4kToMovieItem(watch.movie);
  if (!baseMovie) return null;

  const episodes = await fetchFiml4kEpisodesForWatch(cleanSlug, {
    title: baseMovie.name,
    originName: baseMovie.origin_name,
    year: baseMovie.year,
    mediaType: baseMovie.type === 'series' ? 'series' : 'movie',
  });

  return {
    status: true,
    msg: 'ok',
    movie: {
      ...baseMovie,
      status: watch.movie.status || (baseMovie.type === 'series' ? 'ongoing' : 'completed'),
      time: watch.movie.runtime ? `${watch.movie.runtime} phút` : undefined,
      actor: Array.isArray(watch.movie.cast) ? watch.movie.cast : [],
      director: Array.isArray(watch.movie.directors) ? watch.movie.directors : [],
      source: 'film4k',
      sources: ['film4k'],
      sourceCount: 1,
    },
    episodes,
  };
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
    sampleMasterPath = extractFiml4kHlsSourcePath(firstEp.sources);
  } else {
    sampleMasterPath = extractFiml4kHlsSourcePath(watch.sources, m.hlsUrl);
  }
  if (!sampleMasterPath) return [];

  const masterInfo = await inspectFiml4kMasterPlaylist(
    sampleMasterPath,
    `${resolvedSlug}:${isSeries ? 's1' : 'movie'}`,
    3200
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

    const seasons = new Set(episodesRaw.map((ep) => Number(ep.season) || 1));
    const multiSeason = seasons.size > 1;

    const buildSeriesData = (audioMode: 'vie' | 'orig') =>
      episodesRaw.map((ep, idx) => {
        const sNum = Number(ep.season) || 1;
        const eNum = Number(ep.episode) || idx + 1;
        return {
          name: multiSeason ? `S${sNum} - Tập ${eNum}` : `Tập ${eNum}`,
          slug: multiSeason ? `s${sNum}-tap-${eNum}` : `tap-${eNum}`,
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
  opts: { preferAudio?: 'vie' | 'orig'; directParts?: boolean; basePath?: string } = {}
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
    const valid = validateFiml4kPath(rawUri, opts.basePath);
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
 */
export function rewriteFiml4kMediaPlaylist(content: string, opts: { directParts?: boolean; basePath?: string } = {}): string {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];

  const rewriteUri = (rawUri: string): string | null => {
    const valid = validateFiml4kPath(rawUri, opts.basePath);
    if (valid) {
      if (valid.startsWith('/api/subs/')) {
        return `/api/fiml4k/sub?path=${encodeURIComponent(valid)}`;
      }
      if (opts.directParts && valid.startsWith('/api/parts/')) {
        return `${FIML4K_ORIGIN}${valid}`;
      }
      return `/api/fiml4k/hls?path=${encodeURIComponent(valid)}`;
    }
    const extPart = validateFiml4kExternalPartUrl(rawUri);
    if (extPart) {
      if (opts.directParts) return extPart;
      return `/api/fiml4k/hls?partUrl=${encodeURIComponent(extPart)}`;
    }
    return null;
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

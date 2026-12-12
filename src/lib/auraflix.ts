import { MovieDetailResponse, MovieItem, MovieServer } from '@/types/movie';

export const AURAFLIX_ORIGIN = 'https://auraflix.vip';
export const AURAFLIX_CMS_API = 'https://auraflixcms.pages.dev/api/v1';
export const AURAFLIX_XINK_API = 'https://api.xink.pro/api/content';
export const AURAFLIX_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface CacheEntry<T> {
  val: T;
  exp: number;
}

const gAf = globalThis as any;
const vicdnCatalogCache: Map<string, CacheEntry<MovieItem[]>> =
  gAf.__nuiphimAfCatalogCache || (gAf.__nuiphimAfCatalogCache = new Map());
const vicdnInflight: Map<string, Promise<MovieItem[]>> =
  gAf.__nuiphimAfInflight || (gAf.__nuiphimAfInflight = new Map());
const vicdnInfoCache: Map<string, CacheEntry<any>> =
  gAf.__nuiphimAfInfoCache || (gAf.__nuiphimAfInfoCache = new Map());
const cmsListCache: Map<string, CacheEntry<MovieItem[]>> =
  gAf.__nuiphimAfCmsListCache || (gAf.__nuiphimAfCmsListCache = new Map());
const cmsDetailCache: Map<string, CacheEntry<any>> =
  gAf.__nuiphimAfCmsDetailCache || (gAf.__nuiphimAfCmsDetailCache = new Map());

const CATALOG_TTL_MS = 10 * 60 * 1000;
const PARTIAL_TTL_MS = 20 * 1000;
const DETAIL_TTL_MS = 6 * 60 * 1000;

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

function slugifyText(str: string): string {
  return removeVietnameseTones(str)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizeMatchKey(str: string): string {
  return removeVietnameseTones(
    String(str || '')
      .replace(/\[(?:mùa|mua|phần|phan|season|part)\s*\d+\]/gi, ' ')
      .replace(/\((?:auraflix|19\d{2}|20\d{2})\)/gi, ' ')
  )
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(the|a|an|season|phan|mua|tap|movie|film|vietsub|thuyet minh|long tieng)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const VICDN_COUNTRY_MAP: Record<string, { name: string; slug: string }> = {
  CN: { name: 'Trung Quốc', slug: 'trung-quoc' },
  KR: { name: 'Hàn Quốc', slug: 'han-quoc' },
  JP: { name: 'Nhật Bản', slug: 'nhat-ban' },
  US: { name: 'Âu Mỹ', slug: 'au-my' },
  GB: { name: 'Anh', slug: 'anh' },
  TH: { name: 'Thái Lan', slug: 'thai-lan' },
  TW: { name: 'Đài Loan', slug: 'dai-loan' },
  HK: { name: 'Hồng Kông', slug: 'hong-kong' },
  VN: { name: 'Việt Nam', slug: 'viet-nam' },
  IN: { name: 'Ấn Độ', slug: 'an-do' },
  FR: { name: 'Pháp', slug: 'phap' },
  ES: { name: 'Tây Ban Nha', slug: 'tay-ban-nha' },
};

const VICDN_GENRE_ID_MAP: Record<string, { name: string; slug: string }> = {
  // ViCDN Chinese donghua / web-novel genre IDs
  '1': { name: 'Hoạt Hình', slug: 'hoat-hinh' },
  '2': { name: 'Tiên Hiệp', slug: 'co-trang' },
  '3': { name: 'Phiêu Lưu', slug: 'phieu-luu' },
  '4': { name: 'Hài Hước', slug: 'hai-huoc' },
  '5': { name: 'Đô Thị', slug: 'tam-ly' },
  '6': { name: 'Cổ Trang', slug: 'co-trang' },
  '7': { name: 'Hành Động', slug: 'hanh-dong' },
  '8': { name: 'Bí Ẩn', slug: 'bi-an' },
  '9': { name: 'Tình Cảm', slug: 'tinh-cam' },
  '10': { name: 'Tình Cảm', slug: 'tinh-cam' },
  '11': { name: 'Huyền Huyễn', slug: 'than-thoai' },
  // Standard TMDB Genre IDs (used by all ViCDN live-action movies & TV series)
  '12': { name: 'Phiêu Lưu', slug: 'phieu-luu' },
  '14': { name: 'Thần Thoại', slug: 'than-thoai' },
  '16': { name: 'Hoạt Hình', slug: 'hoat-hinh' },
  '18': { name: 'Chính Kịch', slug: 'chinh-kich' },
  '27': { name: 'Kinh Dị', slug: 'kinh-di' },
  '28': { name: 'Hành Động', slug: 'hanh-dong' },
  '35': { name: 'Hài Hước', slug: 'hai-huoc' },
  '36': { name: 'Lịch Sử', slug: 'co-trang' },
  '37': { name: 'Viễn Tây', slug: 'phieu-luu' },
  '53': { name: 'Tâm Lý', slug: 'tam-ly' },
  '80': { name: 'Hình Sự', slug: 'hinh-su' },
  '99': { name: 'Tài Liệu', slug: 'tai-lieu' },
  '878': { name: 'Viễn Tưởng', slug: 'vien-tuong' },
  '9648': { name: 'Bí Ẩn', slug: 'bi-an' },
  '10402': { name: 'Âm Nhạc', slug: 'am-nhac' },
  '10749': { name: 'Tình Cảm', slug: 'tinh-cam' },
  '10751': { name: 'Gia Đình', slug: 'gia-dinh' },
  '10752': { name: 'Chiến Tranh', slug: 'chien-tranh' },
  '10759': { name: 'Hành Động', slug: 'hanh-dong' },
  '10762': { name: 'Gia Đình', slug: 'gia-dinh' },
  '10764': { name: 'TV Shows', slug: 'tv-shows' },
  '10765': { name: 'Viễn Tưởng', slug: 'vien-tuong' },
  '10767': { name: 'TV Shows', slug: 'tv-shows' },
  '10768': { name: 'Cổ Trang', slug: 'co-trang' },
};

function resolveTmdbImage(raw: unknown, size: 'w400' | 'w1280'): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return '';
  if (s.startsWith('http://') || s.startsWith('https://')) return s;
  const clean = s.replace(/^\/+/, '');
  if (!clean) return '';
  return `https://image.tmdb.org/t/p/${size}/${clean}${/\.(jpg|jpeg|png|webp)$/i.test(clean) ? '' : '.jpg'}`;
}

async function fetchJsonSafe(url: string, timeoutMs = 4500, extraHeaders?: Record<string, string>): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
      headers: {
        'User-Agent': AURAFLIX_USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        Referer: `${AURAFLIX_ORIGIN}/`,
        Origin: AURAFLIX_ORIGIN,
        ...(extraHeaders || {}),
      },
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    clearTimeout(timer);
    return null;
  }
}

/**
 * Validate a ViCDN episode URL strictly (SSRF protection)
 */
export function isSafeVicdnEpisodeUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return host === 'vicdn.cc' || host.endsWith('.vicdn.cc');
  } catch {
    return false;
  }
}

function normalizeVicdnItem(item: any): MovieItem | null {
  if (!item || !item.slug) return null;
  const rawSlug = String(item.slug).trim().toLowerCase();
  if (!rawSlug) return null;

  const vname = String(item.vname || '').trim();
  const ename = String(item.ename || '').trim();
  const name = vname || ename;
  if (!name) return null;

  const poster = resolveTmdbImage(item.poster, 'w400');
  const banner = resolveTmdbImage(item.banner, 'w1280');

  const rawGenres: string[] = Array.isArray(item.genre) ? item.genre.map(String) : [];
  const seenCatSlugs = new Set<string>();
  const categories = rawGenres
    .map((g, idx) => {
      const mapped = VICDN_GENRE_ID_MAP[g];
      const entry = mapped
        ? { id: `af_g_${idx}`, name: mapped.name, slug: mapped.slug }
        : { id: `af_g_${idx}`, name: g, slug: slugifyText(g) };
      if (!entry.slug || seenCatSlugs.has(entry.slug)) return null;
      seenCatSlugs.add(entry.slug);
      return entry;
    })
    .filter((c): c is { id: string; name: string; slug: string } => Boolean(c));

  const isAnim = rawGenres.includes('16') || rawGenres.includes('1');
  const isSeries = item.type === 'tv' || Number(item.total || 0) > 1 || Number(item.stt || 0) > 1;

  const rawCountries: string[] = Array.isArray(item.country) ? item.country.map(String) : [];
  const countries = rawCountries.map((code, idx) => {
    const mapped = VICDN_COUNTRY_MAP[code.toUpperCase()];
    if (mapped) return { id: `af_c_${idx}`, name: mapped.name, slug: mapped.slug };
    return { id: `af_c_${idx}`, name: code, slug: slugifyText(code) };
  });

  const stt = String(item.stt || '').trim();
  const total = String(item.total || '').trim();
  let epCurrent = 'Full';
  if (isSeries) {
    if (stt && total && Number(total) > 0) {
      epCurrent = Number(stt) >= Number(total) ? `Hoàn Tất (${stt}/${total})` : `Tập ${stt}/${total}`;
    } else if (stt) {
      epCurrent = `Tập ${stt}`;
    } else {
      epCurrent = 'Đang cập nhật';
    }
  }

  const score = Number(item.rate || 0);
  const yearNum = Number(item.year) || new Date().getFullYear();
  const slugTmdbMatch = rawSlug.match(/^(?:mv|tv|movie)-(\d{2,10})(?:-|$)/i);
  const rawTmdb = item.tmdb_id ?? item.tmdbId ?? item.tmdb?.id ?? slugTmdbMatch?.[1];
  const tmdbId = rawTmdb && /^\d{2,10}$/.test(String(rawTmdb).trim()) ? String(rawTmdb).trim() : undefined;
  const rawImdb = item.imdb_id ?? item.imdbId ?? item.imdb?.id;
  const imdbId = rawImdb && /^tt\d{4,12}$/i.test(String(rawImdb).trim()) ? String(rawImdb).trim().toLowerCase() : undefined;

  return {
    _id: `auraflix_${rawSlug}`,
    name,
    slug: rawSlug,
    origin_name: ename || name,
    poster_url: poster || banner,
    thumb_url: banner || poster,
    year: yearNum,
    quality: 'FHD',
    lang: 'Vietsub',
    episode_current: epCurrent,
    episode_total: total || (isSeries ? '' : '1'),
    type: isAnim ? 'hoathinh' : isSeries ? 'series' : 'single',
    category: categories,
    country: countries,
    content: String(item.content || '').trim(),
    rating: score > 0 ? Number(score.toFixed(1)) : undefined,
    ...(tmdbId ? { tmdbId } : {}),
    ...(imdbId ? { imdbId } : {}),
    source: 'auraflix',
    sources: ['auraflix'],
    sourceCount: 1,
    modified: item.time
      ? {
          time:
            typeof item.time === 'number'
              ? new Date(item.time * 1000).toISOString()
              : String(item.time),
        }
      : undefined,
  };
}

function normalizeCmsItem(item: any): MovieItem | null {
  if (!item || !item.slug) return null;
  const slug = String(item.slug).trim().toLowerCase();
  const title = String(item.title || '')
    .replace(/\s*\(auraflix\)\s*/gi, '')
    .trim();
  if (!slug || !title) return null;

  const isSeries = item.content_type === 'series' || Number(item.episodes_count || 0) > 1;
  const countryName = String(item.country || '').trim();
  const poster = String(item.poster_url || item.backdrop_url || '').trim();
  const backdrop = String(item.backdrop_url || item.poster_url || '').trim();
  const genresArr: string[] = Array.isArray(item.genres)
    ? item.genres.map((g: any) => (typeof g === 'string' ? g : g?.name || '')).filter(Boolean)
    : [];

  return {
    _id: `auraflix_cms_${slug}`,
    name: title,
    slug,
    origin_name: String(item.original_title || title).trim(),
    poster_url: poster,
    thumb_url: backdrop,
    year: Number(item.release_year) || new Date().getFullYear(),
    quality: String(item.quality || 'FHD').replace(/FHD\s*1080p/i, 'FHD'),
    lang: String(item.lang || item.audio_type || 'Lồng Tiếng').trim(),
    episode_current: isSeries ? `Tập ${item.episodes_count || 1}` : 'Full',
    episode_total: isSeries ? String(item.episodes_count || '') : '1',
    type: isSeries ? 'series' : 'single',
    category: genresArr.map((g, idx) => ({ id: `afcms_g_${idx}`, name: g, slug: slugifyText(g) })),
    country: countryName ? [{ id: 'afcms_c', name: countryName, slug: slugifyText(countryName) }] : [],
    content: String(item.description || '').trim(),
    chieurap: !isSeries,
    source: 'auraflix',
    sources: ['auraflix'],
    sourceCount: 1,
    modified: item.created_at ? { time: String(item.created_at) } : undefined,
  };
}

/**
 * Fetch and cache the full AuraFlix ViCDN catalog (760+ fresh 2025–2026 titles) + AuraFlix CMS VIP titles.
 * Uses global in-flight deduplication so parallel SSR calls share ONE single 647KB fetch instead of hammering ViCDN.
 */
export async function getAuraflixFullCatalog(timeoutMs = 9500): Promise<MovieItem[]> {
  const cached = getCache(vicdnCatalogCache, 'all');
  if (cached) return cached;

  const existing = vicdnInflight.get('all');
  if (existing) return existing;

  const effectiveTimeout = Math.max(8500, timeoutMs);
  const promise = (async (): Promise<MovieItem[]> => {
    try {
      const [vicdnData, cmsData] = await Promise.all([
        fetchJsonSafe(`${AURAFLIX_ORIGIN}/api/vicdn/catalog?page=1`, effectiveTimeout),
        fetchJsonSafe(`${AURAFLIX_CMS_API}/movies?page=1&limit=30`, 4500),
      ]);

      const cmsItems: MovieItem[] = Array.isArray(cmsData?.data)
        ? cmsData.data.map(normalizeCmsItem).filter((m: MovieItem | null): m is MovieItem => Boolean(m))
        : [];
      if (cmsItems.length > 0) setCache(cmsListCache, 'all', cmsItems, CATALOG_TTL_MS, 20);

      const vicdnItems: MovieItem[] = Array.isArray(vicdnData?.items)
        ? vicdnData.items.map(normalizeVicdnItem).filter((m: MovieItem | null): m is MovieItem => Boolean(m))
        : [];

      // Place AuraFlix CMS VIP + Live-Action ViCDN blockbusters & dramas FIRST (ahead of donghua/anime)
      // so homepage & live-action catalogs surface crisp 2025–2026 live-action movies immediately.
      const liveMovies = vicdnItems.filter((m) => m.type === 'single');
      const liveSeries = vicdnItems.filter((m) => m.type === 'series');
      const animItems = vicdnItems.filter((m) => m.type === 'hoathinh');

      const interleavedLive: MovieItem[] = [];
      const maxLive = Math.max(liveMovies.length, liveSeries.length);
      for (let i = 0; i < maxLive; i++) {
        if (i < liveMovies.length) interleavedLive.push(liveMovies[i]);
        if (i < liveSeries.length) interleavedLive.push(liveSeries[i]);
      }

      const combined = [...cmsItems, ...interleavedLive, ...animItems];
      if (vicdnItems.length > 0) {
        setCache(vicdnCatalogCache, 'all', combined, CATALOG_TTL_MS, 20);
      } else if (combined.length > 0) {
        // Short partial TTL so a transient ViCDN timeout never locks AuraFlix to only 6 CMS items
        setCache(vicdnCatalogCache, 'all', combined, PARTIAL_TTL_MS, 20);
      }
      return combined;
    } finally {
      vicdnInflight.delete('all');
    }
  })();

  vicdnInflight.set('all', promise);
  return promise;
}

/**
 * Paginated & filtered catalog from AuraFlix VIP (type, genre, country, search) with total count
 */
export async function fetchAuraflixCatalogPage(opts: {
  page?: number;
  limit?: number;
  type?: string;
  genre?: string;
  country?: string;
  keyword?: string;
  excludeAnime?: boolean;
} = {}): Promise<{ items: MovieItem[]; total: number; totalPages: number }> {
  const all = await getAuraflixFullCatalog(4500);
  if (all.length === 0) return { items: [], total: 0, totalPages: 1 };

  let filtered = all;

  if (opts.type === 'phim-bo') {
    filtered = filtered.filter((m) => m.type === 'series');
  } else if (opts.type === 'phim-le') {
    filtered = filtered.filter((m) => m.type === 'single');
  } else if (opts.type === 'hoat-hinh') {
    filtered = filtered.filter(
      (m) =>
        m.type === 'hoathinh' ||
        (m.category || []).some((c) => /hoat-hinh|animation|anime/i.test(`${c.slug} ${c.name}`))
    );
  } else if (opts.type === 'tv-shows') {
    filtered = filtered.filter((m) =>
      (m.category || []).some((c) => c.slug === 'tv-shows')
    );
  } else if (opts.type === 'phim-thuyet-minh' || opts.type === 'phim-long-tieng') {
    filtered = filtered.filter((m) => /thuy[eế]t minh|l[oồ]ng ti[eế]ng/i.test(m.lang || ''));
  }

  if (opts.excludeAnime && opts.type !== 'hoat-hinh') {
    filtered = filtered.filter((m) => m.type !== 'hoathinh');
  }

  if (opts.genre) {
    const gNorm = opts.genre.toLowerCase();
    filtered = filtered.filter((m) =>
      (m.category || []).some((c) => c.slug === gNorm || c.slug.includes(gNorm) || gNorm.includes(c.slug))
    );
  }

  if (opts.country) {
    const cNorm = opts.country.toLowerCase();
    filtered = filtered.filter((m) => {
      const cSlugs = (m.country || []).map((c) => c.slug);
      if (cNorm === 'au-my') {
        return cSlugs.some((s) => ['au-my', 'anh', 'phap', 'canada', 'uc', 'duc'].includes(s));
      }
      return cSlugs.includes(cNorm);
    });
  }

  if (opts.keyword) {
    const qNorm = removeVietnameseTones(opts.keyword).toLowerCase().trim();
    if (qNorm.length >= 2) {
      filtered = filtered.filter((m) => {
        const hay = removeVietnameseTones(`${m.name} ${m.origin_name} ${m.slug}`).toLowerCase();
        return hay.includes(qNorm);
      });
    }
  }

  const page = Math.max(1, Number(opts.page) || 1);
  const limit = Math.max(1, Number(opts.limit) || 24);
  const start = (page - 1) * limit;
  const total = filtered.length;
  return {
    items: filtered.slice(start, start + limit),
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

/**
 * Paginated & filtered catalog from AuraFlix VIP (type, genre, country, search)
 */
export async function fetchAuraflixCatalog(opts: {
  page?: number;
  limit?: number;
  type?: string;
  genre?: string;
  country?: string;
  keyword?: string;
  excludeAnime?: boolean;
} = {}): Promise<MovieItem[]> {
  const res = await fetchAuraflixCatalogPage(opts);
  return res.items;
}

/**
 * Search AuraFlix VIP across ViCDN catalog + AuraFlix CMS + VodPhim/Xink
 */
export async function searchAuraflixMovies(keyword: string, limit = 20): Promise<MovieItem[]> {
  const clean = String(keyword || '').trim();
  if (clean.length < 2) return [];

  const [localHits, xinkData] = await Promise.all([
    fetchAuraflixCatalog({ keyword: clean, page: 1, limit }),
    fetchJsonSafe(`${AURAFLIX_XINK_API}/tim-kiem?q=${encodeURIComponent(clean)}&page=1&limit=12`, 3600),
  ]);

  const xinkItems: MovieItem[] = Array.isArray(xinkData?.items)
    ? xinkData.items
        .map((it: any): MovieItem | null => {
          const slug = String(it?.slug || '').trim().toLowerCase();
          const name = String(it?.name || '').trim();
          if (!slug || !name) return null;
          const isSeries = it.type === 'tv' || it.type === 'series';
          return {
            _id: `auraflix_xink_${slug}`,
            name,
            slug,
            origin_name: String(it.origin_name || name).trim(),
            poster_url: String(it.poster_url || it.thumb_url || '').trim(),
            thumb_url: String(it.thumb_url || it.poster_url || '').trim(),
            year: Number(it.year) || new Date().getFullYear(),
            quality: 'FHD',
            lang: 'Vietsub',
            episode_current: String(it.episode_current || (isSeries ? 'Đang cập nhật' : 'Full')),
            type: isSeries ? 'series' : 'single',
            category: [],
            country: [],
            source: 'auraflix',
            sources: ['auraflix'],
            sourceCount: 1,
          };
        })
        .filter((m: MovieItem | null): m is MovieItem => Boolean(m))
    : [];

  const seen = new Set<string>();
  const out: MovieItem[] = [];
  for (const item of [...localHits, ...xinkItems]) {
    if (seen.has(item.slug)) continue;
    seen.add(item.slug);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

async function fetchVicdnInfo(slug: string): Promise<any | null> {
  const cached = getCache(vicdnInfoCache, slug);
  if (cached) return cached;
  const res = await fetchJsonSafe(`${AURAFLIX_ORIGIN}/api/vicdn/info/${encodeURIComponent(slug)}`, 4500);
  if (res?.status === 'success' && res?.data) {
    setCache(vicdnInfoCache, slug, res.data, DETAIL_TTL_MS, 200);
    return res.data;
  }
  return null;
}

function buildVicdnServers(info: any): MovieServer[] {
  const rawList: string[] = Array.isArray(info?.list_episodes) ? info.list_episodes : [];
  if (rawList.length === 0) return [];

  const title = String(info.vname || info.ename || info.slug || 'AuraFlix').trim();
  const episodesData = rawList
    .map((entry, idx) => {
      const parts = String(entry || '').split('|');
      const epLabelRaw = (parts[0] || String(idx + 1)).trim();
      const epUrl = (parts[1] || '').trim();
      if (!isSafeVicdnEpisodeUrl(epUrl)) return null;
      const isSingle = rawList.length === 1 && (epLabelRaw === '1' || epLabelRaw.toLowerCase() === 'full');
      const name = isSingle ? 'Full' : /^\d+$/.test(epLabelRaw) ? `Tập ${epLabelRaw}` : epLabelRaw;
      const slug = isSingle ? 'full' : `tap-${slugifyText(epLabelRaw) || idx + 1}`;
      return {
        name,
        slug,
        filename: `${title} - ${name}`,
        link_embed: '',
        link_m3u8: `/api/auraflix/hls?url=${encodeURIComponent(epUrl)}`,
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  if (episodesData.length === 0) return [];
  return [
    {
      server_name: 'AuraFlix VIP • ViCDN HLS (FHD)',
      server_data: episodesData,
    },
  ];
}

async function fetchCmsDetail(slug: string): Promise<any | null> {
  const cached = getCache(cmsDetailCache, slug);
  if (cached) return cached;
  const res = await fetchJsonSafe(`${AURAFLIX_CMS_API}/movies/${encodeURIComponent(slug)}`, 4000);
  if (res?.success && res?.data) {
    setCache(cmsDetailCache, slug, res.data, DETAIL_TTL_MS, 100);
    return res.data;
  }
  return null;
}

function buildCmsServers(cmsData: any): MovieServer[] {
  const eps: any[] = Array.isArray(cmsData?.episodes) ? cmsData.episodes : [];
  if (eps.length === 0) return [];

  const title = String(cmsData.title || cmsData.slug || 'AuraFlix').replace(/\s*\(auraflix\)\s*/gi, '').trim();
  const serverMap = new Map<string, MovieServer['server_data']>();

  eps.forEach((ep, idx) => {
    const serverName = `AuraFlix VIP • ${ep.server_name || ep.audio_type || cmsData.lang || 'Lồng Tiếng'}`;
    const resList: any[] = Array.isArray(ep.resolutions) ? ep.resolutions : [];
    const ready = resList.find((r) => r?.video_url) || resList[0];
    const url = String(ready?.video_url || ep.video_url || '').trim();
    if (!url) return;

    const isHls = url.includes('.m3u8');
    const epNum = ep.episode_number || idx + 1;
    const isSingle = eps.length === 1 && cmsData.content_type !== 'series';
    const name = isSingle ? 'Full' : `Tập ${epNum}`;
    const slug = isSingle ? 'full' : `tap-${epNum}`;

    if (!serverMap.has(serverName)) serverMap.set(serverName, []);
    serverMap.get(serverName)!.push({
      name,
      slug,
      filename: `${title} - ${name}`,
      link_embed: isHls ? '' : url,
      link_m3u8: isHls ? url : '',
    });
  });

  const servers: MovieServer[] = [];
  serverMap.forEach((server_data, server_name) => {
    if (server_data.length > 0) servers.push({ server_name, server_data });
  });
  return servers;
}

/**
 * Fetch full MovieDetailResponse directly from AuraFlix VIP (ViCDN / AuraFlix CMS / VodPhim-Xink)
 */
export async function fetchAuraflixDetailResponse(slug: string): Promise<MovieDetailResponse | null> {
  const cleanSlug = String(slug || '').trim().toLowerCase();
  if (!cleanSlug) return null;

  // 1. Check ViCDN direct slug (e.g. tv-345233-1, mv-12345, movie-...)
  if (/^(?:tv|mv|movie)-\d+/i.test(cleanSlug)) {
    const info = await fetchVicdnInfo(cleanSlug);
    if (info) {
      const base = normalizeVicdnItem(info);
      if (base) {
        return {
          status: true,
          msg: 'ok',
          movie: {
            ...base,
            time: info.duration ? `${info.duration} phút` : undefined,
            actor: Array.isArray(info.cast) ? info.cast : [],
            director: [],
          },
          episodes: buildVicdnServers(info),
        };
      }
    }
  }

  // 2. Check AuraFlix CMS direct slug
  const cmsData = await fetchCmsDetail(cleanSlug);
  if (cmsData) {
    const base = normalizeCmsItem(cmsData);
    if (base) {
      return {
        status: true,
        msg: 'ok',
        movie: {
          ...base,
          time: cmsData.duration_minutes ? `${cmsData.duration_minutes} phút` : undefined,
          actor: typeof cmsData.cast_members === 'string'
            ? cmsData.cast_members.split(',').map((s: string) => s.trim()).filter(Boolean)
            : [],
          director: cmsData.director ? [String(cmsData.director)] : [],
        },
        episodes: buildCmsServers(cmsData),
      };
    }
  }

  // 3. Check VodPhim / Xink direct slug
  const xink = await fetchJsonSafe(`${AURAFLIX_XINK_API}/phim/${encodeURIComponent(cleanSlug)}`, 4000);
  if (xink?.status && xink?.movie) {
    const m = xink.movie;
    const servers: MovieServer[] = Array.isArray(xink.episodes)
      ? xink.episodes
          .map((s: any) => ({
            server_name: `AuraFlix VIP • ${s.server_name || 'Vietsub'}`,
            server_data: Array.isArray(s.server_data)
              ? s.server_data
                  .filter((ep: any) => ep?.link_m3u8 || ep?.link_embed)
                  .map((ep: any) => ({
                    name: String(ep.name || ep.filename || 'Full'),
                    slug: String(ep.slug || 'full'),
                    filename: String(ep.filename || ep.name || 'Full'),
                    link_embed: String(ep.link_embed || ''),
                    link_m3u8: String(ep.link_m3u8 || ''),
                  }))
              : [],
          }))
          .filter((s: MovieServer) => s.server_data.length > 0)
      : [];

    const isSeries = m.type === 'tv' || m.type === 'series';
    return {
      status: true,
      msg: 'ok',
      movie: {
        _id: `auraflix_xink_${cleanSlug}`,
        name: String(m.name || cleanSlug),
        slug: cleanSlug,
        origin_name: String(m.origin_name || m.name || cleanSlug),
        poster_url: String(m.poster_url || m.thumb_url || ''),
        thumb_url: String(m.thumb_url || m.poster_url || ''),
        year: Number(m.year) || new Date().getFullYear(),
        quality: 'FHD',
        lang: 'Vietsub',
        episode_current: String(m.episode_current || (isSeries ? 'Đang cập nhật' : 'Full')),
        type: isSeries ? 'series' : 'single',
        category: [],
        country: [],
        content: String(m.content || ''),
        source: 'auraflix',
        sources: ['auraflix'],
        sourceCount: 1,
      },
      episodes: servers,
    };
  }

  return null;
}

/**
 * Resolve playable episodes from AuraFlix VIP (ViCDN HLS + AuraFlix CMS + VodPhim/Xink)
 * works both by direct AuraFlix slug AND by cross-source title/originName/year matching!
 */
export async function fetchAuraflixEpisodesForWatch(
  slug: string,
  opts?: {
    title?: string;
    originName?: string;
    year?: number;
    mediaType?: 'movie' | 'series';
  }
): Promise<MovieServer[]> {
  const cleanSlug = String(slug || '').trim().toLowerCase();
  const targetKeys = [
    normalizeMatchKey(opts?.title || ''),
    normalizeMatchKey(opts?.originName || ''),
  ].filter((k) => k.length >= 2);
  const hasExplicitTitle = targetKeys.length > 0;

  const isTitleCompatible = (candName?: string, candOrigin?: string, candYear?: number | string): boolean => {
    if (opts?.year && candYear) {
      const y = Number(candYear);
      if (Number.isFinite(y) && y > 1950 && Math.abs(opts.year - y) > 2) return false;
    }
    if (!hasExplicitTitle) return true;
    const itemKeys = [normalizeMatchKey(candName || ''), normalizeMatchKey(candOrigin || '')].filter(
      (k) => k.length >= 2
    );
    if (itemKeys.length === 0) return false;
    return targetKeys.some((t) =>
      itemKeys.some(
        (c) =>
          t === c ||
          (t.length >= 6 &&
            c.length >= 6 &&
            (t.includes(c) || c.includes(t)) &&
            Math.min(t.length, c.length) / Math.max(t.length, c.length) >= 0.78)
      )
    );
  };

  const isServersTypeCompatible = (servers: MovieServer[]): boolean => {
    if (servers.length === 0) return false;
    if (opts?.mediaType === 'movie') {
      const maxEps = Math.max(...servers.map((s) => s.server_data.length));
      if (maxEps > 2) return false;
    }
    return true;
  };

  // 1. Direct ViCDN slug
  if (/^(?:tv|mv|movie)-\d+/i.test(cleanSlug)) {
    const info = await fetchVicdnInfo(cleanSlug);
    if (info) {
      const servers = buildVicdnServers(info);
      if (isServersTypeCompatible(servers)) return servers;
    }
  }

  // 2. Direct AuraFlix CMS slug
  const cmsDirect = await fetchCmsDetail(cleanSlug);
  if (cmsDirect && isTitleCompatible(cmsDirect.title, cmsDirect.original_title, cmsDirect.release_year)) {
    const servers = buildCmsServers(cmsDirect);
    if (isServersTypeCompatible(servers)) return servers;
  }

  // 3. Cross-source fuzzy match against cached ViCDN 760-title catalog
  const catalog = await getAuraflixFullCatalog(3800);
  const catalogTargetKeys =
    targetKeys.length > 0 ? targetKeys : [normalizeMatchKey(cleanSlug.replace(/-/g, ' '))].filter((k) => k.length >= 2);

  if (catalog.length > 0 && catalogTargetKeys.length > 0) {
    const matched = catalog.find((item) => {
      if (opts?.mediaType) {
        const itemIsMovie = item.type === 'single' || item.type === 'movie';
        if (opts.mediaType === 'movie' && !itemIsMovie) return false;
        if (opts.mediaType === 'series' && itemIsMovie) return false;
      }
      if (opts?.year && item.year && Math.abs(opts.year - item.year) > 2) return false;
      const itemKeys = [normalizeMatchKey(item.name), normalizeMatchKey(item.origin_name)].filter(
        (k) => k.length >= 2
      );
      return catalogTargetKeys.some((t) =>
        itemKeys.some(
          (c) =>
            t === c ||
            (t.length >= 6 &&
              c.length >= 6 &&
              (t.includes(c) || c.includes(t)) &&
              Math.min(t.length, c.length) / Math.max(t.length, c.length) >= 0.78)
        )
      );
    });

    if (matched) {
      if (matched._id.startsWith('auraflix_cms_')) {
        const d = await fetchCmsDetail(matched.slug);
        if (d) {
          const s = buildCmsServers(d);
          if (isServersTypeCompatible(s)) return s;
        }
      } else {
        const info = await fetchVicdnInfo(matched.slug);
        if (info) {
          const s = buildVicdnServers(info);
          if (isServersTypeCompatible(s)) return s;
        }
      }
    }
  }

  // 4. Fallback: VodPhim / Xink (`api.xink.pro`) direct slug or search (strictly verified)
  const tryXinkSlug = async (xSlug: string): Promise<MovieServer[]> => {
    const xink = await fetchJsonSafe(`${AURAFLIX_XINK_API}/phim/${encodeURIComponent(xSlug)}`, 3600);
    if (!xink?.status || !Array.isArray(xink.episodes)) return [];
    const xm = xink.movie;
    if (xm) {
      if (!isTitleCompatible(xm.name, xm.origin_name, xm.year)) return [];
      const xIsSeries = xm.type === 'tv' || xm.type === 'series' || xm.type === 'hoathinh';
      if (opts?.mediaType === 'movie' && xIsSeries) return [];
      if (opts?.mediaType === 'series' && xm.type === 'single') return [];
    }
    const servers = xink.episodes
      .map((s: any) => ({
        server_name: `AuraFlix VIP • ${s.server_name || 'Vietsub'}`,
        server_data: Array.isArray(s.server_data)
          ? s.server_data
              .filter((ep: any) => ep?.link_m3u8 || ep?.link_embed)
              .map((ep: any) => ({
                name: /^\d+$/.test(String(ep.name || '')) ? `Tập ${ep.name}` : String(ep.name || 'Full'),
                slug: /^\d+$/.test(String(ep.slug || '')) ? `tap-${ep.slug}` : String(ep.slug || 'full'),
                filename: String(ep.filename || ep.name || 'Full'),
                link_embed: String(ep.link_embed || ''),
                link_m3u8: String(ep.link_m3u8 || ''),
              }))
          : [],
      }))
      .filter((s: MovieServer) => s.server_data.length > 0);
    return isServersTypeCompatible(servers) ? servers : [];
  };

  const directXink = await tryXinkSlug(cleanSlug);
  if (directXink.length > 0) return directXink;

  const q = (opts?.originName || opts?.title || '').trim();
  if (q.length >= 2) {
    const searchRes = await fetchJsonSafe(
      `${AURAFLIX_XINK_API}/tim-kiem?q=${encodeURIComponent(q)}&page=1&limit=8`,
      3400
    );
    const items: any[] = Array.isArray(searchRes?.items) ? searchRes.items : [];
    const hit = items.find((it) => {
      if (opts?.mediaType) {
        const itSeries = it.type === 'tv' || it.type === 'series' || it.type === 'hoathinh';
        if (opts.mediaType === 'movie' && itSeries) return false;
        if (opts.mediaType === 'series' && it.type === 'single') return false;
      }
      return isTitleCompatible(it.name || '', it.origin_name || '', it.year);
    });
    if (hit?.slug) {
      const matchedXink = await tryXinkSlug(String(hit.slug));
      if (matchedXink.length > 0) return matchedXink;
    }
  }

  return [];
}

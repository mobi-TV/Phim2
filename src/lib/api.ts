import { MovieDetailResponse, MovieItem, MovieListResponse, MovieServer } from '@/types/movie';
import {
  fetchFiml4kCatalog,
  fetchFiml4kDetailResponse,
  fetchFiml4kEpisodesForWatch,
  searchFiml4kMovies,
} from '@/lib/fiml4k';
import {
  fetchAuraflixCatalog,
  fetchAuraflixCatalogPage,
  fetchAuraflixDetailResponse,
  fetchAuraflixEpisodesForWatch,
  searchAuraflixMovies,
} from '@/lib/auraflix';
import {
  fetchHieugaphimCatalog,
  searchHieugaphim,
} from '@/lib/hieugaphim';

export type SourceType =
  | 'nguonc'
  | 'kkphim'
  | 'ophim'
  | 'vsmov'
  | 'hieugaphim'
  | 'film4k'
  | 'phimhayvip'
  | 'phimhd'
  | 'auraflix';

export const SOURCES: Record<SourceType, { name: string; api: string; imgCdn: string; label: string; desc: string }> = {
  nguonc: {
    name: 'NguonC',
    label: 'NguonC (Dự phòng)',
    desc: 'Dự phòng • Vietsub / Thuyết minh',
    api: 'https://phim.nguonc.com/api',
    imgCdn: 'https://phim.nguonc.com/public/images/Post/',
  },
  kkphim: {
    name: 'KKPhim',
    label: 'KKPhim (Nguồn Chính · HLS)',
    desc: 'Tốc độ cao • Full HLS & Embed',
    api: 'https://phimapi.com',
    imgCdn: 'https://phimimg.com/',
  },
  ophim: {
    name: 'OPhim',
    label: 'OPhim (Dự phòng 2)',
    desc: 'Kho phim phong phú',
    api: 'https://ophim1.com',
    imgCdn: 'https://img.ophim.live/uploads/movies/',
  },
  vsmov: {
    name: 'VSMOV',
    label: 'VSMOV (Dự phòng 3)',
    desc: 'Phim thuyết minh / lồng tiếng',
    api: 'https://vsmov.com/api',
    imgCdn: 'https://vsmov.com/storage/images/',
  },
  hieugaphim: {
    name: 'HieuGaPhim',
    label: 'HieuGaPhim',
    desc: 'TopPhim • CloudBeta • LoadVid • HLS',
    api: 'https://hieugaphim.fun/api',
    imgCdn: 'https://phimimg.com/',
  },
  film4k: {
    name: 'Film4K',
    label: 'Film4K (4K / TM / Sub)',
    desc: 'fiml4k.fun • 4K / 1080p • Thuyết Minh & Vietsub',
    api: 'https://fiml4k.fun/api',
    imgCdn: 'https://image.tmdb.org/t/p/w500',
  },
  phimhayvip: {
    name: 'PhimHay VIP',
    label: 'PhimHay VIP',
    desc: 'PhimHay CMS • Vietsub / Thuyết minh / Lồng tiếng',
    api: 'https://api.phimhay.lat',
    imgCdn: 'https://img.phimhay.lat',
  },
  phimhd: {
    name: 'PhimHD',
    label: 'PhimHD',
    desc: 'Stremio Addon • HLS',
    api: 'https://phimhd.onrender.com',
    imgCdn: 'https://phimimg.com/',
  },
  auraflix: {
    name: 'AuraFlix VIP',
    label: 'AuraFlix VIP (ViCDN · CMS)',
    desc: 'auraflix.vip • ViCDN HLS • AuraFlix CMS FHD',
    api: 'https://auraflix.vip/api',
    imgCdn: 'https://image.tmdb.org/t/p/w400/',
  },
};

interface SlugSourceRecord {
  sources: SourceType[];
  sourceSlugs: Partial<Record<SourceType, string>>;
  title?: string;
  originName?: string;
  year?: number;
  type?: 'movie' | 'series';
  poster?: string;
  thumb?: string;
  quality?: string;
  lang?: string;
  episodeCurrent?: string;
  tmdbId?: string;
  imdbId?: string;
  expiry: number;
}

interface GlobalApiStore {
  cache: Map<string, { data: any; expiry: number; staleExpiry: number }>;
  inflight: Map<string, Promise<any>>;
  detailCache: Map<string, { data: MovieDetailResponse; expiry: number }>;
  detailInflight: Map<string, Promise<MovieDetailResponse | null>>;
  sourceCache: Map<string, { res: { episodes: MovieServer[]; ok: boolean }; expiry: number }>;
  sourceInflight: Map<string, Promise<{ episodes: MovieServer[]; ok: boolean }>>;
  slugSourceMap: Map<string, SlugSourceRecord>;
}

const gStore: GlobalApiStore =
  (globalThis as any).__nuiphimApiStore ||
  ((globalThis as any).__nuiphimApiStore = {
    cache: new Map(),
    inflight: new Map(),
    detailCache: new Map(),
    detailInflight: new Map(),
    sourceCache: new Map(),
    sourceInflight: new Map(),
    slugSourceMap: new Map(),
  });

if (!gStore.slugSourceMap) {
  gStore.slugSourceMap = new Map();
}

const _cache = gStore.cache;
const _inflight = gStore.inflight;
const _slugSourceMap = gStore.slugSourceMap;
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes fresh
const STALE_TTL = 30 * 60 * 1000; // 30 minutes stale-while-revalidate

/**
 * Strip heavy fields (long synopsis, full cast/crew) before serializing cards to Client Components
 */
export function slimMovieCard(movie: MovieItem, keepShortContent = false): MovieItem {
  const shortContent =
    keepShortContent && movie.content
      ? movie.content.replace(/<[^>]*>?/gm, '').trim().slice(0, 220)
      : '';
  const sources = Array.isArray(movie.sources) && movie.sources.length > 0 ? movie.sources : undefined;
  const sourceCount =
    typeof movie.sourceCount === 'number' && movie.sourceCount > 0
      ? movie.sourceCount
      : sources
      ? sources.length
      : undefined;
  const rating =
    typeof movie.rating === 'number' && movie.rating > 0 ? Math.round(movie.rating * 10) / 10 : undefined;
  const voteCount =
    typeof movie.voteCount === 'number' && movie.voteCount > 0 ? movie.voteCount : undefined;
  const rawPoster = (movie.poster_url || '').trim();
  const rawThumb = (movie.thumb_url || '').trim();
  const posterIsReal = Boolean(rawPoster && !rawPoster.includes('placehold.co'));
  const thumbIsReal = Boolean(rawThumb && !rawThumb.includes('placehold.co'));
  const resolvedPoster = posterIsReal ? rawPoster : thumbIsReal ? rawThumb : rawPoster;
  const resolvedThumb = thumbIsReal ? rawThumb : posterIsReal ? rawPoster : rawThumb;
  return {
    _id: movie._id || movie.slug,
    name: movie.name || '',
    slug: movie.slug || '',
    origin_name: movie.origin_name || '',
    poster_url: resolvedPoster,
    thumb_url: resolvedThumb,
    year: movie.year,
    quality: movie.quality || '',
    lang: movie.lang || '',
    time: movie.time || '',
    episode_current: movie.episode_current || '',
    episode_total: movie.episode_total || '',
    type: movie.type,
    ...(movie.chieurap ? { chieurap: true } : {}),
    ...(rating ? { rating } : {}),
    ...(voteCount ? { voteCount } : {}),
    ...(movie.heroRank ? { heroRank: movie.heroRank } : {}),
    ...(movie.chartTag ? { chartTag: movie.chartTag } : {}),
    ...(movie.tmdbId ? { tmdbId: movie.tmdbId } : {}),
    ...(movie.imdbId ? { imdbId: movie.imdbId } : {}),
    ...(sources ? { sources } : {}),
    ...(sourceCount ? { sourceCount } : {}),
    ...(keepShortContent && Array.isArray(movie.category) && movie.category.length > 0
      ? { category: movie.category.slice(0, 5) }
      : {}),
    ...(keepShortContent && Array.isArray(movie.country) && movie.country.length > 0
      ? { country: movie.country.slice(0, 2) }
      : {}),
    ...(shortContent ? { content: shortContent } : {}),
  };
}

const PROXY_POSTER_HOSTS = new Set([
  'vsmov.com',
  'www.vsmov.com',
  'img.nguonc.com',
  'phim.nguonc.com',
  'img.phimhay.lat',
]);

function maybeProxyImageUrl(url: string): string {
  if (!url || url.startsWith('/api/img')) return url;
  try {
    const parsed = new URL(url);
    if (PROXY_POSTER_HOSTS.has(parsed.hostname.toLowerCase())) {
      return `/api/img?u=${encodeURIComponent(url)}`;
    }
  } catch {}
  return url;
}

export function getImageUrl(path: unknown, source: SourceType = 'nguonc'): string {
  if (!path || typeof path !== 'string') return 'https://placehold.co/300x450/141414/e50914?text=NUI+PHIM';
  const safePath = path.trim();
  if (!safePath) return 'https://placehold.co/300x450/141414/e50914?text=NUI+PHIM';
  if (safePath.startsWith('/api/img')) {
    return safePath;
  }
  if (safePath.startsWith('http://') || safePath.startsWith('https://')) {
    return maybeProxyImageUrl(safePath);
  }
  const clean = safePath.replace(/^\//, '');
  if (clean.startsWith('public/images/') || clean.startsWith('images/Post/') || clean.startsWith('images/Film/')) {
    return maybeProxyImageUrl(`https://phim.nguonc.com/public/${clean.replace(/^public\//, '')}`);
  }
  if (source === 'vsmov') {
    return maybeProxyImageUrl(`https://vsmov.com/storage/images/${clean}`);
  }
  // All relative paths from KKPhim/OPhim use phimimg.com
  return `https://phimimg.com/${clean}`;
}

// =============================================================================
// 18+ & ADULT CONTENT RESTRICTION ENGINE
// =============================================================================
export const ADULT_GENRE_SLUGS = new Set([
  'phim-18',
  'phim-18-cong',
  '18-cong',
  '18-plus',
  'phim-cap-3',
  'cap-3',
  'hentai',
  'ecchi',
  'erotic',
  'erotica',
  'adult',
  'khieu-dam',
  'khiêudâm',
  'tinh-duc',
  'tìnhdục',
  'sex',
  'jav',
  'phim-sex',
  'nguoi-lon',
]);

const ADULT_KEYWORDS = [
  '18+',
  '18 cộng',
  '18-cong',
  '18-plus',
  'phim 18',
  'phim 18+',
  'phim-18',
  'phim sex',
  'phim-sex',
  'phim cấp 3',
  'phim cap 3',
  'cấp 3',
  'cap 3',
  'hentai',
  'ecchi',
  'erotic',
  'erotica',
  'adult',
  'khêu dâm',
  'khiêu dâm',
  'khieu dam',
  'tình dục',
  'tinh duc',
  'khỏa thân',
  'khoa than',
  'porn',
  'jav',
  'softcore',
  'hardcore',
  'gợi dục',
  'nude',
  'uncensored',
];

export function isAdultMovie(movie: any): boolean {
  if (!movie) return false;

  // 1. Check categories
  if (Array.isArray(movie.category)) {
    for (const cat of movie.category) {
      const catSlug = (cat.slug || '').toLowerCase().trim();
      const catName = (cat.name || '').toLowerCase().trim();
      if (ADULT_GENRE_SLUGS.has(catSlug)) return true;
      if (ADULT_KEYWORDS.some((kw) => catName.includes(kw) || catSlug.includes(kw))) return true;
    }
  }

  // 2. Check Name / Origin Name / Slug
  const name = (movie.name || '').toLowerCase();
  const origin = (movie.origin_name || '').toLowerCase();
  const slug = (movie.slug || '').toLowerCase();

  const titlePatterns = [
    /\b18\+\b/i,
    /\[18\+\]/i,
    /\(18\+\)/i,
    /\bphim\s*18\+?\b/i,
    /\bphim\s*cấp\s*3\b/i,
    /\bphim\s*cap\s*3\b/i,
    /\bhentai\b/i,
    /\bphim\s*sex\b/i,
    /\bkhiêu\s*dâm\b/i,
    /\bkhêu\s*dâm\b/i,
    /\btình\s*dục\b/i,
    /\bjav\b/i,
    /\buncensored\b/i,
    /\berotic\b/i,
    /\berotica\b/i,
    /\bporn\b/i,
    /\bsoftcore\b/i,
    /\bhardcore\b/i,
  ];

  for (const pattern of titlePatterns) {
    if (pattern.test(name) || pattern.test(origin) || pattern.test(slug)) {
      return true;
    }
  }

  if (
    slug.includes('phim-18') ||
    slug.includes('18-plus') ||
    slug.includes('18-cong') ||
    slug.includes('phim-cap-3') ||
    slug.includes('hentai') ||
    slug.includes('erotic')
  ) {
    return true;
  }

  return false;
}

export function filterSafeMovies<T extends MovieItem>(movies: T[]): T[] {
  if (!Array.isArray(movies)) return [];
  const seenSlugs = new Set<string>();
  return movies.filter((m) => {
    if (!m || isAdultMovie(m)) return false;
    const slug = (m.slug || '').trim();
    if (slug) {
      if (seenSlugs.has(slug)) return false;
      seenSlugs.add(slug);
    }
    return true;
  });
}

// =============================================================================
// ANIME / HOẠT HÌNH DETECTION & TITLE NORMALIZATION ENGINE
// =============================================================================
export function normalizeMovieTitleKey(title?: string): string {
  if (!title) return '';
  return title
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\((?:19|20)\d{2}\)/g, '')
    .replace(/\b(?:phan|mua|season|part|tap|episode|ss|s)\s*\d+\b/g, '')
    .replace(/\b(?:vietsub|thuyet minh|long tieng|full|hd|fhd|4k)\b/g, '')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

const ANIME_CATEGORY_SLUGS = new Set([
  'hoat-hinh',
  'anime',
  'cartoon',
  'animation',
  'donghua',
  'hoat-hinh-3d',
]);

const ANIME_EXPLICIT_PATTERNS: RegExp[] = [
  /\banime\b/i,
  /\bdonghua\b/i,
  /hoạt\s*hình/i,
  /hoat[\s-]*hinh/i,
  /\bcartoon\b/i,
  /\banimation\b/i,
  /\bova\b/i,
  /\bona\b/i,
  /\bchibi\b/i,
  /\bisekai\b/i,
  /\btensei\b/i,
  /\bmaou\b/i,
  /\byuusha\b/i,
  /\bshoujo\b/i,
  /\bshounen\b/i,
  /\bseinen\b/i,
  /\bgakuen\b/i,
  /\bsenpai\b/i,
  /\bsensei\b/i,
  /\bmonogatari\b/i,
  /\bmagica\b/i,
  /\bmahou\b/i,
  /\bslime\b/i,
  /\bgoblin\b/i,
  /\bdungeon\b/i,
  /\botome\b/i,
  /\bvillainess\b/i,
  /\breincarnated\b/i,
  /\bsummoned\b/i,
  /\bleveling\b/i,
  /\bskill\b.*\bcheat\b/i,
  /tu\s*tiên/i,
  /tu-tien/i,
  /luyện\s*khí/i,
  /luyen-khi/i,
  /đấu\s*phá/i,
  /dau-pha/i,
  /đấu\s*la/i,
  /dau-la/i,
  /phàm\s*nhân\s*tu\s*tiên/i,
  /pham-nhan-tu-tien/i,
  /thế\s*giới\s*hoàn\s*mỹ/i,
  /the-gioi-hoan-my/i,
  /tiên\s*nghịch/i,
  /tien-nghich/i,
  /thôn\s*phệ\s*tinh\s*không/i,
  /thon-phe-tinh-khong/i,
  /võ\s*thần\s*chúa\s*tể/i,
  /vo-than-chua-te/i,
  /vạn\s*giới/i,
  /van-gioi/i,
  /nghịch\s*thiên/i,
  /nghich-thien/i,
  /già\s*thiên/i,
  /gia-thien/i,
  /trường\s*sinh\s*giới/i,
  /truong-sinh-gioi/i,
  /vô\s*thượng\s*thần\s*đế/i,
  /vo-thuong-than-de/i,
  /đại\s*chúa\s*tể/i,
  /dai-chua-te/i,
  /bách\s*luyện/i,
  /bach-luyen/i,
  /linh\s*kiếm\s*tôn/i,
  /linh-kiem-ton/i,
  /thần\s*ấn\s*vương\s*tọa/i,
  /than-an-vuong-toa/i,
  /họa\s*giang\s*hồ/i,
  /hoa-giang-ho/i,
  /tần\s*thời\s*minh\s*nguyệt/i,
  /tan-thoi-minh-nguyet/i,
  /kiếm\s*lai/i,
  /kiem-lai/i,
  /mục\s*thần\s*ký/i,
  /muc-than-ky/i,
  /trảm\s*thần/i,
  /tram-than/i,
  /cửu\s*thiên/i,
  /cuu-thien/i,
  /tái\s*sinh\s*thành/i,
  /tai-sinh-thanh/i,
  /chuyển\s*sinh/i,
  /chuyen-sinh/i,
  /dị\s*giới/i,
  /di-gioi/i,
  /ma\s*vương/i,
  /ma-vuong/i,
  /mạo\s*hiểm\s*giả/i,
  /mao-hiem-gia/i,
  /dũng\s*sĩ/i,
  /dung-si/i,
  /pháp\s*sư/i,
  /phap-su/i,
  /doraemon/i,
  /pok[eé]mon/i,
  /conan/i,
  /one\s*piece/i,
  /naruto/i,
  /boruto/i,
  /bleach/i,
  /dragon\s*ball/i,
  /gundam/i,
  /digimon/i,
  /crayon\s*shin/i,
  /cậu\s*bé\s*bút\s*chì/i,
  /thám\s*tử\s*lừng\s*danh/i,
  /vua\s*hải\s*tặc/i,
  /thanh\s*gươm\s*diệt\s*quỷ/i,
  /kimetsu/i,
  /jujutsu/i,
  /shingeki/i,
  /attack\s*on\s*titan/i,
  /my\s*hero\s*academia/i,
  /spy\s*x\s*family/i,
  /chainsaw\s*man/i,
  /solo\s*leveling/i,
  /frieren/i,
  /blue\s*lock/i,
  /oshi\s*no\s*ko/i,
  /sword\s*art\s*online/i,
  /gensou\s*suikoden/i,
  /choujun/i,
  /kyoufu\s*collector/i,
  /spongebob/i,
  /tom\s*(?:&|and|và)\s*jerry/i,
  /peppa\s*pig/i,
  /paw\s*patrol/i,
  /kung\s*fu\s*panda/i,
  /frozen/i,
  /zootopia/i,
  /minions/i,
  /despicable\s*me/i,
  /shrek/i,
  /toy\s*story/i,
  /inside\s*out/i,
  /spider-verse/i,
  /ghibli/i,
];

const JP_ROMAJI_ANIME_PATTERN =
  /\b(no|wa|wo|ga|ni|kara|made|datta|desu|kun|chan|sama|san|sekai|kami|ryuu|kishi|yume|sora|hoshi|kokoro|hime|kuro|shiro|akai|aoi|boku|ore|watashi|kimi|anata|suki|natsu|fuyu|haru|aki|machi|mori|umi|tsuki|kaze|hana|ken|densetsu|senki|bouken|kyoushitsu|tantei|kaizoku|shokugeki|bocchi|sousou|kusuriya|dandadan|sakamoto)\b/i;

const CN_DONGHUA_PINYIN_PATTERN =
  /\b(dou|po|cang|qiong|xian|ni|wan|jie|shen|wang|zun|di|tian|jian|dao|mo|hun|ling|wu|tun|shi|xing|kong|fan|ren|xiu|zhe|zhu|zai|bai|lian|cheng|yao|long|feng|xue|ying|ling|ji|zhuan)\b/i;

const VN_ANIME_SHORT_EP_PATTERN =
  /(phép\s*thuật|học\s*viện|hiệp\s*sĩ|kiếm\s*sĩ|thần\s*thú|triệu\s*hồi|hệ\s*thống|cường\s*hóa|vô\s*địch|bá\s*đạo|tiền\s*bối|hậu\s*bối|ma\s*pháp|yêu\s*quái|thợ\s*săn|cấp\s*s|ma\s*thuật|cô\s*gái\s*phép|thế\s*giới\s*khác|xuyên\s*không|tông\s*môn|đại\s*lục|thần\s*đế|kiếm\s*tôn|thánh\s*nữ|linh\s*thú)/i;

function parseEpisodeMinutes(timeStr?: string): number | null {
  if (!timeStr) return null;
  const match = timeStr.match(/(\d+)\s*(?:phút|phut|min|m\b)/i);
  if (!match) return null;
  const mins = parseInt(match[1], 10);
  return Number.isFinite(mins) ? mins : null;
}

export function isAnimeMovie(
  movie: MovieItem | null | undefined,
  knownAnimeSlugs?: Set<string>,
  knownAnimeTitles?: Set<string>
): boolean {
  if (!movie) return false;

  const slug = (movie.slug || '').toLowerCase().trim();
  const name = (movie.name || '').trim();
  const origin = (movie.origin_name || '').trim();
  const type = (movie.type || '').toLowerCase().trim();

  // 1. Exact known slug or normalized title match from anime catalogs
  if (slug && knownAnimeSlugs?.has(slug)) return true;
  if (knownAnimeTitles && knownAnimeTitles.size > 0) {
    const nameKey = normalizeMovieTitleKey(name);
    const originKey = normalizeMovieTitleKey(origin);
    if ((nameKey && knownAnimeTitles.has(nameKey)) || (originKey && knownAnimeTitles.has(originKey))) {
      return true;
    }
  }

  // 2. Explicit type tag (KKPhim / OPhim / NguonC detail)
  if (
    type === 'hoathinh' ||
    type === 'hoat-hinh' ||
    type === 'anime' ||
    type === 'animation' ||
    type === 'cartoon'
  ) {
    return true;
  }

  // 3. Explicit category tags
  if (Array.isArray(movie.category)) {
    for (const cat of movie.category) {
      const cSlug = (cat.slug || '').toLowerCase().trim();
      const cName = (cat.name || '').toLowerCase().trim();
      if (
        ANIME_CATEGORY_SLUGS.has(cSlug) ||
        cName.includes('hoạt hình') ||
        cName.includes('anime') ||
        cName.includes('donghua') ||
        cName.includes('cartoon')
      ) {
        return true;
      }
    }
  }

  // 4. Explicit title / origin / slug / synopsis animation keywords
  const haystack = `${name} ${origin} ${slug}`;
  for (const rx of ANIME_EXPLICIT_PATTERNS) {
    if (rx.test(haystack)) return true;
  }

  const content = (movie.content || '').slice(0, 320);
  if (/\b(?:anime|hoạt hình|donghua|manga|light novel)\b/i.test(content)) {
    return true;
  }

  // 5. Short-episode heuristic for sources lacking `type`/`category` (e.g. NguonC list items)
  const mins = parseEpisodeMinutes(movie.time);
  const isEpisodic =
    (movie.time || '').toLowerCase().includes('/tập') ||
    (movie.episode_current || '').toLowerCase().includes('tập');

  if (mins !== null && mins >= 4 && mins <= 26 && isEpisodic) {
    // Japanese anime standard (22-25 min) or donghua (8-22 min)
    if (JP_ROMAJI_ANIME_PATTERN.test(origin)) return true;
    if (VN_ANIME_SHORT_EP_PATTERN.test(name)) return true;
    if (mins <= 22 && CN_DONGHUA_PINYIN_PATTERN.test(origin)) return true;
    if (/[!?~]/.test(origin) && origin.length > 14) return true;
  }

  return false;
}

/**
 * Fetch comprehensive known anime catalog (NguonC + KKPhim) in parallel
 * so live-action rows can strictly filter out every anime/donghua title.
 */
export async function getKnownAnimeCatalog(): Promise<{
  animeSlugs: Set<string>;
  animeTitleKeys: Set<string>;
  animeMovies: MovieItem[];
}> {
  const [kk1, kk2, nc1, nc2, vs1, f4kAnimeRes, afAnimeItems] = await Promise.all([
    fetchRaw<any>('https://phimapi.com/v1/api/danh-sach/hoat-hinh?page=1&limit=48', 180, 3200),
    fetchRaw<any>('https://phimapi.com/v1/api/danh-sach/hoat-hinh?page=2&limit=48', 180, 3200),
    fetchRaw<any>('https://phim.nguonc.com/api/films/danh-sach/hoat-hinh?page=1', 180, 3400),
    fetchRaw<any>('https://phim.nguonc.com/api/films/danh-sach/hoat-hinh?page=2', 180, 3400),
    fetchRaw<any>('https://vsmov.com/api/danh-sach/hoat-hinh?page=1', 180, 3200),
    fetchFiml4kCatalog({ genre: 'hoat-hinh', page: 1, limit: 24, timeoutMs: 4200 }),
    fetchAuraflixCatalog({ type: 'hoat-hinh', page: 1, limit: 24 }),
  ]);

  const batches: { source: SourceType; items: MovieItem[] }[] = [];
  if (f4kAnimeRes.items.length > 0) {
    const f4kAnime = filterSafeMovies(f4kAnimeRes.items).map((m) => ({ ...m, type: 'hoathinh' }));
    if (f4kAnime.length > 0) {
      batches.push({ source: 'film4k', items: f4kAnime });
    }
  }
  const ncAnimeRaw = [
    ...(Array.isArray(nc1?.items) ? nc1.items : []),
    ...(Array.isArray(nc2?.items) ? nc2.items : []),
  ];
  if (ncAnimeRaw.length > 0) {
    batches.push({
      source: 'nguonc',
      items: filterSafeMovies(ncAnimeRaw.map((item: any) => ({ ...normalizeNguonCItem(item), type: 'hoathinh' }))),
    });
  }
  const kkItems: MovieItem[] = filterSafeMovies(
    [...(kk1?.data?.items || []), ...(kk2?.data?.items || [])].map((item: any) => ({
      ...normalizeKKItem(item),
      type: 'hoathinh',
    }))
  );
  if (kkItems.length > 0) batches.push({ source: 'kkphim', items: kkItems });

  if (Array.isArray(vs1?.items) && vs1.items.length > 0) {
    batches.push({
      source: 'vsmov',
      items: filterSafeMovies(vs1.items.map((item: any) => ({ ...normalizeVsmovItem(item), type: 'hoathinh' }))),
    });
  }
  if (afAnimeItems.length > 0) {
    const afAnime = filterSafeMovies(afAnimeItems).map((m) => ({ ...m, type: 'hoathinh' }));
    if (afAnime.length > 0) {
      batches.push({ source: 'auraflix', items: afAnime });
    }
  }

  const mergedAnime = mergeMultiSourceCatalogs(batches);

  const animeSlugs = new Set<string>();
  const animeTitleKeys = new Set<string>();
  const animeMovies: MovieItem[] = [];
  const addedSlugs = new Set<string>();

  for (const m of mergedAnime) {
    const slug = (m.slug || '').toLowerCase().trim();
    const nk = normalizeMovieTitleKey(m.name);
    const ok = normalizeMovieTitleKey(m.origin_name);
    if (slug) animeSlugs.add(slug);
    if (nk) animeTitleKeys.add(nk);
    if (ok) animeTitleKeys.add(ok);
    if (slug && !addedSlugs.has(slug)) {
      addedSlugs.add(slug);
      animeMovies.push(m);
    }
  }

  return { animeSlugs, animeTitleKeys, animeMovies };
}

/**
 * Fetch guaranteed live-action (non-hoathinh) movies directly from KKPhim
 * which exposes explicit `type` & `category` fields on every list item.
 */
export async function getKKLiveActionList(
  kind: 'danh-sach' | 'the-loai' | 'quoc-gia',
  slug: string,
  page: number = 1,
  limit: number = 36
): Promise<MovieItem[]> {
  try {
    const data = await fetchRaw<any>(
      `https://phimapi.com/v1/api/${kind}/${slug}?page=${page}&limit=${limit}`
    );
    const items = data?.data?.items;
    if (!Array.isArray(items) || items.length === 0) return [];
    const normalized = filterSafeMovies(items.map(normalizeKKItem));
    return normalized.filter((m) => !isAnimeMovie(m));
  } catch {
    return [];
  }
}

/**
 * Normalize NguonC list item to MovieItem
 */
function normalizeNguonCItem(item: any): MovieItem {
  const poster = item.thumb_url || item.poster_url || '';
  const thumb = item.poster_url || item.thumb_url || '';

  return {
    _id: item.id || item.slug,
    name: item.name || '',
    slug: item.slug || '',
    origin_name: item.original_name || item.name || '',
    poster_url: getImageUrl(poster, 'nguonc'),
    thumb_url: getImageUrl(thumb, 'nguonc'),
    content: item.description || '',
    quality: item.quality || 'FHD',
    lang: item.language || 'Vietsub',
    year: parseInt(item.year, 10) || 2026,
    time: item.time || '',
    episode_current: item.current_episode || '',
    episode_total: item.total_episodes || '',
  };
}

function extractTmdbImdbIds(item: any): { tmdbId?: string; imdbId?: string } {
  const rawTmdb = item?.tmdbId ?? item?.tmdb_id ?? item?.tmdb?.id;
  const tmdbStr = rawTmdb !== undefined && rawTmdb !== null ? String(rawTmdb).trim() : '';
  const tmdbId = /^\d{1,10}$/.test(tmdbStr) ? tmdbStr : undefined;

  const rawImdb = item?.imdbId ?? item?.imdb_id ?? item?.imdb?.id;
  const imdbStr = rawImdb !== undefined && rawImdb !== null ? String(rawImdb).trim().toLowerCase() : '';
  const imdbId = /^tt\d{4,12}$/.test(imdbStr) ? imdbStr : undefined;

  return { tmdbId, imdbId };
}

/**
 * Normalize KKPhim list item to MovieItem
 */
function normalizeKKItem(item: any): MovieItem {
  const posterPath = item.poster_url || item.thumb_url || '';
  const thumbPath = item.thumb_url || item.poster_url || '';

  const poster = getImageUrl(posterPath, 'kkphim');
  const thumb = getImageUrl(thumbPath, 'kkphim');

  const kkRating = Number(item?.tmdb?.vote_average || item?.imdb?.vote_average || 0);
  const kkVotes = Number(item?.tmdb?.vote_count || item?.imdb?.vote_count || 0);
  const { tmdbId, imdbId } = extractTmdbImdbIds(item);
  return {
    _id: item._id || item.slug,
    name: item.name || '',
    slug: item.slug || '',
    origin_name: item.origin_name || item.name || '',
    poster_url: poster,
    thumb_url: thumb,
    content: item.content || item.description || '',
    quality: item.quality || 'FHD',
    lang: item.lang || 'Vietsub',
    year: item.year || 2026,
    time: item.time || '',
    episode_current: item.episode_current || '',
    episode_total: item.episode_total || '',
    type: item.type || 'series',
    chieurap: Boolean(item.chieurap),
    sub_docquyen: Boolean(item.sub_docquyen),
    view: Number(item.view) || 0,
    ...(kkRating > 0 && kkRating <= 10 ? { rating: Math.round(kkRating * 10) / 10 } : {}),
    ...(kkVotes > 0 ? { voteCount: kkVotes } : {}),
    ...(tmdbId ? { tmdbId } : {}),
    ...(imdbId ? { imdbId } : {}),
    category: Array.isArray(item.category) ? item.category : [],
    country: Array.isArray(item.country) ? item.country : [],
  };
}

/**
 * Normalize OPhim list item to MovieItem
 */
function normalizeOPhimItem(item: any): MovieItem {
  const posterPath = item.poster_url || item.thumb_url || '';
  const thumbPath = item.thumb_url || item.poster_url || '';

  const poster = getImageUrl(posterPath, 'ophim');
  const thumb = getImageUrl(thumbPath, 'ophim');
  const opRating = Number(item?.tmdb?.vote_average || item?.imdb?.vote_average || 0);
  const opVotes = Number(item?.tmdb?.vote_count || item?.imdb?.vote_count || 0);
  const { tmdbId, imdbId } = extractTmdbImdbIds(item);

  return {
    _id: item._id || item.slug,
    name: item.name || '',
    slug: item.slug || '',
    origin_name: item.origin_name || item.name || '',
    poster_url: poster,
    thumb_url: thumb,
    content: item.content || item.description || '',
    quality: item.quality || 'FHD',
    lang: item.lang || 'Vietsub',
    year: item.year || 2026,
    time: item.time || '',
    episode_current: item.episode_current || '',
    episode_total: item.episode_total || '',
    type: item.type || 'series',
    chieurap: Boolean(item.chieurap),
    sub_docquyen: Boolean(item.sub_docquyen),
    view: Number(item.view) || 0,
    ...(opRating > 0 && opRating <= 10 ? { rating: Math.round(opRating * 10) / 10 } : {}),
    ...(opVotes > 0 ? { voteCount: opVotes } : {}),
    ...(tmdbId ? { tmdbId } : {}),
    ...(imdbId ? { imdbId } : {}),
    category: Array.isArray(item.category) ? item.category : [],
    country: Array.isArray(item.country) ? item.country : [],
  };
}

/**
 * Normalize VSMOV list item to MovieItem
 */
function normalizeVsmovItem(item: any): MovieItem {
  const rawPoster = item.poster_url || item.thumb_url || '';
  const rawThumb = item.thumb_url || item.poster_url || '';
  const resolveVsImg = (p: unknown) => {
    const s = typeof p === 'string' ? p.trim() : '';
    if (!s) return 'https://placehold.co/300x450/141414/e50914?text=NUI+PHIM';
    if (s.startsWith('http://') || s.startsWith('https://')) return maybeProxyImageUrl(s);
    return maybeProxyImageUrl(`https://vsmov.com/storage/images/${s.replace(/^\/+/, '')}`);
  };
  const tmdbType = String(item?.tmdb?.type || '').toLowerCase();
  const vsRating = Number(item?.tmdb?.vote_average || item?.imdb?.vote_average || 0);
  const vsVotes = Number(item?.tmdb?.vote_count || item?.imdb?.vote_count || 0);
  const { tmdbId, imdbId } = extractTmdbImdbIds(item);
  return {
    _id: String(item._id || item.slug || ''),
    name: String(item.name || ''),
    slug: String(item.slug || ''),
    origin_name: String(item.origin_name || item.name || ''),
    poster_url: resolveVsImg(rawPoster),
    thumb_url: resolveVsImg(rawThumb),
    content: String(item.content || ''),
    quality: String(item.quality || 'FHD'),
    lang: String(item.lang || 'Vietsub'),
    year: parseInt(String(item.year || ''), 10) || 2026,
    time: String(item.time || ''),
    episode_current: String(item.episode_current || ''),
    episode_total: String(item.episode_total || ''),
    type: tmdbType === 'movie' ? 'single' : String(item.type || 'series'),
    chieurap: Boolean(item.chieurap),
    ...(vsRating > 0 && vsRating <= 10 ? { rating: Math.round(vsRating * 10) / 10 } : {}),
    ...(vsVotes > 0 ? { voteCount: vsVotes } : {}),
    ...(tmdbId ? { tmdbId } : {}),
    ...(imdbId ? { imdbId } : {}),
    category: Array.isArray(item.category) ? item.category : [],
    country: Array.isArray(item.country) ? item.country : [],
  };
}

/**
 * Normalize PhimHay VIP (api.phimhay.lat /api/movie/filterV2) item to MovieItem
 */
function normalizePhimHayItem(item: any): MovieItem {
  const resolvePhImg = (imgObj: any, size: 'w500' | 'w1280' = 'w500'): string => {
    const rawCandidate =
      typeof imgObj === 'string' ? imgObj : imgObj?.url || imgObj?.path || '';
    const raw = typeof rawCandidate === 'string' ? rawCandidate.trim() : '';
    if (!raw) return '';
    if (raw.startsWith('http://') || raw.startsWith('https://')) return maybeProxyImageUrl(raw);
    if (raw.startsWith('/')) return `https://image.tmdb.org/t/p/${size}${raw}`;
    return maybeProxyImageUrl(`https://img.phimhay.lat/${raw.replace(/^\/+/, '')}`);
  };

  const poster =
    resolvePhImg(item?.images?.posters?.[0], 'w500') ||
    resolvePhImg(item?.images?.horizontal_posters?.[0], 'w500') ||
    'https://placehold.co/300x450/141414/e50914?text=NUI+PHIM';
  const thumb =
    resolvePhImg(item?.images?.backdrops?.[0], 'w1280') ||
    resolvePhImg(item?.images?.horizontal_posters?.[0], 'w1280') ||
    poster;

  const isSingle = Number(item?.type) === 1;
  const isAnime = Boolean(item?.is_hoathinh);
  const langParts: string[] = [];
  if (item?.is_lt) langParts.push('Lồng Tiếng');
  if (item?.is_tm) langParts.push('Thuyết Minh');
  if (langParts.length === 0) langParts.push('Vietsub');

  const phRating = Number(item?.imdb_rating || item?.rating || item?.tmdb_rating || 0);
  const { tmdbId, imdbId } = extractTmdbImdbIds(item);
  return {
    _id: String(item.public_id || item._id || item.slug || ''),
    name: String(item.title || item.name || '').trim(),
    slug: String(item.slug || '').trim(),
    origin_name: String(item.english_title || item.original_title || item.title || '').trim(),
    poster_url: poster,
    thumb_url: thumb,
    content: String(item.description || item.overview || ''),
    quality: String(item.quality || 'FHD').toUpperCase(),
    lang: langParts.join(' + '),
    year: parseInt(String(item.year || ''), 10) || 2026,
    time: item.runtime ? `${item.runtime} phút` : '',
    episode_current:
      String(item.episode_current || '').trim() ||
      (isSingle ? 'Full' : item.total_episodes ? `${item.total_episodes} tập` : ''),
    episode_total: item.total_episodes ? String(item.total_episodes) : '',
    type: isAnime ? 'hoathinh' : isSingle ? 'single' : 'series',
    chieurap: Boolean(item.chieurap || item.is_theater),
    ...(phRating > 0 && phRating <= 10 ? { rating: Math.round(phRating * 10) / 10 } : {}),
    ...(tmdbId ? { tmdbId } : {}),
    ...(imdbId ? { imdbId } : {}),
    category: Array.isArray(item.genres)
      ? item.genres.map((g: any) => ({
          id: String(g._id || g.id || g.slug || ''),
          name: String(g.name || ''),
          slug: String(g.slug || ''),
        }))
      : [],
    country: Array.isArray(item.countries)
      ? item.countries.map((c: any) => ({
          id: String(c._id || c.id || c.slug || ''),
          name: String(c.name || ''),
          slug: String(c.slug || ''),
        }))
      : [],
  };
}

/**
 * Normalize Film4K (/api/home) item to MovieItem
 */
function normalizeFilm4kListItem(item: any): MovieItem {
  const pickStr = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const slug = pickStr(item.slug).toLowerCase();
  const viTitle = pickStr(item.title?.vi) || pickStr(item.title);
  const enTitle = pickStr(item.title?.en);
  const poster =
    pickStr(item.poster?.vi) ||
    pickStr(item.poster?.en) ||
    pickStr(item.poster) ||
    pickStr(item.backdrop?.vi) ||
    pickStr(item.backdrop?.en) ||
    pickStr(item.backdrop);
  const thumb =
    pickStr(item.backdrop?.vi) ||
    pickStr(item.backdrop?.en) ||
    pickStr(item.backdrop) ||
    poster;
  const isSeries = item.mediaType === 'tv' || Number(item.epTotal || 0) > 1 || Number(item.epCount || 0) > 1;
  const rawRes = String(item.maxRes || '').toUpperCase();
  const quality = rawRes.includes('4K') || Number(item.maxHeight || 0) >= 2000 ? '4K' : rawRes || 'FHD';

  let lang = 'Vietsub';
  if (item.viDub && item.viSubs) lang = 'Thuyết Minh + Vietsub';
  else if (item.viDub) lang = 'Thuyết Minh';

  const epCount = Number(item.epCount || 0);
  const epTotal = Number(item.epTotal || 0);
  const episodeCurrent = isSeries
    ? epCount > 0 && epTotal > 0 && epCount >= epTotal
      ? `Hoàn Tất (${epCount}/${epTotal})`
      : epCount > 0
      ? `Tập ${epCount}`
      : 'Đang cập nhật'
    : 'Full';

  return {
    _id: String(item._id || slug),
    name: viTitle || enTitle || slug,
    slug,
    origin_name: enTitle || viTitle || slug,
    poster_url: poster || 'https://placehold.co/300x450/141414/e50914?text=NUI+PHIM',
    thumb_url: thumb || poster || 'https://placehold.co/300x450/141414/e50914?text=NUI+PHIM',
    content: String(item.overview?.vi || item.overview?.en || ''),
    quality,
    lang,
    year: parseInt(String(item.year || ''), 10) || 2026,
    time: '',
    episode_current: episodeCurrent,
    episode_total: epTotal > 0 ? String(epTotal) : '',
    type: isSeries ? 'series' : 'single',
    category: Array.isArray(item.genres?.vi)
      ? item.genres.vi.map((name: string) => ({
          id: name,
          name: name.replace(/^Phim\s+/i, ''),
          slug: normalizeMovieTitleKey(name),
        }))
      : [],
    country: item.countrySlug
      ? [{ id: item.countrySlug, name: String(item.country?.vi || item.country?.en || ''), slug: item.countrySlug }]
      : [],
  };
}

/**
 * Normalize PhimHD Stremio catalog meta item (only keeps items with real poster/background artwork)
 */
function normalizePhimHdCatalogItem(meta: any): MovieItem | null {
  if (!meta || typeof meta !== 'object') return null;
  const posterRaw = String(meta.poster || '').trim();
  const bgRaw = String(meta.background || '').trim();
  const hasRealPoster = /^https?:\/\//i.test(posterRaw);
  const hasRealBg = /^https?:\/\//i.test(bgRaw);
  if (!hasRealPoster && !hasRealBg) return null;

  const website = String(meta.website || '');
  const slugMatch = website.match(/\/phim\/([a-z0-9\-_]+)/i);
  const nameRaw = String(meta.name || '').trim();
  const slug =
    (slugMatch?.[1] || '')
      .toLowerCase()
      .replace(/[^a-z0-9\-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') ||
    normalizeMovieTitleKey(nameRaw).replace(/\s+/g, '-');
  if (!slug || !nameRaw) return null;

  const yearMatch = String(meta.releaseInfo || nameRaw).match(/\b(19\d{2}|20\d{2})\b/);
  const year = yearMatch ? parseInt(yearMatch[1], 10) : 2026;
  const cleanName = nameRaw.replace(/\s*\(\s*(?:19|20)\d{2}\s*\)?\s*$/g, '').trim() || nameRaw;
  const isSeries = meta.type === 'series';

  return {
    _id: String(meta.id || slug),
    name: cleanName,
    slug,
    origin_name: cleanName,
    poster_url: hasRealPoster ? posterRaw : bgRaw,
    thumb_url: hasRealBg ? bgRaw : posterRaw,
    content: String(meta.description || ''),
    quality: 'FHD',
    lang: 'Vietsub',
    year,
    time: '',
    episode_current: isSeries ? 'Đang cập nhật' : 'Full',
    episode_total: '',
    type: isSeries ? 'series' : 'single',
    category: Array.isArray(meta.genres)
      ? meta.genres.map((g: string) => ({
          id: g,
          name: g,
          slug: normalizeMovieTitleKey(g).replace(/\s+/g, '-'),
        }))
      : [],
    country: [],
  };
}

const QUALITY_RANK: Record<string, number> = {
  '4K': 5,
  UHD: 5,
  '2160P': 5,
  FHD: 4,
  '1080P': 4,
  HD: 3,
  '720P': 3,
  SD: 2,
  CAM: 1,
};

function qualityScore(q?: string): number {
  const up = String(q || '').toUpperCase();
  for (const [k, v] of Object.entries(QUALITY_RANK)) {
    if (up.includes(k)) return v;
  }
  return 2;
}

function langRichnessScore(lang?: string): number {
  const l = String(lang || '').toLowerCase();
  let s = 0;
  if (l.includes('thuyết minh') || l.includes('thuyet minh') || /\btm\b/.test(l)) s += 2;
  if (l.includes('lồng tiếng') || l.includes('long tieng') || /\blt\b/.test(l)) s += 2;
  if (l.includes('vietsub') || l.includes('phụ đề')) s += 1;
  return s;
}

function isPlaceholderImg(url?: string): boolean {
  return !url || url.includes('placehold.co') || url.trim().length < 10;
}

function imageReliabilityScore(url?: string): number {
  if (!url || isPlaceholderImg(url)) return 0;
  if (url.includes('image.tmdb.org')) return 4;
  if (url.includes('phimimg.com')) return 3;
  if (url.startsWith('/api/img')) return 2;
  return 1;
}

/**
 * Multi-source Union & Smart Deduplication Engine:
 * - Collapses identical titles across all 9 sources using deterministic TMDB ID -> IMDb ID -> slug -> normalized title/origin+year matching
 * - Movies present in any single source appear in full (zero dropped exclusive titles)
 * - Registers canonical slug, every per-source slug, plus tmdb:<id> / imdb:<id> in globalThis RAM for instant cross-source routing
 */
export function mergeMultiSourceCatalogs(
  batches: { source: SourceType; items: MovieItem[] }[]
): MovieItem[] {
  interface MergedEntry {
    movie: MovieItem;
    sources: SourceType[];
    sourceSlugs: Partial<Record<SourceType, string>>;
    order: number;
  }

  const entries: MergedEntry[] = [];
  const bySlug = new Map<string, MergedEntry>();
  const byTmdbKey = new Map<string, MergedEntry>();
  const byImdbKey = new Map<string, MergedEntry>();
  const byTitleKey = new Map<string, MergedEntry>();
  const byOriginKey = new Map<string, MergedEntry>();

  const maxLen = batches.reduce((m, b) => Math.max(m, b.items?.length || 0), 0);
  let seq = 0;

  for (let i = 0; i < maxLen; i++) {
    for (const batch of batches) {
      const item = batch.items?.[i];
      if (!item || !item.slug || isAdultMovie(item)) continue;

      const slug = item.slug.toLowerCase().trim();
      const nameKey = normalizeMovieTitleKey(item.name);
      const originKey = normalizeMovieTitleKey(item.origin_name);
      const yearStr = item.year && item.year >= 1950 ? String(item.year) : '';
      const mediaKind = item.type === 'single' || item.type === 'movie' ? 'm' : 's';
      const typedSlug = `${mediaKind}:${slug}`;
      const nameYearKey = nameKey ? `${mediaKind}:${nameKey}:${yearStr}` : '';
      const typedNameKey = nameKey.length >= 5 ? `${mediaKind}:${nameKey}` : '';
      const originYearKey = originKey && originKey.length >= 4 ? `${mediaKind}:${originKey}:${yearStr}` : '';
      const typedOriginKey = originKey.length >= 6 ? `${mediaKind}:${originKey}` : '';
      const tmdbId = item.tmdbId && /^\d{1,10}$/.test(item.tmdbId) ? item.tmdbId : '';
      const imdbId = item.imdbId && /^tt\d{4,12}$/i.test(item.imdbId) ? item.imdbId.toLowerCase() : '';
      const tmdbTypedKey = tmdbId ? `${mediaKind}:${tmdbId}` : '';

      const idMatched =
        (tmdbTypedKey ? byTmdbKey.get(tmdbTypedKey) : undefined) ||
        (imdbId ? byImdbKey.get(imdbId) : undefined);

      const candidateExisting =
        idMatched ||
        bySlug.get(typedSlug) ||
        (nameYearKey ? byTitleKey.get(nameYearKey) : undefined) ||
        (typedNameKey ? byTitleKey.get(typedNameKey) : undefined) ||
        (originYearKey ? byOriginKey.get(originYearKey) : undefined) ||
        (typedOriginKey ? byOriginKey.get(typedOriginKey) : undefined);

      // Guard against merging two different movies/series from different years on non-ID keys
      const yearCompatible =
        Boolean(idMatched) ||
        !candidateExisting ||
        !(
          item.year &&
          item.year >= 1950 &&
          candidateExisting.movie.year &&
          candidateExisting.movie.year >= 1950 &&
          Math.abs(item.year - candidateExisting.movie.year) > 1
        );

      const existing = yearCompatible ? candidateExisting : undefined;

      if (existing) {
        if (!existing.sources.includes(batch.source)) {
          existing.sources.push(batch.source);
        }
        if (!existing.sourceSlugs[batch.source]) {
          existing.sourceSlugs[batch.source] = item.slug;
        }
        if (tmdbId && !existing.movie.tmdbId) {
          existing.movie.tmdbId = tmdbId;
          byTmdbKey.set(tmdbTypedKey, existing);
        }
        if (imdbId && !existing.movie.imdbId) {
          existing.movie.imdbId = imdbId;
          byImdbKey.set(imdbId, existing);
        }
        if (qualityScore(item.quality) > qualityScore(existing.movie.quality)) {
          existing.movie.quality = item.quality;
        }
        if (langRichnessScore(item.lang) > langRichnessScore(existing.movie.lang)) {
          existing.movie.lang = item.lang;
        }
        if (imageReliabilityScore(item.poster_url) > imageReliabilityScore(existing.movie.poster_url)) {
          existing.movie.poster_url = item.poster_url;
        }
        if (imageReliabilityScore(item.thumb_url) > imageReliabilityScore(existing.movie.thumb_url)) {
          existing.movie.thumb_url = item.thumb_url;
        }
        if (!existing.movie.episode_current && item.episode_current) {
          existing.movie.episode_current = item.episode_current;
        }
        if (!existing.movie.content && item.content) {
          existing.movie.content = item.content;
        }
        if ((!existing.movie.category || existing.movie.category.length === 0) && item.category?.length) {
          existing.movie.category = item.category;
        }
        if ((!existing.movie.country || existing.movie.country.length === 0) && item.country?.length) {
          existing.movie.country = item.country;
        }
        // Keep KKPhim as preferred canonical slug whenever present across merged sources
        if (batch.source === 'kkphim' && !existing.sources.slice(0, -1).includes('kkphim')) {
          existing.movie.slug = item.slug;
          bySlug.set(typedSlug, existing);
        }
        // Index alternate slug/keys so subsequent sources hit this merged entry too
        bySlug.set(typedSlug, existing);
        if (nameYearKey && !byTitleKey.has(nameYearKey)) byTitleKey.set(nameYearKey, existing);
        if (typedNameKey && !byTitleKey.has(typedNameKey)) byTitleKey.set(typedNameKey, existing);
        if (originYearKey && !byOriginKey.has(originYearKey)) byOriginKey.set(originYearKey, existing);
        if (typedOriginKey && !byOriginKey.has(typedOriginKey)) byOriginKey.set(typedOriginKey, existing);
      } else {
        const entry: MergedEntry = {
          movie: {
            ...item,
            sources: [batch.source],
            sourceCount: 1,
          },
          sources: [batch.source],
          sourceSlugs: { [batch.source]: item.slug },
          order: seq++,
        };
        entries.push(entry);
        bySlug.set(typedSlug, entry);
        if (tmdbTypedKey) byTmdbKey.set(tmdbTypedKey, entry);
        if (imdbId) byImdbKey.set(imdbId, entry);
        if (nameYearKey) byTitleKey.set(nameYearKey, entry);
        if (typedNameKey && !byTitleKey.has(typedNameKey)) byTitleKey.set(typedNameKey, entry);
        if (originYearKey) byOriginKey.set(originYearKey, entry);
        if (typedOriginKey && !byOriginKey.has(typedOriginKey)) byOriginKey.set(typedOriginKey, entry);
      }
    }
  }

  const now = Date.now();
  const recordExpiry = now + STALE_TTL;
  if (_slugSourceMap.size > 6000) {
    _slugSourceMap.clear();
  }

  return entries.map((e) => {
    const mergedMovie: MovieItem = {
      ...e.movie,
      sources: e.sources,
      sourceCount: e.sources.length,
    };

    const canonicalSlug = mergedMovie.slug.toLowerCase().trim();
    const prevRec =
      _slugSourceMap.get(canonicalSlug) ||
      (mergedMovie.tmdbId ? _slugSourceMap.get(`tmdb:${mergedMovie.tmdbId}`) : undefined) ||
      (mergedMovie.imdbId ? _slugSourceMap.get(`imdb:${mergedMovie.imdbId.toLowerCase()}`) : undefined);

    const mergedSources = Array.from(new Set([...(prevRec?.sources || []), ...e.sources])) as SourceType[];
    const mergedSourceSlugs: Partial<Record<SourceType, string>> = {
      ...(prevRec?.sourceSlugs || {}),
      ...e.sourceSlugs,
    };
    const finalTmdb = mergedMovie.tmdbId || prevRec?.tmdbId;
    const finalImdb = mergedMovie.imdbId || prevRec?.imdbId;

    const rec: SlugSourceRecord = {
      sources: mergedSources,
      sourceSlugs: mergedSourceSlugs,
      title: mergedMovie.name,
      originName: mergedMovie.origin_name,
      year: mergedMovie.year,
      type: mergedMovie.type === 'single' || mergedMovie.type === 'movie' ? 'movie' : 'series',
      poster: mergedMovie.poster_url,
      thumb: mergedMovie.thumb_url,
      quality: mergedMovie.quality,
      lang: mergedMovie.lang,
      episodeCurrent: mergedMovie.episode_current,
      tmdbId: finalTmdb,
      imdbId: finalImdb,
      expiry: recordExpiry,
    };

    _slugSourceMap.set(canonicalSlug, rec);
    for (const sSlug of Object.values(mergedSourceSlugs)) {
      if (sSlug && sSlug.toLowerCase().trim() !== canonicalSlug) {
        _slugSourceMap.set(sSlug.toLowerCase().trim(), rec);
      }
    }
    if (finalTmdb) _slugSourceMap.set(`tmdb:${finalTmdb}`, rec);
    if (finalImdb) _slugSourceMap.set(`imdb:${finalImdb.toLowerCase()}`, rec);

    if (finalTmdb && !mergedMovie.tmdbId) mergedMovie.tmdbId = finalTmdb;
    if (finalImdb && !mergedMovie.imdbId) mergedMovie.imdbId = finalImdb;
    if (mergedSources.length > (mergedMovie.sourceCount || 1)) {
      mergedMovie.sources = mergedSources;
      mergedMovie.sourceCount = mergedSources.length;
    }

    return mergedMovie;
  });
}

/**
 * Normalize NguonC movie detail object
 */
function normalizeNguonCMovieDetail(data: any): MovieDetailResponse | null {
  if (!data || !data.movie) return null;
  const m = data.movie;

  const categories: { id: string; name: string; slug: string }[] = [];
  const country: { id: string; name: string; slug: string }[] = [];
  let year = 2026;
  let type = 'series';

  if (m.category && typeof m.category === 'object') {
    for (const key of Object.keys(m.category)) {
      const grp = m.category[key];
      if (grp?.group?.name === 'Thể loại' && Array.isArray(grp.list)) {
        categories.push(...grp.list.map((c: any) => ({ id: c.id || c.slug, name: c.name, slug: c.slug })));
      } else if (grp?.group?.name === 'Quốc gia' && Array.isArray(grp.list)) {
        country.push(...grp.list.map((c: any) => ({ id: c.id || c.slug, name: c.name, slug: c.slug })));
      } else if (grp?.group?.name === 'Năm' && Array.isArray(grp.list) && grp.list[0]?.name) {
        year = parseInt(grp.list[0].name, 10) || year;
      } else if (grp?.group?.name === 'Định dạng' && Array.isArray(grp.list) && grp.list[0]?.slug) {
        type = grp.list[0].slug;
      }
    }
  }

  let poster = m.thumb_url || m.poster_url || '';
  let thumb = m.poster_url || m.thumb_url || '';

  const episodes: MovieServer[] = [];
  if (Array.isArray(m.episodes)) {
    for (const s of m.episodes) {
      const serverData = (s.items || []).map((ep: any) => ({
        name: ep.name ? (ep.name.startsWith('Tập') ? ep.name : `Tập ${ep.name}`) : 'Full',
        slug: ep.slug || `tap-${ep.name}`,
        filename: `${m.name} - ${ep.name}`,
        link_embed: ep.embed || '',
        link_m3u8: ep.m3u8 || '',
      }));
      episodes.push({
        server_name: s.server_name || 'Vietsub #1',
        server_data: serverData,
      });
    }
  }

  const movie: any = {
    _id: String(m.id || m.slug),
    name: m.name || '',
    slug: m.slug || '',
    origin_name: m.original_name || m.name || '',
    content: m.description || '',
    type,
    status: m.current_episode?.includes('Hoàn tất') || m.current_episode?.includes('Full') ? 'completed' : 'ongoing',
    thumb_url: getImageUrl(thumb, 'nguonc'),
    poster_url: getImageUrl(poster, 'nguonc'),
    quality: m.quality || 'FHD',
    lang: m.language || 'Vietsub',
    time: m.time || '',
    episode_current: m.current_episode || '',
    episode_total: m.total_episodes || '',
    year,
    director: m.director ? [m.director] : [],
    actor: m.casts ? m.casts.split(',').map((s: string) => s.trim()).filter(Boolean) : [],
    category: categories,
    country,
  };

  return {
    status: true,
    msg: 'success',
    movie,
    episodes,
  };
}

/**
 * Fetch raw JSON with stale-while-revalidate caching, in-flight deduplication & timeout protection
 */
export async function fetchRaw<T>(
  url: string,
  revalidateTime: number = 180,
  timeoutMs: number = 2800,
  extraHeaders?: Record<string, string>
): Promise<T | null> {
  const now = Date.now();
  const cached = _cache.get(url);
  if (cached) {
    if (now < cached.expiry) {
      return cached.data as T;
    }
    if (now < cached.staleExpiry) {
      // Serve stale instantly while refreshing in background
      if (!_inflight.has(url)) {
        const bgFetch = doFetchRaw<T>(url, revalidateTime, timeoutMs, extraHeaders).finally(() => _inflight.delete(url));
        _inflight.set(url, bgFetch);
      }
      return cached.data as T;
    }
  }

  const existing = _inflight.get(url);
  if (existing) {
    return existing as Promise<T | null>;
  }

  const promise = doFetchRaw<T>(url, revalidateTime, timeoutMs, extraHeaders).finally(() => {
    _inflight.delete(url);
  });
  _inflight.set(url, promise);
  return promise;
}

async function doFetchRaw<T>(
  url: string,
  _revalidateTime: number,
  timeoutMs: number = 2800,
  extraHeaders?: Record<string, string>
): Promise<T | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Use our in-memory SWR `_cache` instead of Next.js Data Cache revalidation,
    // which otherwise spawns detached background fetches without our AbortController.
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        ...(extraHeaders || {}),
      },
      signal: controller.signal,
    });

    if (!res.ok) return null;
    const data = await res.json();
    const now = Date.now();
    _cache.set(url, { data, expiry: now + CACHE_TTL, staleExpiry: now + STALE_TTL });
    return data as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * 1. Get Latest Movies — Multi-Source Union Sync (KKPhim + NguonC + VSMOV + PhimHay VIP + Film4K + PhimHD)
 * Deduplicates across sources into 1 catalog card while surfacing exclusive movies & source count
 */
export async function getLatestMovies(page: number = 1): Promise<MovieListResponse | null> {
  const ncPageA = page * 2 - 1;
  const ncPageB = page * 2;
  const [
    kkData,
    nguoncDataA,
    nguoncDataB,
    vsmovData,
    phimhayData,
    film4kRes,
    auraflixItems,
    hieugaphimRes,
    phimhdData,
  ] = await Promise.all([
    fetchRaw<any>(`https://phimapi.com/danh-sach/phim-moi-cap-nhat?page=${page}`, 180, 3200),
    fetchRaw<any>(`https://phim.nguonc.com/api/films/phim-moi-cap-nhat?page=${ncPageA}`, 180, 3400),
    fetchRaw<any>(`https://phim.nguonc.com/api/films/phim-moi-cap-nhat?page=${ncPageB}`, 180, 3400),
    fetchRaw<any>(`https://vsmov.com/api/danh-sach/phim-moi-cap-nhat?page=${page}`, 180, 3400),
    fetchRaw<any>(
      `https://api.phimhay.lat/api/movie/filterV2?page=${page}&limit=24`,
      180,
      3400,
      { Referer: 'https://phimhay.lat/', Origin: 'https://phimhay.lat' }
    ),
    fetchFiml4kCatalog({ page, limit: 24, timeoutMs: 4200 }),
    fetchAuraflixCatalog({ page, limit: 24, excludeAnime: true }),
    fetchHieugaphimCatalog({ page, limit: 20, includeExploreBacking: false, timeoutMs: 3600 }),
    page === 1
      ? fetchRaw<any>(`https://phimhd.onrender.com/catalog/movie/ivy_home_0.json`, 180, 3400)
      : Promise.resolve(null),
  ]);

  const nguoncRawItems = [
    ...(Array.isArray(nguoncDataA?.items) ? nguoncDataA.items : []),
    ...(Array.isArray(nguoncDataB?.items) ? nguoncDataB.items : []),
  ];

  const batches: { source: SourceType; items: MovieItem[] }[] = [];
  if (film4kRes.items.length > 0) {
    batches.push({ source: 'film4k', items: filterSafeMovies(film4kRes.items) });
  }
  if (nguoncRawItems.length > 0) {
    batches.push({ source: 'nguonc', items: filterSafeMovies(nguoncRawItems.map(normalizeNguonCItem)) });
  }
  if (auraflixItems.length > 0) {
    batches.push({ source: 'auraflix', items: filterSafeMovies(auraflixItems) });
  }
  if (hieugaphimRes.items.length > 0) {
    batches.push({ source: 'hieugaphim', items: filterSafeMovies(hieugaphimRes.items) });
  }
  if (Array.isArray(phimhayData?.result?.items) && phimhayData.result.items.length > 0) {
    batches.push({ source: 'phimhayvip', items: filterSafeMovies(phimhayData.result.items.map(normalizePhimHayItem)) });
  }
  if (Array.isArray(vsmovData?.items) && vsmovData.items.length > 0) {
    batches.push({ source: 'vsmov', items: filterSafeMovies(vsmovData.items.map(normalizeVsmovItem)) });
  }
  if (Array.isArray(kkData?.items) && kkData.items.length > 0) {
    batches.push({ source: 'kkphim', items: filterSafeMovies(kkData.items.map(normalizeKKItem)) });
  }
  if (Array.isArray(phimhdData?.metas) && phimhdData.metas.length > 0) {
    const hdItems = filterSafeMovies(
      phimhdData.metas.map(normalizePhimHdCatalogItem).filter((m: MovieItem | null): m is MovieItem => Boolean(m))
    );
    if (hdItems.length > 0) {
      batches.push({ source: 'phimhd', items: hdItems });
    }
  }

  const merged = mergeMultiSourceCatalogs(batches);
  if (merged.length === 0) return null;

  const totalItems = Math.max(
    kkData?.pagination?.totalItems || 0,
    nguoncDataA?.paginate?.total_items || 0,
    merged.length * 10
  );

  return {
    status: 'success',
    msg: 'success',
    data: {
      titlePage: 'Phim Mới Cập Nhật',
      items: merged,
      params: {
        pagination: {
          totalItems,
          totalItemsPerPage: merged.length,
          currentPage: page,
          pageRanges: Math.max(1, kkData?.pagination?.totalPages || Math.ceil(totalItems / 24)),
        },
      },
    },
  };
}

/**
 * Curated Multi-Source Exclusive Feeds for Homepage:
 * Pulls directly from Film4K (4K/1080p), NguonC, PhimHay VIP, VSMOV, AuraFlix, HieuGaPhim, and PhimHD
 * so the homepage showcases abundant movies from EVERY source including dedicated Film4K & NguonC pools.
 */
export async function getMultiSourceExclusiveFeeds(): Promise<{
  vip4kPool: MovieItem[];
  film4kPool: MovieItem[];
  nguoncPool: MovieItem[];
  auraflixPool: MovieItem[];
  hieugaphimPool: MovieItem[];
  vsmovNguoncPool: MovieItem[];
  chinaAsiaPool: MovieItem[];
}> {
  const [
    phimhayP1,
    phimhayP2,
    film4kUltra4k,
    film4kTopViews,
    film4kDub,
    film4kLatestP1,
    film4kSeriesP1,
    auraflixLiveP1,
    hieugaphimP1,
    vsmovLatest2,
    vsmovBo2,
    nguoncLatest1,
    nguoncLatest2,
    nguoncPhimLe,
    nguoncPhimBo,
    nguoncHoatHinh,
    phimhdHome0,
    phimhdHome1,
    phimhdHome3,
    chinaRes,
  ] = await Promise.all([
    fetchRaw<any>('https://api.phimhay.lat/api/movie/filterV2?page=1&limit=24', 180, 3600, {
      Referer: 'https://phimhay.lat/',
      Origin: 'https://phimhay.lat',
    }),
    fetchRaw<any>('https://api.phimhay.lat/api/movie/filterV2?page=2&limit=24', 180, 3600, {
      Referer: 'https://phimhay.lat/',
      Origin: 'https://phimhay.lat',
    }),
    fetchFiml4kCatalog({ res: '4K', page: 1, limit: 24, timeoutMs: 4200 }),
    fetchFiml4kCatalog({ sort: 'views', page: 1, limit: 24, timeoutMs: 4200 }),
    fetchFiml4kCatalog({ dubOnly: true, page: 1, limit: 24, timeoutMs: 4200 }),
    fetchFiml4kCatalog({ page: 1, limit: 24, timeoutMs: 4200 }),
    fetchFiml4kCatalog({ type: 'tv', page: 1, limit: 24, timeoutMs: 4200 }),
    fetchAuraflixCatalog({ page: 1, limit: 48, excludeAnime: true }),
    fetchHieugaphimCatalog({ page: 1, limit: 36, includeExploreBacking: true, timeoutMs: 4200 }),
    fetchRaw<any>('https://vsmov.com/api/danh-sach/phim-moi-cap-nhat?page=2', 180, 3600),
    fetchRaw<any>('https://vsmov.com/api/danh-sach/phim-bo?page=2', 180, 3600),
    fetchRaw<any>('https://phim.nguonc.com/api/films/phim-moi-cap-nhat?page=1', 180, 3400),
    fetchRaw<any>('https://phim.nguonc.com/api/films/phim-moi-cap-nhat?page=2', 180, 3400),
    fetchRaw<any>('https://phim.nguonc.com/api/films/danh-sach/phim-le?page=1', 180, 3400),
    fetchRaw<any>('https://phim.nguonc.com/api/films/danh-sach/phim-bo?page=1', 180, 3400),
    fetchRaw<any>('https://phim.nguonc.com/api/films/danh-sach/hoat-hinh?page=1', 180, 3400),
    fetchRaw<any>('https://phimhd.onrender.com/catalog/movie/ivy_home_0.json', 180, 3600),
    fetchRaw<any>('https://phimhd.onrender.com/catalog/movie/ivy_home_1.json', 180, 3600),
    fetchRaw<any>('https://phimhd.onrender.com/catalog/movie/ivy_home_3.json', 180, 3600),
    getMoviesByCountry('trung-quoc', 1),
  ]);

  const vip4kBatches: { source: SourceType; items: MovieItem[] }[] = [];
  const f4kCombined = [
    ...film4kLatestP1.items,
    ...film4kUltra4k.items,
    ...film4kTopViews.items,
    ...film4kDub.items,
    ...film4kSeriesP1.items,
  ];
  const f4kSafe = filterSafeMovies(f4kCombined);
  const film4kPool =
    f4kSafe.length > 0 ? mergeMultiSourceCatalogs([{ source: 'film4k', items: f4kSafe }]) : [];
  if (f4kSafe.length > 0) {
    vip4kBatches.push({
      source: 'film4k',
      items: f4kSafe,
    });
  }
  const phAll = [
    ...(Array.isArray(phimhayP1?.result?.items) ? phimhayP1.result.items : []),
    ...(Array.isArray(phimhayP2?.result?.items) ? phimhayP2.result.items : []),
  ];
  if (phAll.length > 0) {
    vip4kBatches.push({
      source: 'phimhayvip',
      items: filterSafeMovies(phAll.map(normalizePhimHayItem)),
    });
  }

  const auraflixSafe = filterSafeMovies(auraflixLiveP1);
  const auraflixPool = auraflixSafe.length > 0
    ? mergeMultiSourceCatalogs([{ source: 'auraflix', items: auraflixSafe }])
    : [];

  const hgSafe = filterSafeMovies(hieugaphimP1.items);
  const hieugaphimPool = hgSafe.length > 0
    ? mergeMultiSourceCatalogs([{ source: 'hieugaphim', items: hgSafe }])
    : [];

  const vsmovNguoncBatches: { source: SourceType; items: MovieItem[] }[] = [];
  const ncRaw = [
    ...(Array.isArray(nguoncLatest1?.items) ? nguoncLatest1.items : []),
    ...(Array.isArray(nguoncPhimLe?.items) ? nguoncPhimLe.items : []),
    ...(Array.isArray(nguoncPhimBo?.items) ? nguoncPhimBo.items : []),
    ...(Array.isArray(nguoncLatest2?.items) ? nguoncLatest2.items : []),
    ...(Array.isArray(nguoncHoatHinh?.items) ? nguoncHoatHinh.items : []),
  ];
  const ncSafe = filterSafeMovies(ncRaw.map(normalizeNguonCItem));
  const nguoncPool =
    ncSafe.length > 0 ? mergeMultiSourceCatalogs([{ source: 'nguonc', items: ncSafe }]) : [];
  if (ncSafe.length > 0) {
    vsmovNguoncBatches.push({
      source: 'nguonc',
      items: ncSafe,
    });
  }
  const vsAll = [
    ...(Array.isArray(vsmovLatest2?.items) ? vsmovLatest2.items : []),
    ...(Array.isArray(vsmovBo2?.items) ? vsmovBo2.items : []),
  ];
  if (vsAll.length > 0) {
    vsmovNguoncBatches.push({
      source: 'vsmov',
      items: filterSafeMovies(vsAll.map(normalizeVsmovItem)),
    });
  }
  const hdRaw = [
    ...(Array.isArray(phimhdHome0?.metas) ? phimhdHome0.metas : []),
    ...(Array.isArray(phimhdHome1?.metas) ? phimhdHome1.metas : []),
    ...(Array.isArray(phimhdHome3?.metas) ? phimhdHome3.metas : []),
  ];
  const hdItems = filterSafeMovies(
    hdRaw.map(normalizePhimHdCatalogItem).filter((m: MovieItem | null): m is MovieItem => Boolean(m))
  );
  if (hdItems.length > 0) {
    vsmovNguoncBatches.push({ source: 'phimhd', items: hdItems });
  }

  return {
    vip4kPool: mergeMultiSourceCatalogs(vip4kBatches),
    film4kPool,
    nguoncPool,
    auraflixPool,
    hieugaphimPool,
    vsmovNguoncPool: mergeMultiSourceCatalogs(vsmovNguoncBatches),
    chinaAsiaPool: chinaRes?.data?.items || [],
  };
}

/**
 * Classify movie audio/subtitle mode:
 * - 'thuyet-minh': has Vietnamese voiceover / dubbing (Thuyết Minh / Lồng Tiếng)
 * - 'vietsub': subtitle-only (Phụ đề Vietsub)
 */
export function getMovieAudioType(movie?: Pick<MovieItem, 'lang'> | null): 'thuyet-minh' | 'vietsub' {
  const raw = (movie?.lang || '').toLowerCase();
  if (
    raw.includes('thuyết minh') ||
    raw.includes('thuyet minh') ||
    raw.includes('lồng tiếng') ||
    raw.includes('long tieng') ||
    raw.includes('song ngữ') ||
    raw.includes('song ngu') ||
    /\btm\b/.test(raw) ||
    /\blt\b/.test(raw)
  ) {
    return 'thuyet-minh';
  }
  return 'vietsub';
}

export function getMovieAudioBadge(movie?: Pick<MovieItem, 'lang'> | null): {
  label: string;
  kind: 'dub' | 'sub';
} {
  const raw = (movie?.lang || '').toLowerCase();
  const hasSub = raw.includes('vietsub') || raw.includes('phụ đề') || raw.includes('phu de');
  const hasTM = raw.includes('thuyết minh') || raw.includes('thuyet minh') || /\btm\b/.test(raw);
  const hasLT = raw.includes('lồng tiếng') || raw.includes('long tieng') || /\blt\b/.test(raw);

  if (hasTM && hasSub) return { label: 'TM + Vietsub', kind: 'dub' };
  if (hasLT && hasSub) return { label: 'LT + Vietsub', kind: 'dub' };
  if (hasTM) return { label: 'Thuyết Minh', kind: 'dub' };
  if (hasLT) return { label: 'Lồng Tiếng', kind: 'dub' };
  if (raw.includes('song ngữ') || raw.includes('song ngu')) return { label: 'Song Ngữ', kind: 'dub' };
  return { label: 'Vietsub', kind: 'sub' };
}

/**
 * 2. Get Movies By Type — Multi-Source Union Sync (KKPhim + NguonC + VSMOV + PhimHay VIP + Film4K)
 */
export async function getMoviesByType(type: string, page: number = 1): Promise<MovieListResponse | null> {
  if (type === 'phim-moi-cap-nhat') {
    return getLatestMovies(page);
  }

  // Dedicated single-source browse pages: Kho AuraFlix VIP, Kho HieuGaPhim AI, Kho Film4K Ultra HD
  if (type === 'kho-auraflix') {
    const res = await fetchAuraflixCatalogPage({ page, limit: 24 });
    const safe = filterSafeMovies(res.items);
    const merged = mergeMultiSourceCatalogs([{ source: 'auraflix', items: safe }]);
    return {
      status: 'success',
      msg: 'success',
      data: {
        titlePage: 'Kho Phim AuraFlix VIP (ViCDN FHD)',
        items: merged,
        params: {
          pagination: {
            totalItems: res.total || merged.length,
            totalItemsPerPage: 24,
            currentPage: page,
            pageRanges: res.totalPages || 1,
          },
        },
      },
    };
  }

  if (type === 'kho-hieugaphim') {
    const res = await fetchHieugaphimCatalog({ page, limit: 36, includeExploreBacking: true, timeoutMs: 5200 });
    const safe = filterSafeMovies(res.items).slice(0, 24);
    const merged = mergeMultiSourceCatalogs([{ source: 'hieugaphim', items: safe }]);
    return {
      status: 'success',
      msg: 'success',
      data: {
        titlePage: 'Kho HieuGaPhim • Thuyết Minh AI Studio',
        items: merged,
        params: {
          pagination: {
            totalItems: res.total || merged.length,
            totalItemsPerPage: 24,
            currentPage: page,
            pageRanges: res.totalPages || 1,
          },
        },
      },
    };
  }

  if (type === 'kho-film4k') {
    const res = await fetchFiml4kCatalog({ page, limit: 24, timeoutMs: 7500 });
    const safe = filterSafeMovies(res.items);
    const merged = mergeMultiSourceCatalogs([{ source: 'film4k', items: safe }]);
    return {
      status: 'success',
      msg: 'success',
      data: {
        titlePage: 'Kho Phim Film4K Ultra HD',
        items: merged,
        params: {
          pagination: {
            totalItems: res.total || merged.length,
            totalItemsPerPage: 24,
            currentPage: page,
            pageRanges: res.totalPages || 1,
          },
        },
      },
    };
  }

  const titleMap: Record<string, string> = {
    'phim-bo': 'Phim Bộ',
    'phim-le': 'Phim Lẻ',
    'hoat-hinh': 'Phim Hoạt Hình',
    'tv-shows': 'TV Shows & Truyền Hình Thực Tế',
    'phim-thuyet-minh': 'Phim Thuyết Minh',
    'phim-long-tieng': 'Phim Lồng Tiếng',
    'phim-vietsub': 'Phim Phụ Đề (Vietsub)',
    'phim-chieu-rap': 'Phim Chiếu Rạp',
    'phim-le-thuyet-minh': 'Phim Lẻ Thuyết Minh',
    'phim-bom-tan': 'Phim Bom Tấn',
  };

  const isAudioFilter =
    type === 'phim-thuyet-minh' ||
    type === 'phim-long-tieng' ||
    type === 'phim-vietsub' ||
    type === 'phim-le-thuyet-minh';
  const isTheaterType = type === 'phim-chieu-rap';
  const isBlockbusterType = type === 'phim-bom-tan';
  const isSingleOnlyType = type === 'phim-le' || type === 'phim-le-thuyet-minh' || isTheaterType;

  const kkApiEndpoint = isBlockbusterType
    ? `https://phimapi.com/v1/api/the-loai/hanh-dong?page=${page}&limit=24`
    : type === 'phim-le-thuyet-minh'
    ? `https://phimapi.com/v1/api/danh-sach/phim-le?page=${page}&limit=24&sort_lang=thuyet-minh`
    : `https://phimapi.com/v1/api/danh-sach/${type}?page=${page}&limit=24`;

  const ncPageA = page * 2 - 1;
  const ncPageB = page * 2;
  const nguoncBase =
    type === 'phim-bo' || type === 'phim-le' || type === 'hoat-hinh' || type === 'tv-shows'
      ? `https://phim.nguonc.com/api/films/danh-sach/${type}`
      : isSingleOnlyType
      ? `https://phim.nguonc.com/api/films/danh-sach/phim-le`
      : isBlockbusterType
      ? `https://phim.nguonc.com/api/films/the-loai/hanh-dong`
      : isAudioFilter
      ? `https://phim.nguonc.com/api/films/phim-moi-cap-nhat`
      : null;

  const vsmovUrl =
    type === 'phim-bo' || type === 'phim-le' || type === 'hoat-hinh' || type === 'tv-shows' || isTheaterType
      ? `https://vsmov.com/api/danh-sach/${type}?page=${page}`
      : type === 'phim-le-thuyet-minh'
      ? `https://vsmov.com/api/danh-sach/phim-le?page=${page}`
      : isBlockbusterType
      ? `https://vsmov.com/api/the-loai/hanh-dong?page=${page}`
      : isAudioFilter
      ? `https://vsmov.com/api/danh-sach/phim-moi-cap-nhat?page=${page}`
      : null;

  const phimhayUrl =
    type === 'phim-le' || type === 'phim-le-thuyet-minh' || isTheaterType || isBlockbusterType
      ? `https://api.phimhay.lat/api/movie/filterV2?type=1&page=${page}&limit=24`
      : type === 'phim-bo'
      ? `https://api.phimhay.lat/api/movie/filterV2?type=2&page=${page}&limit=24`
      : isAudioFilter
      ? `https://api.phimhay.lat/api/movie/filterV2?page=${page}&limit=24`
      : null;

  const film4kTypePromise =
    type === 'tv-shows'
      ? Promise.resolve({ items: [] as MovieItem[], total: 0, totalPages: 1, more: false })
      : fetchFiml4kCatalog({
          category: isBlockbusterType ? 'phim-le' : isTheaterType ? 'phim-le' : type,
          page,
          limit: 24,
          type: isSingleOnlyType || isBlockbusterType ? 'movie' : type === 'phim-bo' ? 'tv' : '',
          genre: type === 'hoat-hinh' ? 'hoat-hinh' : isBlockbusterType ? 'hanh-dong' : '',
          dubOnly: type === 'phim-thuyet-minh' || type === 'phim-long-tieng' || type === 'phim-le-thuyet-minh',
          timeoutMs: 4200,
        });

  const [kkData, nguoncDataA, nguoncDataB, vsmovData, phimhayData, film4kRes, auraflixItems, hieugaphimRes] = await Promise.all([
    fetchRaw<any>(kkApiEndpoint, 180, 3200),
    nguoncBase ? fetchRaw<any>(`${nguoncBase}?page=${ncPageA}`, 180, 3400) : Promise.resolve(null),
    nguoncBase ? fetchRaw<any>(`${nguoncBase}?page=${ncPageB}`, 180, 3400) : Promise.resolve(null),
    vsmovUrl ? fetchRaw<any>(vsmovUrl, 180, 3400) : Promise.resolve(null),
    phimhayUrl
      ? fetchRaw<any>(phimhayUrl, 180, 3400, {
          Referer: 'https://phimhay.lat/',
          Origin: 'https://phimhay.lat',
        })
      : Promise.resolve(null),
    film4kTypePromise,
    fetchAuraflixCatalog({
      type: isSingleOnlyType || isBlockbusterType ? 'phim-le' : type,
      page,
      limit: 24,
      excludeAnime: type !== 'hoat-hinh',
    }),
    fetchHieugaphimCatalog({
      type:
        type === 'phim-le' || type === 'phim-bo' || type === 'hoat-hinh' || type === 'tv-shows'
          ? type
          : isSingleOnlyType || isBlockbusterType
          ? 'phim-le'
          : '',
      category: type,
      page,
      limit: 20,
      includeExploreBacking: false,
      timeoutMs: 3600,
    }),
  ]);

  const isMovieSingle = (m: MovieItem): boolean => {
    const t = String(m.type || '').toLowerCase();
    if (t === 'single' || t === 'movie') return true;
    if (t === 'series' || t === 'tvshows') return false;
    const ep = String(m.episode_current || '').toLowerCase();
    return ep.includes('full') || ep === 'hd' || ep === '';
  };

  const filterByTypeRules = (list: MovieItem[]): MovieItem[] => {
    if (type === 'phim-le-thuyet-minh') {
      return list.filter((m) => isMovieSingle(m) && getMovieAudioType(m) === 'thuyet-minh');
    }
    if (type === 'phim-thuyet-minh' || type === 'phim-long-tieng') {
      return list.filter((m) => getMovieAudioType(m) === 'thuyet-minh');
    }
    if (type === 'phim-vietsub') {
      return list.filter((m) => getMovieAudioType(m) === 'vietsub');
    }
    if (isTheaterType) {
      const theaterOnly = list.filter((m) => m.chieurap || (isMovieSingle(m) && (Number(m.year) || 0) >= 2023));
      return theaterOnly.length > 0 ? theaterOnly : list.filter(isMovieSingle);
    }
    return list;
  };

  const nguoncRawItems = [
    ...(Array.isArray(nguoncDataA?.items) ? nguoncDataA.items : []),
    ...(Array.isArray(nguoncDataB?.items) ? nguoncDataB.items : []),
  ];

  const batches: { source: SourceType; items: MovieItem[] }[] = [];

  if (film4kRes.items.length > 0) {
    const f4kItems =
      type === 'phim-vietsub' || type === 'phim-le-thuyet-minh' || isTheaterType
        ? filterByTypeRules(filterSafeMovies(film4kRes.items))
        : filterSafeMovies(film4kRes.items);
    if (f4kItems.length > 0) {
      batches.push({ source: 'film4k', items: f4kItems });
    }
  }
  if (nguoncRawItems.length > 0) {
    const items = filterByTypeRules(filterSafeMovies(nguoncRawItems.map(normalizeNguonCItem)));
    if (items.length > 0) batches.push({ source: 'nguonc', items });
  }
  if (auraflixItems.length > 0) {
    const afItems = filterByTypeRules(filterSafeMovies(auraflixItems));
    if (afItems.length > 0) {
      batches.push({ source: 'auraflix', items: afItems });
    }
  }
  if (hieugaphimRes.items.length > 0) {
    const hgItems = filterByTypeRules(filterSafeMovies(hieugaphimRes.items));
    if (hgItems.length > 0) {
      batches.push({ source: 'hieugaphim', items: hgItems });
    }
  }
  if (Array.isArray(vsmovData?.items) && vsmovData.items.length > 0) {
    const rawVsmov = filterSafeMovies(vsmovData.items.map(normalizeVsmovItem));
    const items = isTheaterType
      ? rawVsmov.map((m) => ({ ...m, chieurap: true }))
      : filterByTypeRules(rawVsmov);
    if (items.length > 0) batches.push({ source: 'vsmov', items });
  }
  if (Array.isArray(phimhayData?.result?.items) && phimhayData.result.items.length > 0) {
    const items = filterByTypeRules(filterSafeMovies(phimhayData.result.items.map(normalizePhimHayItem)));
    if (items.length > 0) batches.push({ source: 'phimhayvip', items });
  }
  if (Array.isArray(kkData?.data?.items) && kkData.data.items.length > 0) {
    let items = filterSafeMovies(kkData.data.items.map(normalizeKKItem));
    if (isTheaterType) {
      items = items.map((m) => ({ ...m, chieurap: true }));
    } else if (type === 'phim-vietsub' || type === 'phim-le-thuyet-minh') {
      const filtered = filterByTypeRules(items);
      if (filtered.length > 0) items = filtered;
    }
    batches.push({ source: 'kkphim', items });
  }

  const merged = mergeMultiSourceCatalogs(batches);
  if (merged.length === 0) return null;

  const kkPag = kkData?.data?.params?.pagination;
  const totalItems = Math.max(
    kkPag?.totalItems || 0,
    nguoncDataA?.paginate?.total_items || 0,
    merged.length * 10
  );
  const totalPages = Math.max(
    1,
    kkPag?.totalPages || kkPag?.pageRanges || Math.ceil(totalItems / 24)
  );

  return {
    status: 'success',
    msg: 'success',
    data: {
      titlePage: titleMap[type] || kkData?.data?.titlePage || 'Danh Sách Phim',
      items: merged,
      params: {
        pagination: {
          totalItems,
          totalItemsPerPage: merged.length,
          currentPage: page,
          pageRanges: totalPages,
        },
      },
    },
  };
}

/**
 * 3. Get Movies By Genre — Multi-Source Union Sync (Film4K + NguonC + VSMOV + PhimHay VIP + AuraFlix + KKPhim)
 */
export async function getMoviesByGenre(genreSlug: string, page: number = 1): Promise<MovieListResponse | null> {
  if (ADULT_GENRE_SLUGS.has(genreSlug.toLowerCase())) {
    return null;
  }

  const ncPageA = page * 2 - 1;
  const ncPageB = page * 2;
  const [kkData, nguoncDataA, nguoncDataB, vsmovData, phimhayData, film4kRes, auraflixItems, hieugaphimRes] = await Promise.all([
    fetchRaw<any>(`https://phimapi.com/v1/api/the-loai/${genreSlug}?page=${page}&limit=24`, 180, 3200),
    fetchRaw<any>(`https://phim.nguonc.com/api/films/the-loai/${genreSlug}?page=${ncPageA}`, 180, 3400),
    fetchRaw<any>(`https://phim.nguonc.com/api/films/the-loai/${genreSlug}?page=${ncPageB}`, 180, 3400),
    fetchRaw<any>(`https://vsmov.com/api/the-loai/${genreSlug}?page=${page}`, 180, 3400),
    fetchRaw<any>(
      `https://api.phimhay.lat/api/movie/filterV2?genres=${encodeURIComponent(genreSlug)}&page=${page}&limit=20`,
      180,
      3400,
      { Referer: 'https://phimhay.lat/', Origin: 'https://phimhay.lat' }
    ),
    fetchFiml4kCatalog({ genre: genreSlug, page, limit: 24, timeoutMs: 4200 }),
    fetchAuraflixCatalog({ genre: genreSlug, page, limit: 24, excludeAnime: genreSlug !== 'anime' && genreSlug !== 'hoat-hinh' }),
    fetchHieugaphimCatalog({ cat: genreSlug, page, limit: 20, includeExploreBacking: false, timeoutMs: 3600 }),
  ]);

  const nguoncRawItems = [
    ...(Array.isArray(nguoncDataA?.items) ? nguoncDataA.items : []),
    ...(Array.isArray(nguoncDataB?.items) ? nguoncDataB.items : []),
  ];

  const batches: { source: SourceType; items: MovieItem[] }[] = [];
  if (film4kRes.items.length > 0) {
    batches.push({ source: 'film4k', items: filterSafeMovies(film4kRes.items) });
  }
  if (nguoncRawItems.length > 0) {
    batches.push({ source: 'nguonc', items: filterSafeMovies(nguoncRawItems.map(normalizeNguonCItem)) });
  }
  if (auraflixItems.length > 0) {
    batches.push({ source: 'auraflix', items: filterSafeMovies(auraflixItems) });
  }
  if (hieugaphimRes.items.length > 0) {
    batches.push({ source: 'hieugaphim', items: filterSafeMovies(hieugaphimRes.items) });
  }
  if (Array.isArray(vsmovData?.items) && vsmovData.items.length > 0) {
    batches.push({ source: 'vsmov', items: filterSafeMovies(vsmovData.items.map(normalizeVsmovItem)) });
  }
  if (Array.isArray(phimhayData?.result?.items) && phimhayData.result.items.length > 0) {
    batches.push({ source: 'phimhayvip', items: filterSafeMovies(phimhayData.result.items.map(normalizePhimHayItem)) });
  }
  if (Array.isArray(kkData?.data?.items) && kkData.data.items.length > 0) {
    batches.push({ source: 'kkphim', items: filterSafeMovies(kkData.data.items.map(normalizeKKItem)) });
  }

  const merged = mergeMultiSourceCatalogs(batches);
  if (merged.length === 0) return null;

  const kkPag = kkData?.data?.params?.pagination;
  const totalItems = Math.max(
    kkPag?.totalItems || 0,
    nguoncDataA?.paginate?.total_items || 0,
    film4kRes.total || 0,
    merged.length * 10
  );
  const totalPages = Math.max(
    1,
    kkPag?.totalPages || kkPag?.pageRanges || film4kRes.totalPages || Math.ceil(totalItems / 24)
  );

  return {
    status: 'success',
    msg: 'success',
    data: {
      titlePage: kkData?.data?.titlePage || `Thể Loại: ${genreSlug}`,
      items: merged,
      params: {
        pagination: {
          totalItems,
          totalItemsPerPage: merged.length,
          currentPage: page,
          pageRanges: totalPages,
        },
      },
    },
  };
}

/**
 * 4. Get Movies By Country — Multi-Source Union Sync (Film4K + NguonC + AuraFlix + VSMOV + PhimHay VIP + KKPhim)
 */
export async function getMoviesByCountry(countrySlug: string, page: number = 1): Promise<MovieListResponse | null> {
  const ncPageA = page * 2 - 1;
  const ncPageB = page * 2;
  const [kkData, nguoncDataA, nguoncDataB, vsmovData, phimhayData, film4kRes, auraflixItems, hieugaphimRes] = await Promise.all([
    fetchRaw<any>(`https://phimapi.com/v1/api/quoc-gia/${countrySlug}?page=${page}&limit=24`, 180, 3200),
    fetchRaw<any>(`https://phim.nguonc.com/api/films/quoc-gia/${countrySlug}?page=${ncPageA}`, 180, 3400),
    fetchRaw<any>(`https://phim.nguonc.com/api/films/quoc-gia/${countrySlug}?page=${ncPageB}`, 180, 3400),
    fetchRaw<any>(`https://vsmov.com/api/quoc-gia/${countrySlug}?page=${page}`, 180, 3400),
    fetchRaw<any>(
      `https://api.phimhay.lat/api/movie/filterV2?countries=${encodeURIComponent(countrySlug)}&page=${page}&limit=20`,
      180,
      3400,
      { Referer: 'https://phimhay.lat/', Origin: 'https://phimhay.lat' }
    ),
    fetchFiml4kCatalog({ country: countrySlug, page, limit: 24, timeoutMs: 4200 }),
    fetchAuraflixCatalog({ country: countrySlug, page, limit: 24, excludeAnime: true }),
    fetchHieugaphimCatalog({ country: countrySlug, page, limit: 20, includeExploreBacking: false, timeoutMs: 3600 }),
  ]);

  const nguoncRawItems = [
    ...(Array.isArray(nguoncDataA?.items) ? nguoncDataA.items : []),
    ...(Array.isArray(nguoncDataB?.items) ? nguoncDataB.items : []),
  ];

  const batches: { source: SourceType; items: MovieItem[] }[] = [];
  if (film4kRes.items.length > 0) {
    batches.push({ source: 'film4k', items: filterSafeMovies(film4kRes.items) });
  }
  if (nguoncRawItems.length > 0) {
    batches.push({ source: 'nguonc', items: filterSafeMovies(nguoncRawItems.map(normalizeNguonCItem)) });
  }
  if (auraflixItems.length > 0) {
    batches.push({ source: 'auraflix', items: filterSafeMovies(auraflixItems) });
  }
  if (hieugaphimRes.items.length > 0) {
    batches.push({ source: 'hieugaphim', items: filterSafeMovies(hieugaphimRes.items) });
  }
  if (Array.isArray(vsmovData?.items) && vsmovData.items.length > 0) {
    batches.push({ source: 'vsmov', items: filterSafeMovies(vsmovData.items.map(normalizeVsmovItem)) });
  }
  if (Array.isArray(phimhayData?.result?.items) && phimhayData.result.items.length > 0) {
    batches.push({ source: 'phimhayvip', items: filterSafeMovies(phimhayData.result.items.map(normalizePhimHayItem)) });
  }
  if (Array.isArray(kkData?.data?.items) && kkData.data.items.length > 0) {
    batches.push({ source: 'kkphim', items: filterSafeMovies(kkData.data.items.map(normalizeKKItem)) });
  }

  const merged = mergeMultiSourceCatalogs(batches);
  if (merged.length === 0) return null;

  const kkPag = kkData?.data?.params?.pagination;
  const totalItems = Math.max(
    kkPag?.totalItems || 0,
    nguoncDataA?.paginate?.total_items || 0,
    merged.length * 10
  );
  const totalPages = Math.max(
    1,
    kkPag?.totalPages || kkPag?.pageRanges || Math.ceil(totalItems / 24)
  );

  return {
    status: 'success',
    msg: 'success',
    data: {
      titlePage: kkData?.data?.titlePage || `Quốc Gia: ${countrySlug}`,
      items: merged,
      params: {
        pagination: {
          totalItems,
          totalItemsPerPage: merged.length,
          currentPage: page,
          pageRanges: totalPages,
        },
      },
    },
  };
}

/**
 * 5. Get Movie Detail (KKPhim Direct HLS primary, with parallel OPhim/NguonC fallback + RAM cache & in-flight dedup)
 */
const _detailCache = gStore.detailCache;
const _detailInflight = gStore.detailInflight;
const DETAIL_CACHE_TTL = 5 * 60 * 1000;

export async function getMovieDetail(slug: string, source?: SourceType): Promise<MovieDetailResponse | null> {
  if (
    slug.includes('phim-18') ||
    slug.includes('18-plus') ||
    slug.includes('18-cong') ||
    slug.includes('phim-cap-3') ||
    slug.includes('hentai') ||
    slug.includes('phim-sex')
  ) {
    return null;
  }

  const cacheKey = `${source || 'auto'}:${slug}`;
  const now = Date.now();
  const cached = _detailCache.get(cacheKey);
  if (cached && now < cached.expiry) {
    return cached.data;
  }

  const existingInflight = _detailInflight.get(cacheKey);
  if (existingInflight) {
    return existingInflight;
  }

  const runFetch = async (): Promise<MovieDetailResponse | null> => {
    const fetchKKPhim = async (): Promise<MovieDetailResponse | null> => {
      try {
        const kkData = await fetchRaw<MovieDetailResponse>(`https://phimapi.com/phim/${slug}`, 300);
        if (kkData?.movie) {
          if (isAdultMovie(kkData.movie)) return null;
          kkData.movie.poster_url = getImageUrl(kkData.movie.poster_url, 'kkphim');
          kkData.movie.thumb_url = getImageUrl(kkData.movie.thumb_url, 'kkphim');
          const { tmdbId, imdbId } = extractTmdbImdbIds(kkData.movie);
          if (tmdbId) kkData.movie.tmdbId = tmdbId;
          if (imdbId) kkData.movie.imdbId = imdbId;
          kkData.source = 'kkphim';
          return kkData;
        }
      } catch {}
      return null;
    };

    const parseOPhimDetailPayload = (raw: any): MovieDetailResponse | null => {
      if (!raw) return null;
      // Format A: https://ophim1.com/phim/{slug} -> { status, movie, episodes }
      if (raw.movie && Array.isArray(raw.episodes)) {
        if (isAdultMovie(raw.movie)) return null;
        raw.movie.poster_url = getImageUrl(raw.movie.poster_url, 'ophim');
        raw.movie.thumb_url = getImageUrl(raw.movie.thumb_url, 'ophim');
        const { tmdbId, imdbId } = extractTmdbImdbIds(raw.movie);
        if (tmdbId) raw.movie.tmdbId = tmdbId;
        if (imdbId) raw.movie.imdbId = imdbId;
        raw.source = 'ophim';
        return raw as MovieDetailResponse;
      }
      // Format B: https://ophim1.com/v1/api/phim/{slug} or https://www.ophim.live/v1/api/phim/{slug} -> { data: { item, episodes } }
      const item = raw?.data?.item || raw?.data?.movie;
      const eps = item?.episodes || raw?.data?.episodes;
      if (item && Array.isArray(eps)) {
        if (isAdultMovie(item)) return null;
        const { tmdbId, imdbId } = extractTmdbImdbIds(item);
        const normalizedEpisodes: MovieServer[] = eps
          .map((s: any) => ({
            server_name: String(s.server_name || 'Vietsub #1').replace(/\s+/g, ' ').trim(),
            server_data: (s.server_data || s.items || []).map((ep: any, idx: number) => ({
              name: ep.name || `Tập ${idx + 1}`,
              slug: ep.slug || `tap-${idx + 1}`,
              filename: ep.filename || `${item.name || slug} - ${ep.name || idx + 1}`,
              link_embed: ep.link_embed || ep.embed || '',
              link_m3u8: ep.link_m3u8 || ep.m3u8 || '',
            })),
          }))
          .filter((s: MovieServer) => s.server_data.length > 0);
        return {
          status: true,
          msg: '',
          movie: {
            ...item,
            poster_url: getImageUrl(item.poster_url, 'ophim'),
            thumb_url: getImageUrl(item.thumb_url, 'ophim'),
            ...(tmdbId ? { tmdbId } : {}),
            ...(imdbId ? { imdbId } : {}),
          },
          episodes: normalizedEpisodes,
          source: 'ophim',
        };
      }
      return null;
    };

    const fetchOPhim = async (): Promise<MovieDetailResponse | null> => {
      const endpoints = [
        `https://ophim1.com/phim/${encodeURIComponent(slug)}`,
        `https://ophim1.com/v1/api/phim/${encodeURIComponent(slug)}`,
        `https://www.ophim.live/v1/api/phim/${encodeURIComponent(slug)}`,
      ];
      const results = await Promise.all(
        endpoints.map((url) => fetchRaw<any>(url, 300).catch(() => null))
      );
      for (const raw of results) {
        const parsed = parseOPhimDetailPayload(raw);
        if (parsed && parsed.episodes && parsed.episodes.length > 0) {
          return parsed;
        }
      }
      return null;
    };

    const fetchVsmov = async (): Promise<MovieDetailResponse | null> => {
      try {
        const data = await fetchRaw<MovieDetailResponse>(`https://vsmov.com/api/phim/${slug}`, 300);
        if (data?.movie) {
          if (isAdultMovie(data.movie)) return null;
          const { tmdbId, imdbId } = extractTmdbImdbIds(data.movie);
          if (tmdbId) data.movie.tmdbId = tmdbId;
          if (imdbId) data.movie.imdbId = imdbId;
          if (Array.isArray(data.episodes)) {
            data.episodes = data.episodes.map((srv) => ({
              ...srv,
              server_name: String(srv.server_name || 'Vietsub #1').replace(/\s+/g, ' ').trim(),
            }));
          }
          data.source = 'vsmov';
          return data;
        }
      } catch {}
      return null;
    };

    const fetchNguonC = async (): Promise<MovieDetailResponse | null> => {
      try {
        const nguoncData = await fetchRaw<any>(`https://phim.nguonc.com/api/film/${slug}`, 300);
        if (nguoncData?.movie) {
          const normalized = normalizeNguonCMovieDetail(nguoncData);
          if (normalized && normalized.movie) {
            if (isAdultMovie(normalized.movie)) return null;
            normalized.source = 'nguonc';
            return normalized;
          }
        }
      } catch {}
      return null;
    };

    // Explicit source lookups
    if (source === 'kkphim') return fetchKKPhim();
    if (source === 'ophim') return fetchOPhim();
    if (source === 'vsmov') return fetchVsmov();
    if (source === 'nguonc') return fetchNguonC();

    const hasPlayableEpisodes = (d: MovieDetailResponse | null) =>
      Boolean(d?.episodes && d.episodes.some((s) => s.server_data && s.server_data.length > 0));

    const attachKnownSources = (detail: MovieDetailResponse | null): MovieDetailResponse | null => {
      if (!detail || !detail.movie) return detail;
      const extracted = extractTmdbImdbIds(detail.movie);
      if (extracted.tmdbId && !detail.movie.tmdbId) detail.movie.tmdbId = extracted.tmdbId;
      if (extracted.imdbId && !detail.movie.imdbId) detail.movie.imdbId = extracted.imdbId;

      const rec =
        _slugSourceMap.get(slug.toLowerCase().trim()) ||
        (detail.movie.tmdbId ? _slugSourceMap.get(`tmdb:${detail.movie.tmdbId}`) : undefined) ||
        (detail.movie.imdbId ? _slugSourceMap.get(`imdb:${detail.movie.imdbId.toLowerCase()}`) : undefined);
      if (rec) {
        if (rec.tmdbId && !detail.movie.tmdbId) detail.movie.tmdbId = rec.tmdbId;
        if (rec.imdbId && !detail.movie.imdbId) detail.movie.imdbId = rec.imdbId;
        if (rec.sources.length > 0) {
          const merged = Array.from(
            new Set([...rec.sources, ...(detail.source ? [detail.source] : [])])
          ) as SourceType[];
          detail.movie.sources = merged;
          detail.movie.sourceCount = merged.length;
        }
      } else if (detail.source) {
        detail.movie.sources = [detail.source];
        detail.movie.sourceCount = 1;
      }
      return detail;
    };

    const buildSyntheticDetailFromSource = async (
      src: 'phimhayvip' | 'film4k' | 'phimhd' | 'hieugaphim' | 'auraflix',
      rec?: SlugSourceRecord
    ): Promise<MovieDetailResponse | null> => {
      try {
        const targetSlug = rec?.sourceSlugs?.[src] || slug;
        if (src === 'film4k') {
          const fullF4k = await fetchFiml4kDetailResponse(targetSlug);
          if (fullF4k && fullF4k.episodes.length > 0) {
            return attachKnownSources({ ...fullF4k, source: 'film4k' });
          }
        }
        if (src === 'auraflix') {
          const fullAf = await fetchAuraflixDetailResponse(targetSlug);
          if (fullAf && fullAf.episodes.length > 0) {
            return attachKnownSources({ ...fullAf, source: 'auraflix' });
          }
        }
        const epsRes = await fetchEpisodesFromSource(targetSlug, src, {
          title: rec?.title,
          originName: rec?.originName,
          year: rec?.year,
          mediaType: rec?.type,
        });
        if (!epsRes.ok || epsRes.episodes.length === 0) return null;
        return attachKnownSources({
          status: true,
          msg: 'success',
          source: src,
          movie: {
            _id: targetSlug,
            slug,
            name: rec?.title || slug.replace(/-/g, ' '),
            origin_name: rec?.originName || rec?.title || '',
            poster_url: rec?.poster || 'https://placehold.co/300x450/141414/e50914?text=NUI+PHIM',
            thumb_url: rec?.thumb || rec?.poster || 'https://placehold.co/300x450/141414/e50914?text=NUI+PHIM',
            quality: rec?.quality || (src === 'film4k' ? '4K' : 'FHD'),
            lang: rec?.lang || 'Vietsub',
            year: rec?.year || 2026,
            episode_current: rec?.episodeCurrent || `${epsRes.episodes[0]?.server_data?.length || 1} tập`,
            type: rec?.type === 'movie' ? 'single' : 'series',
          },
          episodes: epsRes.episodes,
        });
      } catch {
        return null;
      }
    };

    // Source-aware instant routing: if catalog sync recorded exact sources for this slug,
    // hit the fastest known HLS source immediately without wasting time on 404 sources!
    const knownRec = _slugSourceMap.get(slug.toLowerCase().trim());
    if (knownRec && knownRec.sources.length > 0 && !knownRec.sources.includes('kkphim')) {
      const fastTasks: Promise<MovieDetailResponse | null>[] = [];
      if (knownRec.sources.includes('vsmov')) {
        const vsSlug = knownRec.sourceSlugs.vsmov || slug;
        fastTasks.push(
          vsSlug === slug
            ? fetchVsmov()
            : fetchRaw<MovieDetailResponse>(`https://vsmov.com/api/phim/${encodeURIComponent(vsSlug)}`, 300, 2400)
                .then((d) => (d?.movie ? { ...d, source: 'vsmov' as const } : null))
                .catch(() => null)
        );
      }
      if (knownRec.sources.includes('nguonc')) {
        const ncSlug = knownRec.sourceSlugs.nguonc || slug;
        fastTasks.push(
          ncSlug === slug
            ? fetchNguonC()
            : fetchRaw<any>(`https://phim.nguonc.com/api/film/${encodeURIComponent(ncSlug)}`, 300, 2400)
                .then((d) => {
                  const n = normalizeNguonCMovieDetail(d);
                  if (n?.movie) n.source = 'nguonc';
                  return n;
                })
                .catch(() => null)
        );
      }
      if (knownRec.sources.includes('film4k')) {
        fastTasks.push(buildSyntheticDetailFromSource('film4k', knownRec));
      }
      if (knownRec.sources.includes('auraflix')) {
        fastTasks.push(buildSyntheticDetailFromSource('auraflix', knownRec));
      }
      if (knownRec.sources.includes('hieugaphim')) {
        fastTasks.push(buildSyntheticDetailFromSource('hieugaphim', knownRec));
      }
      if (knownRec.sources.includes('phimhayvip')) {
        fastTasks.push(buildSyntheticDetailFromSource('phimhayvip', knownRec));
      }
      if (knownRec.sources.includes('phimhd')) {
        fastTasks.push(buildSyntheticDetailFromSource('phimhd', knownRec));
      }

      if (fastTasks.length > 0) {
        const settled = await Promise.all(fastTasks);
        const winner = settled.find((r) => hasPlayableEpisodes(r));
        if (winner) return attachKnownSources(winner);
      }
    }

    // Direct AuraFlix ViCDN slug routing (e.g. tv-345233-1, mv-12345, movie-12345)
    if (/^(?:tv|mv|movie)-\d+/i.test(slug)) {
      const afDirect = await fetchAuraflixDetailResponse(slug);
      if (hasPlayableEpisodes(afDirect)) return attachKnownSources(afDirect);
    }

    // Standard auto mode: race KKPhim (direct HLS primary) + VSMOV + NguonC in parallel
    const kkPromise = fetchKKPhim();
    const vsPromise = fetchVsmov();
    const ncPromise = fetchNguonC();

    const kkRes = await kkPromise;
    if (hasPlayableEpisodes(kkRes)) return attachKnownSources(kkRes);

    const [vsRes, ncRes] = await Promise.all([vsPromise, ncPromise]);
    if (hasPlayableEpisodes(vsRes)) return attachKnownSources(vsRes);
    if (hasPlayableEpisodes(ncRes)) return attachKnownSources(ncRes);

    const [ophimRes, f4kDirectRes, afFallbackRes] = await Promise.all([
      fetchOPhim(),
      fetchFiml4kDetailResponse(slug).catch(() => null),
      fetchAuraflixDetailResponse(slug).catch(() => null),
    ]);
    if (hasPlayableEpisodes(f4kDirectRes)) return attachKnownSources(f4kDirectRes);
    if (hasPlayableEpisodes(afFallbackRes)) return attachKnownSources(afFallbackRes);
    if (hasPlayableEpisodes(ophimRes)) return attachKnownSources(ophimRes);

    return attachKnownSources(kkRes || vsRes || ncRes || f4kDirectRes || afFallbackRes || ophimRes || null);
  };

  const promise = runFetch()
    .then((result) => {
      if (result) {
        if (_detailCache.size > 200) _detailCache.clear();
        _detailCache.set(cacheKey, { data: result, expiry: Date.now() + DETAIL_CACHE_TTL });
      }
      return result;
    })
    .finally(() => {
      _detailInflight.delete(cacheKey);
    });

  _detailInflight.set(cacheKey, promise);
  return promise;
}

/**
 * 6. Search Movies (KKPhim / NguonC) - Filtered Safe
 */
export async function searchMovies(keyword: string, limit: number = 24, page: number = 1): Promise<MovieListResponse | null> {
  const kwLower = keyword.toLowerCase();
  // If search query is explicitly searching for porn / 18+ content, block
  if (ADULT_KEYWORDS.some((kw) => kwLower.includes(kw) && kw.length > 2)) {
    return {
      status: 'success',
      msg: 'success',
      data: {
        titlePage: `Kết quả tìm kiếm: ${keyword}`,
        items: [],
        params: {
          pagination: {
            totalItems: 0,
            totalItemsPerPage: limit,
            currentPage: 1,
            pageRanges: 1,
          },
        },
      },
    };
  }

  // Multi-source parallel search across KKPhim + Film4K + AuraFlix VIP + HieuGaPhim + NguonC + PhimHay VIP
  const [kkData, nguoncData, phimhayData, film4kItems, auraflixItems, hieugaphimItems] = await Promise.all([
    fetchRaw<MovieListResponse>(
      `https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(keyword)}&limit=${limit}&page=${page}`,
      60,
      2400
    ),
    fetchRaw<any>(
      `https://phim.nguonc.com/api/films/search?keyword=${encodeURIComponent(keyword)}&page=${page}`,
      60,
      2000
    ),
    fetchRaw<any>(
      `https://api.phimhay.lat/api/movie/filterV2?q=${encodeURIComponent(keyword)}&page=${page}&limit=${Math.min(limit, 16)}`,
      60,
      2000,
      { Referer: 'https://phimhay.lat/', Origin: 'https://phimhay.lat' }
    ),
    searchFiml4kMovies(keyword, 24, page, 3200),
    searchAuraflixMovies(keyword, 20),
    searchHieugaphim(keyword, 18, page, 3200),
  ]);

  const batches: { source: SourceType; items: MovieItem[] }[] = [];
  if (Array.isArray(kkData?.data?.items) && kkData.data.items.length > 0) {
    batches.push({ source: 'kkphim', items: filterSafeMovies(kkData.data.items.map(normalizeKKItem)) });
  }
  if (film4kItems.length > 0) {
    batches.push({ source: 'film4k', items: filterSafeMovies(film4kItems) });
  }
  if (auraflixItems.length > 0) {
    batches.push({ source: 'auraflix', items: filterSafeMovies(auraflixItems) });
  }
  if (hieugaphimItems.length > 0) {
    batches.push({ source: 'hieugaphim', items: filterSafeMovies(hieugaphimItems) });
  }
  if (Array.isArray(nguoncData?.items) && nguoncData.items.length > 0) {
    batches.push({ source: 'nguonc', items: filterSafeMovies(nguoncData.items.map(normalizeNguonCItem)) });
  }
  if (Array.isArray(phimhayData?.result?.items) && phimhayData.result.items.length > 0) {
    batches.push({ source: 'phimhayvip', items: filterSafeMovies(phimhayData.result.items.map(normalizePhimHayItem)) });
  }

  const merged = mergeMultiSourceCatalogs(batches);
  if (merged.length === 0) return null;

  return {
    status: 'success',
    msg: 'success',
    data: {
      titlePage: `Kết quả tìm kiếm: ${keyword}`,
      items: merged.slice(0, Math.max(limit, 36)),
      params: {
        pagination: {
          totalItems: Math.max(kkData?.data?.params?.pagination?.totalItems || 0, merged.length),
          totalItemsPerPage: limit,
          currentPage: page,
          pageRanges: Math.max(1, kkData?.data?.params?.pagination?.pageRanges || Math.ceil(merged.length / limit)),
        },
      },
    },
  };
}

/**
 * Normalize text for fuzzy title/slug matching across sources (Film4k, PhimHay CMS, PhimHD)
 */
function normalizeMatchText(str: string): string {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cleanDisplayTitleForMatch(rawName: string): string {
  if (!rawName) return '';
  return String(rawName)
    .replace(/\s*-\s*(vietsub|thuyết minh|thuyet minh|lồng tiếng|long tieng|hd|fhd|4k).*$/i, '')
    .replace(/\s*\(\d{4}\)?\s*$/i, '')
    .trim();
}

function extractYearFromString(text: string): number {
  const m = String(text || '').match(/\b(19[5-9]\d|20[0-3]\d)\b/);
  return m ? parseInt(m[1], 10) : 0;
}

async function fetchJsonWithHeaders(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs: number = 7000
): Promise<any | null> {
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        ...headers,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text || (!text.trim().startsWith('{') && !text.trim().startsWith('['))) {
      return null;
    }
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export interface SourceFetchOptions {
  title?: string;
  originName?: string;
  year?: number;
  mediaType?: 'movie' | 'series';
  episode?: string;
  videoId?: string;
  tmdbId?: string;
  imdbId?: string;
  warmup?: boolean;
}

function slugifyText(str: string): string {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const _hlsProbeCache = new Map<string, { ok: boolean; at: number }>();
const HLS_PROBE_TTL = 5 * 60 * 1000;

async function probeHlsAlive(url: string, timeoutMs: number = 2400): Promise<boolean> {
  if (!url || !isSafeHttpUrl(url)) return false;
  const now = Date.now();
  const cached = _hlsProbeCache.get(url);
  if (cached && now - cached.at < HLS_PROBE_TTL) {
    return cached.ok;
  }

  let ok = false;
  try {
    const isPlaylist = /\.m3u8(\?|$)/i.test(url) || /\/playlist\/|\/master\/|\/index\//i.test(url);
    const res = await fetch(url, {
      method: isPlaylist ? 'GET' : 'HEAD',
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, text/plain, */*',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      if (isPlaylist) {
        const text = await res.text();
        ok = text.includes('#EXTM3U');
      } else {
        ok = true;
      }
    }
  } catch {
    ok = false;
  }

  if (_hlsProbeCache.size > 300) {
    _hlsProbeCache.clear();
  }
  _hlsProbeCache.set(url, { ok, at: now });
  return ok;
}

const _embedProbeCache = new Map<string, { ok: boolean; at: number }>();

async function probeEmbedAlive(url: string, timeoutMs: number = 3200): Promise<boolean> {
  if (!url || !isSafeHttpUrl(url)) return false;
  const now = Date.now();
  const cached = _embedProbeCache.get(url);
  if (cached && now - cached.at < HLS_PROBE_TTL) {
    return cached.ok;
  }

  const isTrustedProxyHost = /(hieugaphim\.fun\/api\/motchill-embed|loadvid\.com)/i.test(url);
  let ok = false;
  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      const xfo = (res.headers.get('x-frame-options') || '').toUpperCase();
      const csp = (res.headers.get('content-security-policy') || '').toLowerCase();
      const blockedByXfo = xfo.includes('DENY') || xfo.includes('SAMEORIGIN');
      const faMatch = csp.match(/frame-ancestors\s+([^;]+)/);
      const blockedByCsp = Boolean(
        faMatch &&
          !faMatch[1].includes('*') &&
          !faMatch[1].trim().split(/\s+/).includes('https:')
      );
      ok = !blockedByXfo && !blockedByCsp;
    } else {
      // Explicit HTTP 403/404/410/5xx -> definitely dead/blocked
      ok = false;
    }
  } catch {
    // Only treat timeouts as optimistic on known-good embed proxies (never on blocked hosts like streamc.xyz)
    ok = isTrustedProxyHost;
  }

  if (_embedProbeCache.size > 300) {
    _embedProbeCache.clear();
  }
  _embedProbeCache.set(url, { ok, at: now });
  return ok;
}

/**
 * Adapter 1: HieuGaPhim (https://hieugaphim.fun)
 * Uses daily pass cookie + parallel /api/tophim & /api/motchill + TopPhim search discovery
 * + /api/motchill-embed wrapper for cbplay/cloudbeta/maztoy (bypasses CSP frame-ancestors + blocks ads)
 * + live HLS & embed probing (skips dead 404/403/521/504/SAMEORIGIN hosts) + /api/phim-hdc & KKPhim HLS fallback
 */
function buildHieuGaPhimHeaders(refererPath: string = '/'): Record<string, string> {
  const today = new Date().toISOString().slice(0, 10);
  return {
    Referer: `https://hieugaphim.fun${refererPath}`,
    Origin: 'https://hieugaphim.fun',
    'x-client-platform': 'web',
    Cookie: `xgc_daily_pass=${today}`,
  };
}

function isKnownDeadHieuGaHost(url: string): boolean {
  return /(vevocloud\.com|cachevideo\.com)/i.test(url);
}

function wrapHieuGaEmbedUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || !isSafeHttpUrl(trimmed)) return '';
  // HieuGaPhim wraps cbplay, cloudbeta & maztoycdn via /api/motchill-embed to bypass frame-ancestors & ads
  if (/(cbplay|cloudbeta|maztoycdn|maztoy)/i.test(trimmed)) {
    return `https://hieugaphim.fun/api/motchill-embed?url=${encodeURIComponent(trimmed)}`;
  }
  return trimmed;
}

async function fetchHieuGaByExactSlug(
  candidateSlug: string,
  opts?: SourceFetchOptions
): Promise<MovieServer[]> {
  const safeSlug = encodeURIComponent(candidateSlug);
  const headers = buildHieuGaPhimHeaders(`/movie/${candidateSlug}`);
  const thParams = new URLSearchParams({ slug: candidateSlug });
  if (opts?.title) thParams.set('name', opts.title);
  if (opts?.originName) thParams.set('origin', opts.originName);

  const [motchillData, tophimData] = await Promise.all([
    fetchJsonWithHeaders(`https://hieugaphim.fun/api/motchill?slug=${safeSlug}`, headers, 7000),
    fetchJsonWithHeaders(`https://hieugaphim.fun/api/tophim?${thParams.toString()}`, headers, 7000),
  ]);

  const servers: MovieServer[] = [];

  // 1. Parse /api/tophim detail episodes (if present & title/year/type compatible)
  if (tophimData?.detail && Array.isArray(tophimData.detail.episodes)) {
    const tpMovie = tophimData.detail.movie || tophimData.detail;
    const tpValid =
      (!opts?.title && !opts?.originName) ||
      !(tpMovie?.name || tpMovie?.origin_name) ||
      scoreClassicCandidateMatch(
        {
          name: tpMovie.name || tpMovie.title,
          origin_name: tpMovie.origin_name || tpMovie.originName,
          year: tpMovie.year,
          type: tpMovie.type,
        },
        opts
      ) >= 70;
    if (tpValid) {
      for (const srv of tophimData.detail.episodes) {
        const list = Array.isArray(srv?.server_data) ? srv.server_data : [];
        if (opts?.mediaType === 'movie' && list.length > 2) continue;
        const firstM3u8 =
          list.find((ep: any) => typeof ep?.link_m3u8 === 'string' && ep.link_m3u8)?.link_m3u8 || '';
        const m3u8Alive =
          firstM3u8 && !isKnownDeadHieuGaHost(firstM3u8)
            ? await probeHlsAlive(firstM3u8, 2200)
            : false;

        const eps = list
          .map((ep: any, idx: number) => ({
            name: ep.name || `Tập ${idx + 1}`,
            slug: ep.slug || `tap-${idx + 1}`,
            filename: `${opts?.title || candidateSlug} - ${ep.name || idx + 1}`,
            link_embed: ep.link_embed ? wrapHieuGaEmbedUrl(ep.link_embed) : '',
            link_m3u8: m3u8Alive ? ep.link_m3u8 || '' : '',
          }))
          .filter((ep: any) => ep.link_m3u8 || ep.link_embed);
        if (eps.length > 0) {
          servers.push({
            server_name: `HieuGaPhim TopPhim (${srv.server_name || 'VIP'})`,
            server_data: eps,
          });
        }
      }
    }
  }

  // 2. Parse /api/motchill episodes (verified streamvsmov HLS + verified motchill-embed CloudBeta/MazToy + LoadVid)
  const motchillTitleValid =
    (!opts?.title && !opts?.originName) ||
    !motchillData?.title ||
    scoreClassicCandidateMatch(
      {
        name: motchillData.title,
        origin_name: motchillData.origin_name || motchillData.originName || '',
        year: motchillData.year,
      },
      opts
    ) >= 70;
  const motchillTypeValid =
    opts?.mediaType !== 'movie' ||
    !Array.isArray(motchillData?.episodes) ||
    motchillData.episodes.length <= 2;

  if (
    motchillData?.status &&
    motchillTitleValid &&
    motchillTypeValid &&
    Array.isArray(motchillData.episodes) &&
    motchillData.episodes.length > 0
  ) {
    const extractCandidateM3u8 = (ep: any): string => {
      const streamVsmov: string[] = Array.isArray(ep.streamvsmov) ? ep.streamvsmov : [];
      const allLinks: string[] = Array.isArray(ep.allLinks) ? ep.allLinks : [];
      const vsmovLink = streamVsmov.find(
        (l) => typeof l === 'string' && /\.m3u8/i.test(l) && isSafeHttpUrl(l)
      );
      if (vsmovLink) return vsmovLink;
      const otherGoodLink = allLinks.find(
        (l) =>
          typeof l === 'string' &&
          /\.m3u8/i.test(l) &&
          isSafeHttpUrl(l) &&
          !isKnownDeadHieuGaHost(l)
      );
      return otherGoodLink || '';
    };

    const extractRawSlot = (ep: any, slot: 'cb' | 'lv' | 'mz' | 'sc'): string => {
      const allLinks: string[] = Array.isArray(ep.allLinks) ? ep.allLinks : [];
      if (slot === 'cb') {
        return (
          (typeof ep.cloudbeta === 'string' && ep.cloudbeta.trim()) ||
          allLinks.find((l) => typeof l === 'string' && /(cbplay|cloudbeta)/i.test(l)) ||
          ''
        );
      }
      if (slot === 'lv') {
        return (
          (typeof ep.loadvid === 'string' && ep.loadvid.trim()) ||
          allLinks.find((l) => typeof l === 'string' && /loadvid/i.test(l)) ||
          ''
        );
      }
      if (slot === 'mz') {
        return (
          (typeof ep.maztoy === 'string' && ep.maztoy.trim()) ||
          allLinks.find((l) => typeof l === 'string' && /maztoy/i.test(l)) ||
          ''
        );
      }
      return (
        (typeof ep.streamc === 'string' && ep.streamc.trim()) ||
        allLinks.find((l) => typeof l === 'string' && /streamc\.xyz/i.test(l)) ||
        ''
      );
    };

    // Probe the first episode's candidate HLS and wrapped embeds in parallel so dead 404/403/SAMEORIGIN servers are dropped
    const sampleM3u8 = motchillData.episodes.map(extractCandidateM3u8).find(Boolean) || '';
    const sampleCb = wrapHieuGaEmbedUrl(
      motchillData.episodes.map((ep: any) => extractRawSlot(ep, 'cb')).find(Boolean) || ''
    );
    const sampleLv = wrapHieuGaEmbedUrl(
      motchillData.episodes.map((ep: any) => extractRawSlot(ep, 'lv')).find(Boolean) || ''
    );
    const sampleMz = wrapHieuGaEmbedUrl(
      motchillData.episodes.map((ep: any) => extractRawSlot(ep, 'mz')).find(Boolean) || ''
    );
    const sampleSc = wrapHieuGaEmbedUrl(
      motchillData.episodes.map((ep: any) => extractRawSlot(ep, 'sc')).find(Boolean) || ''
    );

    const [sampleHlsAlive, cbAlive, lvAlive, mzAlive, scAlive] = await Promise.all([
      sampleM3u8 ? probeHlsAlive(sampleM3u8, 2400) : Promise.resolve(false),
      sampleCb ? probeEmbedAlive(sampleCb, 2800) : Promise.resolve(false),
      sampleLv ? probeEmbedAlive(sampleLv, 2800) : Promise.resolve(false),
      sampleMz ? probeEmbedAlive(sampleMz, 2800) : Promise.resolve(false),
      sampleSc ? probeEmbedAlive(sampleSc, 2400) : Promise.resolve(false),
    ]);

    const hlsEps: MovieServer['server_data'] = [];
    const cbEps: MovieServer['server_data'] = [];
    const lvEps: MovieServer['server_data'] = [];
    const mzEps: MovieServer['server_data'] = [];
    const scEps: MovieServer['server_data'] = [];

    for (let i = 0; i < motchillData.episodes.length; i++) {
      const ep = motchillData.episodes[i];
      const epName = ep.name || `Tập ${i + 1}`;
      const epSlug = ep.slug || `tap-${i + 1}`;
      const filename = `${motchillData.title || opts?.title || candidateSlug} - ${epName}`;
      const m3u8Link = sampleHlsAlive ? extractCandidateM3u8(ep) : '';

      const seenEmbeds = new Set<string>();
      const cbUrl = cbAlive ? wrapHieuGaEmbedUrl(extractRawSlot(ep, 'cb')) : '';
      if (cbUrl) seenEmbeds.add(cbUrl);
      const lvRaw = lvAlive ? wrapHieuGaEmbedUrl(extractRawSlot(ep, 'lv')) : '';
      const lvUrl = lvRaw && !seenEmbeds.has(lvRaw) ? lvRaw : '';
      if (lvUrl) seenEmbeds.add(lvUrl);
      const mzRaw = mzAlive ? wrapHieuGaEmbedUrl(extractRawSlot(ep, 'mz')) : '';
      const mzUrl = mzRaw && !seenEmbeds.has(mzRaw) ? mzRaw : '';
      if (mzUrl) seenEmbeds.add(mzUrl);
      const scRaw = scAlive ? wrapHieuGaEmbedUrl(extractRawSlot(ep, 'sc')) : '';
      const scUrl = scRaw && !seenEmbeds.has(scRaw) ? scRaw : '';
      if (scUrl) seenEmbeds.add(scUrl);

      if (m3u8Link) {
        hlsEps.push({ name: epName, slug: epSlug, filename, link_embed: '', link_m3u8: m3u8Link });
      }
      if (cbUrl) {
        cbEps.push({ name: epName, slug: epSlug, filename, link_embed: cbUrl, link_m3u8: '' });
      }
      if (lvUrl) {
        lvEps.push({ name: epName, slug: epSlug, filename, link_embed: lvUrl, link_m3u8: '' });
      }
      if (mzUrl) {
        mzEps.push({ name: epName, slug: epSlug, filename, link_embed: mzUrl, link_m3u8: '' });
      }
      if (scUrl) {
        scEps.push({ name: epName, slug: epSlug, filename, link_embed: scUrl, link_m3u8: '' });
      }
    }

    if (hlsEps.length > 0) {
      servers.unshift({ server_name: 'HieuGaPhim HLS (Trực tiếp)', server_data: hlsEps });
    }
    if (cbEps.length > 0) {
      servers.push({ server_name: 'HieuGaPhim #1 (CloudBeta VIP)', server_data: cbEps });
    }
    if (lvEps.length > 0) {
      servers.push({ server_name: 'HieuGaPhim #2 (LoadVid HD)', server_data: lvEps });
    }
    if (mzEps.length > 0) {
      servers.push({ server_name: 'HieuGaPhim #3 (MazToy VIP)', server_data: mzEps });
    }
    if (scEps.length > 0) {
      servers.push({ server_name: 'HieuGaPhim #4 (StreamC HD)', server_data: scEps });
    }
  }

  return servers;
}

function scoreHieuGaSearchCandidate(
  item: any,
  targets: string[],
  rankIndex: number,
  opts?: SourceFetchOptions
): number {
  const rawSlug = String(item?.slug || '').trim();
  if (!rawSlug) return 0;

  const candYear = Number.parseInt(String(item?.year || ''), 10);
  if (opts?.year && Number.isFinite(candYear) && candYear > 1950 && Math.abs(candYear - opts.year) >= 3) {
    return 0;
  }

  if (opts?.mediaType && item?.type) {
    const candIsMovie = item.type === 'single' || item.type === 'movie';
    if (opts.mediaType === 'movie' && !candIsMovie) return 0;
    if (opts.mediaType === 'series' && candIsMovie) return 0;
  }

  // TopPhim search often puts badge text like "PĐ." in `name` and keeps the real title in `slug`
  const badgeLike = /^(pđ\.?|pd\.?|tm\.?|lt\.?|hd|fhd|4k|vietsub|thuyet minh|full)$/i;
  const rawName = String(item?.name || '').trim();
  const candTexts = [
    rawSlug.replace(/-/g, ' '),
    !badgeLike.test(rawName) ? rawName : '',
    String(item?.title || '').trim(),
    String(item?.origin_name || item?.originName || '').trim(),
  ]
    .map((s) => normalizeMatchText(cleanDisplayTitleForMatch(s)))
    .filter((s) => s.length >= 2);

  let best = 0;
  for (const t of targets) {
    const norm = normalizeMatchText(cleanDisplayTitleForMatch(t));
    if (!norm || norm.length < 2) continue;
    const targetTokens = extractMatchTokens(norm);

    for (const cand of candTexts) {
      if (cand === norm) {
        best = Math.max(best, 100);
        continue;
      }
      if (cand.length >= 5 && norm.length >= 5 && (cand.includes(norm) || norm.includes(cand))) {
        const ratio = Math.min(cand.length, norm.length) / Math.max(cand.length, norm.length);
        if (ratio >= 0.72) {
          best = Math.max(best, 76 + Math.round(ratio * 20));
        }
      }
      const candTokens = extractMatchTokens(cand);
      if (targetTokens.length >= 1 && candTokens.length >= 1) {
        const candSet = new Set(candTokens);
        const hits = targetTokens.filter((w) => candSet.has(w));
        const substantiveHits = hits.filter((w) => !MATCH_STOPWORDS.has(w));
        if (substantiveHits.length > 0) {
          const union = new Set([...targetTokens, ...candTokens]).size;
          const jaccard = hits.length / union;
          if (jaccard >= 0.78 || (hits.length >= 2 && jaccard >= 0.62)) {
            best = Math.max(best, Math.round(jaccard * 95));
          }
        }
      }
    }
  }

  if (best === 0) return 0;
  if (opts?.year && Number.isFinite(candYear) && candYear > 1950) {
    if (candYear === opts.year) best += 8;
    else if (Math.abs(candYear - opts.year) === 1) best += 2;
  }
  return best + Math.max(0, 4 - rankIndex);
}

async function fetchHieuGaPhimEpisodes(
  slug: string,
  opts?: SourceFetchOptions
): Promise<MovieServer[]> {
  // 1. Direct lookup with primary slug
  const directServers = await fetchHieuGaByExactSlug(slug, opts);
  if (directServers.length > 0 && isEpisodeSetCompatibleWithMediaType(directServers, opts)) {
    return directServers;
  }

  const headers = buildHieuGaPhimHeaders('/');
  const triedSlugs = new Set<string>([slug]);

  // 2. Discover alternate slugs via TopPhim search + derived slug variants
  const searchKeywords = Array.from(
    new Set(
      [
        opts?.originName,
        opts?.title,
        opts?.title ? opts.title.split(/[:\-–—]/)[0]?.trim() : '',
        opts?.originName ? opts.originName.split(/[:\-–—]/)[0]?.trim() : '',
      ]
        .map((k) => cleanDisplayTitleForMatch(k || ''))
        .filter((k) => k.length >= 2)
    )
  ).slice(0, 3);

  const searchResults = await Promise.all(
    searchKeywords.map((kw) =>
      fetchJsonWithHeaders(
        `https://hieugaphim.fun/api/tophim?action=search&keyword=${encodeURIComponent(kw)}`,
        headers,
        6000
      )
    )
  );

  const targets = [opts?.title, opts?.originName, slug.replace(/-/g, ' ')].filter(Boolean) as string[];
  const scoredCandidates = new Map<string, number>();

  const variantSlugs = [
    slug.replace(/-(19|20)\d{2}$/, ''),
    slugifyText(opts?.title || ''),
    slugifyText(opts?.originName || ''),
  ].filter((s) => s && !triedSlugs.has(s));
  for (const vs of variantSlugs) {
    scoredCandidates.set(vs, 80);
  }

  for (const res of searchResults) {
    const rawList: any[] = Array.isArray(res)
      ? res
      : Array.isArray(res?.items)
      ? res.items
      : Array.isArray(res?.movies)
      ? res.movies
      : Array.isArray(res?.data?.items)
      ? res.data.items
      : Array.isArray(res?.data)
      ? res.data
      : [];

    rawList.slice(0, 12).forEach((item: any, idx: number) => {
      const candSlug = String(item?.slug || '').trim();
      if (!candSlug || triedSlugs.has(candSlug)) return;
      const sc = scoreHieuGaSearchCandidate(item, targets, idx, opts);
      if (sc >= 78) {
        const prev = scoredCandidates.get(candSlug) || 0;
        if (sc > prev) scoredCandidates.set(candSlug, sc);
      }
    });
  }

  const rankedSlugs = Array.from(scoredCandidates.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([s]) => s)
    .slice(0, 2);

  // Run alternate TopPhim slug probes and PhimHDC fallback in parallel for instant failover
  const parallelFallbackChecks = [
    ...rankedSlugs
      .filter((s) => !triedSlugs.has(s))
      .map((candSlug) => {
        triedSlugs.add(candSlug);
        return fetchHieuGaByExactSlug(candSlug, opts);
      }),
    ...[slug, ...rankedSlugs.slice(0, 1)].map(async (hdcSlug): Promise<MovieServer[]> => {
      const hdcData = await fetchJsonWithHeaders(
        `https://hieugaphim.fun/api/phim-hdc?slug=${encodeURIComponent(hdcSlug)}`,
        headers,
        3500
      );
      if (hdcData && Array.isArray(hdcData.episodes) && hdcData.episodes.length > 0) {
        if (opts?.mediaType === 'movie' && hdcData.episodes.length > 2) return [];
        if ((opts?.title || opts?.originName) && hdcData.title) {
          const hdcScore = scoreClassicCandidateMatch(
            { name: hdcData.title, origin_name: hdcData.origin_name || '', year: hdcData.year },
            opts
          );
          if (hdcScore < 75) return [];
        }
        const eps = hdcData.episodes
          .map((ep: any, idx: number) => ({
            name: ep.name || `Tập ${idx + 1}`,
            slug: ep.slug || `tap-${idx + 1}`,
            filename: `${hdcData.title || hdcSlug} - ${ep.name || idx + 1}`,
            link_embed: wrapHieuGaEmbedUrl(
              ep.embed || ep.link_embed || ep.server1 || ep.server_fhdc || ep.server_hdc || ''
            ),
            link_m3u8:
              typeof (ep.m3u8 || ep.link_m3u8) === 'string' && !isKnownDeadHieuGaHost(ep.m3u8 || ep.link_m3u8)
                ? ep.m3u8 || ep.link_m3u8
                : '',
          }))
          .filter((ep: any) => ep.link_embed || ep.link_m3u8);
        if (eps.length > 0) {
          return [{ server_name: 'HieuGaPhim HDC', server_data: eps }];
        }
      }
      return [];
    }),
  ];

  const parallelResults = await Promise.all(parallelFallbackChecks);
  const firstNonEmpty = parallelResults.find(
    (srvs) => srvs.length > 0 && isEpisodeSetCompatibleWithMediaType(srvs, opts)
  );
  if (firstNonEmpty) return firstNonEmpty;

  // 4. Final fallback: KKPhim HLS mirror — STRICTLY verified via title, year, TMDB/IMDb ID & mediaType
  const kkFallbackSlugs = new Set<string>([slug, ...rankedSlugs.slice(0, 1)]);

  const parseVerifiedKkEpisodes = (kkData: any, fallbackSlug: string): MovieServer[] => {
    if (!kkData?.status || !Array.isArray(kkData.episodes) || kkData.episodes.length === 0) return [];
    if (kkData.movie && isAdultMovie(kkData.movie)) return [];
    if (kkData.movie && (opts?.title || opts?.originName)) {
      const mScore = scoreClassicCandidateMatch(kkData.movie, opts);
      if (mScore < 85) return [];
    }
    const parsed = kkData.episodes
      .map((srv: any) => ({
        server_name: `HieuGaPhim HLS (${srv.server_name || 'Dự phòng'})`,
        server_data: (srv.server_data || [])
          .map((ep: any, idx: number) => ({
            name: ep.name || `Tập ${idx + 1}`,
            slug: ep.slug || `tap-${idx + 1}`,
            filename: ep.filename || `${opts?.title || fallbackSlug} - ${ep.name || idx + 1}`,
            link_embed: ep.link_embed || '',
            link_m3u8: ep.link_m3u8 || '',
          }))
          .filter((ep: any) => ep.link_m3u8 || ep.link_embed),
      }))
      .filter((srv: MovieServer) => srv.server_data.length > 0);
    return isEpisodeSetCompatibleWithMediaType(parsed, opts) ? parsed : [];
  };

  for (const kkSlug of kkFallbackSlugs) {
    const kkData = await fetchJsonWithHeaders(
      `https://phimapi.com/phim/${encodeURIComponent(kkSlug)}`,
      {},
      5500
    );
    const parsed = parseVerifiedKkEpisodes(kkData, kkSlug);
    if (parsed.length > 0) return parsed;
  }

  // If direct KKPhim slug missed, search KKPhim and require strict verified score >= 90
  const kkSearchKw = cleanDisplayTitleForMatch(opts?.originName || opts?.title || '');
  if (kkSearchKw.length >= 2) {
    const kkSearch = await fetchJsonWithHeaders(
      `https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(kkSearchKw)}&limit=8`,
      {},
      5000
    );
    const items: any[] = Array.isArray(kkSearch?.data?.items) ? kkSearch.data.items : [];
    const rankedKk = items
      .filter((it) => it?.slug && !kkFallbackSlugs.has(it.slug) && !isAdultMovie(it))
      .map((it) => ({ it, score: scoreClassicCandidateMatch(it, opts) }))
      .filter((x) => x.score >= 90)
      .sort((a, b) => b.score - a.score);

    for (const cand of rankedKk.slice(0, 2)) {
      const kkData = await fetchJsonWithHeaders(
        `https://phimapi.com/phim/${encodeURIComponent(cand.it.slug)}`,
        {},
        5500
      );
      const parsed = parseVerifiedKkEpisodes(kkData, cand.it.slug);
      if (parsed.length > 0) return parsed;
    }
  }

  return [];
}

/**
 * Adapter 2: Film4K handled via upgraded `@/lib/fiml4k` (https://fiml4k.fun)
 */

/**
 * Adapter 3: PhimHay CMS (https://api.phimhay.lat)
 * Live /api/movie/filterV2 -> /api/movie/seasons -> /api/movie/season/episodes
 * + Dual-path fallback /phim/{slug} -> /v1/api/phim/{slug}
 */
const PHIMHAY_CMS_BASE = 'https://api.phimhay.lat';
const PHIMHAY_CMS_HEADERS: Record<string, string> = {
  Referer: 'https://phimhay.lat/',
  Origin: 'https://phimhay.lat',
};

function classifyPhimHayVersionLabel(verName: string = '', verType: any = null): string {
  const numType = Number(verType);
  if (numType === 3) return 'Thuyết Minh';
  if (numType === 2) return 'Lồng Tiếng';
  const lower = String(verName || '').toLowerCase();
  if (/thuy[eế]t\s*minh|\btm\b/i.test(lower)) return 'Thuyết Minh';
  if (/l[oồ]ng\s*ti[eế]ng|\blt\b|dub/i.test(lower)) return 'Lồng Tiếng';
  return 'Vietsub';
}

async function fetchPhimHayVipEpisodes(
  slug: string,
  opts?: SourceFetchOptions
): Promise<MovieServer[]> {
  const baseUrl = (process.env.PHIMHAY_VIP_API_URL?.trim() || PHIMHAY_CMS_BASE).replace(/\/+$/, '');

  // Helper: fetch seasons + episodes for a RoPhim/PhimHay movie public_id
  const resolveRoPhimMovieEpisodes = async (mId: string, movieTitle: string): Promise<MovieServer[]> => {
    const seasonsRes = await fetchJsonWithHeaders(
      `${baseUrl}/api/movie/seasons?mId=${encodeURIComponent(mId)}`,
      PHIMHAY_CMS_HEADERS,
      8000
    );
    const seasons = Array.isArray(seasonsRes?.result) ? seasonsRes.result : [];
    const firstSeason = seasons[0];
    const sId = firstSeason?._id || firstSeason?.id;
    if (!sId) return [];

    const epsRes = await fetchJsonWithHeaders(
      `${baseUrl}/api/movie/season/episodes?sId=${encodeURIComponent(sId)}&type=1`,
      PHIMHAY_CMS_HEADERS,
      8000
    );
    const epList = Array.isArray(epsRes?.result) ? epsRes.result : [];
    if (epList.length === 0) return [];

    const serverMap = new Map<string, MovieServer['server_data']>();

    for (let idx = 0; idx < epList.length; idx++) {
      const ep = epList[idx];
      const epNum = Number(ep.episode_number || ep.episode_no) || idx + 1;
      const isSingleFull = epList.length === 1 && /^full$/i.test(String(ep.name || ep.title || '').trim());
      const epLabel = isSingleFull ? 'Full' : `Tập ${epNum}`;
      const epSlug = isSingleFull ? 'full' : `tap-${epNum}`;
      const filename = `${movieTitle} - ${epLabel}`;

      const versions = Array.isArray(ep.versions) ? ep.versions : [];
      let pushedAnyForEp = false;

      for (const ver of versions) {
        if (!ver || typeof ver !== 'object') continue;
        const audioLabel = classifyPhimHayVersionLabel(ver.name, ver.type || ver.version);
        const verStreams = Array.isArray(ver.streams) ? ver.streams : [];

        verStreams.forEach((st: any, sIdx: number) => {
          const rawUrl = String(st?.url || st?.path || '').trim();
          if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return;
          const isDirectM3u8 =
            /\.m3u8(\?|$)/i.test(rawUrl) &&
            String(st?.quality || '').toLowerCase() !== 'embed' &&
            !rawUrl.includes('player.phimapi.com/player/?url=');
          const isDirectMp4 = /\.(mp4|mkv|webm)(\?|$)/i.test(rawUrl);
          const stLabel = String(st?.label || `SV${sIdx + 1}`).trim();
          const tabName =
            isDirectM3u8 || isDirectMp4
              ? `PhimHay VIP • ${audioLabel} (${stLabel})`
              : `PhimHay Embed • ${audioLabel} (${stLabel})`;

          if (!serverMap.has(tabName)) serverMap.set(tabName, []);
          serverMap.get(tabName)!.push({
            name: epLabel,
            slug: epSlug,
            filename,
            link_embed: isDirectM3u8 || isDirectMp4 ? '' : rawUrl,
            link_m3u8: isDirectM3u8 || isDirectMp4 ? rawUrl : '',
          });
          pushedAnyForEp = true;
        });
      }

      // Fallback to ep.source_url if versions had no streams
      if (!pushedAnyForEp && typeof ep.source_url === 'string' && /^https?:\/\//i.test(ep.source_url.trim())) {
        const rawUrl = ep.source_url.trim();
        const isM3u8 = /\.m3u8(\?|$)/i.test(rawUrl);
        const tabName = 'PhimHay VIP • Vietsub (HLS)';
        if (!serverMap.has(tabName)) serverMap.set(tabName, []);
        serverMap.get(tabName)!.push({
          name: epLabel,
          slug: epSlug,
          filename,
          link_embed: isM3u8 ? '' : rawUrl,
          link_m3u8: isM3u8 ? rawUrl : '',
        });
      }
    }

    const servers: MovieServer[] = [];
    serverMap.forEach((server_data, server_name) => {
      if (server_data.length > 0) servers.push({ server_name, server_data });
    });

    // Sort direct HLS tabs before Embed tabs, and Thuyết Minh / Lồng Tiếng nicely visible
    servers.sort((a, b) => {
      const aDirect = a.server_data.some((e) => Boolean(e.link_m3u8)) ? 10 : 0;
      const bDirect = b.server_data.some((e) => Boolean(e.link_m3u8)) ? 10 : 0;
      return bDirect - aDirect;
    });
    return servers;
  };

  // Step 1: Search live api.phimhay.lat/api/movie/filterV2 by title & originName
  const queries = Array.from(
    new Set(
      [opts?.title, opts?.originName, slug.replace(/-/g, ' ')]
        .map((q) => cleanDisplayTitleForMatch(q || ''))
        .filter((q) => q.length >= 2)
    )
  ).slice(0, 2);

  const targetNames = [opts?.title, opts?.originName, slug.replace(/-/g, ' ')]
    .map((s) => normalizeMatchText(cleanDisplayTitleForMatch(s || '')))
    .filter((s) => s.length >= 2);
  const targetYear = opts?.year ? Number(opts.year) : 0;

  let bestCandidate: { id: string; title: string; score: number } | null = null;

  const searchResults = await Promise.all(
    queries.map((q) =>
      fetchJsonWithHeaders(
        `${baseUrl}/api/movie/filterV2?q=${encodeURIComponent(q)}&page=1&limit=16`,
        PHIMHAY_CMS_HEADERS,
        8000
      )
    )
  );

  for (const res of searchResults) {
    const rawItems: any[] = Array.isArray(res?.result?.items)
      ? res.result.items
      : Array.isArray(res?.result)
      ? res.result
      : [];

    for (const item of rawItems) {
      const mId = String(item?.public_id || item?._id || item?.id || '').trim();
      if (!mId) continue;

      const itYear = Number(item?.year || 0);
      if (targetYear && itYear && Math.abs(targetYear - itYear) > 1) continue;

      if (opts?.mediaType && item?.type !== undefined && item?.type !== null) {
        const itTypeNum = Number(item.type);
        const itIsMovie = itTypeNum === 1 || item.type === 'single' || item.type === 'movie';
        const itIsSeries = itTypeNum === 2 || item.type === 'series' || item.type === 'tv';
        if (opts.mediaType === 'movie' && itIsSeries) continue;
        if (opts.mediaType === 'series' && itIsMovie) continue;
      }

      const candNames = [item.title, item.name, item.english_title, item.original_title, item.slug]
        .filter(Boolean)
        .map((n: string) => normalizeMatchText(cleanDisplayTitleForMatch(n)));

      let score = 0;
      for (const tn of targetNames) {
        for (const cn of candNames) {
          if (cn === tn) {
            score = Math.max(score, 100);
          } else if (cn.length >= 5 && tn.length >= 5 && (cn.includes(tn) || tn.includes(cn))) {
            const ratio = Math.min(cn.length, tn.length) / Math.max(cn.length, tn.length);
            if (ratio >= 0.72) {
              score = Math.max(score, Math.round(70 + ratio * 25));
            }
          } else {
            const tWords = extractMatchTokens(tn);
            const cWords = extractMatchTokens(cn);
            if (tWords.length >= 2 && cWords.length >= 2) {
              const cSet = new Set(cWords);
              const hits = tWords.filter((w) => cSet.has(w));
              const substantive = hits.filter((w) => !MATCH_STOPWORDS.has(w));
              if (substantive.length > 0) {
                const overlap = hits.length / Math.max(tWords.length, cWords.length);
                if (overlap >= 0.75) score = Math.max(score, Math.round(overlap * 90));
              }
            }
          }
        }
      }

      if (score > 0 && targetYear && itYear && targetYear === itYear) score += 8;
      if (score >= 78 && (!bestCandidate || score > bestCandidate.score)) {
        bestCandidate = {
          id: mId,
          title: String(item.title || item.name || opts?.title || slug),
          score,
        };
      }
    }
  }

  if (bestCandidate) {
    const servers = await resolveRoPhimMovieEpisodes(bestCandidate.id, bestCandidate.title);
    if (servers.length > 0 && isEpisodeSetCompatibleWithMediaType(servers, opts)) return servers;
  }

  // Step 2: Dual-path fallback (/phim/{slug} -> /v1/api/phim/{slug}) with strict title/type verification
  const fallbackUrls = [
    `${baseUrl}/phim/${encodeURIComponent(slug)}`,
    `${baseUrl}/v1/api/phim/${encodeURIComponent(slug)}`,
  ];
  for (const url of fallbackUrls) {
    const data = await fetchJsonWithHeaders(url, PHIMHAY_CMS_HEADERS, 7000);
    if (data?.movie && (opts?.title || opts?.originName)) {
      const mScore = scoreClassicCandidateMatch(data.movie, opts);
      if (mScore < 75) continue;
    }
    const rawEps = Array.isArray(data?.episodes)
      ? data.episodes
      : Array.isArray(data?.movie?.episodes)
      ? data.movie.episodes
      : [];
    if (rawEps.length > 0) {
      const normalized: MovieServer[] = [];
      for (let i = 0; i < rawEps.length; i++) {
        const srv = rawEps[i];
        const list = Array.isArray(srv?.server_data)
          ? srv.server_data
          : Array.isArray(srv?.items)
          ? srv.items
          : [];
        const eps = list
          .map((ep: any, idx: number) => ({
            name: ep.name || `Tập ${idx + 1}`,
            slug: ep.slug || `tap-${idx + 1}`,
            filename: `${opts?.title || slug} - ${ep.name || idx + 1}`,
            link_embed: ep.link_embed || ep.embed || '',
            link_m3u8: ep.link_m3u8 || ep.m3u8 || '',
          }))
          .filter((e: any) => e.link_m3u8 || e.link_embed);
        if (eps.length > 0) {
          normalized.push({
            server_name: `PhimHay VIP (${srv.server_name || `Server ${i + 1}`})`,
            server_data: eps,
          });
        }
      }
      if (normalized.length > 0 && isEpisodeSetCompatibleWithMediaType(normalized, opts)) return normalized;
    }
  }

  return [];
}

/**
 * Adapter 4: PhimHD Stremio Addon (https://phimhd.onrender.com)
 * - Caches /manifest.json for 45 minutes in RAM
 * - Cold-start safe: allows up to 20s timeout when waking Render on first request
 * - Targets global *_all catalogs, scores bilingual VN/EN titles + releaseInfo,
 *   supports deterministic ivy_ fallbacks, tries top 4 candidates, and probes HLS liveness
 *   to filter out dead 404 streams before exposing working streams.
 */
const PHIMHD_BASE = 'https://phimhd.onrender.com';
const PHIMHD_MANIFEST_TTL = 45 * 60 * 1000;
let _phimHdManifestCache: { data: any; fetchedAt: number } | null = null;

async function getPhimHdManifest(timeoutMs: number = 6500): Promise<any | null> {
  const now = Date.now();
  if (_phimHdManifestCache && now - _phimHdManifestCache.fetchedAt < PHIMHD_MANIFEST_TTL) {
    return _phimHdManifestCache.data;
  }
  const data = await fetchJsonWithHeaders(`${PHIMHD_BASE}/manifest.json`, {}, timeoutMs);
  if (data && typeof data === 'object' && Array.isArray(data.catalogs)) {
    _phimHdManifestCache = { data, fetchedAt: now };
    return data;
  }
  return _phimHdManifestCache?.data || null;
}

export async function warmupPhimHd(): Promise<boolean> {
  const m = await getPhimHdManifest(6500);
  return Boolean(m);
}

function toBase64Url(input: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(input, 'utf8').toString('base64url');
  }
  const bytes = new TextEncoder().encode(input);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function buildPhimHdIvyId(slugCandidate: string): string {
  const clean = slugCandidate.replace(/^\/+|\/+$/g, '');
  if (!clean) return '';
  return `ivy_${toBase64Url(`https://rophims.team/phim/${clean}`)}`;
}

function scorePhimHdTitle(
  candidateName: string,
  targets: string[],
  targetYear: number = 0,
  releaseInfo?: string
): number {
  const raw = String(candidateName || '').trim();
  if (!raw) return 0;

  // Extract year from releaseInfo or candidateName (handles unclosed parens like "(2021")
  const candYear =
    extractYearFromString(releaseInfo || '') || extractYearFromString(raw);

  // Strip trailing year parens (both closed "(2024)" and unclosed "(2021")
  const withoutYear = raw.replace(/\s*\(\s*(?:19|20)\d{2}\s*\)?\s*$/g, '').trim();

  // Extract bilingual segments: outside parens (VN) and inside parens (EN/origin)
  const insideSegments: string[] = [];
  const outsideParens = withoutYear
    .replace(/\(([^)]+)\)?/g, (_, inner: string) => {
      const trimmed = String(inner || '').trim();
      if (trimmed && !/^(19|20)\d{2}$/.test(trimmed)) {
        insideSegments.push(trimmed);
      }
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();

  const candidateForms = Array.from(
    new Set(
      [outsideParens, ...insideSegments, withoutYear, raw]
        .map((s) => normalizeMatchText(cleanDisplayTitleForMatch(s)))
        .filter((s) => s.length >= 2)
    )
  );
  if (candidateForms.length === 0) return 0;

  const targetForms = Array.from(
    new Set(
      targets
        .flatMap((t) => [t, t.split(/[:\-–—]/)[0] || ''])
        .map((t) => normalizeMatchText(cleanDisplayTitleForMatch(t)))
        .filter((t) => t.length >= 2)
    )
  );

  let best = 0;
  for (const norm of targetForms) {
    const normTokens = extractMatchTokens(norm);
    for (const cand of candidateForms) {
      if (cand === norm) {
        best = Math.max(best, 100);
        continue;
      }
      if ((cand.includes(norm) || norm.includes(cand)) && Math.min(cand.length, norm.length) >= 5) {
        const ratio = Math.min(cand.length, norm.length) / Math.max(cand.length, norm.length);
        if (ratio >= 0.7) {
          best = Math.max(best, 76 + Math.round(ratio * 20));
        }
      }
      const candTokens = extractMatchTokens(cand);
      if (normTokens.length >= 2 && candTokens.length >= 2) {
        const candSet = new Set(candTokens);
        const hits = normTokens.filter((w) => candSet.has(w));
        const substantive = hits.filter((w) => !MATCH_STOPWORDS.has(w));
        if (substantive.length > 0) {
          const union = new Set([...normTokens, ...candTokens]).size;
          const jaccard = hits.length / union;
          if (jaccard >= 0.72) {
            best = Math.max(best, Math.round(jaccard * 92));
          }
        }
      }
    }
  }

  if (best === 0) return 0;

  if (targetYear && candYear) {
    const diff = Math.abs(targetYear - candYear);
    if (diff === 0) best += 8;
    else if (diff === 1) best += 2;
    else if (diff === 2) best = Math.max(0, best - 30);
    else if (diff >= 3) best = Math.max(0, best - 60);
  }

  return best;
}

function detectPhimHdAudioQuality(rawName: string, rawTitle: string): string {
  const combined = `${rawName || ''} ${rawTitle || ''}`.toLowerCase();
  const audio = /thuy[eế]t\s*minh|\btm\b/i.test(combined)
    ? 'Thuyết Minh'
    : /l[oồ]ng\s*ti[eế]ng|\blt\b|dub/i.test(combined)
    ? 'Lồng Tiếng'
    : 'Vietsub';
  const quality = /\b(2160p|4k|uhd)\b/i.test(combined)
    ? '4K'
    : /\b(1080p|fhd|full\s*hd)\b/i.test(combined)
    ? '1080p'
    : 'HD';
  return `${audio} • ${quality}`;
}

async function fetchPhimHdRawStreams(
  type: 'movie' | 'series',
  streamId: string,
  timeoutMs: number = 15000
): Promise<any[]> {
  const data = await fetchJsonWithHeaders(
    `${PHIMHD_BASE}/stream/${encodeURIComponent(type)}/${encodeURIComponent(streamId)}.json`,
    {},
    timeoutMs
  );
  return Array.isArray(data?.streams) ? data.streams : [];
}

interface ParsedPhimHdStream {
  url: string;
  isDirect: boolean;
  label: string;
  tag: string;
  alive: boolean;
}

async function resolveVerifiedPhimHdStreams(
  rawStreams: any[],
  fallbackTitle: string
): Promise<{ alive: ParsedPhimHdStream[]; all: ParsedPhimHdStream[] }> {
  const seen = new Set<string>();
  const candidates: Array<{ url: string; isDirect: boolean; label: string; tag: string }> = [];

  rawStreams.forEach((st: any, idx: number) => {
    const url = String(st?.url || st?.externalUrl || '').trim();
    if (!url || !isSafeHttpUrl(url) || seen.has(url)) return;
    seen.add(url);
    const isDirect = Boolean(
      st?.url && (/\.m3u8(\?|$)/i.test(url) || /\.(mp4|mkv|webm)(\?|$)/i.test(url) || !st?.externalUrl)
    );
    const tag = detectPhimHdAudioQuality(st.name || '', st.title || st.description || fallbackTitle);
    const label = String(st.title || st.name || `SV${idx + 1}`).replace(/\s+/g, ' ').trim();
    candidates.push({ url, isDirect, label, tag });
  });

  if (candidates.length === 0) return { alive: [], all: [] };

  // Probe direct HLS streams in parallel (up to 6) so expired 404 servers are discarded
  const probed = await Promise.all(
    candidates.slice(0, 6).map(async (c): Promise<ParsedPhimHdStream> => {
      if (!c.isDirect) {
        return { ...c, alive: true };
      }
      const ok = await probeHlsAlive(c.url, 2600);
      return { ...c, alive: ok };
    })
  );

  // Prioritize alive streams (preferring v3.streamvsmov / non-dead hosts)
  const alive = probed.filter((p) => p.alive);
  return { alive, all: probed };
}

function buildPhimHdServersFromStreams(
  streams: ParsedPhimHdStream[],
  epName: string,
  epSlug: string,
  filename: string
): MovieServer[] {
  return streams.map((st, idx) => ({
    server_name: `PhimHD #${idx + 1} (${st.label} · ${st.tag})`,
    server_data: [
      {
        name: epName,
        slug: epSlug,
        filename,
        link_embed: st.isDirect ? '' : st.url,
        link_m3u8: st.isDirect ? st.url : '',
      },
    ],
  }));
}

async function fetchPhimHdEpisodes(
  slug: string,
  opts?: SourceFetchOptions
): Promise<MovieServer[]> {
  // On-demand single videoId resolution for series episodes (triggered when user selects another episode)
  if (opts?.videoId) {
    const cleanVid = opts.videoId.replace(/^phimhd:\/\//, '').trim();
    const targetType = opts.mediaType === 'series' ? 'series' : 'movie';
    let rawStreams = await fetchPhimHdRawStreams(targetType, cleanVid, 15000);
    if (rawStreams.length === 0) {
      rawStreams = await fetchPhimHdRawStreams(
        targetType === 'series' ? 'movie' : 'series',
        cleanVid,
        12000
      );
    }
    const { alive, all } = await resolveVerifiedPhimHdStreams(rawStreams, opts.title || slug);
    const chosen = alive.length > 0 ? alive : all;
    return buildPhimHdServersFromStreams(
      chosen,
      opts.episode ? `Tập ${opts.episode}` : 'Full',
      opts.episode ? `tap-${opts.episode}` : 'full',
      `${opts.title || slug}`
    );
  }

  // Wake Render & load manifest (20s timeout accommodates Render cold start)
  const manifest = await getPhimHdManifest(20000);
  if (!manifest || !Array.isArray(manifest.catalogs)) return [];

  const findSearchCatalog = (t: 'movie' | 'series') => {
    const cats = manifest.catalogs;
    const hasSearch = (c: any) =>
      Array.isArray(c.extra) && c.extra.some((e: any) => e?.name === 'search');
    return (
      cats.find((c: any) => c.type === t && c.id === `ivy_search_${t}_all`) ||
      cats.find((c: any) => c.type === t && hasSearch(c) && /_all$/i.test(String(c.id || ''))) ||
      cats.find((c: any) => c.type === t && hasSearch(c) && /search/i.test(String(c.id || ''))) ||
      cats.find((c: any) => c.type === t && hasSearch(c)) ||
      null
    );
  };

  const movieCat = findSearchCatalog('movie');
  const seriesCat = findSearchCatalog('series');

  // Build up to 3 rich search queries (VN title, EN originName, shortened base title)
  const shortTitle = opts?.title
    ? opts.title.replace(/\s*(?:phần|phan|season|tập|tap)\s*\d+.*$/i, '').split(/[:\-–—]/)[0]?.trim()
    : '';
  const shortOrigin = opts?.originName
    ? opts.originName.replace(/\s*(?:season|part)\s*\d+.*$/i, '').split(/[:\-–—]/)[0]?.trim()
    : '';

  const queries = Array.from(
    new Set(
      [opts?.title, opts?.originName, shortTitle, shortOrigin, slug.replace(/-/g, ' ')]
        .map((q) => cleanDisplayTitleForMatch(q || ''))
        .filter((q) => q.length >= 2)
    )
  ).slice(0, 3);

  const preferredOrder: ('movie' | 'series')[] =
    opts?.mediaType === 'series' ? ['series', 'movie'] : ['movie', 'series'];

  const searchTasks: Promise<{ type: 'movie' | 'series'; metas: any[] }>[] = [];
  for (const t of preferredOrder) {
    const cat = t === 'series' ? seriesCat : movieCat;
    if (!cat?.id) continue;
    for (const q of queries) {
      const url = `${PHIMHD_BASE}/catalog/${encodeURIComponent(t)}/${encodeURIComponent(cat.id)}/search=${encodeURIComponent(q)}.json`;
      searchTasks.push(
        fetchJsonWithHeaders(url, {}, 15000).then((d) => ({
          type: t,
          metas: Array.isArray(d?.metas) ? d.metas : [],
        }))
      );
    }
  }

  const settled = await Promise.all(searchTasks);
  const targets = [opts?.title, opts?.originName, slug.replace(/-/g, ' ')].filter(Boolean) as string[];
  const targetYear = opts?.year ? Number(opts.year) : 0;

  interface PhimHdCandidate {
    id: string;
    name: string;
    type: 'movie' | 'series';
    score: number;
    isDeterministic?: boolean;
  }

  const candidateMap = new Map<string, PhimHdCandidate>();

  for (const group of settled) {
    for (const m of group.metas) {
      if (!m?.id || !m?.name) continue;
      const id = String(m.id);
      const itemType: 'movie' | 'series' = m.type === 'series' ? 'series' : group.type;
      if (opts?.mediaType && itemType !== opts.mediaType) continue;
      const score = scorePhimHdTitle(
        String(m.name),
        targets,
        targetYear,
        typeof m.releaseInfo === 'string' ? m.releaseInfo : undefined
      );
      if (score >= 74) {
        const prev = candidateMap.get(id);
        if (!prev || score > prev.score) {
          candidateMap.set(id, {
            id,
            name: String(m.name),
            type: itemType,
            score,
          });
        }
      }
    }
  }

  // Append deterministic ivy_ IDs only for non-ambiguous long slugs (>= 7 chars)
  const fallbackSlugs = Array.from(
    new Set([slug, slugifyText(opts?.title || ''), slugifyText(opts?.originName || '')].filter((s) => s.length >= 7))
  );
  const primaryType: 'movie' | 'series' = opts?.mediaType === 'series' ? 'series' : 'movie';
  for (const fs of fallbackSlugs) {
    const ivyId = buildPhimHdIvyId(fs);
    if (ivyId && !candidateMap.has(ivyId)) {
      candidateMap.set(ivyId, {
        id: ivyId,
        name: opts?.title || fs,
        type: primaryType,
        score: 48,
        isDeterministic: true,
      });
    }
  }

  const rankedCandidates = Array.from(candidateMap.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  if (rankedCandidates.length === 0) return [];

  let fallbackUnverifiedServers: MovieServer[] = [];

  for (const cand of rankedCandidates) {
    // CASE A: Movie -> fetch /stream/movie/{id}.json and probe liveness
    if (cand.type === 'movie') {
      const rawStreams = await fetchPhimHdRawStreams('movie', cand.id, 15000);
      if (rawStreams.length > 0) {
        const { alive, all } = await resolveVerifiedPhimHdStreams(rawStreams, cand.name);
        if (alive.length > 0) {
          return buildPhimHdServersFromStreams(
            alive,
            'Full',
            'full',
            `${opts?.title || cand.name} - Full`
          );
        }
        if (fallbackUnverifiedServers.length === 0 && all.length > 0) {
          fallbackUnverifiedServers = buildPhimHdServersFromStreams(
            all,
            'Full',
            'full',
            `${opts?.title || cand.name} - Full`
          );
        }
      }
      continue;
    }

    // CASE B: Series -> fetch /meta/series/{id}.json for episode list, then verify active episode stream
    const metaRes = await fetchJsonWithHeaders(
      `${PHIMHD_BASE}/meta/series/${encodeURIComponent(cand.id)}.json`,
      {},
      15000
    );
    const videos: any[] = Array.isArray(metaRes?.meta?.videos) ? metaRes.meta.videos : [];
    if (videos.length === 0) {
      const directRaw = await fetchPhimHdRawStreams('series', cand.id, 12000);
      if (directRaw.length > 0) {
        const { alive, all } = await resolveVerifiedPhimHdStreams(directRaw, cand.name);
        if (alive.length > 0) {
          return buildPhimHdServersFromStreams(
            alive,
            'Tập 1',
            'tap-1',
            `${opts?.title || cand.name} - Tập 1`
          );
        }
        if (fallbackUnverifiedServers.length === 0 && all.length > 0) {
          fallbackUnverifiedServers = buildPhimHdServersFromStreams(
            all,
            'Tập 1',
            'tap-1',
            `${opts?.title || cand.name} - Tập 1`
          );
        }
      }
      continue;
    }

    const wantedEpNum = parseInt(String(opts?.episode || '1').replace(/\D/g, ''), 10) || 1;
    const targetVideo =
      videos.find((v: any) => Number(v.episode) === wantedEpNum) || videos[0];

    const firstRawStreams = targetVideo?.id
      ? await fetchPhimHdRawStreams('series', String(targetVideo.id), 15000)
      : [];

    const { alive, all } = await resolveVerifiedPhimHdStreams(firstRawStreams, cand.name);
    const chosenList = alive.length > 0 ? alive : all;
    const bestFirst = chosenList[0];

    if (!bestFirst) continue;

    // Build episode list: active episode gets verified stream immediately, other episodes carry lazy phimhd:// pointer
    const epItems = videos.map((v: any, idx: number) => {
      const epNum = Number(v.episode) || idx + 1;
      const isResolved = v.id === targetVideo?.id;
      return {
        name: v.title && !/^episode\s+\d+$/i.test(v.title) ? String(v.title) : `Tập ${epNum}`,
        slug: `tap-${epNum}`,
        filename: `${opts?.title || cand.name} - Tập ${epNum}`,
        link_embed: isResolved ? (bestFirst.isDirect ? '' : bestFirst.url) : '',
        link_m3u8: isResolved
          ? bestFirst.isDirect
            ? bestFirst.url
            : ''
          : `phimhd://${String(v.id)}`,
      };
    });

    const seriesResult: MovieServer[] = [
      {
        server_name: `PhimHD Series (${videos.length} tập · ${bestFirst.tag})`,
        server_data: epItems,
      },
    ];

    // If there are additional alive streams for the active episode (e.g., Thuyết Minh + Vietsub), expose them as extra servers
    if (alive.length > 1) {
      alive.slice(1).forEach((extraSt, extraIdx) => {
        seriesResult.push({
          server_name: `PhimHD Series #${extraIdx + 2} (${extraSt.label} · ${extraSt.tag})`,
          server_data: videos.map((v: any, idx: number) => {
            const epNum = Number(v.episode) || idx + 1;
            const isResolved = v.id === targetVideo?.id;
            return {
              name: v.title && !/^episode\s+\d+$/i.test(v.title) ? String(v.title) : `Tập ${epNum}`,
              slug: `tap-${epNum}`,
              filename: `${opts?.title || cand.name} - Tập ${epNum}`,
              link_embed: isResolved ? (extraSt.isDirect ? '' : extraSt.url) : '',
              link_m3u8: isResolved
                ? extraSt.isDirect
                  ? extraSt.url
                  : ''
                : `phimhd://${String(v.id)}`,
            };
          }),
        });
      });
    }

    if (alive.length > 0) {
      return seriesResult;
    }
    if (fallbackUnverifiedServers.length === 0) {
      fallbackUnverifiedServers = seriesResult;
    }
  }

  return fallbackUnverifiedServers;
}

/**
 * Cross-source candidate slug builder & TMDB/IMDb/Title+Year verification helpers
 * Ensures KKPhim, OPhim, VSMOV, and NguonC ALWAYS match movies opened from any catalog (Film4K, AuraFlix, HieuGaPhim, etc.)
 */
function buildCandidateSlugsForClassicSource(
  slug: string,
  source: 'kkphim' | 'ophim' | 'vsmov' | 'nguonc',
  opts?: SourceFetchOptions
): string[] {
  const out: string[] = [];
  const push = (val?: string) => {
    const clean = String(val || '').trim().toLowerCase();
    if (clean && /^[a-z0-9][a-z0-9_-]{0,180}$/.test(clean) && !out.includes(clean)) {
      out.push(clean);
    }
  };

  // 1. Exact per-source slug recorded during catalog merge or TMDB/IMDb lookup
  const rec =
    _slugSourceMap.get(slug.toLowerCase().trim()) ||
    (opts?.tmdbId ? _slugSourceMap.get(`tmdb:${opts.tmdbId}`) : undefined) ||
    (opts?.imdbId ? _slugSourceMap.get(`imdb:${opts.imdbId.toLowerCase()}`) : undefined);
  if (rec?.sourceSlugs?.[source]) {
    push(rec.sourceSlugs[source]);
  }

  // 2. Original URL slug (skip synthetic AuraFlix/Film4K numeric IDs for classic Vietnamese slug APIs)
  if (!/^(?:mv|tv|movie)-\d+/i.test(slug)) {
    push(slug);
  }

  // 3. Vietnamese title slug (e.g. "Người Nhện: Khởi Đầu Mới" -> "nguoi-nhen-khoi-dau-moi")
  const titleSlug = opts?.title ? slugifyText(opts.title) : '';
  push(titleSlug);
  if (titleSlug && opts?.year) {
    push(`${titleSlug}-${opts.year}`);
  }

  // 4. Origin title slug (e.g. "spider-man-brand-new-day")
  const originSlug = opts?.originName ? slugifyText(opts.originName) : '';
  push(originSlug);

  return out;
}

const MATCH_STOPWORDS = new Set([
  'the', 'a', 'an', 'in', 'of', 'to', 'on', 'at', 'by', 'or', 'for', 'and', 'is', 'it', 'as', 'be',
  'la', 'va', 'cua', 'cho', 'tu', 'voi', 'trong', 've', 'mot',
]);

function extractMatchTokens(norm: string): string[] {
  return String(norm || '')
    .split(/\s+/)
    .filter((w) => w.length >= 2 || /^\d+$/.test(w));
}

function isEpisodeSetCompatibleWithMediaType(
  servers: MovieServer[],
  opts?: SourceFetchOptions
): boolean {
  if (!Array.isArray(servers) || servers.length === 0) return false;
  if (opts?.mediaType === 'movie') {
    const maxEps = Math.max(...servers.map((s) => (Array.isArray(s.server_data) ? s.server_data.length : 0)));
    if (maxEps > 2) return false;
  }
  return true;
}

function scoreClassicCandidateMatch(
  cand: {
    name?: string;
    origin_name?: string;
    original_name?: string;
    year?: number | string;
    type?: string;
    tmdb?: { id?: string | number };
    imdb?: { id?: string };
    tmdbId?: string;
    imdbId?: string;
  },
  opts?: SourceFetchOptions
): number {
  if (!opts) return 100;
  const { tmdbId: candTmdb, imdbId: candImdb } = extractTmdbImdbIds(cand);

  // Deterministic ID match (TMDB or IMDb) -> instant 100% confidence
  if (opts.tmdbId && candTmdb && opts.tmdbId === candTmdb) return 1000;
  if (opts.imdbId && candImdb && opts.imdbId.toLowerCase() === candImdb.toLowerCase()) return 1000;
  // Conflicting TMDB/IMDb ID -> hard reject
  if (opts.tmdbId && candTmdb && opts.tmdbId !== candTmdb) return -500;
  if (opts.imdbId && candImdb && opts.imdbId.toLowerCase() !== candImdb.toLowerCase()) return -500;

  const targetTitle = normalizeMovieTitleKey(opts.title);
  const targetOrigin = normalizeMovieTitleKey(opts.originName);
  const candTitle = normalizeMovieTitleKey(cand.name);
  const candOrigin = normalizeMovieTitleKey(cand.origin_name || cand.original_name);

  let score = 0;
  const comparePair = (a: string, b: string) => {
    if (!a || !b) return 0;
    if (a === b) return 140;
    if (a.length >= 6 && b.length >= 6 && (a.includes(b) || b.includes(a))) {
      const ratio = Math.min(a.length, b.length) / Math.max(a.length, b.length);
      if (ratio >= 0.74) return 110;
    }
    const taArr = extractMatchTokens(a);
    const tbArr = extractMatchTokens(b);
    const ta = new Set(taArr);
    const tb = new Set(tbArr);
    if (ta.size === 0 || tb.size === 0) return 0;
    let inter = 0;
    let substantiveInter = 0;
    for (const w of ta) {
      if (tb.has(w)) {
        inter += 1;
        if (!MATCH_STOPWORDS.has(w)) substantiveInter += 1;
      }
    }
    if (substantiveInter === 0) return 0;
    const jaccard = inter / (ta.size + tb.size - inter);
    if (jaccard >= 0.8) return 110;
    if (jaccard >= 0.65 && inter >= 2) return 85;
    return 0;
  };

  score = Math.max(
    comparePair(targetTitle, candTitle),
    comparePair(targetOrigin, candOrigin),
    comparePair(targetTitle, candOrigin),
    comparePair(targetOrigin, candTitle)
  );

  if (score === 0) return 0;

  const candYear = Number.parseInt(String(cand.year || ''), 10);
  if (opts.year && Number.isFinite(candYear) && candYear > 1950) {
    const diff = Math.abs(candYear - opts.year);
    if (diff === 0) score += 30;
    else if (diff === 1) score += 10;
    else if (diff === 2) score -= 35;
    else if (diff >= 3) score -= 110;
  }

  if (opts.mediaType && cand.type) {
    const candIsMovie = cand.type === 'single' || cand.type === 'movie';
    const wantMovie = opts.mediaType === 'movie';
    score += candIsMovie === wantMovie ? 15 : -105;
  }

  return score;
}

function buildSearchKeywordsForOpts(opts?: SourceFetchOptions): string[] {
  const kws: string[] = [];
  const add = (raw?: string) => {
    const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
    if (cleaned.length >= 2 && !kws.includes(cleaned)) kws.push(cleaned);
  };
  add(opts?.title);
  add(opts?.originName);
  // Short prefix before colon (e.g., "Người Nhện: Khởi Đầu Mới" -> "Người Nhện", "Spider-Man: Brand New Day" -> "Spider-Man")
  if (opts?.title && opts.title.includes(':')) add(opts.title.split(':')[0]);
  if (opts?.originName && opts.originName.includes(':')) add(opts.originName.split(':')[0]);
  return kws.slice(0, 3);
}

function recordResolvedSourceSlug(
  canonicalSlug: string,
  source: SourceType,
  resolvedSlug: string,
  opts?: SourceFetchOptions
): void {
  const key = canonicalSlug.toLowerCase().trim();
  const prev =
    _slugSourceMap.get(key) ||
    (opts?.tmdbId ? _slugSourceMap.get(`tmdb:${opts.tmdbId}`) : undefined) ||
    (opts?.imdbId ? _slugSourceMap.get(`imdb:${opts.imdbId.toLowerCase()}`) : undefined);
  const next: SlugSourceRecord = {
    sources: Array.from(new Set([...(prev?.sources || []), source])) as SourceType[],
    sourceSlugs: { ...(prev?.sourceSlugs || {}), [source]: resolvedSlug },
    title: prev?.title || opts?.title,
    originName: prev?.originName || opts?.originName,
    year: prev?.year || opts?.year,
    type: prev?.type || opts?.mediaType,
    tmdbId: prev?.tmdbId || opts?.tmdbId,
    imdbId: prev?.imdbId || opts?.imdbId,
    expiry: Date.now() + STALE_TTL,
  };
  _slugSourceMap.set(key, next);
  if (next.tmdbId) _slugSourceMap.set(`tmdb:${next.tmdbId}`, next);
  if (next.imdbId) _slugSourceMap.set(`imdb:${next.imdbId.toLowerCase()}`, next);
}

function extractPlayableServers(episodes: any[], sourceLabel?: string): MovieServer[] {
  if (!Array.isArray(episodes)) return [];
  return episodes
    .map((s: any) => ({
      server_name: String(s?.server_name || sourceLabel || 'Vietsub #1').replace(/\s+/g, ' ').trim(),
      server_data: (s?.server_data || s?.items || [])
        .filter((ep: any) => ep && (ep.link_m3u8 || ep.m3u8 || ep.link_embed || ep.embed))
        .map((ep: any, idx: number) => ({
          name: ep.name ? String(ep.name) : `Tập ${idx + 1}`,
          slug: String(ep.slug || `tap-${idx + 1}`),
          filename: String(ep.filename || ep.name || `Tập ${idx + 1}`),
          link_embed: String(ep.link_embed || ep.embed || ''),
          link_m3u8: String(ep.link_m3u8 || ep.m3u8 || ''),
        })),
    }))
    .filter((s: MovieServer) => s.server_data.length > 0);
}

async function resolveClassicSourceEpisodes(
  slug: string,
  source: 'kkphim' | 'vsmov' | 'nguonc',
  opts?: SourceFetchOptions
): Promise<{ episodes: MovieServer[]; ok: boolean }> {
  const candidates = buildCandidateSlugsForClassicSource(slug, source, opts);
  const directTrySlugs = candidates.slice(0, 3);

  const fetchDetailBySlug = async (candSlug: string): Promise<{ movie: any; episodes: MovieServer[] } | null> => {
    if (source === 'nguonc') {
      const data = await fetchRaw<any>(`https://phim.nguonc.com/api/film/${encodeURIComponent(candSlug)}`, 300, 4200);
      if (!data?.movie?.episodes || isAdultMovie(data.movie)) return null;
      const eps: MovieServer[] = [];
      for (const s of data.movie.episodes) {
        const sData = (s.items || [])
          .filter((ep: any) => ep && (ep.m3u8 || ep.embed))
          .map((ep: any) => ({
            name: ep.name ? (String(ep.name).startsWith('Tập') ? String(ep.name) : `Tập ${ep.name}`) : 'Full',
            slug: String(ep.slug || `tap-${ep.name}`),
            filename: `${data.movie.name} - ${ep.name}`,
            link_embed: String(ep.embed || ''),
            link_m3u8: String(ep.m3u8 || ''),
          }));
        if (sData.length > 0) {
          eps.push({
            server_name: String(s.server_name || 'Vietsub #1').replace(/\s+/g, ' ').trim(),
            server_data: sData,
          });
        }
      }
      return eps.length > 0 ? { movie: data.movie, episodes: eps } : null;
    }

    const detail = await getMovieDetail(candSlug, source);
    if (!detail?.movie || isAdultMovie(detail.movie)) return null;
    const eps = extractPlayableServers(detail.episodes || []);
    return eps.length > 0 ? { movie: detail.movie, episodes: eps } : null;
  };

  // Phase 1: Try exact/derived slugs directly in parallel (zero search overhead when slug or vi-title matches!)
  if (directTrySlugs.length > 0) {
    const directResults = await Promise.all(
      directTrySlugs.map(async (cSlug) => {
        const res = await fetchDetailBySlug(cSlug).catch(() => null);
        return res ? { cSlug, ...res } : null;
      })
    );
    for (const hit of directResults) {
      if (!hit) continue;
      if (!isEpisodeSetCompatibleWithMediaType(hit.episodes, opts)) continue;
      const score = scoreClassicCandidateMatch(hit.movie, opts);
      const exactSlugMatch = hit.cSlug === slug.toLowerCase().trim();
      const hasMeta = Boolean(opts?.title || opts?.originName);
      if (!hasMeta || (exactSlugMatch && score >= 75) || score >= 85) {
        recordResolvedSourceSlug(slug, source, hit.cSlug, opts);
        return { episodes: hit.episodes, ok: true };
      }
    }
  }

  // Phase 2: Smart Search Fallback with TMDB / IMDb / Normalized Title + Year scoring
  const keywords = buildSearchKeywordsForOpts(opts);
  if (keywords.length === 0) return { episodes: [], ok: false };

  const searchItems: any[] = [];
  const seenSlugs = new Set<string>(directTrySlugs);

  const runSearch = async (kw: string): Promise<any[]> => {
    try {
      if (source === 'kkphim') {
        const d = await fetchRaw<any>(
          `https://phimapi.com/v1/api/tim-kiem?keyword=${encodeURIComponent(kw)}&limit=10`,
          300,
          4200
        );
        return Array.isArray(d?.data?.items) ? d.data.items : [];
      }
      if (source === 'vsmov') {
        const d = await fetchRaw<any>(
          `https://vsmov.com/api/tim-kiem?keyword=${encodeURIComponent(kw)}&limit=10`,
          300,
          4200
        );
        return Array.isArray(d?.items) ? d.items : [];
      }
      const d = await fetchRaw<any>(
        `https://phim.nguonc.com/api/films/search?keyword=${encodeURIComponent(kw)}`,
        300,
        4200
      );
      return Array.isArray(d?.items) ? d.items : [];
    } catch {
      return [];
    }
  };

  const searchBatches = await Promise.all(keywords.slice(0, 2).map((kw) => runSearch(kw)));
  for (const list of searchBatches) {
    for (const item of list) {
      const s = String(item?.slug || '').trim().toLowerCase();
      if (!s || seenSlugs.has(s) || isAdultMovie(item)) continue;
      seenSlugs.add(s);
      searchItems.push(item);
    }
  }

  if (searchItems.length === 0 && keywords[2]) {
    const fallbackList = await runSearch(keywords[2]);
    for (const item of fallbackList) {
      const s = String(item?.slug || '').trim().toLowerCase();
      if (!s || seenSlugs.has(s) || isAdultMovie(item)) continue;
      seenSlugs.add(s);
      searchItems.push(item);
    }
  }

  const ranked = searchItems
    .map((item) => ({ item, score: scoreClassicCandidateMatch(item, opts) }))
    .filter((x) => x.score >= 88)
    .sort((a, b) => b.score - a.score);

  for (const cand of ranked.slice(0, 2)) {
    const candSlug = String(cand.item.slug).trim().toLowerCase();
    const hit = await fetchDetailBySlug(candSlug).catch(() => null);
    if (hit && hit.episodes.length > 0 && isEpisodeSetCompatibleWithMediaType(hit.episodes, opts)) {
      const detailScore = scoreClassicCandidateMatch(hit.movie, opts);
      if (detailScore >= 85) {
        recordResolvedSourceSlug(slug, source, candSlug, opts);
        return { episodes: hit.episodes, ok: true };
      }
    }
  }

  return { episodes: [], ok: false };
}

/**
 * 7. Fetch episodes from a specific source for manual stream switching (with RAM cache & in-flight deduplication)
 */
const _sourceCache = gStore.sourceCache;
const _sourceInflight = gStore.sourceInflight;
const SOURCE_CACHE_TTL = 4 * 60 * 1000;

export async function fetchEpisodesFromSource(
  slug: string,
  source: SourceType,
  opts?: SourceFetchOptions
): Promise<{ episodes: MovieServer[]; ok: boolean }> {
  const canCache = !opts?.videoId;
  const cacheKey = `${source}:${slug}:${opts?.episode || ''}:${opts?.tmdbId || ''}`;
  if (canCache) {
    const cached = _sourceCache.get(cacheKey);
    if (cached && Date.now() < cached.expiry) {
      return cached.res;
    }
    const inflight = _sourceInflight.get(cacheKey);
    if (inflight) return inflight;
  }

  const run = async (): Promise<{ episodes: MovieServer[]; ok: boolean }> => {
    try {
      if (source === 'kkphim' || source === 'vsmov' || source === 'nguonc') {
        return await resolveClassicSourceEpisodes(slug, source, opts);
      }

      if (source === 'hieugaphim') {
        const episodes = await fetchHieuGaPhimEpisodes(slug, opts);
        return { episodes, ok: episodes.length > 0 };
      }

      if (source === 'film4k') {
        const episodes = await fetchFiml4kEpisodesForWatch(slug, opts);
        return { episodes, ok: episodes.length > 0 };
      }

      if (source === 'auraflix') {
        const episodes = await fetchAuraflixEpisodesForWatch(slug, opts);
        return { episodes, ok: episodes.length > 0 };
      }

      if (source === 'phimhayvip') {
        const episodes = await fetchPhimHayVipEpisodes(slug, opts);
        return { episodes, ok: episodes.length > 0 };
      }

      if (source === 'phimhd') {
        const episodes = await fetchPhimHdEpisodes(slug, opts);
        return { episodes, ok: episodes.length > 0 };
      }

      if (source === 'ophim') {
        // 1. Try authentic OPhim origin endpoints across exact & Vietnamese title candidate slugs
        const ophimCandidates = buildCandidateSlugsForClassicSource(slug, 'ophim', opts).slice(0, 2);
        for (const candSlug of ophimCandidates) {
          const directDetail = await getMovieDetail(candSlug, 'ophim');
          if (directDetail && directDetail.episodes && directDetail.episodes.length > 0) {
            if (isAdultMovie(directDetail.movie)) return { episodes: [], ok: false };
            if (!isEpisodeSetCompatibleWithMediaType(directDetail.episodes, opts)) continue;
            const score = scoreClassicCandidateMatch(directDetail.movie, opts);
            const hasMeta = Boolean(opts?.title || opts?.originName);
            if (!hasMeta || (candSlug === slug.toLowerCase().trim() && score >= 75) || score >= 85) {
              recordResolvedSourceSlug(slug, 'ophim', candSlug, opts);
              return { episodes: directDetail.episodes, ok: true };
            }
          }
        }

        // 2. When ophim1.com origin is temporarily stopped, fall back via TMDB/title-matched KKPhim / VSMOV HLS mirror
        const kkMirror = await resolveClassicSourceEpisodes(slug, 'kkphim', opts);
        const mirrorSource = kkMirror.ok ? kkMirror : await resolveClassicSourceEpisodes(slug, 'vsmov', opts);
        if (mirrorSource.ok && mirrorSource.episodes.length > 0) {
          const mirrored: MovieServer[] = mirrorSource.episodes
            .map((srv) => ({
              server_name: `OPhim Mirror (${srv.server_name || 'HLS'})`,
              server_data: (srv.server_data || []).filter((ep) => ep.link_m3u8 || ep.link_embed),
            }))
            .filter((srv) => srv.server_data.length > 0);
          if (mirrored.length > 0) {
            return { episodes: mirrored, ok: true };
          }
        }
        return { episodes: [], ok: false };
      }

      const detail = await getMovieDetail(slug, source);
      if (detail && detail.episodes && detail.episodes.length > 0) {
        if (isAdultMovie(detail.movie)) return { episodes: [], ok: false };
        return { episodes: detail.episodes, ok: true };
      }
      return { episodes: [], ok: false };
    } catch {
      return { episodes: [], ok: false };
    }
  };

  const promise = run()
    .then((res) => {
      if (canCache && res.ok) {
        if (_sourceCache.size > 250) _sourceCache.clear();
        _sourceCache.set(cacheKey, { res, expiry: Date.now() + SOURCE_CACHE_TTL });
      }
      return res;
    })
    .finally(() => {
      if (canCache) _sourceInflight.delete(cacheKey);
    });

  if (canCache) _sourceInflight.set(cacheKey, promise);
  return promise;
}

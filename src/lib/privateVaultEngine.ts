import { PRIVATE_VAULT_SOURCES, PRIVATE_VAULT_CONFIG } from '@/config/privateVaultSources';

export interface PrivateVaultSourceDef {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  format: 'standard-v1' | 'maccms-json';
  baseUrl: string;
  imageBaseUrl?: string;
  timeoutMs?: number;
  authEnvVar?: string;
  authHeaderName?: string;
  authPrefix?: string;
  endpoints: {
    latest?: string;
    list?: string;
    search?: string;
    detail?: string;
    detailFallback?: string;
    categories?: string;
    years?: string;
    codes?: string;
    codeDetail?: string;
    actors?: string;
  };
  queryParams?: {
    page?: string;
    limit?: string;
    keyword?: string;
    category?: string;
    year?: string;
    country?: string;
    type?: string;
    status?: string;
    detailId?: string;
  };
}

export interface PrivateVaultSourcePublicMeta {
  id: string;
  name: string;
  description: string;
  format: 'standard-v1' | 'maccms-json';
  hasSearch: boolean;
  hasCategories: boolean;
  hasYears: boolean;
  hasCodes: boolean;
  hasActors: boolean;
}

export interface PrivateVaultActorItem {
  id: string;
  name: string;
  alias: string;
  avatarUrl: string;
  area: string;
  bio: string;
}

export interface PrivateVaultMovieItem {
  id: string;
  slug: string;
  name: string;
  originName: string;
  posterUrl: string;
  thumbUrl: string;
  year: string;
  quality: string;
  lang: string;
  episodeCurrent: string;
  sourceId: string;
}

export interface PrivateVaultEpisode {
  name: string;
  slug: string;
  m3u8Url: string;
  embedUrl: string;
}

export interface PrivateVaultServer {
  serverName: string;
  episodes: PrivateVaultEpisode[];
}

export interface PrivateVaultDetail {
  id: string;
  slug: string;
  name: string;
  originName: string;
  content: string;
  posterUrl: string;
  thumbUrl: string;
  year: string;
  quality: string;
  lang: string;
  categories: string[];
  actors: string[];
  servers: PrivateVaultServer[];
}

export interface PrivateVaultFilterOption {
  slug: string;
  name: string;
}

const PRIVATE_IPV4_PATTERNS = [
  /^127\./,
  /^10\./,
  /^0\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

/**
 * Validates that an outbound URL is a public http/https URL and blocks
 * loopback, private RFC1918 ranges, link-local metadata endpoints, and local hostnames.
 */
export function isSafePublicHttpUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '::' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.localhost') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80')
    ) {
      return false;
    }
    if (PRIVATE_IPV4_PATTERNS.some((re) => re.test(host))) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function sanitizePlainText(input: unknown, maxLen = 1200): string {
  const str = String(input ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return str.slice(0, maxLen);
}

function resolveSafeAssetUrl(raw: unknown, imageBaseUrl = '', fallbackBaseUrl = ''): string {
  const val = String(raw ?? '').trim();
  if (!val) return '';
  if (/^https?:\/\//i.test(val)) {
    return isSafePublicHttpUrl(val) ? val : '';
  }
  if (val.startsWith('//')) {
    const withProto = `https:${val}`;
    return isSafePublicHttpUrl(withProto) ? withProto : '';
  }
  const base = (imageBaseUrl || fallbackBaseUrl || '').replace(/\/+$/, '');
  if (!base) return '';
  const combined = `${base}/${val.replace(/^\/+/, '')}`;
  return isSafePublicHttpUrl(combined) ? combined : '';
}

function getAllEnabledSources(): PrivateVaultSourceDef[] {
  const list = Array.isArray(PRIVATE_VAULT_SOURCES) ? (PRIVATE_VAULT_SOURCES as PrivateVaultSourceDef[]) : [];
  return list.filter(
    (s) =>
      s &&
      s.enabled === true &&
      typeof s.id === 'string' &&
      s.id.trim().length > 0 &&
      typeof s.baseUrl === 'string' &&
      isSafePublicHttpUrl(s.baseUrl)
  );
}

export function getPrivateVaultConfig() {
  return {
    unlockClicks: Number(PRIVATE_VAULT_CONFIG?.unlockClicks) || 7,
    tapWindowMs: Number(PRIVATE_VAULT_CONFIG?.tapWindowMs) || 3500,
    vaultTitle: String(PRIVATE_VAULT_CONFIG?.vaultTitle || 'Kho Phim Riêng Tư'),
  };
}

export function getPublicVaultSourcesMeta(): PrivateVaultSourcePublicMeta[] {
  return getAllEnabledSources().map((src) => ({
    id: src.id,
    name: sanitizePlainText(src.name || src.id, 60),
    description: sanitizePlainText(src.description || '', 160),
    format: src.format === 'maccms-json' ? 'maccms-json' : 'standard-v1',
    hasSearch: Boolean(src.endpoints?.search),
    hasCategories: Boolean(src.endpoints?.categories),
    hasYears: Boolean(src.endpoints?.years),
    hasCodes: Boolean(src.endpoints?.codes || src.endpoints?.codeDetail),
    hasActors: Boolean(src.endpoints?.actors),
  }));
}

function findEnabledSourceById(sourceId: string): PrivateVaultSourceDef | null {
  if (!sourceId || typeof sourceId !== 'string') return null;
  return getAllEnabledSources().find((s) => s.id === sourceId) || null;
}

function buildEndpointUrl(
  source: PrivateVaultSourceDef,
  endpointPath: string,
  extraQuery: Record<string, string | undefined> = {}
): string | null {
  if (!endpointPath) return null;
  const base = source.baseUrl.replace(/\/+$/, '');
  const full = /^https?:\/\//i.test(endpointPath)
    ? endpointPath
    : `${base}/${endpointPath.replace(/^\/+/, '')}`;

  if (!isSafePublicHttpUrl(full)) return null;

  const url = new URL(full);
  for (const [k, v] of Object.entries(extraQuery)) {
    if (k && v !== undefined && v !== '') {
      url.searchParams.set(k, v);
    }
  }
  return isSafePublicHttpUrl(url.toString()) ? url.toString() : null;
}

async function fetchJsonFromVaultSource(source: PrivateVaultSourceDef, url: string): Promise<any> {
  if (!isSafePublicHttpUrl(url)) {
    throw new Error('Blocked unsafe URL');
  }
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'User-Agent': 'NuiPhim-PrivateVault/1.0',
  };

  if (source.authEnvVar && /^[A-Z0-9_]+$/.test(source.authEnvVar)) {
    const secretVal = process.env[source.authEnvVar];
    if (secretVal) {
      const headerName = source.authHeaderName || 'Authorization';
      const prefix = source.authPrefix ?? 'Bearer ';
      headers[headerName] = `${prefix}${secretVal}`;
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    Math.min(15000, Math.max(3000, Number(source.timeoutMs) || 9000))
  );

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timeout);
  }
}

function extractRawItemsArray(payload: any): any[] {
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload)) return payload;
  const candidates = [
    payload?.data?.items,
    payload?.items,
    payload?.list,
    payload?.movies,
    payload?.data?.list,
    payload?.data?.movies,
    payload?.data?.data,
    payload?.data,
  ];
  for (const c of candidates) {
    if (Array.isArray(c)) return c;
  }
  return [];
}

function extractTotalPages(payload: any, fallbackCount: number, limit: number): number {
  const pageCount =
    Number(payload?.pagecount) ||
    Number(payload?.pagination?.totalPages) ||
    Number(payload?.data?.params?.pagination?.totalPages) ||
    Number(payload?.paginate?.total_page) ||
    Number(payload?.meta?.last_page) ||
    0;
  if (pageCount > 0 && Number.isFinite(pageCount)) return Math.min(500, pageCount);

  const totalItems =
    Number(payload?.total) ||
    Number(payload?.pagination?.totalItems) ||
    Number(payload?.data?.params?.pagination?.totalItems) ||
    Number(payload?.paginate?.total_items) ||
    0;
  if (totalItems > 0 && limit > 0) {
    return Math.min(500, Math.max(1, Math.ceil(totalItems / limit)));
  }
  return fallbackCount >= limit ? 10 : 1;
}

function normalizeListItem(raw: any, source: PrivateVaultSourceDef, idx: number): PrivateVaultMovieItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = sanitizePlainText(raw.vod_id ?? raw._id ?? raw.id ?? raw.slug ?? `item-${idx}`, 120);
  const slug = sanitizePlainText(raw.slug ?? raw.vod_id ?? raw.id ?? raw._id ?? '', 180);
  const name = sanitizePlainText(raw.name ?? raw.vod_name ?? raw.title ?? '', 180);
  if (!name || !slug) return null;

  const originName = sanitizePlainText(
    raw.origin_name ?? raw.vod_en ?? raw.vod_sub ?? raw.original_title ?? '',
    180
  );
  const thumbRaw =
    raw.thumb_url ||
    raw.backdrop_url ||
    raw.vod_pic_thumb ||
    raw.vod_pic_slide ||
    raw.cover_url ||
    raw.banner_url ||
    raw.thumb ||
    raw.poster_url ||
    raw.vod_pic ||
    raw.poster ||
    '';
  const posterRaw = raw.poster_url || raw.vod_pic || raw.poster || raw.thumb_url || raw.thumb || '';
  const thumbUrl = resolveSafeAssetUrl(thumbRaw, source.imageBaseUrl, source.baseUrl);
  const posterUrl = resolveSafeAssetUrl(posterRaw, source.imageBaseUrl, source.baseUrl) || thumbUrl;
  const year = sanitizePlainText(raw.year ?? raw.vod_year ?? '', 12);
  const quality = sanitizePlainText(raw.quality ?? raw.vod_remarks ?? 'HD', 24);
  const lang = sanitizePlainText(raw.lang ?? raw.vod_lang ?? '', 32);
  const episodeCurrent = sanitizePlainText(raw.episode_current ?? raw.vod_remarks ?? '', 40);

  return {
    id,
    slug,
    name,
    originName,
    posterUrl,
    thumbUrl: thumbUrl || posterUrl,
    year,
    quality,
    lang,
    episodeCurrent,
    sourceId: source.id,
  };
}

function parseMacCmsPlayUrls(vodPlayFrom: string, vodPlayUrl: string): PrivateVaultServer[] {
  if (!vodPlayUrl) return [];
  const serverNames = (vodPlayFrom || 'Server 1').split('$$$').map((s) => sanitizePlainText(s, 60) || 'Server');
  const serverGroups = vodPlayUrl.split('$$$');
  const servers: PrivateVaultServer[] = [];

  serverGroups.forEach((group, sIdx) => {
    const episodes: PrivateVaultEpisode[] = [];
    const entries = group.split('#').filter(Boolean);
    entries.forEach((entry, eIdx) => {
      const parts = entry.split('$');
      const epName = parts.length >= 2 ? sanitizePlainText(parts[0], 60) : `Tập ${eIdx + 1}`;
      const rawUrl = (parts.length >= 2 ? parts.slice(1).join('$') : parts[0]).trim();
      if (!isSafePublicHttpUrl(rawUrl)) return;
      const isM3u8 = /\.m3u8(\?|$)/i.test(rawUrl);
      episodes.push({
        name: epName || `Tập ${eIdx + 1}`,
        slug: `ep-${eIdx + 1}`,
        m3u8Url: isM3u8 ? rawUrl : '',
        embedUrl: isM3u8 ? '' : rawUrl,
      });
    });
    if (episodes.length > 0) {
      servers.push({
        serverName: serverNames[sIdx] || `Server ${sIdx + 1}`,
        episodes,
      });
    }
  });
  return servers;
}

function normalizeDetailPayload(
  payload: any,
  source: PrivateVaultSourceDef,
  fallbackSlug: string
): PrivateVaultDetail | null {
  if (!payload || typeof payload !== 'object') return null;

  const movieObj =
    payload?.movie ||
    payload?.data?.item ||
    payload?.data?.movie ||
    (Array.isArray(payload?.list) ? payload.list[0] : null) ||
    (Array.isArray(payload?.data?.items) ? payload.data.items[0] : null) ||
    payload?.data ||
    payload;

  if (!movieObj || typeof movieObj !== 'object') return null;

  const id = sanitizePlainText(movieObj.vod_id ?? movieObj._id ?? movieObj.id ?? fallbackSlug, 120);
  const slug = sanitizePlainText(movieObj.slug ?? movieObj.vod_id ?? fallbackSlug, 180);
  const name = sanitizePlainText(movieObj.name ?? movieObj.vod_name ?? movieObj.title ?? fallbackSlug, 200);
  const originName = sanitizePlainText(movieObj.origin_name ?? movieObj.vod_en ?? movieObj.original_title ?? '', 200);
  const content = sanitizePlainText(movieObj.content ?? movieObj.vod_content ?? movieObj.description ?? '', 2000);
  const thumbRaw =
    movieObj.thumb_url ||
    movieObj.backdrop_url ||
    movieObj.vod_pic_thumb ||
    movieObj.vod_pic_slide ||
    movieObj.cover_url ||
    movieObj.banner_url ||
    movieObj.thumb ||
    movieObj.poster_url ||
    movieObj.vod_pic ||
    movieObj.poster ||
    '';
  const posterRaw =
    movieObj.poster_url || movieObj.vod_pic || movieObj.poster || movieObj.thumb_url || movieObj.thumb || '';
  const thumbUrl = resolveSafeAssetUrl(thumbRaw, source.imageBaseUrl, source.baseUrl);
  const posterUrl = resolveSafeAssetUrl(posterRaw, source.imageBaseUrl, source.baseUrl) || thumbUrl;
  const year = sanitizePlainText(movieObj.year ?? movieObj.vod_year ?? '', 12);
  const quality = sanitizePlainText(movieObj.quality ?? 'HD', 24);
  const lang = sanitizePlainText(movieObj.lang ?? movieObj.vod_lang ?? '', 32);

  const categories: string[] = Array.isArray(movieObj.category)
    ? movieObj.category.map((c: any) => sanitizePlainText(c?.name ?? c, 40)).filter(Boolean)
    : typeof movieObj.type_name === 'string' && movieObj.type_name
    ? [sanitizePlainText(movieObj.type_name, 40)]
    : [];

  const actors: string[] = Array.isArray(movieObj.actor)
    ? movieObj.actor.map((a: any) => sanitizePlainText(a?.name ?? a, 60)).filter(Boolean).slice(0, 12)
    : typeof movieObj.vod_actor === 'string'
    ? movieObj.vod_actor
        .split(',')
        .map((a: string) => sanitizePlainText(a, 60))
        .filter(Boolean)
        .slice(0, 12)
    : [];

  let servers: PrivateVaultServer[] = [];

  // 1) MacCMS vod_play_url format
  if (typeof movieObj.vod_play_url === 'string' && movieObj.vod_play_url.trim()) {
    servers = parseMacCmsPlayUrls(String(movieObj.vod_play_from || ''), movieObj.vod_play_url);
  }

  // 2) Standard episodes array: [{ server_name, server_data: [{ name, slug, link_m3u8, link_embed }] }]
  const rawEpisodes = payload?.episodes || movieObj?.episodes || payload?.data?.episodes;
  if (servers.length === 0 && Array.isArray(rawEpisodes)) {
    for (const srv of rawEpisodes) {
      const sName = sanitizePlainText(srv?.server_name ?? srv?.name ?? 'Server 1', 60);
      const list = Array.isArray(srv?.server_data)
        ? srv.server_data
        : Array.isArray(srv?.items)
        ? srv.items
        : [];
      const eps: PrivateVaultEpisode[] = [];
      list.forEach((ep: any, idx: number) => {
        const m3u8 = String(ep?.link_m3u8 ?? ep?.m3u8 ?? '').trim();
        const embed = String(ep?.link_embed ?? ep?.embed ?? ep?.url ?? '').trim();
        const safeM3u8 = isSafePublicHttpUrl(m3u8) ? m3u8 : '';
        const safeEmbed = isSafePublicHttpUrl(embed) ? embed : '';
        if (!safeM3u8 && !safeEmbed) return;
        eps.push({
          name: sanitizePlainText(ep?.name ?? `Tập ${idx + 1}`, 60),
          slug: sanitizePlainText(ep?.slug ?? `tap-${idx + 1}`, 80),
          m3u8Url: safeM3u8,
          embedUrl: safeEmbed,
        });
      });
      if (eps.length > 0) {
        servers.push({ serverName: sName, episodes: eps });
      }
    }
  }

  // 3) Single direct link fallback
  if (servers.length === 0) {
    const directM3u8 = String(movieObj.link_m3u8 ?? movieObj.m3u8 ?? '').trim();
    const directEmbed = String(movieObj.link_embed ?? movieObj.embed ?? movieObj.video_url ?? '').trim();
    const safeM3u8 = isSafePublicHttpUrl(directM3u8) ? directM3u8 : '';
    const safeEmbed = isSafePublicHttpUrl(directEmbed) ? directEmbed : '';
    if (safeM3u8 || safeEmbed) {
      servers.push({
        serverName: 'Server Mặc Định',
        episodes: [{ name: 'Full', slug: 'full', m3u8Url: safeM3u8, embedUrl: safeEmbed }],
      });
    }
  }

  return {
    id,
    slug,
    name,
    originName,
    content,
    posterUrl,
    thumbUrl: thumbUrl || posterUrl,
    year,
    quality,
    lang,
    categories,
    actors,
    servers,
  };
}

export async function fetchVaultList(opts: {
  sourceId: string;
  page: number;
  limit: number;
  category?: string;
  year?: string;
  country?: string;
  type?: string;
  status?: string;
  code?: string;
}): Promise<{ ok: boolean; items: PrivateVaultMovieItem[]; page: number; totalPages: number; error?: string }> {
  const source = findEnabledSourceById(opts.sourceId);
  if (!source) {
    return { ok: false, items: [], page: 1, totalPages: 1, error: 'Nguồn không tồn tại hoặc chưa bật.' };
  }

  const qp = source.queryParams || {};
  const hasFilter = Boolean(opts.category || opts.year || opts.country || opts.type || opts.status);

  let endpoint = '';
  if (opts.code && source.endpoints?.codeDetail) {
    endpoint = source.endpoints.codeDetail.replace(/\{code\}/g, encodeURIComponent(opts.code));
  } else {
    endpoint =
      (hasFilter ? source.endpoints?.list : source.endpoints?.latest) ||
      source.endpoints?.list ||
      source.endpoints?.latest ||
      '';
  }

  const query: Record<string, string | undefined> = {
    [qp.page || (source.format === 'maccms-json' ? 'pg' : 'page')]: String(opts.page),
    [qp.limit || (source.format === 'maccms-json' ? 'pagesize' : 'limit')]: String(opts.limit),
  };
  if (opts.category) {
    query[qp.category || (source.format === 'maccms-json' ? 't' : 'category')] = opts.category;
  }
  if (opts.year) {
    query[qp.year || 'year'] = opts.year;
  }
  if (opts.country) {
    query[qp.country || 'country'] = opts.country;
  }
  if (opts.type) {
    query[qp.type || 'type'] = opts.type;
  }
  if (opts.status) {
    query[qp.status || 'status'] = opts.status;
  }

  const url = buildEndpointUrl(source, endpoint, query);
  if (!url) {
    return { ok: false, items: [], page: opts.page, totalPages: 1, error: 'Cấu hình endpoint không hợp lệ.' };
  }

  try {
    const data = await fetchJsonFromVaultSource(source, url);
    const rawItems = extractRawItemsArray(data);
    const items = rawItems
      .map((item, idx) => normalizeListItem(item, source, idx))
      .filter((x): x is PrivateVaultMovieItem => Boolean(x));
    const totalPages = extractTotalPages(data, items.length, opts.limit);
    return { ok: true, items, page: opts.page, totalPages };
  } catch (err: any) {
    return {
      ok: false,
      items: [],
      page: opts.page,
      totalPages: 1,
      error: `Không thể kết nối nguồn ${source.name} (${err?.message || 'Timeout'}).`,
    };
  }
}

export async function fetchVaultSearch(opts: {
  sourceId: string;
  keyword: string;
  page: number;
  limit: number;
}): Promise<{ ok: boolean; items: PrivateVaultMovieItem[]; page: number; totalPages: number; error?: string }> {
  const source = findEnabledSourceById(opts.sourceId);
  if (!source) {
    return { ok: false, items: [], page: 1, totalPages: 1, error: 'Nguồn không tồn tại hoặc chưa bật.' };
  }

  const endpoint = source.endpoints?.search || source.endpoints?.list || '';
  const qp = source.queryParams || {};
  const query: Record<string, string | undefined> = {
    [qp.keyword || (source.format === 'maccms-json' ? 'wd' : 'keyword')]: opts.keyword,
    [qp.page || (source.format === 'maccms-json' ? 'pg' : 'page')]: String(opts.page),
    [qp.limit || (source.format === 'maccms-json' ? 'pagesize' : 'limit')]: String(opts.limit),
  };

  const url = buildEndpointUrl(source, endpoint, query);
  if (!url) {
    return { ok: false, items: [], page: opts.page, totalPages: 1, error: 'Nguồn chưa cấu hình endpoint tìm kiếm.' };
  }

  try {
    const data = await fetchJsonFromVaultSource(source, url);
    const rawItems = extractRawItemsArray(data);
    const items = rawItems
      .map((item, idx) => normalizeListItem(item, source, idx))
      .filter((x): x is PrivateVaultMovieItem => Boolean(x));
    const totalPages = extractTotalPages(data, items.length, opts.limit);
    return { ok: true, items, page: opts.page, totalPages };
  } catch (err: any) {
    return {
      ok: false,
      items: [],
      page: opts.page,
      totalPages: 1,
      error: `Lỗi tìm kiếm trên ${source.name} (${err?.message || 'Timeout'}).`,
    };
  }
}

export async function fetchVaultActors(opts: {
  sourceId: string;
  page: number;
  limit: number;
  keyword?: string;
  ids?: string;
}): Promise<{ ok: boolean; actors: PrivateVaultActorItem[]; page: number; totalPages: number; error?: string }> {
  const source = findEnabledSourceById(opts.sourceId);
  if (!source) {
    return { ok: false, actors: [], page: 1, totalPages: 1, error: 'Nguồn không tồn tại hoặc chưa bật.' };
  }
  const endpoint = source.endpoints?.actors || '';
  if (!endpoint) {
    return { ok: false, actors: [], page: 1, totalPages: 1, error: 'Nguồn chưa hỗ trợ danh sách diễn viên.' };
  }

  const query: Record<string, string | undefined> = {
    pg: String(opts.page),
    limit: String(opts.limit),
    at: 'json',
  };
  if (opts.keyword) query.wd = opts.keyword;
  if (opts.ids) query.ids = opts.ids;

  const url = buildEndpointUrl(source, endpoint, query);
  if (!url) {
    return { ok: false, actors: [], page: opts.page, totalPages: 1, error: 'URL diễn viên không hợp lệ.' };
  }

  try {
    const data = await fetchJsonFromVaultSource(source, url);
    const rawList = extractRawItemsArray(data);
    const actors: PrivateVaultActorItem[] = rawList
      .map((raw: any, idx: number): PrivateVaultActorItem | null => {
        if (!raw || typeof raw !== 'object') return null;
        const name = sanitizePlainText(raw.actor_name ?? raw.name ?? raw.title ?? '', 120);
        if (!name) return null;
        const id = sanitizePlainText(raw.actor_id ?? raw.id ?? raw._id ?? `actor-${idx}`, 80);
        const alias = sanitizePlainText(raw.actor_alias ?? raw.actor_en ?? raw.alias ?? '', 120);
        const avatarRaw = raw.actor_pic ?? raw.avatar ?? raw.poster_url ?? raw.image ?? '';
        const avatarUrl = resolveSafeAssetUrl(avatarRaw, source.imageBaseUrl, source.baseUrl);
        const area = sanitizePlainText(raw.actor_area ?? raw.country ?? raw.area ?? '', 60);
        const bio = sanitizePlainText(raw.actor_blurb ?? raw.actor_content ?? raw.bio ?? '', 260);
        return { id, name, alias, avatarUrl, area, bio };
      })
      .filter((x): x is PrivateVaultActorItem => Boolean(x));

    const totalPages = extractTotalPages(data, actors.length, opts.limit);
    return { ok: true, actors, page: opts.page, totalPages };
  } catch (err: any) {
    return {
      ok: false,
      actors: [],
      page: opts.page,
      totalPages: 1,
      error: `Không thể tải danh sách diễn viên (${err?.message || 'Timeout'}).`,
    };
  }
}

export async function fetchVaultMeta(sourceId: string): Promise<{
  ok: boolean;
  categories: PrivateVaultFilterOption[];
  years: string[];
  codes: PrivateVaultFilterOption[];
}> {
  const source = findEnabledSourceById(sourceId);
  if (!source) return { ok: false, categories: [], years: [], codes: [] };

  const categories: PrivateVaultFilterOption[] = [];
  const years: string[] = [];
  const codes: PrivateVaultFilterOption[] = [];

  await Promise.allSettled([
    (async () => {
      if (!source.endpoints?.categories) return;
      const url = buildEndpointUrl(source, source.endpoints.categories);
      if (!url) return;
      const data = await fetchJsonFromVaultSource(source, url);
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.class)
        ? data.class
        : Array.isArray(data?.data?.items)
        ? data.data.items
        : Array.isArray(data?.items)
        ? data.items
        : Array.isArray(data?.data)
        ? data.data
        : [];
      for (const item of list.slice(0, 60)) {
        const slug = sanitizePlainText(item?.slug ?? item?.type_id ?? item?.id ?? '', 80);
        const name = sanitizePlainText(item?.name ?? item?.type_name ?? item?.title ?? '', 60);
        if (slug && name) categories.push({ slug, name });
      }
    })(),
    (async () => {
      if (!source.endpoints?.years) return;
      const url = buildEndpointUrl(source, source.endpoints.years);
      if (!url) return;
      const data = await fetchJsonFromVaultSource(source, url);
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.data?.items)
        ? data.data.items
        : Array.isArray(data?.items)
        ? data.items
        : Array.isArray(data?.data)
        ? data.data
        : [];
      for (const item of list.slice(0, 30)) {
        const y = sanitizePlainText(typeof item === 'object' ? item?.year ?? item?.name ?? item?.slug : item, 10);
        if (/^\d{4}$/.test(y)) years.push(y);
      }
    })(),
    (async () => {
      if (!source.endpoints?.codes) return;
      const url = buildEndpointUrl(source, source.endpoints.codes);
      if (!url) return;
      const data = await fetchJsonFromVaultSource(source, url);
      const list = Array.isArray(data)
        ? data
        : Array.isArray(data?.data?.items)
        ? data.data.items
        : Array.isArray(data?.items)
        ? data.items
        : Array.isArray(data?.codes)
        ? data.codes
        : Array.isArray(data?.data)
        ? data.data
        : [];
      for (const item of list.slice(0, 60)) {
        if (typeof item === 'string') {
          const clean = sanitizePlainText(item, 80);
          if (clean) codes.push({ slug: clean, name: clean });
          continue;
        }
        const slug = sanitizePlainText(item?.slug ?? item?.code ?? item?.id ?? '', 80);
        const name = sanitizePlainText(item?.name ?? item?.title ?? item?.code ?? slug, 80);
        if (slug && name) codes.push({ slug, name });
      }
    })(),
  ]);

  return { ok: true, categories, years, codes };
}

export async function fetchVaultDetail(opts: {
  sourceId: string;
  slug: string;
}): Promise<{ ok: boolean; detail: PrivateVaultDetail | null; error?: string }> {
  const source = findEnabledSourceById(opts.sourceId);
  if (!source) {
    return { ok: false, detail: null, error: 'Nguồn không tồn tại hoặc chưa bật.' };
  }

  const candidateEndpoints = [source.endpoints?.detail, source.endpoints?.detailFallback].filter(
    (ep): ep is string => Boolean(ep && ep.trim())
  );
  if (candidateEndpoints.length === 0) {
    return { ok: false, detail: null, error: 'Nguồn chưa cấu hình endpoint chi tiết phim.' };
  }

  const safeSlug = opts.slug.trim();
  let lastError = 'Timeout';

  for (const rawEndpoint of candidateEndpoints) {
    let url: string | null = null;
    if (rawEndpoint.includes('{slug}') || rawEndpoint.includes('{id}')) {
      const substituted = rawEndpoint
        .replace(/\{slug\}/g, encodeURIComponent(safeSlug))
        .replace(/\{id\}/g, encodeURIComponent(safeSlug));
      url = buildEndpointUrl(source, substituted);
    } else {
      const detailParam = source.queryParams?.detailId || (source.format === 'maccms-json' ? 'ids' : 'slug');
      url = buildEndpointUrl(source, rawEndpoint, { [detailParam]: safeSlug });
    }
    if (!url) continue;

    try {
      const data = await fetchJsonFromVaultSource(source, url);
      const detail = normalizeDetailPayload(data, source, safeSlug);
      if (detail) {
        return { ok: true, detail };
      }
    } catch (err: any) {
      lastError = err?.message || 'Timeout';
    }
  }

  return {
    ok: false,
    detail: null,
    error: `Không tải được chi tiết phim (${lastError}).`,
  };
}

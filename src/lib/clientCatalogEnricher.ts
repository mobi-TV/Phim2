'use client';

import { MovieItem } from '@/types/movie';
import { clientFetchFiml4kCatalog } from '@/lib/fiml4kClientBridge';

export interface CatalogEnrichTarget {
  kind: 'danh-sach' | 'the-loai' | 'quoc-gia';
  slug: string;
  page?: number;
  limit?: number;
}

const CLIENT_ENRICH_TTL_MS = 3 * 60 * 1000;
const nguoncClientCache = new Map<string, { items: MovieItem[]; exp: number }>();

const BLOCKED_ADULT_RE =
  /\b(phim\s*18\+|phim\s*nguoi\s*lon|phim\s*sex|jav|hentai|ecchi|uncensored|av\s*idol|porn|xxx)\b/i;

function normalizeClientTitleKey(raw?: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isClientDubbed(movie: MovieItem): boolean {
  const raw = String(movie.lang || '').toLowerCase();
  return (
    raw.includes('thuyết minh') ||
    raw.includes('thuyet minh') ||
    raw.includes('lồng tiếng') ||
    raw.includes('long tieng') ||
    raw.includes('song ngữ') ||
    /\btm\b|\blt\b/.test(raw)
  );
}

function isClientSingleMovie(movie: MovieItem): boolean {
  const t = String(movie.type || '').toLowerCase();
  if (t === 'single' || t === 'movie') return true;
  if (t === 'series' || t === 'tvshows') return false;
  const ep = String(movie.episode_current || '').toLowerCase();
  if (/tập\s*\d+|tap\s*\d+|\d+\s*\/\s*\d+/i.test(ep)) return false;
  return ep.includes('full') || ep === 'hd' || ep === 'fhd' || ep === '';
}

function isSafeClientMovie(movie: MovieItem): boolean {
  const text = `${movie.name || ''} ${movie.origin_name || ''} ${movie.slug || ''}`;
  return !BLOCKED_ADULT_RE.test(text);
}

function normalizeClientNguonCItem(item: any): MovieItem | null {
  const slug = String(item?.slug || '').trim().toLowerCase();
  const name = String(item?.name || '').trim();
  if (!slug || !name) return null;

  const poster = String(item?.thumb_url || item?.poster_url || '').trim();
  const backdrop = String(item?.poster_url || item?.thumb_url || '').trim();
  const epCur = String(item?.current_episode || item?.episode_current || 'Full').trim();
  const totalEp = Number(item?.total_episodes || 0);
  const isSeries =
    totalEp > 1 || /tập\s*\d+|tap\s*\d+/i.test(epCur) || String(item?.type || '').toLowerCase() === 'series';

  let year = new Date().getFullYear();
  if (item?.year) {
    const parsed = parseInt(String(item.year), 10);
    if (Number.isFinite(parsed) && parsed > 1950) year = parsed;
  } else if (item?.created) {
    const m = String(item.created).match(/\b(19|20)\d{2}\b/);
    if (m) year = parseInt(m[0], 10);
  }

  return {
    _id: `nguonc_${slug}`,
    name,
    slug,
    origin_name: String(item?.original_name || item?.origin_name || name).trim(),
    poster_url: poster,
    thumb_url: backdrop || poster,
    year,
    quality: String(item?.quality || 'HD').trim(),
    lang: String(item?.language || item?.lang || 'Vietsub').trim(),
    episode_current: epCur,
    episode_total: totalEp > 0 ? String(totalEp) : isSeries ? '' : '1',
    type: isSeries ? 'series' : 'single',
    time: String(item?.time || '').trim() || undefined,
    source: 'nguonc',
    sources: ['nguonc'],
    sourceCount: 1,
  };
}

function resolveNguonCApiBase(target: CatalogEnrichTarget): string | null {
  const s = target.slug.toLowerCase().trim();
  if (target.kind === 'the-loai') {
    return `https://phim.nguonc.com/api/films/the-loai/${encodeURIComponent(s)}`;
  }
  if (target.kind === 'quoc-gia') {
    return `https://phim.nguonc.com/api/films/quoc-gia/${encodeURIComponent(s)}`;
  }
  if (s === 'phim-moi-cap-nhat' || s === 'phim-thuyet-minh' || s === 'phim-long-tieng' || s === 'phim-vietsub') {
    return 'https://phim.nguonc.com/api/films/phim-moi-cap-nhat';
  }
  if (s === 'phim-le' || s === 'phim-le-thuyet-minh' || s === 'phim-chieu-rap') {
    return 'https://phim.nguonc.com/api/films/danh-sach/phim-le';
  }
  if (s === 'phim-bo' || s === 'hoat-hinh' || s === 'tv-shows') {
    return `https://phim.nguonc.com/api/films/danh-sach/${s}`;
  }
  if (s === 'phim-bom-tan') {
    return 'https://phim.nguonc.com/api/films/the-loai/hanh-dong';
  }
  return null;
}

/**
 * Direct browser-side NguonC catalog fetch (phim.nguonc.com sets Access-Control-Allow-Origin: *),
 * allowing deployed cloud environments (Vercel) to load NguonC via the viewer's own IP when SSR is Cloudflare-blocked.
 */
export async function clientFetchNguonCCatalog(target: CatalogEnrichTarget): Promise<MovieItem[]> {
  if (typeof window === 'undefined') return [];
  const base = resolveNguonCApiBase(target);
  if (!base) return [];

  const page = Math.max(1, target.page || 1);
  const cacheKey = `${base}:${page}:${target.slug}`;
  const cached = nguoncClientCache.get(cacheKey);
  if (cached && Date.now() < cached.exp) return cached.items;

  const pA = page * 2 - 1;
  const pB = page * 2;
  const fetchOne = async (p: number): Promise<any[]> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    try {
      const res = await fetch(`${base}?page=${p}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data?.items) ? data.items : [];
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  };

  const [listA, listB] = await Promise.all([fetchOne(pA), fetchOne(pB)]);
  let items = [...listA, ...listB]
    .map(normalizeClientNguonCItem)
    .filter((m): m is MovieItem => Boolean(m) && isSafeClientMovie(m));

  const s = target.slug.toLowerCase();
  if (s === 'phim-le-thuyet-minh') {
    items = items.filter((m) => isClientSingleMovie(m) && isClientDubbed(m));
  } else if (s === 'phim-thuyet-minh' || s === 'phim-long-tieng') {
    items = items.filter((m) => isClientDubbed(m));
  } else if (s === 'phim-vietsub') {
    items = items.filter((m) => !isClientDubbed(m));
  } else if (s === 'phim-chieu-rap') {
    items = items.filter((m) => isClientSingleMovie(m));
  }

  nguoncClientCache.set(cacheKey, { items, exp: Date.now() + CLIENT_ENRICH_TTL_MS });
  return items;
}

async function clientFetchFilm4kForTarget(target: CatalogEnrichTarget): Promise<MovieItem[]> {
  const s = target.slug.toLowerCase().trim();
  const page = Math.max(1, target.page || 1);

  if (target.kind === 'the-loai') {
    const res = await clientFetchFiml4kCatalog({ genre: s, page, limit: 20, timeoutMs: 7500 });
    return res.items.filter(isSafeClientMovie);
  }
  if (target.kind === 'quoc-gia') {
    const res = await clientFetchFiml4kCatalog({ country: s, page, limit: 20, timeoutMs: 7500 });
    return res.items.filter(isSafeClientMovie);
  }
  if (s === 'tv-shows') return [];

  const isSingle = s === 'phim-le' || s === 'phim-le-thuyet-minh' || s === 'phim-chieu-rap' || s === 'phim-bom-tan';
  const dubOnly = s === 'phim-thuyet-minh' || s === 'phim-long-tieng' || s === 'phim-le-thuyet-minh';
  const res = await clientFetchFiml4kCatalog({
    category: s === 'phim-bom-tan' || s === 'phim-chieu-rap' ? 'phim-le' : s,
    page,
    limit: 20,
    type: isSingle ? 'movie' : s === 'phim-bo' ? 'tv' : '',
    genre: s === 'hoat-hinh' ? 'hoat-hinh' : s === 'phim-bom-tan' ? 'hanh-dong' : '',
    dubOnly,
    timeoutMs: 7500,
  });

  let items = res.items.filter(isSafeClientMovie);
  if (s === 'phim-vietsub') {
    items = items.filter((m) => !isClientDubbed(m));
  } else if (s === 'phim-le-thuyet-minh') {
    items = items.filter((m) => isClientSingleMovie(m) && isClientDubbed(m));
  }
  return items;
}

function hasSourceInList(movies: MovieItem[], source: 'film4k' | 'nguonc'): boolean {
  return movies.some((m) => m.source === source || (Array.isArray(m.sources) && m.sources.includes(source)));
}

/**
 * Checks whether Film4K or NguonC is absent from an SSR movie list (e.g., when deployed on cloud datacenter IPs
 * that upstream firewalls block). If both are already present, resolves immediately with null (zero overhead).
 * Otherwise fetches ONLY the missing source(s) via the viewer's browser and interleaves them into the list.
 */
export async function clientEnrichMissingSources(
  initialMovies: MovieItem[],
  target: CatalogEnrichTarget
): Promise<MovieItem[] | null> {
  if (typeof window === 'undefined' || !target?.slug) return null;
  const skipSlugs = new Set(['kho-auraflix', 'kho-hieugaphim', 'kho-film4k']);
  if (target.kind === 'danh-sach' && skipSlugs.has(target.slug)) return null;

  const needFilm4k = target.slug !== 'tv-shows' && !hasSourceInList(initialMovies, 'film4k');
  const needNguonC = !hasSourceInList(initialMovies, 'nguonc');

  if (!needFilm4k && !needNguonC) return null;

  const [f4kItems, ncItems] = await Promise.all([
    needFilm4k ? clientFetchFilm4kForTarget(target).catch(() => []) : Promise.resolve([]),
    needNguonC ? clientFetchNguonCCatalog(target).catch(() => []) : Promise.resolve([]),
  ]);

  if (f4kItems.length === 0 && ncItems.length === 0) return null;

  const existingSlugs = new Set<string>();
  const existingTitles = new Set<string>();
  for (const m of initialMovies) {
    if (m.slug) existingSlugs.add(m.slug.toLowerCase().trim());
    const nk = normalizeClientTitleKey(m.name);
    const ok = normalizeClientTitleKey(m.origin_name);
    if (nk) existingTitles.add(nk);
    if (ok) existingTitles.add(ok);
  }

  const dedupeFresh = (list: MovieItem[]): MovieItem[] => {
    const out: MovieItem[] = [];
    for (const m of list) {
      const sl = (m.slug || '').toLowerCase().trim();
      const nk = normalizeClientTitleKey(m.name);
      const ok = normalizeClientTitleKey(m.origin_name);
      if (!sl || existingSlugs.has(sl)) continue;
      if ((nk && existingTitles.has(nk)) || (ok && existingTitles.has(ok))) continue;
      existingSlugs.add(sl);
      if (nk) existingTitles.add(nk);
      if (ok) existingTitles.add(ok);
      out.push(m);
    }
    return out;
  };

  const freshF4k = dedupeFresh(f4kItems);
  const freshNc = dedupeFresh(ncItems);
  if (freshF4k.length === 0 && freshNc.length === 0) return null;

  // Interleave fresh Film4K & NguonC items evenly into the visible slots of initialMovies
  const freshCombined: MovieItem[] = [];
  const maxFresh = Math.max(freshF4k.length, freshNc.length);
  for (let i = 0; i < maxFresh; i++) {
    if (i < freshF4k.length) freshCombined.push(freshF4k[i]);
    if (i < freshNc.length) freshCombined.push(freshNc[i]);
  }

  const merged: MovieItem[] = [];
  let fi = 0;
  let bi = 0;
  const maxFreshInject = target.limit ? Math.min(freshCombined.length, Math.max(6, Math.floor(target.limit * 0.4))) : freshCombined.length;

  while (bi < initialMovies.length || fi < maxFreshInject) {
    // Keep 2 base items then insert 1 fresh Film4K/NguonC item so top cards look diverse and natural
    for (let k = 0; k < 2 && bi < initialMovies.length; k++) {
      merged.push(initialMovies[bi++]);
    }
    if (fi < maxFreshInject) {
      merged.push(freshCombined[fi++]);
    } else if (bi >= initialMovies.length) {
      break;
    }
  }

  return target.limit ? merged.slice(0, target.limit) : merged;
}

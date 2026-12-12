'use client';

import { MovieDetailResponse, MovieItem, MovieServer } from '@/types/movie';
import {
  FIML4K_MIRRORS,
  FIML4K_ORIGIN,
  Fiml4kCatalogOptions,
  Fiml4kCatalogResult,
  COUNTRY_SLUG_TO_FIML4K,
  GENRE_SLUG_TO_FIML4K,
  extractFiml4kHlsSourcePath,
  normalizeFiml4kToMovieItem,
  sanitizeFiml4kSlug,
  validateFiml4kExternalPartUrl,
  validateFiml4kPath,
} from '@/lib/fiml4k';

/**
 * Client-Side Film4K Browser Bridge (Opaque Origin `null`)
 *
 * Why this exists:
 * `fiml4k.fun` / `film4k.pl` block cloud/datacenter server IPs (e.g. Vercel/AWS) AND reject
 * cross-origin browser requests with a foreign `Origin: https://<domain>` header (`SOURCE_BLOCKED`).
 * However, when called from the viewer's own residential browser IP inside a strictly sandboxed
 * `<iframe sandbox="allow-scripts">` (opaque origin `Origin: null`, no cookies, no Referer),
 * both `fiml4k.fun` and `film4k.pl` return HTTP 200 with `Access-Control-Allow-Origin: *`.
 */

interface BridgePending {
  resolve: (val: { ok: boolean; status: number; text: string; buffer?: ArrayBuffer }) => void;
  timer: ReturnType<typeof setTimeout>;
}

const BRIDGE_CHANNEL = 'nuiphim_f4k_bridge_v1';
let bridgeIframe: HTMLIFrameElement | null = null;
let bridgeReady = false;
let bridgeReadyPromise: Promise<void> | null = null;
let bridgeListenerBound = false;
let reqSeq = 0;
const pendingMap = new Map<string, BridgePending>();

// Simple client-side memory cache so repeated page/movie lookups are instant
const clientCatalogCache = new Map<string, { val: Fiml4kCatalogResult; exp: number }>();
const clientWatchCache = new Map<string, { val: any; exp: number }>();
const activeBlobUrls = new Set<string>();

const BRIDGE_SRCDOC = `<!doctype html><html><head><meta charset="utf-8"></head><body><script>
(function(){
  var ALLOWED_HOSTS = { 'fiml4k.fun': 1, 'film4k.pl': 1 };
  function isAllowedUrl(raw){
    try {
      var u = new URL(String(raw || ''));
      if (u.protocol !== 'https:') return false;
      if (!ALLOWED_HOSTS[u.hostname.toLowerCase()]) return false;
      var p = u.pathname || '';
      return p === '/api/home' || p.indexOf('/api/watch/') === 0 || p.indexOf('/api/hls/') === 0 || p.indexOf('/api/parts/') === 0 || p.indexOf('/api/subs/') === 0 || p.indexOf('/tt/') === 0;
    } catch (e) { return false; }
  }
  window.addEventListener('message', function(ev){
    var msg = ev.data;
    if (!msg || msg.ch !== '${BRIDGE_CHANNEL}' || !msg.id || !msg.url) return;
    if (!isAllowedUrl(msg.url)) {
      window.parent.postMessage({ ch: '${BRIDGE_CHANNEL}', id: msg.id, ok: false, status: 400, text: '' }, '*');
      return;
    }
    var mode = msg.binary ? 'binary' : 'text';
    fetch(msg.url, {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store'
    }).then(function(res){
      if (mode === 'binary') {
        return res.arrayBuffer().then(function(buf){
          window.parent.postMessage({ ch: '${BRIDGE_CHANNEL}', id: msg.id, ok: res.ok, status: res.status, text: '', buffer: buf }, '*', [buf]);
        });
      }
      return res.text().then(function(text){
        window.parent.postMessage({ ch: '${BRIDGE_CHANNEL}', id: msg.id, ok: res.ok, status: res.status, text: text }, '*');
      });
    }).catch(function(){
      window.parent.postMessage({ ch: '${BRIDGE_CHANNEL}', id: msg.id, ok: false, status: 0, text: '' }, '*');
    });
  });
  window.parent.postMessage({ ch: '${BRIDGE_CHANNEL}', ready: true }, '*');
})();
</script></body></html>`;

function ensureBridge(): Promise<HTMLIFrameElement | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }

  if (bridgeIframe && bridgeIframe.isConnected && bridgeReady) {
    return Promise.resolve(bridgeIframe);
  }

  if (!bridgeListenerBound) {
    bridgeListenerBound = true;
    window.addEventListener('message', (event: MessageEvent) => {
      if (!bridgeIframe || event.source !== bridgeIframe.contentWindow) return;
      const msg = event.data;
      if (!msg || msg.ch !== BRIDGE_CHANNEL) return;
      if (msg.ready) {
        bridgeReady = true;
        return;
      }
      if (msg.id && pendingMap.has(msg.id)) {
        const entry = pendingMap.get(msg.id)!;
        pendingMap.delete(msg.id);
        clearTimeout(entry.timer);
        entry.resolve({
          ok: Boolean(msg.ok),
          status: Number(msg.status || 0),
          text: typeof msg.text === 'string' ? msg.text : '',
          buffer: msg.buffer instanceof ArrayBuffer ? msg.buffer : undefined,
        });
      }
    });
  }

  if (!bridgeReadyPromise || !bridgeIframe || !bridgeIframe.isConnected) {
    bridgeReady = false;
    bridgeReadyPromise = new Promise<void>((resolve) => {
      const iframe = document.createElement('iframe');
      iframe.setAttribute('sandbox', 'allow-scripts');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.tabIndex = -1;
      iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';
      iframe.srcdoc = BRIDGE_SRCDOC;
      bridgeIframe = iframe;

      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        bridgeReady = true;
        resolve();
      };

      const onReady = (ev: MessageEvent) => {
        if (ev.source === iframe.contentWindow && ev.data?.ch === BRIDGE_CHANNEL && ev.data?.ready) {
          window.removeEventListener('message', onReady);
          done();
        }
      };
      window.addEventListener('message', onReady);
      iframe.addEventListener('load', () => setTimeout(done, 40), { once: true });
      setTimeout(done, 1500);

      (document.body || document.documentElement).appendChild(iframe);
    });
  }

  return bridgeReadyPromise.then(() => bridgeIframe);
}

async function bridgeFetchRaw(
  url: string,
  opts: { timeoutMs?: number; binary?: boolean } = {}
): Promise<{ ok: boolean; status: number; text: string; buffer?: ArrayBuffer }> {
  const iframe = await ensureBridge();
  if (!iframe || !iframe.contentWindow) {
    return { ok: false, status: 0, text: '' };
  }

  const id = `f4k_${Date.now()}_${++reqSeq}`;
  const timeoutMs = Math.max(2500, opts.timeoutMs || 9000);

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingMap.delete(id);
      resolve({ ok: false, status: 0, text: '' });
    }, timeoutMs);

    pendingMap.set(id, { resolve, timer });
    try {
      iframe.contentWindow!.postMessage(
        { ch: BRIDGE_CHANNEL, id, url, binary: Boolean(opts.binary) },
        '*'
      );
    } catch {
      pendingMap.delete(id);
      clearTimeout(timer);
      resolve({ ok: false, status: 0, text: '' });
    }
  });
}

async function bridgeFetchJson(
  pathname: string,
  params: Record<string, string | number> = {},
  timeoutMs = 8500
): Promise<any | null> {
  for (const origin of FIML4K_MIRRORS) {
    const u = new URL(pathname, origin);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') u.searchParams.set(k, String(v));
    }
    const res = await bridgeFetchRaw(u.toString(), { timeoutMs });
    if (res.ok && res.text) {
      try {
        const parsed = JSON.parse(res.text);
        if (parsed && typeof parsed === 'object' && !parsed.error) {
          return parsed;
        }
      } catch {}
    }
  }
  return null;
}

async function bridgeFetchText(validPath: string, timeoutMs = 8000): Promise<string | null> {
  const safePath = validateFiml4kPath(validPath);
  if (!safePath) return null;
  for (const origin of FIML4K_MIRRORS) {
    const res = await bridgeFetchRaw(`${origin}${safePath}`, { timeoutMs });
    if (res.ok && res.text) {
      return res.text;
    }
  }
  return null;
}

export async function bridgeFetchBinary(url: string, timeoutMs = 15000): Promise<ArrayBuffer | null> {
  const res = await bridgeFetchRaw(url, { timeoutMs, binary: true });
  return res.ok && res.buffer ? res.buffer : null;
}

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

function isStrictTitleMatch(
  targetTitle: string,
  targetOrigin: string,
  targetYear: number | string | undefined,
  candVi: string,
  candEn: string,
  candYear: number | string | undefined
): boolean {
  const tYr = parseInt(String(targetYear || '').slice(0, 4), 10);
  const cYr = parseInt(String(candYear || '').slice(0, 4), 10);
  const yearDiff = tYr >= 1950 && cYr >= 1950 ? Math.abs(tYr - cYr) : 0;

  const targets = [normalizeTitleKey(targetTitle), normalizeTitleKey(targetOrigin)].filter((x) => x.length >= 2);
  const cands = [normalizeTitleKey(candVi), normalizeTitleKey(candEn)].filter((x) => x.length >= 2);
  if (targets.length === 0 || cands.length === 0) return false;

  for (const t of targets) {
    for (const c of cands) {
      if (t === c && yearDiff <= 2) return true;
      if (yearDiff <= 1 && t.length >= 5 && c.length >= 5 && (t.includes(c) || c.includes(t))) {
        const ratio = Math.min(t.length, c.length) / Math.max(t.length, c.length);
        if (ratio >= 0.7) return true;
      }
    }
  }
  return false;
}

/**
 * Fetch Film4K catalog directly in the viewer's browser via the Origin:null bridge.
 */
export async function clientFetchFiml4kCatalog(opts: Fiml4kCatalogOptions = {}): Promise<Fiml4kCatalogResult> {
  const safePage = Math.max(1, Number(opts.page) || 1);
  const limit = Math.max(1, Number(opts.limit) || 24);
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
  }

  const cacheKey = `ccat:${JSON.stringify(params)}:lim=${limit}`;
  const cached = clientCatalogCache.get(cacheKey);
  if (cached && Date.now() < cached.exp) return cached.val;

  const data = await bridgeFetchJson('/api/home', params, opts.timeoutMs || 9000);
  if (!data || !Array.isArray(data.list)) {
    return { items: [], total: 0, totalPages: 1, more: false };
  }

  const seen = new Set<string>();
  const items: MovieItem[] = [];
  for (const raw of data.list) {
    const norm = normalizeFiml4kToMovieItem(raw);
    if (!norm || seen.has(norm.slug)) continue;
    seen.add(norm.slug);
    items.push(norm);
    if (items.length >= limit) break;
  }

  const total = Number(data.total || items.length);
  const totalPages = Math.max(1, Math.ceil((total || items.length) / 24));
  const out: Fiml4kCatalogResult = { items, total, totalPages, more: Boolean(data.more) };
  if (items.length > 0) {
    clientCatalogCache.set(cacheKey, { val: out, exp: Date.now() + 5 * 60 * 1000 });
  }
  return out;
}

async function clientFetchWatchRaw(slug: string, forceRefresh = false): Promise<any | null> {
  const cleanSlug = sanitizeFiml4kSlug(slug);
  if (!cleanSlug) return null;
  if (!forceRefresh) {
    const cached = clientWatchCache.get(cleanSlug);
    if (cached && Date.now() < cached.exp) return cached.val;
  }
  const data = await bridgeFetchJson(`/api/watch/${encodeURIComponent(cleanSlug)}`, {}, 9000);
  if (!data || !data.movie) return null;
  clientWatchCache.set(cleanSlug, { val: data, exp: Date.now() + 5 * 60 * 1000 });
  return data;
}

function buildServersFromWatchData(resolvedSlug: string, watch: any, fallbackTitle = ''): MovieServer[] {
  const m = watch.movie;
  const episodesRaw: any[] = Array.isArray(watch.episodes) ? [...watch.episodes] : [];
  const isSeries = m.mediaType === 'tv' || episodesRaw.length > 0;
  const maxH = Number(m.maxHeight || 0);
  const is4k = maxH >= 2000 || /4k|2160/i.test(String(m.maxRes || ''));
  const qualLabel = is4k ? '4K' : maxH >= 1000 ? '1080p' : String(m.maxRes || '1080p');
  const hasDub = Boolean(m.viDub);
  const movieName = String(m.title?.vi || m.title?.en || fallbackTitle || resolvedSlug).trim();

  // Tag with clientBridge=1 so the player immediately resolves HLS via the viewer's browser bridge
  // without wasting a doomed round-trip to a blocked cloud server!
  const buildBridgeHlsUrl = (audioMode: 'vie' | 'orig', s?: number, e?: number) => {
    const qs = new URLSearchParams({
      slug: resolvedSlug,
      audio: audioMode,
      directParts: '1',
      clientBridge: '1',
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
          link_m3u8: buildBridgeHlsUrl(audioMode, sNum, eNum),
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
            link_m3u8: buildBridgeHlsUrl('vie'),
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
          link_m3u8: buildBridgeHlsUrl('orig'),
        },
      ],
    });
  }
  return servers;
}

/**
 * Fetch full MovieDetailResponse from Film4K in the viewer's browser (for WatchFallback when SSR is blocked).
 */
export async function clientFetchFiml4kDetail(slugOrId: string): Promise<MovieDetailResponse | null> {
  const cleanSlug = sanitizeFiml4kSlug(slugOrId);
  if (!cleanSlug) return null;

  const watch = await clientFetchWatchRaw(cleanSlug);
  if (!watch || !watch.movie) return null;

  const baseMovie = normalizeFiml4kToMovieItem(watch.movie);
  if (!baseMovie) return null;

  const episodes = buildServersFromWatchData(cleanSlug, watch, baseMovie.name);
  if (episodes.length === 0) return null;

  return {
    status: true,
    msg: 'ok',
    source: 'film4k',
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
 * Find & fetch Film4K episodes for any movie directly from the viewer's browser
 * when `/api/source?source=film4k` fails due to cloud server IP blocking.
 */
export async function clientFetchFiml4kEpisodesForWatch(
  slug: string,
  opts?: {
    title?: string;
    originName?: string;
    year?: number | string;
    mediaType?: 'movie' | 'series';
  }
): Promise<MovieServer[]> {
  let resolvedSlug = sanitizeFiml4kSlug(slug);
  let watch: any = null;

  if (resolvedSlug) {
    watch = await clientFetchWatchRaw(resolvedSlug);
    if (watch?.movie) {
      const isDirectTv =
        watch.movie.mediaType === 'tv' || (Array.isArray(watch.episodes) && watch.episodes.length > 2);
      const typeMismatch =
        (opts?.mediaType === 'movie' && isDirectTv) ||
        (opts?.mediaType === 'series' && !isDirectTv);
      const vi = String(watch.movie.title?.vi || '');
      const en = String(watch.movie.title?.en || '');
      const titleMismatch =
        Boolean(opts?.title || opts?.originName) &&
        !isStrictTitleMatch(opts?.title || '', opts?.originName || '', opts?.year, vi, en, watch.movie.year);
      if (typeMismatch || titleMismatch) {
        watch = null;
        resolvedSlug = '';
      }
    }
  }

  if (!watch && opts?.originName) {
    const slugCands = Array.from(
      new Set(
        [
          sanitizeFiml4kSlug(slugifyText(stripSeasonAndYearSuffix(opts.originName))),
          sanitizeFiml4kSlug(slugifyText(opts.originName)),
        ].filter((s) => s && s !== resolvedSlug)
      )
    );
    for (const candSlug of slugCands) {
      const w2 = await clientFetchWatchRaw(candSlug);
      if (w2?.movie) {
        const isTv2 = w2.movie.mediaType === 'tv' || (Array.isArray(w2.episodes) && w2.episodes.length > 2);
        if (opts.mediaType === 'movie' && isTv2) continue;
        if (opts.mediaType === 'series' && !isTv2) continue;
        const vi = String(w2.movie.title?.vi || '');
        const en = String(w2.movie.title?.en || '');
        if (isStrictTitleMatch(opts.title || '', opts.originName, opts.year, vi, en, w2.movie.year)) {
          watch = w2;
          resolvedSlug = candSlug;
          break;
        }
      }
    }
  }

  if (!watch && (opts?.originName || opts?.title)) {
    const queries = Array.from(
      new Set(
        [
          stripSeasonAndYearSuffix(opts.originName || ''),
          opts.originName || '',
          stripSeasonAndYearSuffix(opts.title || ''),
        ]
          .map((q) => q.trim())
          .filter((q) => q.length >= 2)
      )
    ).slice(0, 2);

    for (const q of queries) {
      const searchRes = await bridgeFetchJson('/api/home', { q, page: 1 }, 7000);
      const list: any[] = Array.isArray(searchRes?.list) ? searchRes.list : [];
      const matched = list.find((item) => {
        const isTv = item?.mediaType === 'tv' || Number(item?.epTotal || 0) > 1;
        if (opts.mediaType === 'series' && !isTv) return false;
        if (opts.mediaType === 'movie' && isTv) return false;
        return isStrictTitleMatch(
          opts.title || '',
          opts.originName || '',
          opts.year,
          String(item?.title?.vi || ''),
          String(item?.title?.en || ''),
          item?.year
        );
      });
      const mSlug = sanitizeFiml4kSlug(matched?.slug || '');
      if (mSlug) {
        const w3 = await clientFetchWatchRaw(mSlug);
        if (w3?.movie) {
          watch = w3;
          resolvedSlug = mSlug;
          break;
        }
      }
    }
  }

  if (!watch || !watch.movie || !resolvedSlug) return [];
  return buildServersFromWatchData(resolvedSlug, watch, opts?.title || '');
}

/**
 * Revoke previously generated client-side Film4K Blob URLs when unmounting or switching episodes.
 */
export function revokeFiml4kBlobUrls(urls: string[]) {
  for (const u of urls) {
    if (u && u.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(u);
      } catch {}
      activeBlobUrls.delete(u);
    }
  }
}

function makeBlobUrl(content: string, mime: string, tracker: string[]): string {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  tracker.push(url);
  activeBlobUrls.add(url);
  return url;
}

function pickClientEpisode(episodes: any[], seasonNum: number, episodeNum: number | null): any | null {
  if (!Array.isArray(episodes) || episodes.length === 0) return null;
  if (episodeNum && episodeNum > 0) {
    return (
      episodes.find((ep) => (Number(ep.season) || 1) === seasonNum && Number(ep.episode) === episodeNum) ||
      episodes.find((ep) => Number(ep.episode) === episodeNum) ||
      null
    );
  }
  const sorted = [...episodes].sort((a, b) => {
    const sd = (Number(a.season) || 1) - (Number(b.season) || 1);
    return sd !== 0 ? sd : (Number(a.episode) || 0) - (Number(b.episode) || 0);
  });
  return sorted[0] || null;
}

function rewriteMediaPlaylistToDirect(content: string, basePath: string, vttBlobMap: Map<string, string>): string {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];

  const resolveUri = (rawUri: string): string => {
    const extPart = validateFiml4kExternalPartUrl(rawUri);
    if (extPart) return extPart;
    const validPath = validateFiml4kPath(rawUri, basePath);
    if (validPath) {
      if (validPath.startsWith('/api/subs/')) {
        return vttBlobMap.get(validPath) || `${FIML4K_ORIGIN}${validPath}`;
      }
      return `${FIML4K_ORIGIN}${validPath}`;
    }
    return rawUri;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('# f4k ')) continue;
    if (trimmed.startsWith('#')) {
      if (trimmed.includes('URI="')) {
        out.push(trimmed.replace(/URI="([^"]+)"/, (_, rawUri) => `URI="${resolveUri(rawUri)}"`));
      } else {
        out.push(trimmed);
      }
    } else {
      out.push(resolveUri(trimmed));
    }
  }
  return out.join('\n') + '\n';
}

/**
 * Resolves a `/api/fiml4k/hls?...` URL entirely in the viewer's browser using the `Origin: null` bridge:
 * - Fetches master.m3u8 + child video/audio/subtitle playlists from `fiml4k.fun` / `film4k.pl`
 * - Points media segments directly to `https://film4k.pl/tt/...` (which has open CORS `ACA-Origin: *`)
 * - Returns a playable `blob:` master playlist URL that works in VideoPlayer (HLS.js), ExoWebPlayer (Shaka), and ArtPlayerView!
 */
export async function resolveFiml4kHlsViaClientBridge(proxyUrl: string): Promise<{
  blobMasterUrl: string;
  createdBlobUrls: string[];
} | null> {
  if (typeof window === 'undefined') return null;

  let parsed: URL;
  try {
    parsed = new URL(proxyUrl, window.location.origin);
  } catch {
    return null;
  }
  if (parsed.pathname !== '/api/fiml4k/hls') return null;

  const slug = sanitizeFiml4kSlug(parsed.searchParams.get('slug') || '');
  const rawPath = (parsed.searchParams.get('path') || '').trim();
  const preferAudio: 'vie' | 'orig' =
    (parsed.searchParams.get('audio') || 'orig').toLowerCase() === 'vie' ? 'vie' : 'orig';
  const seasonNum = Math.max(1, parseInt(parsed.searchParams.get('s') || '1', 10) || 1);
  const epRaw = parseInt(parsed.searchParams.get('e') || '0', 10);
  const epNum = Number.isFinite(epRaw) && epRaw > 0 ? epRaw : null;

  let masterPath = validateFiml4kPath(rawPath);
  if (!masterPath && slug) {
    const watch = await clientFetchWatchRaw(slug, false);
    if (!watch || !watch.movie) return null;
    const isSeries = watch.movie.mediaType === 'tv' || (Array.isArray(watch.episodes) && watch.episodes.length > 0);
    if (isSeries && Array.isArray(watch.episodes) && watch.episodes.length > 0) {
      const ep = pickClientEpisode(watch.episodes, seasonNum, epNum);
      if (ep) masterPath = extractFiml4kHlsSourcePath(ep.sources);
    } else {
      masterPath = extractFiml4kHlsSourcePath(watch.sources, watch.movie.hlsUrl);
    }
  }
  if (!masterPath) return null;

  let masterText = await bridgeFetchText(masterPath, 9000);
  // If cached watch token expired, retry once with fresh watch payload
  if ((!masterText || !masterText.includes('#EXTM3U')) && slug) {
    const freshWatch = await clientFetchWatchRaw(slug, true);
    if (freshWatch?.movie) {
      const isSeries =
        freshWatch.movie.mediaType === 'tv' || (Array.isArray(freshWatch.episodes) && freshWatch.episodes.length > 0);
      if (isSeries && Array.isArray(freshWatch.episodes) && freshWatch.episodes.length > 0) {
        const ep = pickClientEpisode(freshWatch.episodes, seasonNum, epNum);
        if (ep) masterPath = extractFiml4kHlsSourcePath(ep.sources);
      } else {
        masterPath = extractFiml4kHlsSourcePath(freshWatch.sources, freshWatch.movie.hlsUrl);
      }
      if (masterPath) masterText = await bridgeFetchText(masterPath, 9000);
    }
  }
  if (!masterText || !masterText.includes('#EXTM3U')) return null;

  const createdBlobUrls: string[] = [];

  // Direct single-level media playlist (no master variants)
  if (!masterText.includes('#EXT-X-STREAM-INF:')) {
    const directMedia = rewriteMediaPlaylistToDirect(masterText, masterPath, new Map());
    const blobMasterUrl = makeBlobUrl(directMedia, 'application/vnd.apple.mpegurl', createdBlobUrls);
    return { blobMasterUrl, createdBlobUrls };
  }

  const lines = masterText.replace(/\r\n/g, '\n').split('\n');
  const headerLines: string[] = [];
  const audioLines: string[] = [];
  const subLines: string[] = [];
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
    } else if (trimmed.startsWith('#') && !trimmed.startsWith('# f4k ')) {
      headerLines.push(trimmed);
    }
  }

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

  // Prioritize stereo AAC variants for broad MSE compatibility (same as server rewriter)
  const sortedVariants = [...variantPairs].sort((a, b) => {
    const aStereo = /AUDIO="aud"/i.test(a.inf) || /mp4a/i.test(a.inf) ? 1 : 0;
    const bStereo = /AUDIO="aud"/i.test(b.inf) || /mp4a/i.test(b.inf) ? 1 : 0;
    return bStereo - aStereo;
  });
  const stereoOnly = sortedVariants.filter((v) => /AUDIO="aud"/i.test(v.inf) || /mp4a/i.test(v.inf));
  const finalVariants = stereoOnly.length > 0 ? stereoOnly : sortedVariants;

  const activeAudioLines = audioLines.filter(
    (l) => !(stereoOnly.length > 0 && /GROUP-ID="aud-(?:ac3|ec3)"/i.test(l))
  );

  // Collect all unique child playlist paths to fetch in parallel
  const childPaths = new Set<string>();
  const extractPath = (rawUri: string) => validateFiml4kPath(rawUri, masterPath);

  for (const v of finalVariants) {
    const p = extractPath(v.uri);
    if (p) childPaths.add(p);
  }
  for (const a of activeAudioLines) {
    const u = a.match(/URI="([^"]+)"/)?.[1];
    if (u) {
      const p = extractPath(u);
      if (p) childPaths.add(p);
    }
  }
  const activeSubs = subLines.slice(0, 4);
  for (const s of activeSubs) {
    const u = s.match(/URI="([^"]+)"/)?.[1];
    if (u) {
      const p = extractPath(u);
      if (p) childPaths.add(p);
    }
  }

  const childTextMap = new Map<string, string>();
  await Promise.all(
    Array.from(childPaths).map(async (p) => {
      const txt = await bridgeFetchText(p, 8500);
      if (txt && txt.includes('#EXTM3U')) {
        childTextMap.set(p, txt);
      }
    })
  );

  // Fetch any VTT subtitle files referenced inside subtitle playlists so subtitles also work cleanly
  const vttPaths = new Set<string>();
  for (const s of activeSubs) {
    const u = s.match(/URI="([^"]+)"/)?.[1];
    const p = u ? extractPath(u) : '';
    const txt = p ? childTextMap.get(p) : '';
    if (!txt || !p) continue;
    for (const line of txt.replace(/\r\n/g, '\n').split('\n')) {
      const t = line.trim();
      if (t && !t.startsWith('#') && (/\.vtt(\?|$)/i.test(t) || t.includes('/api/subs/'))) {
        const vp = validateFiml4kPath(t, p);
        if (vp && vp.startsWith('/api/subs/')) vttPaths.add(vp);
      }
    }
  }

  const vttBlobMap = new Map<string, string>();
  await Promise.all(
    Array.from(vttPaths).map(async (vp) => {
      const vtt = await bridgeFetchText(vp, 7000);
      if (vtt) {
        vttBlobMap.set(vp, makeBlobUrl(vtt, 'text/vtt; charset=utf-8', createdBlobUrls));
      }
    })
  );

  // Build Blob URLs for every child media playlist
  const childBlobMap = new Map<string, string>();
  for (const [p, txt] of childTextMap.entries()) {
    const rewritten = rewriteMediaPlaylistToDirect(txt, p, vttBlobMap);
    childBlobMap.set(p, makeBlobUrl(rewritten, 'application/vnd.apple.mpegurl', createdBlobUrls));
  }

  // Verify at least one video variant resolved cleanly
  const usableVariants = finalVariants.filter((v) => {
    const p = extractPath(v.uri);
    return Boolean(p && childBlobMap.has(p));
  });
  if (usableVariants.length === 0) {
    revokeFiml4kBlobUrls(createdBlobUrls);
    return null;
  }

  const groups = new Map<string, string[]>();
  for (const al of activeAudioLines) {
    const u = al.match(/URI="([^"]+)"/)?.[1];
    const p = u ? extractPath(u) : '';
    if (!p || !childBlobMap.has(p)) continue;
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
      out = out.replace(/URI="([^"]+)"/, (m, u) => {
        const p = extractPath(u);
        const blob = p ? childBlobMap.get(p) : '';
        return blob ? `URI="${blob}"` : m;
      });
      rewrittenAudio.push(out);
    });
  }

  const usableSubs = activeSubs.filter((sl) => {
    const u = sl.match(/URI="([^"]+)"/)?.[1];
    const p = u ? extractPath(u) : '';
    return Boolean(p && childBlobMap.has(p));
  });
  const chosenSubIdx = preferAudio !== 'vie' ? usableSubs.findIndex(isVieTrack) : -1;
  const rewrittenSubs = usableSubs.map((sl, idx) => {
    let out = setAttr(sl, 'DEFAULT', idx === chosenSubIdx ? 'YES' : 'NO');
    out = setAttr(out, 'AUTOSELECT', idx === chosenSubIdx ? 'YES' : 'NO');
    out = out.replace(/URI="([^"]+)"/, (m, u) => {
      const p = extractPath(u);
      const blob = p ? childBlobMap.get(p) : '';
      return blob ? `URI="${blob}"` : m;
    });
    return out;
  });

  const outLines = [
    ...(headerLines.length > 0 ? headerLines : ['#EXTM3U', '#EXT-X-VERSION:7']),
    ...rewrittenAudio,
    ...rewrittenSubs,
  ];

  for (const v of usableVariants) {
    const p = extractPath(v.uri);
    const blob = p ? childBlobMap.get(p) : '';
    if (!blob) continue;
    outLines.push(v.inf);
    outLines.push(blob);
  }

  const masterBlob = makeBlobUrl(outLines.join('\n') + '\n', 'application/vnd.apple.mpegurl', createdBlobUrls);
  return { blobMasterUrl: masterBlob, createdBlobUrls };
}

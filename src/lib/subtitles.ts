import zlib from 'zlib';
import {
  FIML4K_ORIGIN,
  FIML4K_USER_AGENT,
  extractFiml4kHlsSourcePath,
  findFiml4kWatchMatch,
  inspectFiml4kMasterPlaylist,
  validateFiml4kPath,
} from '@/lib/fiml4k';

export interface SubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface HarvestedSubtitleCandidate {
  id: string;
  source: string;
  releaseName: string;
  lang: 'vi' | 'en';
  verifiedVietnamese: boolean;
  viRatio: number;
  cueCount: number;
  durationSpanSec: number;
  lastCueSec?: number;
  matchScore: number;
  sampleLine: string;
  vtt: string;
  cues: SubtitleCue[];
  isVnDirect?: boolean;
  exactImdb?: boolean;
  episodeVerified?: boolean;
  downloads?: number;
}

interface SubCacheEntry<T> {
  val: T;
  exp: number;
}

const harvestCache = new Map<string, SubCacheEntry<{ imdbId: string | null; candidates: HarvestedSubtitleCandidate[] }>>();
const imdbCache = new Map<string, SubCacheEntry<string>>();
const HARVEST_TTL_MS = 15 * 60 * 1000;
const IMDB_TTL_MS = 60 * 60 * 1000;

const VI_DIACRITICS_RE = /[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i;

function getCache<T>(map: Map<string, SubCacheEntry<T>>, key: string): T | null {
  const e = map.get(key);
  if (!e) return null;
  if (Date.now() > e.exp) {
    map.delete(key);
    return null;
  }
  return e.val;
}

function setCache<T>(map: Map<string, SubCacheEntry<T>>, key: string, val: T, ttlMs: number, maxSize = 160) {
  if (map.size >= maxSize) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
  map.set(key, { val, exp: Date.now() + ttlMs });
}

export function timeToMs(t: string): number {
  if (!t) return 0;
  const parts = t.trim().split(':');
  let h = 0;
  let m = 0;
  let s = 0;
  if (parts.length === 3) {
    h = parseInt(parts[0], 10) || 0;
    m = parseInt(parts[1], 10) || 0;
    s = parseFloat((parts[2] || '0').replace(',', '.')) || 0;
  } else if (parts.length === 2) {
    m = parseInt(parts[0], 10) || 0;
    s = parseFloat((parts[1] || '0').replace(',', '.')) || 0;
  }
  return Math.round((h * 3600 + m * 60 + s) * 1000);
}

export function msToVtt(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSec = Math.floor(clamped / 1000);
  const msec = clamped % 1000;
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(msec, 3)}`;
}

export function shiftVtt(vttContent: string, offsetSec = 0): string {
  if (!vttContent || typeof vttContent !== 'string') return 'WEBVTT\n\n';
  if (!offsetSec) return vttContent;
  const offsetMs = Math.round(offsetSec * 1000);
  const cueRegex = /(\d{1,2}:(?:\d{2}:)?\d{2}[.,]\d{3})\s*-->\s*(\d{1,2}:(?:\d{2}:)?\d{2}[.,]\d{3})/g;
  return vttContent.replace(cueRegex, (_match, start, end) => {
    const newStart = msToVtt(timeToMs(start) + offsetMs);
    const newEnd = msToVtt(timeToMs(end) + offsetMs);
    return `${newStart} --> ${newEnd}`;
  });
}

export function convertSrtToVtt(srtContent: string): string {
  if (!srtContent) return 'WEBVTT\n\n';
  let text = srtContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  text = text.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  if (!text.trimStart().startsWith('WEBVTT')) {
    text = 'WEBVTT\n\n' + text;
  }
  return text;
}

export function parseVttCues(vttContent: string): SubtitleCue[] {
  if (!vttContent || typeof vttContent !== 'string') return [];
  const cues: SubtitleCue[] = [];
  const blocks = vttContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split(/\n\n+/);
  const cueRegex = /(\d{1,2}:(?:\d{2}:)?\d{2}[.,]\d{3})\s*-->\s*(\d{1,2}:(?:\d{2}:)?\d{2}[.,]\d{3})/;

  for (const block of blocks) {
    const lines = block.trim().split('\n');
    let timeLineIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (cueRegex.test(lines[i])) {
        timeLineIdx = i;
        break;
      }
    }
    if (timeLineIdx !== -1) {
      const match = lines[timeLineIdx].match(cueRegex);
      if (!match) continue;
      const startMs = timeToMs(match[1]);
      const endMs = timeToMs(match[2]);
      const rawText = lines
        .slice(timeLineIdx + 1)
        .join(' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\{[^}]*\}/g, ' ')
        .replace(/&(lrm|rlm);/gi, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim();
      if (rawText) {
        cues.push({
          startSec: +(startMs / 1000).toFixed(3),
          endSec: +(endMs / 1000).toFixed(3),
          text: rawText,
        });
      }
    }
  }
  return cues;
}

const SPAM_CUE_RE =
  /(?:https?:\/\/|www\.|subscene\.com|opensubtitles\.org|opensubtitles\.com|subf2m\.co|yifysubtitles|addic7ed\.com|synced\s*(?:&|and)\s*corrected\s*by|subtitles?\s*by|phimmoi|motchill|rophim|hieugaphim\.fun)/i;

function cleanAndSortCues(rawCues: SubtitleCue[]): SubtitleCue[] {
  if (!rawCues || rawCues.length === 0) return [];
  const filtered = rawCues.filter((c) => {
    if (!c.text || c.endSec <= c.startSec) return false;
    // Strip sponsor/watermark spam cues (especially common in first 25s or last 15s)
    if (SPAM_CUE_RE.test(c.text) && c.text.length < 140) return false;
    return true;
  });
  filtered.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

  // Merge exact duplicate timestamps and eliminate overlapping cue ranges for crisp binary search
  const normalized: SubtitleCue[] = [];
  for (const cue of filtered) {
    const prev = normalized[normalized.length - 1];
    if (prev) {
      if (Math.abs(prev.startSec - cue.startSec) < 0.08) {
        if (!prev.text.includes(cue.text)) {
          prev.text = `${prev.text}\n${cue.text}`;
        }
        prev.endSec = Math.max(prev.endSec, cue.endSec);
        continue;
      }
      if (prev.endSec > cue.startSec) {
        prev.endSec = Math.max(prev.startSec + 0.1, +(cue.startSec - 0.02).toFixed(3));
      }
    }
    normalized.push({ ...cue });
  }
  return normalized;
}

/**
 * Inspects a subtitle filename or release name for explicit Season / Episode markers.
 * Returns { season, episode } when explicitly present, allowing strict anti-mismatch filtering.
 */
function parseExplicitEpisodeMarker(text: string): { season: number | null; episode: number | null } {
  if (!text) return { season: null, episode: null };
  const cleaned = text
    .toLowerCase()
    .replace(/\b(2160|1080|720|480|360)p?\b/g, ' ')
    .replace(/\b(19\d{2}|20\d{2})\b/g, ' ')
    .replace(/\bx26[45]\b|\bh26[45]\b|\b10bit\b/g, ' ');

  // 1. S02E05 / S2.E5 / S02_E05
  const sxe = cleaned.match(/\bs0*(\d{1,2})\s*[-_.\s]?e(?:p)?0*(\d{1,4})\b/);
  if (sxe) {
    return { season: parseInt(sxe[1], 10), episode: parseInt(sxe[2], 10) };
  }
  // 2. 2x05
  const nxe = cleaned.match(/\b0*(\d{1,2})x0*(\d{1,4})\b/);
  if (nxe) {
    return { season: parseInt(nxe[1], 10), episode: parseInt(nxe[2], 10) };
  }
  // 3. Explicit Episode / Ep / Tập marker
  const epOnly = cleaned.match(/(?:^|[\s._\-\[\(])(?:episode|ep|e|tap|tập)[\s._\-]*0*(\d{1,4})(?:[\s._\-\]\)]|\.|$)/);
  const seasonOnly = cleaned.match(/(?:season|phan|phần|mua|mùa|s)[\s._\-]*0*(\d{1,2})\b/);
  return {
    season: seasonOnly ? parseInt(seasonOnly[1], 10) : null,
    episode: epOnly ? parseInt(epOnly[1], 10) : null,
  };
}

function evaluateSeriesEpisodeFit(
  text: string,
  targetSeason?: number | null,
  targetEpisode?: number | null
): 'exact' | 'conflict' | 'neutral' {
  if (!targetEpisode || targetEpisode <= 0) return 'neutral';
  const parsed = parseExplicitEpisodeMarker(text);
  if (parsed.season !== null && targetSeason && parsed.season !== targetSeason) {
    return 'conflict';
  }
  if (parsed.episode !== null) {
    return parsed.episode === targetEpisode ? 'exact' : 'conflict';
  }
  return 'neutral';
}

function matchesEpisodeInFilename(fileName: string, targetEpisode?: number | null, targetSeason?: number | null): boolean {
  if (!targetEpisode || targetEpisode <= 0) return false;
  const fit = evaluateSeriesEpisodeFit(fileName, targetSeason, targetEpisode);
  if (fit === 'exact') return true;
  if (fit === 'conflict') return false;
  const lower = fileName.toLowerCase();
  const epPad = String(targetEpisode).padStart(2, '0');
  const bareMatch = new RegExp(`(?:^|[\\s._\\-])0*${epPad}(?:[\\s._\\-]|\\.srt$|\\.vtt$)`).test(lower);
  return bareMatch;
}

/**
 * Pure-JS episode-aware ZIP extractor for `.srt`/`.vtt` files (used by YTS-Subs, YIFYSubtitles.ch, Subf2m & SubDL).
 * Enforces a strict 5MB decompression cap and NEVER silently returns Episode 1 from a multi-episode season pack when Episode N is requested.
 */
export function extractSrtFromZip(
  buffer: Buffer,
  targetEpisode?: number | null,
  targetSeason?: number | null
): { fileName: string; content: string; episodeVerified?: boolean } | null {
  if (!buffer || buffer.length < 30) return null;
  const MAX_INFLATED_BYTES = 5 * 1024 * 1024;
  let offset = 0;
  let firstFallback: { fileName: string; content: string } | null = null;
  let subtitleFileCount = 0;
  let entriesChecked = 0;

  while (offset < buffer.length - 30 && entriesChecked < 160) {
    if (buffer.readUInt32LE(offset) === 0x04034b50) {
      entriesChecked += 1;
      const compressionMethod = buffer.readUInt16LE(offset + 8);
      const compressedSize = buffer.readUInt32LE(offset + 18);
      const uncompressedSize = buffer.readUInt32LE(offset + 22);
      const fileNameLength = buffer.readUInt16LE(offset + 26);
      const extraFieldLength = buffer.readUInt16LE(offset + 28);

      const fileName = buffer.toString('utf8', offset + 30, offset + 30 + fileNameLength);
      const dataStart = offset + 30 + fileNameLength + extraFieldLength;
      const dataEnd = dataStart + compressedSize;
      if (dataEnd > buffer.length || dataStart >= dataEnd) break;

      const lowerName = fileName.toLowerCase();
      if (
        (lowerName.endsWith('.srt') || lowerName.endsWith('.vtt')) &&
        !lowerName.startsWith('__macosx/') &&
        uncompressedSize <= MAX_INFLATED_BYTES
      ) {
        subtitleFileCount += 1;
        const compressedData = buffer.subarray(dataStart, dataEnd);
        let content = '';
        try {
          if (compressionMethod === 8) {
            content = zlib
              .inflateRawSync(compressedData, { maxOutputLength: MAX_INFLATED_BYTES })
              .toString('utf8');
          } else if (compressionMethod === 0 && compressedData.length <= MAX_INFLATED_BYTES) {
            content = compressedData.toString('utf8');
          }
        } catch {
          // try next entry
        }
        if (content) {
          if (targetEpisode && matchesEpisodeInFilename(fileName, targetEpisode, targetSeason)) {
            return { fileName, content, episodeVerified: true };
          }
          if (!firstFallback) {
            firstFallback = { fileName, content };
          }
          if (!targetEpisode) {
            return firstFallback;
          }
        }
      }
      offset = Math.max(offset + 1, dataEnd);
    } else {
      offset += 1;
    }
  }

  // Strict Series Episode Guard:
  // If ZIP had multiple episode files and NONE matched targetEpisode, reject instead of silently serving Episode 1!
  if (targetEpisode && firstFallback) {
    if (subtitleFileCount > 1) return null;
    if (evaluateSeriesEpisodeFit(firstFallback.fileName, targetSeason, targetEpisode) === 'conflict') {
      return null;
    }
  }
  return firstFallback;
}

/**
 * SSRF safety guard: only allows public HTTP/HTTPS URLs and blocks loopback, private, and link-local hosts.
 */
export function isSafePublicHttpUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^fc00:|^fe80:|^fd/i.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function cleanSearchTitleForSub(rawTitle: string): string {
  return String(rawTitle || '')
    .replace(/\s*\(\d{4}\)/g, '')
    .replace(/\[.*?\]|\(.*?\)/g, '')
    .replace(/\b(thuyết minh|vietsub|lồng tiếng|full hd|fhd|hd|4k|1080p|720p|cam|raw|phần\s*\d+|tập\s*\d+)\b/gi, '')
    .replace(/[:\-–_|/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeTitleSimilarity(a: string, b: string): number {
  const tokenize = (s: string) =>
    cleanSearchTitleForSub(s)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);
  const setA = new Set(tokenize(a));
  const setB = new Set(tokenize(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) inter++;
  }
  return inter / Math.max(setA.size, setB.size);
}

function analyzeVttContent(cues: SubtitleCue[]) {
  if (!Array.isArray(cues) || cues.length === 0) {
    return {
      verifiedVietnamese: false,
      actualLang: 'en' as const,
      viRatio: 0,
      durationSpanSec: 0,
      sampleLine: '',
    };
  }
  const step = Math.max(1, Math.floor(cues.length / 35));
  let checked = 0;
  let viCount = 0;
  let sampleLine = '';

  for (let i = 0; i < cues.length && checked < 35; i += step) {
    const clean = cues[i].text.trim();
    if (clean.length < 5) continue;
    checked++;
    if (VI_DIACRITICS_RE.test(clean)) viCount++;
    if (
      !sampleLine &&
      i >= Math.min(4, cues.length - 1) &&
      clean.length >= 10 &&
      !/https?:\/\/|subscene|opensubtitles|phimmoi|translator/i.test(clean)
    ) {
      sampleLine = clean.slice(0, 90);
    }
  }
  if (!sampleLine) {
    for (const c of cues.slice(0, 15)) {
      if (c.text.length >= 6 && !/https?:\/\/|subscene|opensubtitles/i.test(c.text)) {
        sampleLine = c.text.slice(0, 90);
        break;
      }
    }
  }

  const viRatio = checked > 0 ? viCount / checked : 0;
  const verifiedVietnamese = checked >= 3 && viRatio >= 0.25;
  const firstCueSec = cues[0]?.startSec || 0;
  const lastCueSec = cues[cues.length - 1]?.endSec || 0;

  return {
    verifiedVietnamese,
    actualLang: (verifiedVietnamese ? 'vi' : 'en') as 'vi' | 'en',
    viRatio: +viRatio.toFixed(2),
    durationSpanSec: Math.round(Math.max(0, lastCueSec - firstCueSec)),
    lastCueSec: Math.round(lastCueSec),
    sampleLine,
  };
}

function normalizeToValidVtt(rawText: string, offsetSec = 0) {
  if (!rawText || typeof rawText !== 'string') return null;
  let text = rawText.replace(/^\uFEFF/, '');
  if (!text.includes('-->')) return null;
  if (!text.trimStart().startsWith('WEBVTT')) {
    text = convertSrtToVtt(text);
  }
  const finalVtt = offsetSec ? shiftVtt(text, offsetSec) : text;
  const cues = cleanAndSortCues(parseVttCues(finalVtt));
  if (cues.length < 10) return null;
  const analysis = analyzeVttContent(cues);
  return { vtt: finalVtt, cues, cueCount: cues.length, ...analysis };
}

async function fetchWithTimeout(url: string, timeoutMs = 4200, headers: Record<string, string> = {}): Promise<Response | null> {
  if (!isSafePublicHttpUrl(url)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
      headers: {
        'User-Agent': 'TemporaryUserAgent',
        ...headers,
      },
    });
    clearTimeout(timer);
    return res;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function downloadSubtitleBufferToVtt(
  downloadUrl: string,
  offsetSec = 0,
  headers: Record<string, string> = {},
  targetEpisode?: number | null,
  targetSeason?: number | null
) {
  const resp = await fetchWithTimeout(downloadUrl, 4800, headers);
  if (!resp || !resp.ok) return null;
  try {
    const arr = await resp.arrayBuffer();
    if (arr.byteLength < 60 || arr.byteLength > 3 * 1024 * 1024) return null;
    const buf = Buffer.from(arr);

    let text = '';
    let zipEpisodeVerified = false;
    if (buf[0] === 0x1f && buf[1] === 0x8b) {
      text = zlib.gunzipSync(buf, { maxOutputLength: 5 * 1024 * 1024 }).toString('utf8');
    } else if (buf[0] === 0x50 && buf[1] === 0x4b) {
      const extracted = extractSrtFromZip(buf, targetEpisode, targetSeason);
      text = extracted?.content || '';
      zipEpisodeVerified = Boolean(extracted?.episodeVerified);
    } else {
      text = buf.toString('utf8');
    }
    const normalized = normalizeToValidVtt(text, offsetSec);
    if (!normalized) return null;
    return { ...normalized, zipEpisodeVerified };
  } catch {
    return null;
  }
}

/**
 * Resolve IMDb ID (tt...) from slug, KKPhim/OPhim detail APIs, or Cinemeta / IMDb suggestion search.
 */
async function resolveImdbId(opts: {
  slug?: string;
  title?: string;
  originName?: string;
  year?: number;
  type: 'movie' | 'series';
}): Promise<string | null> {
  const key = `${opts.type}:${opts.slug || ''}:${opts.originName || opts.title || ''}:${opts.year || ''}`.toLowerCase();
  const cached = getCache(imdbCache, key);
  if (cached) return cached;

  let imdbId: string | null = null;

  // 1. Check KKPhim & OPhim detail responses for embedded imdb.id
  if (opts.slug && /^[a-zA-Z0-9_-]+$/.test(opts.slug)) {
    const [kkRes, opRes] = await Promise.all([
      fetchWithTimeout(`https://phimapi.com/phim/${encodeURIComponent(opts.slug)}`, 2400).then((r) => (r?.ok ? r.json() : null)).catch(() => null),
      fetchWithTimeout(`https://ophim1.com/phim/${encodeURIComponent(opts.slug)}`, 2400).then((r) => (r?.ok ? r.json() : null)).catch(() => null),
    ]);
    for (const d of [kkRes, opRes]) {
      const m = d?.movie || d?.item;
      const rawId = m?.imdb?.id || m?.imdb_id;
      if (rawId) {
        const s = String(rawId).trim();
        if (/^tt\d{5,}$/.test(s)) {
          imdbId = s;
          break;
        } else if (/^\d{5,}$/.test(s)) {
          imdbId = `tt${s}`;
          break;
        }
      }
    }
  }

  // 2. Fallback: Cinemeta Stremio search using originName / title
  if (!imdbId) {
    const queries = Array.from(
      new Set([opts.originName, opts.title].map((q) => cleanSearchTitleForSub(q || '')).filter((q) => q.length >= 2))
    );
    for (const q of queries) {
      const url = `https://v3-cinemeta.strem.io/catalog/${opts.type}/top/search=${encodeURIComponent(q)}.json`;
      const res = await fetchWithTimeout(url, 3200);
      if (!res || !res.ok) continue;
      try {
        const data = await res.json();
        const metas: any[] = Array.isArray(data?.metas) ? data.metas : [];
        let bestId: string | null = null;
        let bestScore = 0;
        for (const m of metas.slice(0, 8)) {
          if (!m?.imdb_id && !String(m?.id || '').startsWith('tt')) continue;
          const id = String(m.imdb_id || m.id);
          let sim = computeTitleSimilarity(q, String(m.name || ''));
          const mYear = parseInt(String(m.releaseInfo || m.year || '').slice(0, 4), 10);
          if (opts.year && mYear) {
            if (Math.abs(opts.year - mYear) <= 1) sim += 0.25;
            else if (Math.abs(opts.year - mYear) > 2) sim -= 0.4;
          }
          if (sim > bestScore) {
            bestScore = sim;
            bestId = id;
          }
        }
        if (bestId && bestScore >= 0.45) {
          imdbId = bestId;
          break;
        }
      } catch {
        // continue
      }
    }
  }

  if (imdbId) setCache(imdbCache, key, imdbId, IMDB_TTL_MS);
  return imdbId;
}

async function fetchFilm4kDirectSubtitles(opts: {
  slug?: string;
  title?: string;
  originName?: string;
  year?: number;
  type: 'movie' | 'series';
  season?: number | null;
  episode?: number | null;
}): Promise<Partial<HarvestedSubtitleCandidate>[]> {
  try {
    const match = await findFiml4kWatchMatch({
      slug: opts.slug,
      title: opts.title,
      originName: opts.originName,
      year: opts.year,
      mediaType: opts.type,
    });
    if (!match) return [];
    const { resolvedSlug, watch } = match;
    const isSeries = watch.movie.mediaType === 'tv' || (Array.isArray(watch.episodes) && watch.episodes.length > 0);
    let masterPath = '';
    if (isSeries && Array.isArray(watch.episodes)) {
      const targetS = opts.season || 1;
      const targetE = opts.episode || 1;
      // Strict per-episode lookup: NEVER fall back to episodes[0] when requesting episode > 1!
      const ep =
        watch.episodes.find((x: any) => (Number(x.season) || 1) === targetS && Number(x.episode) === targetE) ||
        (targetS === 1 ? watch.episodes.find((x: any) => Number(x.episode) === targetE) : undefined) ||
        (targetE === 1 && targetS === 1 ? watch.episodes[0] : undefined);
      if (!ep) return [];
      masterPath = extractFiml4kHlsSourcePath(ep.sources);
    } else {
      masterPath = extractFiml4kHlsSourcePath(watch.sources, watch.movie?.hlsUrl);
    }
    if (!masterPath) return [];

    const info = await inspectFiml4kMasterPlaylist(masterPath, `sub:${resolvedSlug}:${opts.season || 1}:${opts.episode || 0}`, 3600);
    if (!info || info.vttTracks.length === 0) return [];

    const out: Partial<HarvestedSubtitleCandidate>[] = [];
    const downloaded = await Promise.allSettled(
      info.vttTracks.slice(0, 4).map(async (tr) => {
        const validVtt = validateFiml4kPath(tr.vttPath);
        if (!validVtt) return null;
        const parsed = await downloadSubtitleBufferToVtt(`${FIML4K_ORIGIN}${validVtt}`, 0, {
          'User-Agent': FIML4K_USER_AGENT,
          Referer: `${FIML4K_ORIGIN}/`,
          Origin: FIML4K_ORIGIN,
        });
        if (!parsed) return null;
        return {
          ...parsed,
          lang: parsed.actualLang,
          source: 'Film4K VTT Trực tiếp',
          releaseName: `${tr.name || 'Film4K'} (${resolvedSlug})`,
          isVnDirect: true,
          exactImdb: true,
          episodeVerified: true,
          downloads: 2800,
        } as Partial<HarvestedSubtitleCandidate>;
      })
    );
    for (const r of downloaded) {
      if (r.status === 'fulfilled' && r.value) {
        out.push(r.value);
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchOpenSubtitlesRestCandidates(opts: {
  type: 'movie' | 'series';
  imdbId: string | null;
  queryTitle: string;
  season: number | null;
  episode: number | null;
  langCode: 'vie' | 'eng';
  maxItems: number;
}): Promise<Partial<HarvestedSubtitleCandidate>[]> {
  const candidateUrls: { url: string; exactImdb: boolean }[] = [];
  if (opts.imdbId && opts.imdbId.startsWith('tt')) {
    const numImdb = opts.imdbId.replace('tt', '').padStart(7, '0');
    if (opts.type === 'series' && opts.season && opts.episode) {
      candidateUrls.push({
        url: `https://rest.opensubtitles.org/search/episode-${opts.episode}/imdbid-${numImdb}/season-${opts.season}/sublanguageid-${opts.langCode}`,
        exactImdb: true,
      });
    } else if (opts.type !== 'series') {
      candidateUrls.push({
        url: `https://rest.opensubtitles.org/search/imdbid-${numImdb}/sublanguageid-${opts.langCode}`,
        exactImdb: true,
      });
    }
  }
  const cleanQ = cleanSearchTitleForSub(opts.queryTitle);
  if (cleanQ && cleanQ.length >= 2) {
    const encQ = encodeURIComponent(cleanQ.toLowerCase().slice(0, 60));
    if (opts.type === 'series' && opts.season && opts.episode) {
      candidateUrls.push({
        url: `https://rest.opensubtitles.org/search/episode-${opts.episode}/query-${encQ}/season-${opts.season}/sublanguageid-${opts.langCode}`,
        exactImdb: false,
      });
    } else if (opts.type !== 'series') {
      candidateUrls.push({
        url: `https://rest.opensubtitles.org/search/query-${encQ}/sublanguageid-${opts.langCode}`,
        exactImdb: false,
      });
    }
  }

  const results: Partial<HarvestedSubtitleCandidate>[] = [];
  const seenDl = new Set<string>();

  for (const entry of candidateUrls) {
    if (results.length >= opts.maxItems) break;
    const res = await fetchWithTimeout(entry.url, 3800);
    if (!res || !res.ok) continue;
    try {
      const list = await res.json();
      if (!Array.isArray(list) || list.length === 0) continue;

      const filtered = list.filter((item: any) => {
        if (opts.type === 'series' && opts.episode) {
          const itemEp = parseInt(String(item.SeriesEpisode || '0'), 10);
          const itemSeason = parseInt(String(item.SeriesSeason || '0'), 10);
          if (itemEp > 0 && itemEp !== opts.episode) return false;
          if (opts.season && itemSeason > 0 && itemSeason !== opts.season) return false;
          const relCheck = evaluateSeriesEpisodeFit(
            `${item.SubFileName || ''} ${item.MovieReleaseName || ''}`,
            opts.season,
            opts.episode
          );
          if (relCheck === 'conflict') return false;
        }
        if (entry.exactImdb || !cleanQ) return true;
        return computeTitleSimilarity(cleanQ, item.MovieName || item.MovieReleaseName || '') >= 0.45;
      });
      filtered.sort(
        (a: any, b: any) =>
          (parseInt(b.SubDownloadsCnt || '0', 10) || 0) - (parseInt(a.SubDownloadsCnt || '0', 10) || 0)
      );

      for (const item of filtered.slice(0, opts.maxItems + 1)) {
        if (results.length >= opts.maxItems) break;
        const dl = item.SubDownloadLink;
        if (!dl || seenDl.has(dl)) continue;
        seenDl.add(dl);

        const parsed = await downloadSubtitleBufferToVtt(dl, 0, {}, opts.episode, opts.season);
        if (parsed) {
          const itemEp = parseInt(String(item.SeriesEpisode || '0'), 10);
          const relName = String(item.MovieReleaseName || item.SubFileName || item.MovieName || '')
            .replace(/[\r\n<>]/g, ' ')
            .trim()
            .slice(0, 75);
          const epVerified =
            opts.type !== 'series' ||
            (opts.episode ? itemEp === opts.episode || evaluateSeriesEpisodeFit(relName, opts.season, opts.episode) === 'exact' : true);
          results.push({
            ...parsed,
            lang: parsed.actualLang,
            source: entry.exactImdb
              ? `OpenSubtitles #${results.length + 1}`
              : `OpenSubtitles Title #${results.length + 1}`,
            releaseName: relName,
            exactImdb: entry.exactImdb,
            episodeVerified: epVerified,
            downloads: parseInt(item.SubDownloadsCnt || '0', 10) || 0,
          });
        }
      }
    } catch {
      // continue
    }
  }
  return results;
}

async function fetchOpenSubtitlesV3Candidates(opts: {
  type: 'movie' | 'series';
  imdbId: string | null;
  season: number | null;
  episode: number | null;
  wantLang: 'vi' | 'en';
  maxItems: number;
}): Promise<Partial<HarvestedSubtitleCandidate>[]> {
  if (!opts.imdbId || !opts.imdbId.startsWith('tt')) return [];
  const osQuery =
    opts.type === 'series' && opts.season && opts.episode
      ? `${opts.imdbId}:${opts.season}:${opts.episode}`
      : opts.imdbId;
  const res = await fetchWithTimeout(
    `https://opensubtitles-v3.strem.io/subtitles/${opts.type}/${osQuery}.json`,
    3600
  );
  if (!res || !res.ok) return [];

  const results: Partial<HarvestedSubtitleCandidate>[] = [];
  try {
    const data = await res.json();
    const allSubs: any[] = Array.isArray(data?.subtitles) ? data.subtitles : [];
    const targetSubs = allSubs.filter((s) =>
      opts.wantLang === 'vi'
        ? s.lang === 'vie' || s.lang === 'vi' || s.lang === 'vn'
        : s.lang === 'eng' || s.lang === 'en'
    );
    for (const sub of targetSubs.slice(0, opts.maxItems + 1)) {
      if (results.length >= opts.maxItems) break;
      if (!sub?.url) continue;
      const parsed = await downloadSubtitleBufferToVtt(sub.url, 0, {}, opts.episode, opts.season);
      if (parsed) {
        results.push({
          ...parsed,
          lang: parsed.actualLang,
          source: `OpenSubtitles v3 #${results.length + 1}`,
          releaseName: String(sub.id || 'OpenSubtitles v3').slice(0, 60),
          exactImdb: true,
          episodeVerified: true,
          downloads: 600,
        });
      }
    }
  } catch {
    // ignore
  }
  return results;
}

async function fetchYtsSubtitleCandidates(
  imdbId: string | null,
  wantLang: 'vi' | 'en',
  maxItems = 2
): Promise<Partial<HarvestedSubtitleCandidate>[]> {
  if (!imdbId || !imdbId.startsWith('tt')) return [];
  const res = await fetchWithTimeout(`https://yts-subs.com/movie-imdb/${imdbId}`, 3800, {
    'User-Agent': FIML4K_USER_AGENT,
  });
  if (!res || !res.ok) return [];

  const results: Partial<HarvestedSubtitleCandidate>[] = [];
  try {
    const html = await res.text();
    const regex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    const targetWord = wantLang === 'vi' ? 'vietnamese' : 'english';
    const paths: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = regex.exec(html)) !== null) {
      if (match[1].toLowerCase().includes(targetWord)) {
        const linkMatch = match[1].match(/href="(\/subtitles\/[^"]+)"/i);
        if (linkMatch?.[1]) paths.push(linkMatch[1]);
      }
    }
    for (const p of paths.slice(0, maxItems)) {
      const pageRes = await fetchWithTimeout(`https://yts-subs.com${p}`, 3800, {
        'User-Agent': FIML4K_USER_AGENT,
      });
      if (!pageRes || !pageRes.ok) continue;
      const pageHtml = await pageRes.text();
      const dataLinkMatch = pageHtml.match(/data-link="([a-zA-Z0-9+/=]+)"/i);
      if (!dataLinkMatch?.[1]) continue;
      const zipUrl = Buffer.from(dataLinkMatch[1], 'base64').toString('utf8');
      const parsed = await downloadSubtitleBufferToVtt(zipUrl, 0, {
        'User-Agent': FIML4K_USER_AGENT,
      });
      if (parsed) {
        results.push({
          ...parsed,
          lang: parsed.actualLang,
          source: `YTS-Subs #${results.length + 1}`,
          releaseName: p.split('/').pop()?.replace(/-/g, ' ').slice(0, 70) || 'YTS-Subs',
          exactImdb: true,
          downloads: 450,
        });
      }
    }
  } catch {
    // ignore
  }
  return results;
}

async function fetchVnStreamSubtitleCandidate(imdbId: string | null): Promise<Partial<HarvestedSubtitleCandidate>[]> {
  if (!imdbId || !imdbId.startsWith('tt')) return [];
  const parsed = await downloadSubtitleBufferToVtt(`https://sub.vnstream.io.vn/vtt/${imdbId}.vtt`, 0);
  if (!parsed) return [];
  return [
    {
      ...parsed,
      lang: parsed.actualLang,
      source: 'VNStream Auto',
      releaseName: `VNStream (${imdbId})`,
      isVnDirect: true,
      exactImdb: true,
      downloads: 900,
    },
  ];
}

async function fetchHieuGaSubtitleCandidates(opts: {
  slug?: string;
  title?: string;
  originName?: string;
  year?: number;
  episode?: number | null;
  episodeName?: string;
}): Promise<Partial<HarvestedSubtitleCandidate>[]> {
  if (!opts.slug && !opts.originName && !opts.title) return [];
  try {
    const epNum = opts.episode && opts.episode > 0 ? opts.episode : 1;
    const epLabel = opts.episodeName || `Tập ${String(epNum).padStart(2, '0')}`;
    const fullName = opts.title ? `${opts.title} - ${epLabel}` : epLabel;

    const params = new URLSearchParams();
    if (opts.slug) params.set('slug', opts.slug);
    if (opts.originName) params.set('originName', opts.originName);
    if (fullName) params.set('name', fullName);
    if (opts.year) params.set('year', String(opts.year));
    params.set('episodeName', epLabel);
    params.set('episode', String(epNum));
    params.set('videoWidth', '1920');
    params.set('videoHeight', '1080');

    const headers = {
      Referer: `https://hieugaphim.fun/movie/${encodeURIComponent(opts.slug || '')}`,
      'User-Agent': FIML4K_USER_AGENT,
      Accept: 'application/json',
    };

    const res = await fetch(`https://hieugaphim.fun/api/subtitles/search?${params.toString()}`, {
      headers,
      signal: AbortSignal.timeout(4800),
    });
    if (!res.ok) return [];
    const data = await res.json();

    const viList: any[] = Array.isArray(data?.subtitlesByLang?.vi) ? data.subtitlesByLang.vi : [];
    const enList: any[] = Array.isArray(data?.subtitlesByLang?.en) ? data.subtitlesByLang.en : [];
    // Always harvest both Vietnamese AND English tracks in parallel to power Bilingual (Việt - Anh) YouTube Captions!
    const tracksToFetch = [...viList.slice(0, 3), ...enList.slice(0, 2)];
    if (tracksToFetch.length === 0) return [];

    const downloadOne = async (track: any, idx: number): Promise<Partial<HarvestedSubtitleCandidate> | null> => {
      const relStr = String(track?.releaseName || track?.language || opts.title || 'Bản chuẩn Frame-perfect');
      if (opts.episode && evaluateSeriesEpisodeFit(relStr, null, opts.episode) === 'conflict') {
        return null;
      }

      const directUrl = String(track?.id || track?.url || '').trim();
      const rawDl = String(track?.downloadUrl || '').trim();
      const proxyDl =
        rawDl.startsWith('/api/subtitles/download') && !rawDl.includes('..')
          ? `https://hieugaphim.fun${rawDl}`
          : '';

      let parsed = directUrl && isSafePublicHttpUrl(directUrl)
        ? await downloadSubtitleBufferToVtt(directUrl, 0, {
            Referer: 'https://hieugaphim.fun/',
            'User-Agent': FIML4K_USER_AGENT,
          }, opts.episode)
        : null;

      // Fallback to HieuGaPhim's own /api/subtitles/download endpoint if direct CDN VTT failed
      if (!parsed && proxyDl && isSafePublicHttpUrl(proxyDl)) {
        const dlRes = await fetchWithTimeout(proxyDl, 4200, headers);
        if (dlRes && dlRes.ok) {
          const text = await dlRes.text();
          if (text.trim().startsWith('{')) {
            try {
              const json = JSON.parse(text);
              const vttStr = String(json?.vtt || json?.content || json?.subtitle || '');
              if (vttStr) {
                const norm = normalizeToValidVtt(vttStr, 0);
                if (norm) parsed = { ...norm, zipEpisodeVerified: false };
              }
            } catch {}
          } else {
            const norm = normalizeToValidVtt(text, 0);
            if (norm) parsed = { ...norm, zipEpisodeVerified: false };
          }
        }
      }

      if (!parsed) return null;
      const isOfficial = Boolean(track?.isOfficial);
      const originLabel =
        data?.subtitleOrigin?.type === 'onflix_cloud' || data?.source === 'playembed_official'
          ? 'HieuGaPhim Official'
          : 'HieuGaPhim Auto';

      return {
        ...parsed,
        lang: parsed.actualLang,
        source: `${originLabel}${idx > 0 ? ` #${idx + 1}` : ''}`,
        releaseName: relStr.slice(0, 80),
        isVnDirect: true,
        exactImdb: isOfficial || true,
        episodeVerified: isOfficial || evaluateSeriesEpisodeFit(relStr, null, opts.episode) === 'exact',
        downloads: isOfficial ? 99999 : Number(track?.downloads) || 5000,
      };
    };

    const settled = await Promise.allSettled(tracksToFetch.map((t, i) => downloadOne(t, i)));
    const results: Partial<HarvestedSubtitleCandidate>[] = [];
    for (const r of settled) {
      if (r.status === 'fulfilled' && r.value) results.push(r.value);
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * 2026 Community Source #1: Subf2m.co (massive Vietnamese archive for Hollywood, K-Drama, C-Drama, Anime)
 */
async function fetchSubf2mSubtitleCandidates(opts: {
  queryTitle: string;
  altTitle?: string;
  year?: number;
  type: 'movie' | 'series';
  season: number | null;
  episode: number | null;
  wantLang: 'vi' | 'en';
  maxItems?: number;
}): Promise<Partial<HarvestedSubtitleCandidate>[]> {
  const maxItems = opts.maxItems ?? 2;
  const queries = Array.from(
    new Set(
      [opts.queryTitle, opts.altTitle]
        .map((q) => cleanSearchTitleForSub(q || ''))
        .filter((q) => q.length >= 2)
    )
  );
  if (queries.length === 0) return [];

  const langSlug = opts.wantLang === 'vi' ? 'vietnamese' : 'english';
  const results: Partial<HarvestedSubtitleCandidate>[] = [];

  try {
    let bestSlugPath = '';
    let bestScore = 0;

    for (const q of queries.slice(0, 2)) {
      const searchUrl = `https://subf2m.co/subtitles/searchbytitle?query=${encodeURIComponent(q.slice(0, 70))}`;
      const res = await fetchWithTimeout(searchUrl, 3800, {
        'User-Agent': FIML4K_USER_AGENT,
        Accept: 'text/html',
      });
      if (!res || !res.ok) continue;
      const html = await res.text();
      const linkRegex = /href=['"](\/subtitles\/[a-z0-9-]+)['"][^>]*>([^<]{2,120})</gi;
      let m: RegExpExecArray | null;
      while ((m = linkRegex.exec(html)) !== null) {
        const path = m[1];
        const label = m[2].replace(/\s+/g, ' ').trim();
        if (!path || path.includes('searchbytitle')) continue;
        let score = computeTitleSimilarity(q, label);
        if (opts.year && label.includes(String(opts.year))) score += 0.25;
        if (opts.type === 'series' && opts.season) {
          const sWord = `season ${opts.season}`;
          if (label.toLowerCase().includes(sWord) || path.includes(`season-${opts.season}`)) {
            score += 0.22;
          }
        }
        if (score > bestScore) {
          bestScore = score;
          bestSlugPath = path;
        }
      }
      if (bestSlugPath && bestScore >= 0.5) break;
    }

    if (!bestSlugPath || bestScore < 0.45) return [];

    const listUrl = `https://subf2m.co${bestSlugPath}/${langSlug}`;
    const listRes = await fetchWithTimeout(listUrl, 3800, {
      'User-Agent': FIML4K_USER_AGENT,
      Referer: `https://subf2m.co${bestSlugPath}`,
    });
    if (!listRes || !listRes.ok) return [];
    const listHtml = await listRes.text();

    // Parse item blocks so we can prefer exact episode matches on TV series
    const itemEntries: { detailPath: string; release: string; epMatch: boolean }[] = [];
    const itemRegex = new RegExp(
      `href=['"](${bestSlugPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/${langSlug}/\\d+)['"]`,
      'gi'
    );
    const seenDetail = new Set<string>();
    let im: RegExpExecArray | null;
    while ((im = itemRegex.exec(listHtml)) !== null) {
      const detailPath = im[1];
      if (seenDetail.has(detailPath)) continue;
      seenDetail.add(detailPath);
      const snippet = listHtml.slice(Math.max(0, im.index - 500), Math.min(listHtml.length, im.index + 300));
      const liMatch = snippet.match(/<li>([^<]{3,110})<\/li>/i);
      const release = (liMatch?.[1] || '').replace(/[\r\n<>]/g, ' ').trim();
      const fit =
        opts.type === 'series' && opts.episode
          ? evaluateSeriesEpisodeFit(release, opts.season, opts.episode)
          : 'neutral';
      if (fit === 'conflict') continue;
      const epMatch = fit === 'exact' || (opts.type === 'series' && opts.episode ? matchesEpisodeInFilename(release, opts.episode, opts.season) : false);
      itemEntries.push({ detailPath, release, epMatch });
    }

    if (itemEntries.length === 0) return [];
    if (opts.type === 'series' && opts.episode) {
      itemEntries.sort((a, b) => (b.epMatch ? 1 : 0) - (a.epMatch ? 1 : 0));
    }

    for (const entry of itemEntries.slice(0, maxItems + 1)) {
      if (results.length >= maxItems) break;
      const detailUrl = `https://subf2m.co${entry.detailPath}`;
      const detailRes = await fetchWithTimeout(detailUrl, 3600, {
        'User-Agent': FIML4K_USER_AGENT,
        Referer: listUrl,
      });
      if (!detailRes || !detailRes.ok) continue;
      const detailHtml = await detailRes.text();
      const dlMatch =
        detailHtml.match(/href=['"](\/subtitles\/[^'"]+\/download)['"]/i) ||
        detailHtml.match(/id=['"]downloadButton['"][^>]*href=['"](\/subtitles\/[^'"]+)['"]/i);
      const dlPath = dlMatch?.[1];
      if (!dlPath || dlPath.includes('..')) continue;

      const parsed = await downloadSubtitleBufferToVtt(
        `https://subf2m.co${dlPath}`,
        0,
        {
          'User-Agent': FIML4K_USER_AGENT,
          Referer: detailUrl,
        },
        opts.type === 'series' ? opts.episode : null,
        opts.type === 'series' ? opts.season : null
      );
      if (parsed) {
        results.push({
          ...parsed,
          lang: parsed.actualLang,
          source: `Subf2m #${results.length + 1}`,
          releaseName: (entry.release || bestSlugPath.split('/').pop() || 'Subf2m').slice(0, 75),
          exactImdb: false,
          episodeVerified: opts.type !== 'series' || entry.epMatch || Boolean(parsed.zipEpisodeVerified),
          downloads: 750,
        });
      }
    }
  } catch {
    // ignore scraper failures
  }
  return results;
}

/**
 * 2026 Community Source #2: YIFYSubtitles.ch (IMDb-exact Vietnamese community archive)
 */
async function fetchYifySubtitlesChCandidates(
  imdbId: string | null,
  wantLang: 'vi' | 'en',
  maxItems = 2
): Promise<Partial<HarvestedSubtitleCandidate>[]> {
  if (!imdbId || !imdbId.startsWith('tt')) return [];
  const listUrl = `https://yifysubtitles.ch/movie-imdb/${encodeURIComponent(imdbId)}`;
  const res = await fetchWithTimeout(listUrl, 3800, {
    'User-Agent': FIML4K_USER_AGENT,
  });
  if (!res || !res.ok) return [];

  const results: Partial<HarvestedSubtitleCandidate>[] = [];
  try {
    const html = await res.text();
    const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    const targetWord = wantLang === 'vi' ? 'vietnamese' : 'english';
    const subPaths: string[] = [];
    let rm: RegExpExecArray | null;
    while ((rm = rowRegex.exec(html)) !== null) {
      if (rm[1].toLowerCase().includes(targetWord)) {
        const hrefMatch = rm[1].match(/href="(\/subtitles\/[a-z0-9-]+)"/i);
        if (hrefMatch?.[1]) subPaths.push(hrefMatch[1]);
      }
    }

    for (const subPath of subPaths.slice(0, maxItems)) {
      const detailUrl = `https://yifysubtitles.ch${subPath}`;
      const detailRes = await fetchWithTimeout(detailUrl, 3600, {
        'User-Agent': FIML4K_USER_AGENT,
        Referer: listUrl,
      });
      if (!detailRes || !detailRes.ok) continue;
      const detailHtml = await detailRes.text();
      const zipMatch = detailHtml.match(/href="(\/subtitle\/[a-z0-9._-]+\.zip)"/i);
      const zipPath = zipMatch?.[1];
      if (!zipPath || zipPath.includes('..')) continue;

      const parsed = await downloadSubtitleBufferToVtt(
        `https://yifysubtitles.ch${zipPath}`,
        0,
        {
          'User-Agent': FIML4K_USER_AGENT,
          Referer: detailUrl,
        }
      );
      if (parsed) {
        results.push({
          ...parsed,
          lang: parsed.actualLang,
          source: `YIFYSubtitles #${results.length + 1}`,
          releaseName: subPath.split('/').pop()?.replace(/-/g, ' ').slice(0, 72) || 'YIFYSubtitles',
          exactImdb: true,
          downloads: 680,
        });
      }
    }
  } catch {
    // ignore
  }
  return results;
}

/**
 * 2026 Community Source #3: SubtitleCat.com (pre-translated Vietnamese .srt library for Movies, K-Drama & Anime)
 */
async function fetchSubtitleCatCandidates(opts: {
  queryTitle: string;
  year?: number;
  type: 'movie' | 'series';
  season: number | null;
  episode: number | null;
  maxItems?: number;
}): Promise<Partial<HarvestedSubtitleCandidate>[]> {
  const maxItems = opts.maxItems ?? 2;
  const cleanQ = cleanSearchTitleForSub(opts.queryTitle);
  if (!cleanQ || cleanQ.length < 2) return [];

  const epTag =
    opts.type === 'series' && opts.season && opts.episode
      ? ` S${String(opts.season).padStart(2, '0')}E${String(opts.episode).padStart(2, '0')}`
      : opts.year
      ? ` ${opts.year}`
      : '';
  const searchUrl = `https://www.subtitlecat.com/index.php?search=${encodeURIComponent((cleanQ + epTag).slice(0, 70))}`;
  const res = await fetchWithTimeout(searchUrl, 3600, {
    'User-Agent': FIML4K_USER_AGENT,
  });
  if (!res || !res.ok) return [];

  const results: Partial<HarvestedSubtitleCandidate>[] = [];
  try {
    const html = await res.text();
    const pageMatches = Array.from(html.matchAll(/href="(subs\/[^"<>]+\.html)"/gi))
      .map((m) => m[1])
      .filter((p) => !p.includes('..'));
    const uniquePages = Array.from(new Set(pageMatches)).slice(0, 4);

    for (const relPage of uniquePages) {
      if (results.length >= maxItems) break;
      const cleanRelease = decodeURIComponent(relPage.split('/').pop() || 'SubtitleCat')
        .replace(/\.html$/i, '')
        .slice(0, 72);
      if (opts.type === 'series' && opts.episode) {
        const epFit = evaluateSeriesEpisodeFit(cleanRelease, opts.season, opts.episode);
        if (epFit === 'conflict') continue;
      }

      const pageUrl = `https://www.subtitlecat.com/${relPage}`;
      const pRes = await fetchWithTimeout(pageUrl, 3200, {
        'User-Agent': FIML4K_USER_AGENT,
        Referer: searchUrl,
      });
      if (!pRes || !pRes.ok) continue;
      const pHtml = await pRes.text();
      const viMatch = pHtml.match(/href="(\/subs\/[^"<>]*-vi\.srt)"/i);
      const viPath = viMatch?.[1];
      if (!viPath || viPath.includes('..')) continue;

      const parsed = await downloadSubtitleBufferToVtt(
        `https://www.subtitlecat.com${viPath}`,
        0,
        {
          'User-Agent': FIML4K_USER_AGENT,
          Referer: pageUrl,
        }
      );
      if (parsed && parsed.verifiedVietnamese) {
        results.push({
          ...parsed,
          lang: parsed.actualLang,
          source: `SubtitleCat #${results.length + 1}`,
          releaseName: cleanRelease,
          exactImdb: false,
          episodeVerified:
            opts.type !== 'series' ||
            evaluateSeriesEpisodeFit(cleanRelease, opts.season, opts.episode) === 'exact',
          downloads: 420,
        });
      }
    }
  } catch {
    // ignore
  }
  return results;
}

/**
 * 2026 Community Source #4: Gestdown (Addic7ed fast JSON API for TV series)
 */
async function fetchGestdownCandidates(opts: {
  queryTitle: string;
  season: number | null;
  episode: number | null;
  lang: 'vi' | 'en';
  maxItems?: number;
}): Promise<Partial<HarvestedSubtitleCandidate>[]> {
  if (!opts.season || !opts.episode) return [];
  const cleanQ = cleanSearchTitleForSub(opts.queryTitle);
  if (!cleanQ || cleanQ.length < 2) return [];
  const maxItems = opts.maxItems ?? 1;

  try {
    const showRes = await fetchWithTimeout(
      `https://api.gestdown.info/shows/search/${encodeURIComponent(cleanQ.slice(0, 60))}`,
      3200,
      { Accept: 'application/json' }
    );
    if (!showRes || !showRes.ok) return [];
    const showData = await showRes.json();
    const shows: any[] = Array.isArray(showData?.shows) ? showData.shows : [];
    const bestShow = shows.find((s) => computeTitleSimilarity(cleanQ, String(s?.name || '')) >= 0.5);
    const showId = String(bestShow?.id || '').trim();
    if (!showId || !/^[a-zA-Z0-9_-]{6,64}$/.test(showId)) return [];

    const subRes = await fetchWithTimeout(
      `https://api.gestdown.info/subtitles/get/${encodeURIComponent(showId)}/${opts.season}/${opts.episode}/${opts.lang}`,
      3200,
      { Accept: 'application/json' }
    );
    if (!subRes || !subRes.ok) return [];
    const subData = await subRes.json();
    const list: any[] = Array.isArray(subData?.matchingSubtitles) ? subData.matchingSubtitles : [];
    const results: Partial<HarvestedSubtitleCandidate>[] = [];

    for (const item of list.slice(0, maxItems + 1)) {
      if (results.length >= maxItems) break;
      const subUuid = String(item?.subtitleId || '').trim();
      if (!subUuid || !/^[a-zA-Z0-9_-]{6,80}$/.test(subUuid)) continue;
      const parsed = await downloadSubtitleBufferToVtt(
        `https://api.gestdown.info/subtitles/download/${encodeURIComponent(subUuid)}`,
        0
      );
      if (parsed) {
        results.push({
          ...parsed,
          lang: parsed.actualLang,
          source: `Gestdown TV #${results.length + 1}`,
          releaseName: String(item?.version || bestShow?.name || 'Gestdown').slice(0, 72),
          exactImdb: false,
          episodeVerified: true,
          downloads: Number(item?.downloadCount) || 350,
        });
      }
    }
    return results;
  } catch {
    return [];
  }
}

function scoreSubtitleCandidate(cand: Partial<HarvestedSubtitleCandidate>, effectiveType: 'movie' | 'series'): number {
  let score = 0;
  if (cand.verifiedVietnamese) score += 42;
  else score += 20;

  if (cand.episodeVerified) score += 16;

  if (cand.isVnDirect) score += 22;
  else if (cand.exactImdb) score += 18;
  else score += 10;

  const minSpan = effectiveType === 'series' ? 600 : 1800;
  if ((cand.durationSpanSec || 0) >= minSpan && (cand.cueCount || 0) >= 80) score += 12;
  else if ((cand.cueCount || 0) >= 30) score += 6;

  const dl = Number(cand.downloads) || 0;
  if (dl >= 2000) score += 8;
  else if (dl >= 300) score += 5;
  else if (dl >= 50) score += 3;
  else score += 1;

  return Math.max(10, Math.min(99, Math.round(score)));
}

/**
 * Multi-source integrated subtitle harvester (Film4K VTT + OpenSubtitles REST + OpenSubtitles v3 + YTS-Subs + VNStream).
 * Verifies genuine Vietnamese diacritic content, scores accuracy, deduplicates, and caches in RAM.
 */
export async function harvestSubtitlesForMovie(opts: {
  slug?: string;
  title?: string;
  originName?: string;
  year?: number;
  type?: 'movie' | 'series';
  season?: number | null;
  episode?: number | null;
  episodeName?: string;
  offsetSec?: number;
}): Promise<{ imdbId: string | null; candidates: HarvestedSubtitleCandidate[] }> {
  const effectiveType: 'movie' | 'series' =
    opts.type === 'series' || (opts.season && opts.episode) ? 'series' : 'movie';
  const season = effectiveType === 'series' ? opts.season || 1 : null;
  const episode = effectiveType === 'series' ? opts.episode || 1 : null;
  const offsetSec = Number(opts.offsetSec) || 0;

  const cacheKey = `${effectiveType}:${opts.slug || ''}:${opts.originName || opts.title || ''}:${opts.year || ''}:${season || 0}:${episode || 0}`.toLowerCase();
  const cached = getCache(harvestCache, cacheKey);
  if (cached) {
    return {
      imdbId: cached.imdbId,
      candidates: offsetSec
        ? cached.candidates.map((c) => {
            const shifted = shiftVtt(c.vtt, offsetSec);
            return { ...c, vtt: shifted, cues: parseVttCues(shifted) };
          })
        : cached.candidates,
    };
  }

  // Launch HieuGaPhim Official Subtitle Scraper + Film4K + IMDb resolution simultaneously (zero sequential wait!)
  const hieuGaPromise = fetchHieuGaSubtitleCandidates({
    slug: opts.slug,
    title: opts.title,
    originName: opts.originName,
    year: opts.year,
    episode,
    episodeName: opts.episodeName,
  });

  const film4kPromise = fetchFilm4kDirectSubtitles({
    slug: opts.slug,
    title: opts.title,
    originName: opts.originName,
    year: opts.year,
    type: effectiveType,
    season,
    episode,
  });

  const imdbPromise = resolveImdbId({
    slug: opts.slug,
    title: opts.title,
    originName: opts.originName,
    year: opts.year,
    type: effectiveType,
  });

  // Fast-path: await BOTH HieuGaPhim and Film4K direct VTT subtitles in parallel (so Film4K's crisp VI+EN VTT tracks are never truncated!)
  const [hieuGaSubs, film4kSubs] = await Promise.all([
    hieuGaPromise,
    Promise.race([
      film4kPromise,
      new Promise<Partial<HarvestedSubtitleCandidate>[]>((r) => setTimeout(() => r([]), 3800)),
    ]),
  ]);
  const hasDirectVi =
    hieuGaSubs.some((c) => c.verifiedVietnamese) || film4kSubs.some((c) => c.verifiedVietnamese);

  const allCandidates: Partial<HarvestedSubtitleCandidate>[] = [...film4kSubs, ...hieuGaSubs];
  let imdbId: string | null = null;
  const searchTitle = cleanSearchTitleForSub(
    opts.originName || opts.title || (opts.slug || '').replace(/[-_]/g, ' ')
  );

  if (hasDirectVi) {
    // Still enrich with fast parallel community Vietnamese sources within a tight 1.8s budget
    const fastImdb = await Promise.race([
      imdbPromise,
      new Promise<string | null>((r) => setTimeout(() => r(null), 900)),
    ]);
    imdbId = fastImdb;
    const bonusTasks: Promise<Partial<HarvestedSubtitleCandidate>[]>[] = [
      fetchOpenSubtitlesV3Candidates({
        type: effectiveType,
        imdbId,
        season,
        episode,
        wantLang: 'vi',
        maxItems: 2,
      }),
      fetchSubf2mSubtitleCandidates({
        queryTitle: searchTitle,
        altTitle: opts.title,
        year: opts.year,
        type: effectiveType,
        season,
        episode,
        wantLang: 'vi',
        maxItems: 2,
      }),
    ];
    if (effectiveType === 'movie' && imdbId) {
      bonusTasks.push(fetchYifySubtitlesChCandidates(imdbId, 'vi', 2));
    }
    const fastBonus = await Promise.race([
      Promise.allSettled(bonusTasks),
      new Promise<PromiseSettledResult<Partial<HarvestedSubtitleCandidate>[]>[]>((r) =>
        setTimeout(() => r([]), 1800)
      ),
    ]);
    for (const r of fastBonus) {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) {
        allCandidates.push(...r.value);
      }
    }
  } else {
    imdbId = await imdbPromise;

    const viTasks: Promise<Partial<HarvestedSubtitleCandidate>[]>[] = [
      fetchOpenSubtitlesV3Candidates({
        type: effectiveType,
        imdbId,
        season,
        episode,
        wantLang: 'vi',
        maxItems: 2,
      }),
      fetchOpenSubtitlesRestCandidates({
        type: effectiveType,
        imdbId,
        queryTitle: searchTitle,
        season,
        episode,
        langCode: 'vie',
        maxItems: 2,
      }),
      fetchSubf2mSubtitleCandidates({
        queryTitle: searchTitle,
        altTitle: opts.title,
        year: opts.year,
        type: effectiveType,
        season,
        episode,
        wantLang: 'vi',
        maxItems: 2,
      }),
      fetchSubtitleCatCandidates({
        queryTitle: searchTitle,
        year: opts.year,
        type: effectiveType,
        season,
        episode,
        maxItems: 2,
      }),
      fetchVnStreamSubtitleCandidate(imdbId),
    ];

    if (effectiveType === 'movie') {
      viTasks.push(
        fetchYifySubtitlesChCandidates(imdbId, 'vi', 2),
        fetchYtsSubtitleCandidates(imdbId, 'vi', 2)
      );
    } else {
      viTasks.push(
        fetchGestdownCandidates({
          queryTitle: searchTitle,
          season,
          episode,
          lang: 'vi',
          maxItems: 1,
        })
      );
    }

    const viSettled = await Promise.allSettled(viTasks);
    for (const r of viSettled) {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) {
        allCandidates.push(...r.value);
      }
    }
  }

  const verifiedEnCount = allCandidates.filter((c) => !c.verifiedVietnamese && c.cues && c.cues.length > 0).length;

  // Wave B (Always-On Bilingual Engine):
  // Fetch crisp English tracks in parallel whenever fewer than 2 English tracks were harvested so Bilingual (Việt - Anh) works on every movie & series!
  if (verifiedEnCount < 2) {
    if (!imdbId) {
      imdbId = await Promise.race([
        imdbPromise,
        new Promise<string | null>((r) => setTimeout(() => r(null), 1200)),
      ]);
    }
    const enTasks: Promise<Partial<HarvestedSubtitleCandidate>[]>[] = [
      fetchOpenSubtitlesV3Candidates({
        type: effectiveType,
        imdbId,
        season,
        episode,
        wantLang: 'en',
        maxItems: 2,
      }),
      fetchOpenSubtitlesRestCandidates({
        type: effectiveType,
        imdbId,
        queryTitle: searchTitle,
        season,
        episode,
        langCode: 'eng',
        maxItems: 2,
      }),
      fetchSubf2mSubtitleCandidates({
        queryTitle: searchTitle,
        altTitle: opts.title,
        year: opts.year,
        type: effectiveType,
        season,
        episode,
        wantLang: 'en',
        maxItems: 1,
      }),
    ];
    if (effectiveType === 'movie') {
      enTasks.push(
        fetchYifySubtitlesChCandidates(imdbId, 'en', 1),
        fetchYtsSubtitleCandidates(imdbId, 'en', 1)
      );
    } else {
      enTasks.push(
        fetchGestdownCandidates({
          queryTitle: searchTitle,
          season,
          episode,
          lang: 'en',
          maxItems: 1,
        })
      );
    }
    const enSettled = await Promise.race([
      Promise.allSettled(enTasks),
      new Promise<PromiseSettledResult<Partial<HarvestedSubtitleCandidate>[]>[]>((r) =>
        setTimeout(() => r([]), 2600)
      ),
    ]);
    for (const r of enSettled) {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) {
        allCandidates.push(...r.value);
      }
    }
  }

  const seenFingerprints = new Set<string>();
  const uniqueScored: HarvestedSubtitleCandidate[] = [];

  allCandidates.forEach((cand, idx) => {
    if (!cand.vtt || !cand.cues || cand.cues.length === 0) return;
    // Final strict series episode guard across every source
    if (
      effectiveType === 'series' &&
      episode &&
      cand.releaseName &&
      evaluateSeriesEpisodeFit(cand.releaseName, season, episode) === 'conflict'
    ) {
      return;
    }

    const fp = `${cand.verifiedVietnamese ? 'vi' : 'en'}:${Math.round((cand.cueCount || 0) / 5)}:${String(cand.sampleLine || '').toLowerCase().slice(0, 32)}`;
    if (seenFingerprints.has(fp)) return;
    seenFingerprints.add(fp);

    uniqueScored.push({
      id: `sub_${idx}_${Math.random().toString(36).slice(2, 7)}`,
      source: cand.source || 'Subtitle',
      releaseName: cand.releaseName || '',
      lang: cand.verifiedVietnamese ? 'vi' : 'en',
      verifiedVietnamese: Boolean(cand.verifiedVietnamese),
      viRatio: cand.viRatio || 0,
      cueCount: cand.cueCount || cand.cues.length,
      durationSpanSec: cand.durationSpanSec || 0,
      lastCueSec: cand.lastCueSec || cand.cues[cand.cues.length - 1]?.endSec || 0,
      matchScore: scoreSubtitleCandidate(cand, effectiveType),
      sampleLine: cand.sampleLine || '',
      vtt: cand.vtt,
      cues: cand.cues,
      isVnDirect: cand.isVnDirect,
      exactImdb: cand.exactImdb,
      episodeVerified: Boolean(cand.episodeVerified),
      downloads: cand.downloads,
    });
  });

  const sortBucket = (a: HarvestedSubtitleCandidate, b: HarvestedSubtitleCandidate) => {
    if (Boolean(a.episodeVerified) !== Boolean(b.episodeVerified)) {
      return a.episodeVerified ? -1 : 1;
    }
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    return (b.downloads || 0) - (a.downloads || 0);
  };

  // Reserve dedicated slots for BOTH Vietnamese (top 10) and English (top 6) so Bilingual mode always has rich tracks!
  const viTracks = uniqueScored.filter((c) => c.verifiedVietnamese).sort(sortBucket).slice(0, 10);
  const enTracks = uniqueScored.filter((c) => !c.verifiedVietnamese).sort(sortBucket).slice(0, 6);
  const finalTop = [...viTracks, ...enTracks];

  if (finalTop.length > 0) {
    setCache(harvestCache, cacheKey, { imdbId, candidates: finalTop }, HARVEST_TTL_MS);
  }

  return {
    imdbId,
    candidates: offsetSec
      ? finalTop.map((c) => {
          const shifted = shiftVtt(c.vtt, offsetSec);
          return { ...c, vtt: shifted, cues: cleanAndSortCues(parseVttCues(shifted)) };
        })
      : finalTop,
  };
}

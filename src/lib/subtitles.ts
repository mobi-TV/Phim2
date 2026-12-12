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

const SUB_MATCH_STOPWORDS = new Set([
  'the', 'a', 'an', 'in', 'of', 'to', 'on', 'at', 'by', 'or', 'for', 'and', 'is', 'it',
  'la', 'va', 'cua', 'cho', 'tu', 'voi',
]);

function computeTitleSimilarity(a: string, b: string): number {
  const tokenize = (s: string) =>
    cleanSearchTitleForSub(s)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 || /^\d+$/.test(t));
  const setA = new Set(tokenize(a));
  const setB = new Set(tokenize(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  let substantiveInter = 0;
  for (const t of setA) {
    if (setB.has(t)) {
      inter++;
      if (!SUB_MATCH_STOPWORDS.has(t)) substantiveInter++;
    }
  }
  if (inter > 0 && substantiveInter === 0) return 0;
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
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
      headers: {
        'User-Agent': 'TemporaryUserAgent',
        ...headers,
      },
    });
    return res;
  } catch {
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

function toVietnameseSlug(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

function normalizeImdbString(raw: unknown): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (/^tt\d{5,12}$/i.test(s)) return s.toLowerCase();
  if (/^\d{5,10}$/.test(s)) return `tt${s}`;
  return null;
}

const imdbInFlight = new Map<string, Promise<string | null>>();

/**
 * Resolve IMDb ID (tt...) instantly from direct imdbId, or in parallel from KKPhim/VSMOV/NguonC (both original & VN slugs) + Cinemeta.
 * Shares in-flight promises across concurrent fast/deep harvest threads.
 */
async function resolveImdbId(opts: {
  slug?: string;
  title?: string;
  originName?: string;
  year?: number;
  type: 'movie' | 'series';
  imdbId?: string;
  tmdbId?: string;
}): Promise<string | null> {
  const direct = normalizeImdbString(opts.imdbId);
  if (direct) return direct;

  const key = `${opts.type}:${opts.slug || ''}:${opts.originName || opts.title || ''}:${opts.year || ''}`.toLowerCase();
  const cached = getCache(imdbCache, key);
  if (cached) return cached;

  const existingPromise = imdbInFlight.get(key);
  if (existingPromise) return existingPromise;

  const workPromise = (async (): Promise<string | null> => {

  const candidateSlugs = Array.from(
    new Set(
      [opts.slug, toVietnameseSlug(opts.title || ''), toVietnameseSlug(opts.originName || '')]
        .map((s) => String(s || '').trim())
        .filter((s) => s.length >= 2 && /^[a-zA-Z0-9_-]+$/.test(s))
    )
  ).slice(0, 3);

  const originClean = cleanSearchTitleForSub(opts.originName || '');
  const titleClean = cleanSearchTitleForSub(opts.title || '');
  // For global English databases (IMDb & Cinemeta), use originName when available so Vietnamese translations don't cause wrong-title hits
  const globalQueries = Array.from(
    new Set((originClean.length >= 2 ? [originClean] : [titleClean]).filter((q) => q.length >= 2))
  );

  const extractValidatedVnImdb = (d: any): string | null => {
    const m = d?.movie || d?.item;
    const id = normalizeImdbString(m?.imdb?.id || m?.imdb_id);
    if (!id) return null;
    if (opts.year) {
      const mYear = Number(m?.year || 0);
      if (mYear >= 1900 && Math.abs(opts.year - mYear) > 2) return null;
    }
    if (originClean.length >= 2) {
      const mOrigin = String(m?.origin_name || m?.original_name || m?.name || '');
      if (mOrigin && computeTitleSimilarity(originClean, mOrigin) < 0.35 && computeTitleSimilarity(titleClean, String(m?.name || '')) < 0.5) {
        return null;
      }
    }
    return id;
  };

  // Launch ALL VN detail lookups + IMDb Suggest + Cinemeta queries simultaneously
  const vnTasks: Promise<string | null>[] = [];
  for (const sl of candidateSlugs) {
    vnTasks.push(
      fetchWithTimeout(`https://phimapi.com/phim/${encodeURIComponent(sl)}`, 2200)
        .then((r) => (r?.ok ? r.json() : null))
        .then(extractValidatedVnImdb)
        .catch(() => null),
      fetchWithTimeout(`https://vsmov.com/api/phim/${encodeURIComponent(sl)}`, 2200)
        .then((r) => (r?.ok ? r.json() : null))
        .then(extractValidatedVnImdb)
        .catch(() => null),
      fetchWithTimeout(`https://phim.nguonc.com/api/film/${encodeURIComponent(sl)}`, 2200)
        .then((r) => (r?.ok ? r.json() : null))
        .then(extractValidatedVnImdb)
        .catch(() => null)
    );
  }

  const cinemetaTasks: Promise<string | null>[] = globalQueries.map(async (q) => {
    const url = `https://v3-cinemeta.strem.io/catalog/${opts.type}/top/search=${encodeURIComponent(q)}.json`;
    const res = await fetchWithTimeout(url, 3600);
    if (!res || !res.ok) return null;
    try {
      const data = await res.json();
      const metas: any[] = Array.isArray(data?.metas) ? data.metas : [];
      let bestId: string | null = null;
      let bestScore = 0;
      for (const m of metas.slice(0, 8)) {
        const id = normalizeImdbString(m?.imdb_id || m?.id);
        if (!id) continue;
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
      return bestId && bestScore >= 0.45 ? bestId : null;
    } catch {
      return null;
    }
  });

  // IMDb public suggestion JSON API (ultra-reliable & ~300-700ms for global movies & TV series)
  const imdbSuggestTasks: Promise<string | null>[] = globalQueries.map(async (q) => {
    const url = `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(q.toLowerCase().slice(0, 60))}.json`;
    const res = await fetchWithTimeout(url, 3200, { 'User-Agent': FIML4K_USER_AGENT });
    if (!res || !res.ok) return null;
    try {
      const data = await res.json();
      const list: any[] = Array.isArray(data?.d) ? data.d : [];
      let bestId: string | null = null;
      let bestScore = 0;
      for (const item of list.slice(0, 8)) {
        const id = normalizeImdbString(item?.id);
        if (!id) continue;
        const qid = String(item?.qid || item?.q || '').toLowerCase();
        if (opts.type === 'series' && qid && !qid.includes('tv')) continue;
        if (opts.type === 'movie' && qid && qid.includes('tvseries')) continue;
        let sim = computeTitleSimilarity(q, String(item?.l || ''));
        const mYear = Number(item?.y || 0);
        if (opts.year && mYear) {
          if (Math.abs(opts.year - mYear) <= 1) sim += 0.28;
          else if (Math.abs(opts.year - mYear) > 2) sim -= 0.35;
        }
        if (sim > bestScore) {
          bestScore = sim;
          bestId = id;
        }
      }
      return bestId && bestScore >= 0.45 ? bestId : null;
    } catch {
      return null;
    }
  });

  // Return the first non-null IMDb ID immediately without waiting for slower stragglers
  const allTasks = [...vnTasks, ...imdbSuggestTasks, ...cinemetaTasks];
  let imdbId: string | null = null;
  if (allTasks.length > 0) {
    imdbId = await new Promise<string | null>((resolve) => {
      let pending = allTasks.length;
      let done = false;
      for (const p of allTasks) {
        p.then((found) => {
          if (!done && found) {
            done = true;
            resolve(found);
            return;
          }
          pending -= 1;
          if (!done && pending <= 0) {
            done = true;
            resolve(null);
          }
        }).catch(() => {
          pending -= 1;
          if (!done && pending <= 0) {
            done = true;
            resolve(null);
          }
        });
      }
    });
  }

    if (imdbId) setCache(imdbCache, key, imdbId, IMDB_TTL_MS);
    return imdbId;
  })();

  imdbInFlight.set(key, workPromise);
  try {
    return await workPromise;
  } finally {
    imdbInFlight.delete(key);
  }
}

/**
 * BOT Cấy Mắt: Extract embedded subtitle tracks (#EXT-X-MEDIA:TYPE=SUBTITLES) directly from an HLS master playlist.
 */
async function fetchEmbeddedM3u8Subtitles(streamUrl?: string): Promise<Partial<HarvestedSubtitleCandidate>[]> {
  if (!streamUrl || !isSafePublicHttpUrl(streamUrl) || !streamUrl.toLowerCase().includes('.m3u8')) {
    return [];
  }
  try {
    const res = await fetchWithTimeout(streamUrl, 2800, {
      'User-Agent': FIML4K_USER_AGENT,
    });
    if (!res || !res.ok) return [];
    const text = await res.text();
    if (!text.includes('TYPE=SUBTITLES')) return [];

    const baseUrl = streamUrl.substring(0, streamUrl.lastIndexOf('/') + 1);
    const matches: { uri: string; name: string }[] = [];
    const seen = new Set<string>();
    const lineRegex = /#EXT-X-MEDIA:[^\n]*TYPE=SUBTITLES[^\n]*/gi;
    let m: RegExpExecArray | null;
    while ((m = lineRegex.exec(text)) !== null) {
      const line = m[0];
      const uriMatch = line.match(/URI=["']([^"']+)["']/i);
      const nameMatch = line.match(/NAME=["']([^"']+)["']/i);
      if (!uriMatch?.[1]) continue;
      let uri = uriMatch[1];
      if (!uri.startsWith('http')) {
        try {
          uri = new URL(uri, baseUrl).toString();
        } catch {
          uri = baseUrl + uri;
        }
      }
      if (!seen.has(uri) && isSafePublicHttpUrl(uri)) {
        seen.add(uri);
        matches.push({ uri, name: nameMatch?.[1] || 'HLS Track' });
      }
    }
    if (matches.length === 0) return [];

    const settled = await Promise.allSettled(
      matches.slice(0, 3).map(async (item, idx) => {
        let targetUri = item.uri;
        if (targetUri.toLowerCase().includes('.m3u8')) {
          const plRes = await fetchWithTimeout(targetUri, 2600, { 'User-Agent': FIML4K_USER_AGENT });
          if (!plRes || !plRes.ok) return null;
          const plText = await plRes.text();
          const plBase = targetUri.substring(0, targetUri.lastIndexOf('/') + 1);
          const segLine = plText
            .split('\n')
            .map((l) => l.trim())
            .find((l) => l && !l.startsWith('#') && /\.(vtt|srt|webvtt)/i.test(l));
          if (!segLine) return null;
          targetUri = segLine.startsWith('http') ? segLine : new URL(segLine, plBase).toString();
        }
        const parsed = await downloadSubtitleBufferToVtt(targetUri, 0, {
          'User-Agent': FIML4K_USER_AGENT,
        });
        if (!parsed) return null;
        return {
          ...parsed,
          lang: parsed.actualLang,
          source: `HLS Nhúng #${idx + 1}`,
          releaseName: `${item.name} (Bóc tách từ luồng phát)`,
          isVnDirect: true,
          exactImdb: true,
          episodeVerified: true,
          downloads: 1800,
        } as Partial<HarvestedSubtitleCandidate>;
      })
    );

    const out: Partial<HarvestedSubtitleCandidate>[] = [];
    for (const r of settled) {
      if (r.status === 'fulfilled' && r.value) out.push(r.value);
    }
    return out;
  } catch {
    return [];
  }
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

    const relevantVttTracks = info.vttTracks.filter((tr) => {
      const lbl = `${tr.name || ''} ${tr.lang || ''}`.toLowerCase();
      if (!lbl.trim()) return true;
      return /\b(vi|vie|vn|viet|vietnamese|tiếng việt|tieng viet|en|eng|english|sdh|cc)\b/.test(lbl);
    });
    const tracksToPull = (relevantVttTracks.length > 0 ? relevantVttTracks : info.vttTracks).slice(0, 4);

    const out: Partial<HarvestedSubtitleCandidate>[] = [];
    const downloaded = await Promise.allSettled(
      tracksToPull.map(async (tr) => {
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

      const toDownload: any[] = [];
      for (const item of filtered) {
        if (toDownload.length >= opts.maxItems + 1) break;
        const dl = item.SubDownloadLink;
        if (!dl || seenDl.has(dl)) continue;
        seenDl.add(dl);
        toDownload.push(item);
      }

      const settled = await Promise.allSettled(
        toDownload.map(async (item) => {
          const parsed = await downloadSubtitleBufferToVtt(item.SubDownloadLink, 0, {}, opts.episode, opts.season);
          if (!parsed) return null;
          const itemEp = parseInt(String(item.SeriesEpisode || '0'), 10);
          const relName = String(item.MovieReleaseName || item.SubFileName || item.MovieName || '')
            .replace(/[\r\n<>]/g, ' ')
            .trim()
            .slice(0, 75);
          const epVerified =
            opts.type !== 'series' ||
            (opts.episode ? itemEp === opts.episode || evaluateSeriesEpisodeFit(relName, opts.season, opts.episode) === 'exact' : true);
          return {
            parsed,
            relName,
            epVerified,
            downloads: parseInt(item.SubDownloadsCnt || '0', 10) || 0,
          };
        })
      );

      for (const r of settled) {
        if (results.length >= opts.maxItems) break;
        if (r.status === 'fulfilled' && r.value) {
          const { parsed, relName, epVerified, downloads } = r.value;
          results.push({
            ...parsed,
            lang: parsed.actualLang,
            source: entry.exactImdb
              ? `OpenSubtitles REST #${results.length + 1}`
              : `OpenSubtitles Title #${results.length + 1}`,
            releaseName: relName,
            exactImdb: entry.exactImdb,
            episodeVerified: epVerified,
            downloads,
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
    const targetSubs = allSubs
      .filter((s) =>
        opts.wantLang === 'vi'
          ? s.lang === 'vie' || s.lang === 'vi' || s.lang === 'vn'
          : s.lang === 'eng' || s.lang === 'en'
      )
      .filter((s) => Boolean(s?.url))
      .slice(0, opts.maxItems + 1);

    const settled = await Promise.allSettled(
      targetSubs.map(async (sub) => {
        const parsed = await downloadSubtitleBufferToVtt(sub.url, 0, {}, opts.episode, opts.season);
        if (!parsed) return null;
        const rawName = String(sub.movieReleaseName || sub.subtitleFileName || sub.id || 'OpenSubtitles v3')
          .replace(/\.(srt|vtt|sub)$/i, '')
          .replace(/[\r\n<>]/g, ' ')
          .trim()
          .slice(0, 72);
        return { parsed, rawName };
      })
    );

    for (const r of settled) {
      if (results.length >= opts.maxItems) break;
      if (r.status === 'fulfilled' && r.value) {
        results.push({
          ...r.value.parsed,
          lang: r.value.parsed.actualLang,
          source: `OpenSubtitles v3 #${results.length + 1}`,
          releaseName: r.value.rawName,
          exactImdb: true,
          episodeVerified: true,
          downloads: 650,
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
  maxItems = 3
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
    const seenPaths = new Set<string>();
    let match: RegExpExecArray | null;
    while ((match = regex.exec(html)) !== null) {
      if (match[1].toLowerCase().includes(targetWord)) {
        const linkMatch = match[1].match(/href="(\/subtitles\/[^"]+)"/i);
        if (linkMatch?.[1] && !seenPaths.has(linkMatch[1])) {
          seenPaths.add(linkMatch[1]);
          paths.push(linkMatch[1]);
        }
      }
    }

    const settled = await Promise.allSettled(
      paths.slice(0, maxItems).map(async (p) => {
        const pageRes = await fetchWithTimeout(`https://yts-subs.com${p}`, 3800, {
          'User-Agent': FIML4K_USER_AGENT,
        });
        if (!pageRes || !pageRes.ok) return null;
        const pageHtml = await pageRes.text();
        const dataLinkMatch = pageHtml.match(/data-link="([a-zA-Z0-9+/=]+)"/i);
        if (!dataLinkMatch?.[1]) return null;
        const zipUrl = Buffer.from(dataLinkMatch[1], 'base64').toString('utf8');
        const parsed = await downloadSubtitleBufferToVtt(zipUrl, 0, {
          'User-Agent': FIML4K_USER_AGENT,
        });
        if (!parsed) return null;
        return {
          parsed,
          releaseName: p.split('/').pop()?.replace(/-/g, ' ').slice(0, 70) || 'YTS-Subs',
        };
      })
    );

    for (const r of settled) {
      if (r.status === 'fulfilled' && r.value) {
        results.push({
          ...r.value.parsed,
          lang: r.value.parsed.actualLang,
          source: `YTS-Subs #${results.length + 1}`,
          releaseName: r.value.releaseName,
          exactImdb: true,
          downloads: 520,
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

/**
 * VipTorrent Vietnamese Subtitle Cloud (viptorrent.nadan.cloud -> tool.gihana.cloud)
 * High-accuracy IMDb-matched Vietnamese SRT/VTT for both Movies & TV Series episodes.
 */
async function fetchVipTorrentSubtitleCandidates(opts: {
  type: 'movie' | 'series';
  imdbId: string | null;
  season: number | null;
  episode: number | null;
  maxItems?: number;
}): Promise<Partial<HarvestedSubtitleCandidate>[]> {
  if (!opts.imdbId || !opts.imdbId.startsWith('tt')) return [];
  const maxItems = opts.maxItems ?? 3;
  const queryId =
    opts.type === 'series' && opts.season && opts.episode
      ? `${opts.imdbId}:${opts.season}:${opts.episode}`
      : opts.imdbId;

  try {
    const res = await fetchWithTimeout(
      `https://viptorrent.nadan.cloud/subtitles/${opts.type}/${encodeURIComponent(queryId)}.json`,
      3600,
      { 'User-Agent': FIML4K_USER_AGENT }
    );
    if (!res || !res.ok) return [];
    const data = await res.json();
    const list: any[] = Array.isArray(data?.subtitles) ? data.subtitles : [];
    const valid = list.filter((s) => s?.url && isSafePublicHttpUrl(String(s.url))).slice(0, maxItems);
    if (valid.length === 0) return [];

    const settled = await Promise.allSettled(
      valid.map(async (sub, idx) => {
        const parsed = await downloadSubtitleBufferToVtt(
          String(sub.url),
          0,
          { 'User-Agent': FIML4K_USER_AGENT },
          opts.episode,
          opts.season
        );
        if (!parsed) return null;
        const rawTitle = String(sub.title || sub.label || sub.id || 'VipTorrent Auto')
          .replace(/[^\p{L}\p{N}\s._\-()[\]]/gu, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 72);
        return {
          ...parsed,
          lang: parsed.actualLang,
          source: `VipTorrent${idx > 0 ? ` #${idx + 1}` : ''}`,
          releaseName: rawTitle || `VipTorrent (${opts.imdbId})`,
          isVnDirect: true,
          exactImdb: true,
          episodeVerified: true,
          downloads: 2400,
        } as Partial<HarvestedSubtitleCandidate>;
      })
    );

    const out: Partial<HarvestedSubtitleCandidate>[] = [];
    for (const r of settled) {
      if (r.status === 'fulfilled' && r.value) out.push(r.value);
    }
    return out;
  } catch {
    return [];
  }
}

function buildVttFromJsonCues(rawCues: any[]): string {
  if (!Array.isArray(rawCues) || rawCues.length === 0) return '';
  const lines: string[] = ['WEBVTT', ''];
  for (const item of rawCues) {
    const startSec = Number(item?.start ?? item?.startSec ?? item?.from);
    const endSec = Number(item?.end ?? item?.endSec ?? item?.to);
    const text = String(item?.text ?? item?.content ?? '').trim();
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec || !text) continue;
    lines.push(`${msToVtt(Math.round(startSec * 1000))} --> ${msToVtt(Math.round(endSec * 1000))}`);
    lines.push(text);
    lines.push('');
  }
  return lines.join('\n');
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

    // Query BOTH the incoming slug (e.g. spider-man-brand-new-day -> HieuGa SubDL community)
    // AND the Vietnamese title slug (e.g. nguoi-nhen-khoi-dau-moi -> HieuGa Official Onflix Cloud VTT)!
    const slugsToQuery = Array.from(
      new Set(
        [opts.slug, toVietnameseSlug(opts.title || ''), toVietnameseSlug(opts.originName || '')]
          .map((s) => String(s || '').trim())
          .filter((s) => s.length >= 2 && /^[a-zA-Z0-9_-]+$/.test(s))
      )
    ).slice(0, 2);

    const searchOneSlug = async (targetSlug: string) => {
      const params = new URLSearchParams();
      params.set('slug', targetSlug);
      if (opts.originName) params.set('originName', opts.originName);
      if (fullName) params.set('name', fullName);
      if (opts.year) params.set('year', String(opts.year));
      params.set('episodeName', epLabel);
      params.set('episode', String(epNum));
      params.set('videoWidth', '1920');
      params.set('videoHeight', '1080');

      const headers = {
        Referer: `https://hieugaphim.fun/movie/${encodeURIComponent(targetSlug)}`,
        'User-Agent': FIML4K_USER_AGENT,
        Accept: 'application/json',
      };

      const res = await fetch(`https://hieugaphim.fun/api/subtitles/search?${params.toString()}`, {
        headers,
        signal: AbortSignal.timeout(4500),
      }).catch(() => null);
      if (!res || !res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data) return null;
      return { data, headers };
    };

    const searchResponses = (await Promise.all(slugsToQuery.map(searchOneSlug))).filter(Boolean) as {
      data: any;
      headers: Record<string, string>;
    }[];
    if (searchResponses.length === 0) return [];

    const seenTrackKey = new Set<string>();
    const trackJobs: { track: any; data: any; headers: Record<string, string> }[] = [];

    for (const { data, headers } of searchResponses) {
      const viList: any[] = Array.isArray(data?.subtitlesByLang?.vi) ? data.subtitlesByLang.vi : [];
      const enList: any[] = Array.isArray(data?.subtitlesByLang?.en) ? data.subtitlesByLang.en : [];
      for (const track of [...viList.slice(0, 4), ...enList.slice(0, 2)]) {
        const key = String(track?.id || track?.downloadUrl || track?.releaseName || '');
        if (!key || seenTrackKey.has(key)) continue;
        seenTrackKey.add(key);
        trackJobs.push({ track, data, headers });
      }
    }
    if (trackJobs.length === 0) return [];

    const downloadOne = async (
      job: { track: any; data: any; headers: Record<string, string> },
      idx: number
    ): Promise<Partial<HarvestedSubtitleCandidate> | null> => {
      const { track, data, headers } = job;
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

      let parsed =
        directUrl && isSafePublicHttpUrl(directUrl)
          ? await downloadSubtitleBufferToVtt(
              directUrl,
              0,
              {
                Referer: 'https://hieugaphim.fun/',
                'User-Agent': FIML4K_USER_AGENT,
              },
              opts.episode
            )
          : null;

      // Fallback to HieuGaPhim's /api/subtitles/download endpoint (handles BOTH raw VTT/SRT AND JSON { cues: [...] }!)
      if (!parsed && proxyDl && isSafePublicHttpUrl(proxyDl)) {
        const dlRes = await fetchWithTimeout(proxyDl, 4200, headers);
        if (dlRes && dlRes.ok) {
          const text = await dlRes.text();
          if (text.trim().startsWith('{')) {
            try {
              const json = JSON.parse(text);
              let vttStr = String(json?.vtt || json?.content || json?.subtitle || '');
              if (!vttStr && Array.isArray(json?.cues) && json.cues.length > 0) {
                vttStr = buildVttFromJsonCues(json.cues);
              }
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
        isOfficial || data?.subtitleOrigin?.type === 'onflix_cloud'
          ? 'HieuGaPhim Official'
          : 'HieuGaPhim SubDL';

      return {
        ...parsed,
        lang: parsed.actualLang,
        source: `${originLabel}${idx > 0 && !isOfficial ? ` #${idx + 1}` : ''}`,
        releaseName: relStr.slice(0, 80),
        isVnDirect: true,
        exactImdb: true,
        episodeVerified: isOfficial || evaluateSeriesEpisodeFit(relStr, null, opts.episode) === 'exact',
        downloads: isOfficial ? 99999 : Number(track?.downloads) || 3500,
      };
    };

    const settled = await Promise.allSettled(trackJobs.slice(0, 8).map((j, i) => downloadOne(j, i)));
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
  maxItems = 3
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
    const seenPaths = new Set<string>();
    let rm: RegExpExecArray | null;
    while ((rm = rowRegex.exec(html)) !== null) {
      if (rm[1].toLowerCase().includes(targetWord)) {
        const hrefMatch = rm[1].match(/href="(\/subtitles\/[a-z0-9-]+)"/i);
        if (hrefMatch?.[1] && !seenPaths.has(hrefMatch[1])) {
          seenPaths.add(hrefMatch[1]);
          subPaths.push(hrefMatch[1]);
        }
      }
    }

    const settled = await Promise.allSettled(
      subPaths.slice(0, maxItems).map(async (subPath) => {
        const detailUrl = `https://yifysubtitles.ch${subPath}`;
        const detailRes = await fetchWithTimeout(detailUrl, 3600, {
          'User-Agent': FIML4K_USER_AGENT,
          Referer: listUrl,
        });
        if (!detailRes || !detailRes.ok) return null;
        const detailHtml = await detailRes.text();
        const zipMatch = detailHtml.match(/href="(\/subtitle\/[a-z0-9._-]+\.zip)"/i);
        const zipPath = zipMatch?.[1];
        if (!zipPath || zipPath.includes('..')) return null;

        const parsed = await downloadSubtitleBufferToVtt(
          `https://yifysubtitles.ch${zipPath}`,
          0,
          {
            'User-Agent': FIML4K_USER_AGENT,
            Referer: detailUrl,
          }
        );
        if (!parsed) return null;
        return {
          parsed,
          releaseName: subPath.split('/').pop()?.replace(/-/g, ' ').slice(0, 72) || 'YIFYSubtitles',
        };
      })
    );

    for (const r of settled) {
      if (r.status === 'fulfilled' && r.value) {
        results.push({
          ...r.value.parsed,
          lang: r.value.parsed.actualLang,
          source: `YIFYSubtitles #${results.length + 1}`,
          releaseName: r.value.releaseName,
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
      // Strict anti-mismatch check: strip release tags/year/codec from SubtitleCat slug and verify title similarity
      const releaseTitlePart = cleanRelease
        .replace(/[-._]+/g, ' ')
        .replace(/\b(19\d{2}|20\d{2}|2160p|1080p|720p|480p|bluray|webrip|web[\s-]?dl|hdrip|dvdrip|brrip|x264|x265|hevc|h264|aac|dts|yify|yts|rarbg|etrg|s\d{1,2}e\d{1,3}|complete|extended|unrated|directors?[\s-]?cut)\b.*/i, '')
        .trim();
      const relYearMatch = cleanRelease.match(/\b(19\d{2}|20\d{2})\b/);
      if (opts.year && relYearMatch) {
        const relYear = parseInt(relYearMatch[1], 10);
        if (Math.abs(opts.year - relYear) > 2) continue;
      }
      const titleSim = computeTitleSimilarity(cleanQ, releaseTitlePart || cleanRelease.replace(/[-._]+/g, ' '));
      if (titleSim < 0.6) continue;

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
    let bestShow: any = null;
    let bestSim = 0;
    for (const s of shows) {
      const sim = computeTitleSimilarity(cleanQ, String(s?.name || ''));
      if (sim > bestSim) {
        bestSim = sim;
        bestShow = s;
      }
    }
    if (!bestShow || bestSim < 0.5) return [];
    const showId = String(bestShow?.id || '').trim();
    if (!showId || !/^[a-zA-Z0-9_-]{6,64}$/.test(showId)) return [];

    const gestLang = opts.lang === 'vi' ? 'vie' : 'eng';
    const subRes = await fetchWithTimeout(
      `https://api.gestdown.info/subtitles/get/${encodeURIComponent(showId)}/${opts.season}/${opts.episode}/${gestLang}`,
      3400,
      { Accept: 'application/json' }
    );
    if (!subRes || !subRes.ok) return [];
    const subData = await subRes.json();
    const list: any[] = Array.isArray(subData?.matchingSubtitles) ? subData.matchingSubtitles : [];
    const validItems = list
      .filter((item) => /^[a-zA-Z0-9_-]{6,80}$/.test(String(item?.subtitleId || '').trim()))
      .slice(0, maxItems + 1);

    const settled = await Promise.allSettled(
      validItems.map(async (item) => {
        const subUuid = String(item.subtitleId).trim();
        const parsed = await downloadSubtitleBufferToVtt(
          `https://api.gestdown.info/subtitles/download/${encodeURIComponent(subUuid)}`,
          0
        );
        if (!parsed) return null;
        return {
          parsed,
          version: String(item?.version || bestShow?.name || 'Gestdown').slice(0, 72),
          downloads: Number(item?.downloadCount) || 350,
        };
      })
    );

    const results: Partial<HarvestedSubtitleCandidate>[] = [];
    for (const r of settled) {
      if (results.length >= maxItems) break;
      if (r.status === 'fulfilled' && r.value) {
        results.push({
          ...r.value.parsed,
          lang: r.value.parsed.actualLang,
          source: `Gestdown TV #${results.length + 1}`,
          releaseName: r.value.version,
          exactImdb: false,
          episodeVerified: true,
          downloads: r.value.downloads,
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
 * Full-Parallel Multi-Source Subtitle Harvester:
 * Simultaneously harvests Vietnamese & English subtitles from ALL sources without early short-circuiting:
 * Film4K VTT + HieuGaPhim Official/SubDL + OpenSubtitles REST + OpenSubtitles v3 + YTS-Subs + YIFYSubtitles.ch
 * + Subf2m + SubtitleCat + VNStream + Gestdown TV + HLS Embedded (BOT Cấy Mắt).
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
  imdbId?: string;
  tmdbId?: string;
  streamUrl?: string;
  mode?: 'fast' | 'deep' | 'all';
}): Promise<{ imdbId: string | null; candidates: HarvestedSubtitleCandidate[] }> {
  const effectiveType: 'movie' | 'series' =
    opts.type === 'series' || (opts.season && opts.episode) ? 'series' : 'movie';
  const season = effectiveType === 'series' ? opts.season || 1 : null;
  const episode = effectiveType === 'series' ? opts.episode || 1 : null;
  const offsetSec = Number(opts.offsetSec) || 0;
  const mode: 'fast' | 'deep' | 'all' =
    opts.mode === 'fast' || opts.mode === 'deep' ? opts.mode : 'all';

  const cacheKey = `${mode}:${effectiveType}:${opts.slug || ''}:${opts.originName || opts.title || ''}:${opts.year || ''}:${season || 0}:${episode || 0}:${opts.imdbId || ''}`.toLowerCase();
  const cached = getCache(harvestCache, cacheKey);
  if (cached) {
    return {
      imdbId: cached.imdbId,
      candidates: offsetSec
        ? cached.candidates.map((c) => {
            const shifted = shiftVtt(c.vtt, offsetSec);
            return { ...c, vtt: shifted, cues: cleanAndSortCues(parseVttCues(shifted)) };
          })
        : cached.candidates,
    };
  }

  const searchTitle = cleanSearchTitleForSub(
    opts.originName || opts.title || (opts.slug || '').replace(/[-_]/g, ' ')
  );

  // Wave 1 (Starts at t=0, no IMDb ID required):
  const directAndTitleTasks: Promise<Partial<HarvestedSubtitleCandidate>[]>[] = [];

  if (mode === 'fast' || mode === 'all') {
    directAndTitleTasks.push(
      fetchFilm4kDirectSubtitles({
        slug: opts.slug,
        title: opts.title,
        originName: opts.originName,
        year: opts.year,
        type: effectiveType,
        season,
        episode,
      }),
      fetchHieuGaSubtitleCandidates({
        slug: opts.slug,
        title: opts.title,
        originName: opts.originName,
        year: opts.year,
        episode,
        episodeName: opts.episodeName,
      }),
      fetchEmbeddedM3u8Subtitles(opts.streamUrl)
    );
  }

  if (mode === 'deep' || mode === 'all') {
    directAndTitleTasks.push(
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
      })
    );

    if (effectiveType === 'series') {
      directAndTitleTasks.push(
        fetchGestdownCandidates({
          queryTitle: searchTitle,
          season,
          episode,
          lang: 'vi',
          maxItems: 2,
        }),
        fetchGestdownCandidates({
          queryTitle: searchTitle,
          season,
          episode,
          lang: 'en',
          maxItems: 1,
        })
      );
    }
  }

  // Resolve IMDb ID in parallel with Wave 1 (0ms if passed directly or cached in imdbCache!)
  const imdbPromise = resolveImdbId({
    slug: opts.slug,
    title: opts.title,
    originName: opts.originName,
    year: opts.year,
    type: effectiveType,
    imdbId: opts.imdbId,
    tmdbId: opts.tmdbId,
  });

  // Collect every task incrementally as soon as it resolves so one slow provider NEVER discards fast providers!
  const allCandidates: Partial<HarvestedSubtitleCandidate>[] = [];
  const collectTask = (p: Promise<Partial<HarvestedSubtitleCandidate>[]>) =>
    p
      .then((items) => {
        if (Array.isArray(items) && items.length > 0) {
          allCandidates.push(...items);
        }
      })
      .catch(() => {});

  const wrappedWave1 = directAndTitleTasks.map(collectTask);

  // Wave 2 (Launches immediately as soon as imdbPromise resolves — each sub-task streams directly into allCandidates!)
  let resolvedImdbId: string | null = null;
  const imdbDependentTask = imdbPromise.then(async (imdbId) => {
    resolvedImdbId = imdbId;
    const tasks: Promise<Partial<HarvestedSubtitleCandidate>[]>[] = [];

    if (mode === 'fast' || mode === 'all') {
      tasks.push(
        fetchVipTorrentSubtitleCandidates({
          type: effectiveType,
          imdbId,
          season,
          episode,
          maxItems: 3,
        }),
        fetchOpenSubtitlesV3Candidates({
          type: effectiveType,
          imdbId,
          season,
          episode,
          wantLang: 'vi',
          maxItems: 3,
        }),
        fetchOpenSubtitlesRestCandidates({
          type: effectiveType,
          imdbId,
          queryTitle: searchTitle,
          season,
          episode,
          langCode: 'vie',
          maxItems: 3,
        }),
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
        })
      );
    }

    if (mode === 'deep' || mode === 'all') {
      tasks.push(fetchVnStreamSubtitleCandidate(imdbId));
      if (effectiveType === 'movie' && imdbId) {
        tasks.push(
          fetchYtsSubtitleCandidates(imdbId, 'vi', 3),
          fetchYtsSubtitleCandidates(imdbId, 'en', 2),
          fetchYifySubtitlesChCandidates(imdbId, 'vi', 3),
          fetchYifySubtitlesChCandidates(imdbId, 'en', 2)
        );
      }
    }

    if (tasks.length > 0) {
      await Promise.allSettled(tasks.map(collectTask));
    }
  });

  const ceilingMs = mode === 'fast' ? 5500 : 8500;
  await Promise.race([
    Promise.allSettled([...wrappedWave1, imdbDependentTask]),
    new Promise<void>((resolve) => setTimeout(resolve, ceilingMs)),
  ]);

  if (!resolvedImdbId) {
    resolvedImdbId = await Promise.race([
      imdbPromise,
      new Promise<string | null>((r) => setTimeout(() => r(null), 200)),
    ]);
  }

  // Deduplicate identical subtitle files while keeping distinct providers & releases visible
  const seenFingerprints = new Set<string>();
  const uniqueScored: HarvestedSubtitleCandidate[] = [];

  allCandidates.forEach((cand, idx) => {
    if (!cand.vtt || !cand.cues || cand.cues.length === 0) return;
    if (
      effectiveType === 'series' &&
      episode &&
      cand.releaseName &&
      evaluateSeriesEpisodeFit(cand.releaseName, season, episode) === 'conflict'
    ) {
      return;
    }

    const sourceFamily = String(cand.source || 'sub')
      .replace(/\s*#\d+$/, '')
      .toLowerCase();
    const sampleNorm = String(cand.sampleLine || '').toLowerCase().slice(0, 32);
    const cueBucket = Math.round((cand.cueCount || 0) / 8);
    const fp = `${sourceFamily}:${cand.verifiedVietnamese ? 'vi' : 'en'}:${cueBucket}:${sampleNorm}`;
    if (seenFingerprints.has(fp)) return;
    seenFingerprints.add(fp);

    uniqueScored.push({
      id: `sub_${mode}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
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

  // Reserve rich slots for BOTH Vietnamese (top 18) and English (top 10) across all sources
  const viTracks = uniqueScored.filter((c) => c.verifiedVietnamese).sort(sortBucket).slice(0, 18);
  const enTracks = uniqueScored.filter((c) => !c.verifiedVietnamese).sort(sortBucket).slice(0, 10);
  const finalTop = [...viTracks, ...enTracks];

  if (finalTop.length > 0) {
    setCache(harvestCache, cacheKey, { imdbId: resolvedImdbId, candidates: finalTop }, HARVEST_TTL_MS);
  }

  return {
    imdbId: resolvedImdbId,
    candidates: offsetSec
      ? finalTop.map((c) => {
          const shifted = shiftVtt(c.vtt, offsetSec);
          return { ...c, vtt: shifted, cues: cleanAndSortCues(parseVttCues(shifted)) };
        })
      : finalTop,
  };
}

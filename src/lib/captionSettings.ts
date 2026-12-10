export type CaptionMode = 'bilingual' | 'vi' | 'en' | 'off';
export type CaptionEdgeStyle = 'drop-shadow' | 'outline' | 'raised' | 'none';
export type CaptionPosition = 'low' | 'mid' | 'high';
export type CaptionFontFamily = 'sans' | 'serif' | 'mono';

export interface YouTubeCaptionSettings {
  mode: CaptionMode;
  fontSize: number; // 75 | 100 | 125 | 150 | 180 (percentage)
  primaryColor: string; // Vietnamese line color
  secondaryColor: string; // English line color
  bgColor: string;
  bgOpacity: number; // 0 | 0.45 | 0.78 | 0.95
  edgeStyle: CaptionEdgeStyle;
  position: CaptionPosition;
  fontFamily: CaptionFontFamily;
}

export interface EpisodeSyncConfig {
  viOffset: number;
  enOffset: number;
  fpsRatio: number; // 1 = standard, 1.042709 = 23.976->25, 0.959041 = 25->23.976
}

export interface SubtitleCueLite {
  startSec: number;
  endSec: number;
  text: string;
}

export const DEFAULT_CAPTION_SETTINGS: YouTubeCaptionSettings = {
  mode: 'bilingual',
  fontSize: 100,
  primaryColor: '#ffffff',
  secondaryColor: '#fde68a',
  bgColor: '#000000',
  bgOpacity: 0.78,
  edgeStyle: 'drop-shadow',
  position: 'low',
  fontFamily: 'sans',
};

export const DEFAULT_EPISODE_SYNC: EpisodeSyncConfig = {
  viOffset: 0,
  enOffset: 0,
  fpsRatio: 1,
};

export const FPS_SYNC_PRESETS: { label: string; ratio: number; desc: string }[] = [
  { label: '1.0x Chuẩn', ratio: 1, desc: 'Tốc độ chuẩn gốc' },
  { label: '23.976 → 25fps', ratio: 25 / 23.976, desc: 'Sub chạy chậm dần (PAL)' },
  { label: '25 → 23.976fps', ratio: 23.976 / 25, desc: 'Sub chạy nhanh dần (NTSC)' },
];

const CAPTION_PREFS_KEY = 'nuiphim_caption_prefs_v2';
const EP_SYNC_MAP_KEY = 'nuiphim_ep_sync_v1';

const ALLOWED_COLORS = new Set([
  '#ffffff',
  '#fde047',
  '#fde68a',
  '#67e8f9',
  '#93c5fd',
  '#86efac',
  '#a7f3d0',
  '#f9a8d4',
  '#e4e4e7',
  '#000000',
  '#0f172a',
  '#1c140d',
]);

export function loadCaptionSettings(): YouTubeCaptionSettings {
  if (typeof window === 'undefined') return DEFAULT_CAPTION_SETTINGS;
  try {
    const raw = window.localStorage.getItem(CAPTION_PREFS_KEY);
    if (!raw) return DEFAULT_CAPTION_SETTINGS;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return DEFAULT_CAPTION_SETTINGS;
    const mode: CaptionMode = ['bilingual', 'vi', 'en', 'off'].includes(parsed.mode)
      ? parsed.mode
      : DEFAULT_CAPTION_SETTINGS.mode;
    const fontSize = [75, 100, 125, 150, 180].includes(Number(parsed.fontSize))
      ? Number(parsed.fontSize)
      : DEFAULT_CAPTION_SETTINGS.fontSize;
    const primaryColor = ALLOWED_COLORS.has(String(parsed.primaryColor))
      ? String(parsed.primaryColor)
      : DEFAULT_CAPTION_SETTINGS.primaryColor;
    const secondaryColor = ALLOWED_COLORS.has(String(parsed.secondaryColor))
      ? String(parsed.secondaryColor)
      : DEFAULT_CAPTION_SETTINGS.secondaryColor;
    const bgColor = ALLOWED_COLORS.has(String(parsed.bgColor))
      ? String(parsed.bgColor)
      : DEFAULT_CAPTION_SETTINGS.bgColor;
    const bgOpacity = [0, 0.45, 0.78, 0.95].includes(Number(parsed.bgOpacity))
      ? Number(parsed.bgOpacity)
      : DEFAULT_CAPTION_SETTINGS.bgOpacity;
    const edgeStyle: CaptionEdgeStyle = ['drop-shadow', 'outline', 'raised', 'none'].includes(parsed.edgeStyle)
      ? parsed.edgeStyle
      : DEFAULT_CAPTION_SETTINGS.edgeStyle;
    const position: CaptionPosition = ['low', 'mid', 'high'].includes(parsed.position)
      ? parsed.position
      : DEFAULT_CAPTION_SETTINGS.position;
    const fontFamily: CaptionFontFamily = ['sans', 'serif', 'mono'].includes(parsed.fontFamily)
      ? parsed.fontFamily
      : DEFAULT_CAPTION_SETTINGS.fontFamily;
    return {
      mode,
      fontSize,
      primaryColor,
      secondaryColor,
      bgColor,
      bgOpacity,
      edgeStyle,
      position,
      fontFamily,
    };
  } catch {
    return DEFAULT_CAPTION_SETTINGS;
  }
}

export function saveCaptionSettings(settings: YouTubeCaptionSettings) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CAPTION_PREFS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function loadEpisodeSync(movieSlug: string, epSlug: string): EpisodeSyncConfig {
  if (typeof window === 'undefined' || !movieSlug || !epSlug) return DEFAULT_EPISODE_SYNC;
  try {
    const raw = window.localStorage.getItem(EP_SYNC_MAP_KEY);
    if (!raw) return DEFAULT_EPISODE_SYNC;
    const map = JSON.parse(raw);
    const entry = map?.[`${movieSlug}::${epSlug}`];
    if (!entry || typeof entry !== 'object') return DEFAULT_EPISODE_SYNC;
    const viOffset = Number.isFinite(Number(entry.viOffset)) ? Number(entry.viOffset) : 0;
    const enOffset = Number.isFinite(Number(entry.enOffset)) ? Number(entry.enOffset) : 0;
    const fpsRatio =
      Number.isFinite(Number(entry.fpsRatio)) && Number(entry.fpsRatio) >= 0.85 && Number(entry.fpsRatio) <= 1.15
        ? Number(entry.fpsRatio)
        : 1;
    return { viOffset, enOffset, fpsRatio };
  } catch {
    return DEFAULT_EPISODE_SYNC;
  }
}

export function saveEpisodeSync(movieSlug: string, epSlug: string, config: EpisodeSyncConfig) {
  if (typeof window === 'undefined' || !movieSlug || !epSlug) return;
  try {
    const raw = window.localStorage.getItem(EP_SYNC_MAP_KEY);
    const map = raw ? JSON.parse(raw) : {};
    const safeMap: Record<string, EpisodeSyncConfig> =
      map && typeof map === 'object' && !Array.isArray(map) ? map : {};
    const keys = Object.keys(safeMap);
    if (keys.length > 180) {
      delete safeMap[keys[0]];
    }
    safeMap[`${movieSlug}::${epSlug}`] = config;
    window.localStorage.setItem(EP_SYNC_MAP_KEY, JSON.stringify(safeMap));
  } catch {
    // ignore storage errors
  }
}

const ROMAN_SEASON_MAP: Record<string, number> = {
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
};

/**
 * Accurately extract Season and Episode numbers from Vietnamese/English movie & episode metadata.
 * Prevents common bugs like hardcoding season=1 for Season 2/3 shows or stripping digits from "tap-05-1080p" into "51080".
 */
export function extractSeasonAndEpisode(opts: {
  movieName?: string;
  originName?: string;
  movieSlug?: string;
  epSlug?: string;
  epName?: string;
  isSeries: boolean;
  episodeIndex?: number;
}): { season: number; episode: number } {
  if (!opts.isSeries) {
    return { season: 1, episode: 1 };
  }

  let season = 1;
  let episode = 0;

  const epCombined = `${opts.epName || ''} ${opts.epSlug || ''}`.toLowerCase();
  const titleCombined = `${opts.movieName || ''} ${opts.originName || ''} ${opts.movieSlug || ''}`.toLowerCase();

  // 1. Check explicit SxxEyy or 2x05 inside episode name/slug first
  const sxeMatch =
    epCombined.match(/\bs(\d{1,2})\s*[-_.\s]?e(\d{1,4})\b/i) ||
    epCombined.match(/\b(\d{1,2})x(\d{1,4})\b/i);
  if (sxeMatch) {
    const s = parseInt(sxeMatch[1], 10);
    const e = parseInt(sxeMatch[2], 10);
    if (s >= 1 && s <= 50) season = s;
    if (e >= 1 && e <= 2000) episode = e;
  }

  // 2. Detect Season from title / originName / slug if not already set by SxxEyy
  if (season === 1) {
    const seasonPatterns = [
      /(?:phần|phan|mùa|mua|season|part)\s*[-_.:]?\s*(\d{1,2})\b/i,
      /\bs0?(\d{1,2})\b/i,
      /-(?:phan|mua|season|part)-(\d{1,2})(?:-|$)/i,
    ];
    for (const re of seasonPatterns) {
      const m = titleCombined.match(re);
      if (m) {
        const s = parseInt(m[1], 10);
        if (s >= 1 && s <= 50) {
          season = s;
          break;
        }
      }
    }
    if (season === 1) {
      const romanMatch = `${opts.movieName || ''} ${opts.originName || ''}`
        .trim()
        .match(/\b(II|III|IV|V|VI|VII|VIII|IX|X)\s*$/);
      if (romanMatch) {
        season = ROMAN_SEASON_MAP[romanMatch[1].toLowerCase()] || 1;
      }
    }
  }

  // 3. Detect Episode number safely (ignoring 1080p/720p/4K/2025/2026 noise)
  if (!episode) {
    const cleanedEp = epCombined
      .replace(/\b(2160|1080|720|480|360)p?\b/gi, ' ')
      .replace(/\b(19\d{2}|20\d{2})\b/g, ' ')
      .replace(/\b4k\b/gi, ' ');

    const epPatterns = [
      /(?:tập|tap|episode|ep|e)\s*[-_.:#]?\s*0*(\d{1,4})\b/i,
      /^\s*0*(\d{1,4})(?:\s*[-–/]\s*\d+)?\s*$/i,
      /(?:^|[\s\-_])0*(\d{1,4})(?:[\s\-_]|$)/,
    ];
    for (const re of epPatterns) {
      const m = cleanedEp.match(re);
      if (m) {
        const e = parseInt(m[1], 10);
        if (e >= 1 && e <= 2000) {
          episode = e;
          break;
        }
      }
    }
  }

  if (!episode) {
    episode = typeof opts.episodeIndex === 'number' && opts.episodeIndex >= 0 ? opts.episodeIndex + 1 : 1;
  }

  return { season, episode };
}

/**
 * Binary search cue lookup supporting optional boundary tolerance (for bilingual pairing)
 * and FPS timeline ratio scaling.
 */
export function findSmartCueIndex(
  cues: SubtitleCueLite[],
  contentTimeSec: number,
  offsetSec = 0,
  fpsRatio = 1,
  toleranceSec = 0
): number {
  if (!cues || cues.length === 0) return -1;
  const targetTime = contentTimeSec * (fpsRatio || 1) - (offsetSec || 0);

  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = cues[mid];
    if (targetTime < c.startSec) {
      hi = mid - 1;
    } else if (targetTime > c.endSec) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }

  // Optional narrow tolerance (e.g. 0.35s) to keep secondary English line locked to primary Vietnamese line
  if (toleranceSec > 0) {
    let bestIdx = -1;
    let bestDist = toleranceSec + 0.001;
    for (const candidateIdx of [hi, lo]) {
      if (candidateIdx >= 0 && candidateIdx < cues.length) {
        const c = cues[candidateIdx];
        const dist =
          targetTime < c.startSec
            ? c.startSec - targetTime
            : targetTime > c.endSec
            ? targetTime - c.endSec
            : 0;
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = candidateIdx;
        }
      }
    }
    return bestIdx;
  }

  return -1;
}

/**
 * Finds the nearest cue index around a given timestamp (for 1-click Dialogue Anchor Snap UI).
 */
export function findNearestCueWindow(
  cues: SubtitleCueLite[],
  contentTimeSec: number,
  offsetSec = 0,
  fpsRatio = 1,
  radius = 2
): { index: number; cue: SubtitleCueLite }[] {
  if (!cues || cues.length === 0) return [];
  const targetTime = contentTimeSec * (fpsRatio || 1) - (offsetSec || 0);

  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].startSec < targetTime) lo = mid + 1;
    else hi = mid - 1;
  }
  const center = Math.max(0, Math.min(cues.length - 1, hi >= 0 ? hi : 0));
  const start = Math.max(0, center - radius);
  const end = Math.min(cues.length - 1, center + radius);
  const out: { index: number; cue: SubtitleCueLite }[] = [];
  for (let i = start; i <= end; i++) {
    out.push({ index: i, cue: cues[i] });
  }
  return out;
}

/**
 * Compares subtitle end/span against actual video duration to detect wrong-episode files
 * or PAL/NTSC 23.976fps vs 25fps speed drift automatically.
 */
export function analyzeTrackDurationFit(
  cues: SubtitleCueLite[],
  videoDurationSec: number
): {
  status: 'unknown' | 'good' | 'fps-23to25' | 'fps-25to23' | 'mismatch';
  suggestedFpsRatio: number;
  message: string;
} {
  if (!cues || cues.length < 15 || !Number.isFinite(videoDurationSec) || videoDurationSec < 180) {
    return { status: 'unknown', suggestedFpsRatio: 1, message: '' };
  }
  const lastCueEnd = cues[cues.length - 1]?.endSec || 0;
  if (lastCueEnd < 60) return { status: 'unknown', suggestedFpsRatio: 1, message: '' };

  const ratio = lastCueEnd / videoDurationSec;
  // Normal movie/episode credits occupy ~3-12% at end, so sub end is typically 0.85..1.03 of video duration
  if (ratio > 1.025 && ratio <= 1.075) {
    return {
      status: 'fps-23to25',
      suggestedFpsRatio: 25 / 23.976,
      message: 'Phát hiện lệch nhẹ FPS (23.976 → 25fps). Bấm tự khớp FPS để chuẩn 100%.',
    };
  }
  if (ratio >= 0.8 && ratio <= 1.025) {
    return {
      status: 'good',
      suggestedFpsRatio: 1,
      message: 'Khớp chuẩn thời lượng tập phim',
    };
  }
  if (ratio < 0.72 || ratio > 1.15) {
    return {
      status: 'mismatch',
      suggestedFpsRatio: 1,
      message: `Thời lượng phụ đề (${Math.round(lastCueEnd / 60)}p) chênh lệch với video (${Math.round(videoDurationSec / 60)}p) — hãy thử đổi bản phụ đề khác.`,
    };
  }
  return { status: 'good', suggestedFpsRatio: 1, message: '' };
}

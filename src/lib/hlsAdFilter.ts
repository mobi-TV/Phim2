/**
 * 2026 Client-Side HLS SSAI Ad-Break Analyzer, Stripper & Content-Clock Mapper
 *
 * Solves two core streaming problems:
 * 1. Strips Server-Side Ad Insertion (SSAI) splice blocks (#EXT-X-DISCONTINUITY / SCTE-35)
 *    directly inside the browser's Shaka / HLS.js response pipeline so ads never break playback.
 * 2. Maps raw video timeline -> true movie content timeline (pausing Subtitles & AI Dubbing
 *    during any unstripped/manual/HieuGaPhim ad break, and subtracting elapsed ad duration
 *    afterward so timing never drifts).
 */

export interface AdBreakInterval {
  startSec: number;
  endSec: number;
  source: 'hls-ssai' | 'hieuga' | 'manual';
}

export interface HlsPlaylistAnalysis {
  cleanedPlaylist: string;
  strippedAdCount: number;
  strippedSeconds: number;
  remainingAdIntervals: AdBreakInterval[];
}

interface ParsedSegment {
  duration: number;
  uri: string;
  lines: string[];
  hasCueOutTag: boolean;
  hasExplicitAdMarker: boolean;
}

interface SegmentBlock {
  segments: ParsedSegment[];
  startSec: number;
  durationSec: number;
  precededByDiscontinuity: boolean;
  hasExplicitCueOut: boolean;
  dirSignature: string;
}

const AD_URL_REGEX =
  /(\/ads?\/|\/advert|quangcao|quang-cao|preroll|midroll|postroll|sponsor|promo[-_/]|doubleclick|googlesyndication|imasdk|vpaid|vast|nhacai|kubet|789bet|jun88|hi88|mb66|f8bet|shbet|new88|ok9|uu88|rr88|8xbet|fb88|w88|vn88|m88|fun88|bk8|tvc[_-]|\/qc\/)/i;

const EXPLICIT_AD_TAG_REGEX =
  /^#(EXT-X-CUE-OUT|EXT-OATCLS-SCTE35|EXT-X-SCTE35|EXT-X-ASSET|EXT-X-DATERANGE:.*SCTE35-OUT)/i;

function computeDirSignature(rawUri: string, baseUrl: string): string {
  try {
    const resolved = new URL(rawUri, baseUrl);
    const parts = resolved.pathname.split('/').filter(Boolean);
    const dir = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
    return `${resolved.host.toLowerCase()}/${dir}`;
  } catch {
    const idx = rawUri.lastIndexOf('/');
    return idx >= 0 ? rawUri.slice(0, idx) : 'relative';
  }
}

function isMediaPlaylist(text: string): boolean {
  return text.includes('#EXTM3U') && text.includes('#EXTINF:') && !text.includes('#EXT-X-STREAM-INF');
}

/**
 * Analyzes an HLS media playlist for SSAI ad splice blocks and optionally strips them cleanly.
 */
export function analyzeAndCleanHlsPlaylist(
  playlistText: string,
  playlistUrl: string,
  stripAds: boolean
): HlsPlaylistAnalysis {
  if (!playlistText || !isMediaPlaylist(playlistText)) {
    return {
      cleanedPlaylist: playlistText,
      strippedAdCount: 0,
      strippedSeconds: 0,
      remainingAdIntervals: [],
    };
  }

  const rawLines = playlistText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const headerLines: string[] = [];
  const footerLines: string[] = [];
  const blocks: SegmentBlock[] = [];

  let currentBlock: SegmentBlock = {
    segments: [],
    startSec: 0,
    durationSec: 0,
    precededByDiscontinuity: false,
    hasExplicitCueOut: false,
    dirSignature: '',
  };

  let pendingLines: string[] = [];
  let inSegments = false;
  let inExplicitCueOut = false;
  let pendingDuration = 0;
  let timelineCursor = 0;

  const finalizeBlock = () => {
    if (currentBlock.segments.length === 0) return;
    // Determine dominant directory signature for this block
    const sigCounts = new Map<string, number>();
    for (const seg of currentBlock.segments) {
      const sig = computeDirSignature(seg.uri, playlistUrl);
      sigCounts.set(sig, (sigCounts.get(sig) || 0) + 1);
    }
    let bestSig = '';
    let bestCount = -1;
    for (const [sig, cnt] of sigCounts.entries()) {
      if (cnt > bestCount) {
        bestSig = sig;
        bestCount = cnt;
      }
    }
    currentBlock.dirSignature = bestSig;
    blocks.push(currentBlock);
  };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed === '#EXT-X-ENDLIST') {
      footerLines.push(trimmed);
      continue;
    }

    if (trimmed === '#EXT-X-DISCONTINUITY') {
      if (currentBlock.segments.length > 0) {
        finalizeBlock();
        currentBlock = {
          segments: [],
          startSec: timelineCursor,
          durationSec: 0,
          precededByDiscontinuity: true,
          hasExplicitCueOut: inExplicitCueOut,
          dirSignature: '',
        };
      } else {
        currentBlock.precededByDiscontinuity = true;
      }
      continue;
    }

    if (EXPLICIT_AD_TAG_REGEX.test(trimmed)) {
      inExplicitCueOut = true;
      currentBlock.hasExplicitCueOut = true;
      pendingLines.push(trimmed);
      continue;
    }

    if (/^#EXT-X-CUE-IN/i.test(trimmed)) {
      inExplicitCueOut = false;
      pendingLines.push(trimmed);
      continue;
    }

    if (trimmed.startsWith('#EXTINF:')) {
      inSegments = true;
      const durMatch = trimmed.match(/^#EXTINF:([\d.]+)/);
      pendingDuration = durMatch ? parseFloat(durMatch[1]) || 0 : 0;
      pendingLines.push(trimmed);
      continue;
    }

    if (trimmed.startsWith('#')) {
      if (!inSegments) {
        headerLines.push(trimmed);
      } else {
        pendingLines.push(trimmed);
      }
      continue;
    }

    // Segment URI line
    inSegments = true;
    const uri = trimmed;
    const segLines = [...pendingLines, uri];
    const hasExplicitAdMarker = inExplicitCueOut || AD_URL_REGEX.test(uri);

    if (currentBlock.segments.length === 0) {
      currentBlock.startSec = timelineCursor;
    }
    currentBlock.segments.push({
      duration: pendingDuration,
      uri,
      lines: segLines,
      hasCueOutTag: inExplicitCueOut,
      hasExplicitAdMarker,
    });
    currentBlock.durationSec += pendingDuration;
    timelineCursor += pendingDuration;
    pendingLines = [];
    pendingDuration = 0;
  }

  finalizeBlock();

  if (blocks.length === 0) {
    return {
      cleanedPlaylist: playlistText,
      strippedAdCount: 0,
      strippedSeconds: 0,
      remainingAdIntervals: [],
    };
  }

  // Compute dominant content directory signature by total duration
  const durationBySig = new Map<string, number>();
  let totalDuration = 0;
  for (const b of blocks) {
    totalDuration += b.durationSec;
    durationBySig.set(b.dirSignature, (durationBySig.get(b.dirSignature) || 0) + b.durationSec);
  }

  let dominantSig = '';
  let dominantDur = 0;
  for (const [sig, dur] of durationBySig.entries()) {
    if (dur > dominantDur) {
      dominantSig = sig;
      dominantDur = dur;
    }
  }

  // Flag SSAI ad blocks using conservative multi-signal rules (never strips real movie content!)
  const isAdBlockFlags: boolean[] = blocks.map((b, idx) => {
    const dur = b.durationSec;
    // Never treat huge blocks (> 135s) as ads
    if (dur > 135 || dur < 2) return false;

    // Signal 1: Explicit SCTE-35 cue-out or ad URL keywords on majority of segments
    const explicitCount = b.segments.filter((s) => s.hasExplicitAdMarker).length;
    if (b.hasExplicitCueOut || explicitCount >= Math.ceil(b.segments.length * 0.5)) {
      return true;
    }

    // Signal 2: Discontinuity-bounded splice inside a full movie/episode (> 4 minutes)
    if (blocks.length >= 2 && totalDuration >= 240) {
      const hasNextDiscontinuity = idx + 1 < blocks.length && blocks[idx + 1].precededByDiscontinuity;
      const isDifferentDir = Boolean(dominantSig && b.dirSignature && b.dirSignature !== dominantSig);

      // Mid-roll splice: surrounded by discontinuities on both sides, short (<= 115s), different path or very short (< 65s)
      if (b.precededByDiscontinuity && hasNextDiscontinuity) {
        if (isDifferentDir && dur <= 115) return true;
        if (dur >= 5 && dur <= 65 && dominantDur >= totalDuration * 0.65) return true;
      }

      // Pre-roll splice at index 0 followed by a discontinuity into a much longer main stream
      if (idx === 0 && hasNextDiscontinuity && dur >= 4 && dur <= 75) {
        if (isDifferentDir || (blocks[1] && blocks[1].durationSec >= 180)) {
          return true;
        }
      }
    }

    return false;
  });

  const detectedAdIntervals: AdBreakInterval[] = [];
  let strippedAdCount = 0;
  let strippedSeconds = 0;

  blocks.forEach((b, idx) => {
    if (isAdBlockFlags[idx]) {
      detectedAdIntervals.push({
        startSec: +b.startSec.toFixed(2),
        endSec: +(b.startSec + b.durationSec).toFixed(2),
        source: 'hls-ssai',
      });
    }
  });

  if (detectedAdIntervals.length === 0) {
    return {
      cleanedPlaylist: playlistText,
      strippedAdCount: 0,
      strippedSeconds: 0,
      remainingAdIntervals: [],
    };
  }

  if (!stripAds) {
    return {
      cleanedPlaylist: playlistText,
      strippedAdCount: 0,
      strippedSeconds: 0,
      remainingAdIntervals: detectedAdIntervals,
    };
  }

  // Reconstruct clean media playlist without ad segments
  const outLines: string[] = [...headerLines];
  let keptBlocksCount = 0;
  let justSkippedAd = false;

  blocks.forEach((b, idx) => {
    if (isAdBlockFlags[idx]) {
      strippedAdCount += 1;
      strippedSeconds += b.durationSec;
      justSkippedAd = true;
      return;
    }

    if (keptBlocksCount > 0 && (b.precededByDiscontinuity || justSkippedAd)) {
      outLines.push('#EXT-X-DISCONTINUITY');
    }
    justSkippedAd = false;
    keptBlocksCount += 1;

    for (const seg of b.segments) {
      outLines.push(...seg.lines);
    }
  });

  if (keptBlocksCount === 0) {
    // Safety guard: never return an empty playlist
    return {
      cleanedPlaylist: playlistText,
      strippedAdCount: 0,
      strippedSeconds: 0,
      remainingAdIntervals: detectedAdIntervals,
    };
  }

  outLines.push(...footerLines);
  return {
    cleanedPlaylist: outLines.join('\n') + '\n',
    strippedAdCount,
    strippedSeconds: Math.round(strippedSeconds),
    remainingAdIntervals: [],
  };
}

/**
 * Merges overlapping or adjacent ad intervals in chronological order.
 */
export function mergeAdIntervals(intervals: AdBreakInterval[]): AdBreakInterval[] {
  const valid = intervals
    .filter((iv) => Number.isFinite(iv.startSec) && Number.isFinite(iv.endSec) && iv.endSec > iv.startSec + 0.3)
    .sort((a, b) => a.startSec - b.startSec);

  const merged: AdBreakInterval[] = [];
  for (const iv of valid) {
    const last = merged[merged.length - 1];
    if (last && iv.startSec <= last.endSec + 0.5) {
      last.endSec = Math.max(last.endSec, iv.endSec);
    } else {
      merged.push({ ...iv });
    }
  }
  return merged;
}

/**
 * Maps a raw player timestamp to the true movie content timestamp:
 * - While inside any ad break: `inAd = true` (subtitles & AI dubbing pause cleanly).
 * - After any ad break(s): subtracts total elapsed ad duration so sync stays 100% locked.
 */
export function mapRawTimeToContentTime(
  rawSec: number,
  intervals: AdBreakInterval[]
): {
  inAd: boolean;
  activeAd: AdBreakInterval | null;
  contentSec: number;
  pastAdSeconds: number;
} {
  if (!intervals || intervals.length === 0 || !Number.isFinite(rawSec)) {
    return {
      inAd: false,
      activeAd: null,
      contentSec: Math.max(0, rawSec || 0),
      pastAdSeconds: 0,
    };
  }

  const merged = mergeAdIntervals(intervals);
  let pastAdSeconds = 0;

  for (const iv of merged) {
    if (rawSec >= iv.startSec && rawSec < iv.endSec) {
      return {
        inAd: true,
        activeAd: iv,
        contentSec: Math.max(0, iv.startSec - pastAdSeconds),
        pastAdSeconds,
      };
    }
    if (rawSec >= iv.endSec) {
      pastAdSeconds += iv.endSec - iv.startSec;
    } else {
      break;
    }
  }

  return {
    inAd: false,
    activeAd: null,
    contentSec: Math.max(0, rawSec - pastAdSeconds),
    pastAdSeconds,
  };
}

'use client';

import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import Hls from 'hls.js';
import {
  analyzeAndCleanHlsPlaylist,
  mapRawTimeToContentTime,
  AdBreakInterval,
} from '@/lib/hlsAdFilter';
import YouTubeCaptionOverlay from '@/components/YouTubeCaptionOverlay';
import {
  YouTubeCaptionSettings,
  DEFAULT_CAPTION_SETTINGS,
  findSmartCueIndex,
} from '@/lib/captionSettings';

const ArtPlayerView = dynamic(() => import('@/components/ArtPlayerView'), {
  ssr: false,
  loading: () => (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: '#000',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#a3a3a3',
        gap: '10px',
        fontSize: '0.9rem',
      }}
    >
      <i className="fas fa-circle-notch fa-spin" style={{ color: '#e50914', fontSize: '1.5rem' }}></i>
      <span>Đang khởi tạo ArtPlayer Pro...</span>
    </div>
  ),
});

const ExoWebPlayer = dynamic(() => import('@/components/ExoWebPlayer'), {
  ssr: false,
  loading: () => (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: '#000',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#a3a3a3',
        gap: '10px',
        fontSize: '0.9rem',
      }}
    >
      <i className="fas fa-circle-notch fa-spin" style={{ color: '#10b981', fontSize: '1.5rem' }}></i>
      <span>Đang khởi tạo ExoPlayer (Nuvio)...</span>
    </div>
  ),
});

if (typeof window !== 'undefined') {
  void import('@/components/ExoWebPlayer');
  void import('@/components/ArtPlayerView');
}

export type PlayerEngine = 'auto' | 'exo' | 'artplayer' | 'hls-cinema' | 'native' | 'embed';
export type ConcretePlayerEngine = Exclude<PlayerEngine, 'auto'>;

export interface PlayerSubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
}

interface VideoPlayerProps {
  m3u8Url?: string;
  embedUrl?: string;
  engine?: PlayerEngine;
  preferDirectHls?: boolean;
  movieTitle: string;
  episodeName: string;
  posterUrl?: string;
  initialTime?: number;
  subtitleCues?: PlayerSubtitleCue[];
  secondarySubtitleCues?: PlayerSubtitleCue[];
  subtitleOffset?: number;
  secondarySubtitleOffset?: number;
  subtitleFpsRatio?: number;
  showSubtitles?: boolean;
  captionSettings?: YouTubeCaptionSettings;
  onCaptionSettingsChange?: (next: YouTubeCaptionSettings) => void;
  aiDubEnabled?: boolean;
  aiDubAudioUrl?: string;
  aiDubDelay?: number;
  aiDubAdOffset?: number;
  aiDubAdStart?: number;
  aiDubStudioVoice?: string;
  aiDubVoiceURI?: string;
  aiDubRate?: number;
  aiDubDuckVolume?: number;
  stripHlsAds?: boolean;
  manualAdIntervals?: AdBreakInterval[];
  isManualAdActive?: boolean;
  hasHlsSourceAlternative?: boolean;
  hlsAlternativeSourceName?: string;
  onAdFilterReport?: (report: {
    strippedAdCount: number;
    strippedSeconds: number;
    detectedIntervalsCount: number;
    inAdNow: boolean;
    totalPastAdSec: number;
  }) => void;
  onRequestToggleManualAd?: (currentRawTime: number) => void;
  onActiveCueChange?: (text: string) => void;
  onTimeUpdate?: (currentTime: number, duration: number) => void;
  onNextEpisode?: () => void;
  onRequestEngineChange?: (nextEngine: PlayerEngine) => void;
  onResolvedEngineChange?: (resolved: ConcretePlayerEngine) => void;
  onRequestSwitchSource?: () => void;
  onHlsFatalError?: () => void;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function toArrayBuffer(data: ArrayBuffer | ArrayBufferView): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data;
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
}

function unwrapPngPolyglotBuffer(data: ArrayBuffer | ArrayBufferView): ArrayBuffer {
  const buf = toArrayBuffer(data);
  if (!buf || buf.byteLength < 16) return buf;
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIG[i]) return buf;
  }
  const view = new DataView(buf);
  let off = 8;
  while (off + 12 <= bytes.length && off <= 16384) {
    const chunkLen = view.getUint32(off, false);
    const next = off + 12 + chunkLen;
    if (next > bytes.length) return buf;
    if (
      bytes[off + 4] === 73 &&
      bytes[off + 5] === 69 &&
      bytes[off + 6] === 78 &&
      bytes[off + 7] === 68
    ) {
      return buf.slice(next);
    }
    off = next;
  }
  return buf;
}

/**
 * Progressive streaming PNG-polyglot unwrapper for hls.js `onProgress` chunks.
 * Buffers initial bytes until the PNG IEND boundary is found, then emits clean fMP4 chunks.
 */
class ProgressivePngUnwrapper {
  private held: Uint8Array[] = [];
  private heldLen = 0;
  private resolved = false;

  push(chunk: ArrayBuffer): ArrayBuffer | null {
    if (this.resolved) return chunk;
    const u8 = new Uint8Array(chunk);
    this.held.push(u8);
    this.heldLen += u8.byteLength;

    const merged = new Uint8Array(this.heldLen);
    let offset = 0;
    for (const part of this.held) {
      merged.set(part, offset);
      offset += part.byteLength;
    }

    if (merged.byteLength < PNG_SIG.length) return null;
    const isPng = PNG_SIG.every((b, idx) => merged[idx] === b);
    if (!isPng) {
      this.resolved = true;
      this.held = [];
      this.heldLen = 0;
      return merged.buffer.slice(0, merged.byteLength);
    }

    const stripped = unwrapPngPolyglotBuffer(merged.buffer);
    if (stripped.byteLength === merged.byteLength) {
      // Wait for more bytes until IEND arrives (capped at 16KB)
      if (merged.byteLength < 16384) return null;
      this.resolved = true;
      this.held = [];
      this.heldLen = 0;
      return merged.buffer.slice(0, merged.byteLength);
    }

    this.resolved = true;
    this.held = [];
    this.heldLen = 0;
    return stripped.byteLength > 0 ? stripped : null;
  }
}

/**
 * Lazily creates a custom hls.js loader subclass on the client only:
 * 1) Runs 2026 SSAI ad-splice analysis/stripping on HLS media playlists (.m3u8)
 * 2) Strips the ~67-byte PNG polyglot header used by Film4K fMP4 segments (both onProgress & onSuccess)
 * 3) Converts 67-byte empty PNG placeholder decoys into clean 404 errors so hls.js skips instead of crashing MSE.
 */
function createSmartHlsLoader(
  stripAds: boolean,
  onAnalyzed?: (info: {
    strippedAdCount: number;
    strippedSeconds: number;
    remainingAdIntervals: AdBreakInterval[];
  }) => void
): any {
  const BaseLoader = (Hls as any)?.DefaultConfig?.loader;
  if (typeof BaseLoader !== 'function') return undefined;
  return class SmartHlsLoader extends BaseLoader {
    load(context: any, config: any, callbacks: any) {
      const progUnwrapper = callbacks?.onProgress ? new ProgressivePngUnwrapper() : null;
      const wrappedCallbacks: any = {
        ...callbacks,
        onSuccess: (response: any, stats: any, ctx: any, networkDetails: any) => {
          if (
            typeof response?.data === 'string' &&
            response.data.includes('#EXTM3U') &&
            response.data.includes('#EXTINF:')
          ) {
            try {
              const analysis = analyzeAndCleanHlsPlaylist(
                response.data,
                response.url || ctx?.url || '',
                stripAds
              );
              if (analysis.strippedAdCount > 0) {
                response.data = analysis.cleanedPlaylist;
              }
              if (analysis.strippedAdCount > 0 || analysis.remainingAdIntervals.length > 0) {
                onAnalyzed?.({
                  strippedAdCount: analysis.strippedAdCount,
                  strippedSeconds: analysis.strippedSeconds,
                  remainingAdIntervals: analysis.remainingAdIntervals,
                });
              }
            } catch {
              // Keep original playlist text on unexpected parse edge cases
            }
          } else if (
            response?.data &&
            (response.data instanceof ArrayBuffer || ArrayBuffer.isView(response.data))
          ) {
            const rawBuf = toArrayBuffer(response.data);
            const unwrapped = unwrapPngPolyglotBuffer(rawBuf);
            // Detect 67-byte empty PNG placeholder segments on Film4K CDN
            if (rawBuf.byteLength > 0 && rawBuf.byteLength <= 128 && unwrapped.byteLength === 0) {
              callbacks.onError?.(
                { code: 404, text: 'Empty PNG placeholder segment' },
                ctx,
                networkDetails,
                stats
              );
              return;
            }
            response.data = unwrapped;
          }
          callbacks.onSuccess(response, stats, ctx, networkDetails);
        },
      };

      if (callbacks?.onProgress && progUnwrapper) {
        wrappedCallbacks.onProgress = (stats: any, ctx: any, data: any, networkDetails: any) => {
          if (data && (data instanceof ArrayBuffer || ArrayBuffer.isView(data))) {
            const clean = progUnwrapper.push(toArrayBuffer(data));
            if (clean !== null) {
              callbacks.onProgress(stats, ctx, clean, networkDetails);
            }
            return;
          }
          callbacks.onProgress(stats, ctx, data, networkDetails);
        };
      }

      super.load(context, config, wrappedCallbacks);
    }
  };
}

function parseClockInputToSec(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  if (/^\d+(\.\d+)?$/.test(cleaned)) {
    const val = parseFloat(cleaned);
    return Number.isFinite(val) && val >= 0 && val <= 43200 ? val : null;
  }
  const parts = cleaned.split(':').map((p) => p.trim());
  if (parts.length !== 2 && parts.length !== 3) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? parseInt(p, 10) : NaN));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  const sec =
    nums.length === 2
      ? nums[0] * 60 + nums[1]
      : nums[0] * 3600 + nums[1] * 60 + nums[2];
  return sec >= 0 && sec <= 43200 ? sec : null;
}

function extractSafeEmbedClockMessage(rawData: unknown): { timeSec?: number; paused?: boolean } | null {
  let obj: Record<string, unknown> | null = null;
  if (typeof rawData === 'string') {
    if (rawData.length === 0 || rawData.length > 4096) return null;
    const trimmed = rawData.trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (rawData && typeof rawData === 'object' && !Array.isArray(rawData)) {
    obj = rawData as Record<string, unknown>;
  }
  if (!obj) return null;

  const nested =
    (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
      ? (obj.data as Record<string, unknown>)
      : null) ||
    (obj.value && typeof obj.value === 'object' && !Array.isArray(obj.value)
      ? (obj.value as Record<string, unknown>)
      : null) ||
    (obj.info && typeof obj.info === 'object' && !Array.isArray(obj.info)
      ? (obj.info as Record<string, unknown>)
      : null);

  const pickTime = (src: Record<string, unknown> | null): number | undefined => {
    if (!src) return undefined;
    for (const key of ['currentTime', 'position', 'time', 'seconds']) {
      if (Object.prototype.hasOwnProperty.call(src, key)) {
        const v = Number(src[key]);
        if (Number.isFinite(v) && v >= 0 && v <= 43200) return v;
      }
    }
    return undefined;
  };

  const timeSec = pickTime(obj) ?? pickTime(nested);

  let paused: boolean | undefined;
  const evName = String(obj.event || obj.type || obj.action || '').toLowerCase();
  if (typeof obj.paused === 'boolean') {
    paused = obj.paused;
  } else if (nested && typeof nested.paused === 'boolean') {
    paused = nested.paused;
  } else if (evName === 'pause' || evName === 'paused' || evName === 'ended' || evName === 'buffering') {
    paused = true;
  } else if (evName === 'play' || evName === 'playing' || evName === 'timeupdate' || evName === 'time') {
    paused = false;
  }

  if (timeSec === undefined && paused === undefined) return null;
  return { timeSec, paused };
}

function isKkPhimAllowedUrl(url: string): boolean {
  return /kkphimplayer|phimimg\.com|phimapi\.com/i.test(url);
}

function findCueIndexAtTime(cues: PlayerSubtitleCue[], timeSec: number): number {
  if (!cues || cues.length === 0) return -1;
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = cues[mid];
    if (timeSec < c.startSec) {
      hi = mid - 1;
    } else if (timeSec > c.endSec) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }
  return -1;
}

export default function VideoPlayer({
  m3u8Url,
  embedUrl,
  engine = 'auto',
  preferDirectHls = false,
  movieTitle,
  episodeName,
  posterUrl = '',
  initialTime = 0,
  subtitleCues = [],
  secondarySubtitleCues = [],
  subtitleOffset = 0,
  secondarySubtitleOffset = 0,
  subtitleFpsRatio = 1,
  showSubtitles = false,
  captionSettings = DEFAULT_CAPTION_SETTINGS,
  onCaptionSettingsChange,
  aiDubEnabled = false,
  aiDubAudioUrl = '',
  aiDubDelay = 0,
  aiDubAdOffset = 0,
  aiDubAdStart = 0,
  aiDubStudioVoice = '',
  aiDubVoiceURI = '',
  aiDubRate = 1.4,
  aiDubDuckVolume = 0.22,
  stripHlsAds = true,
  manualAdIntervals = [],
  isManualAdActive = false,
  hasHlsSourceAlternative = false,
  hlsAlternativeSourceName = '',
  onAdFilterReport,
  onRequestToggleManualAd,
  onActiveCueChange,
  onTimeUpdate,
  onNextEpisode,
  onRequestEngineChange,
  onResolvedEngineChange,
  onRequestSwitchSource,
  onHlsFatalError,
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const externalVideoRef = useRef<HTMLVideoElement | null>(null);
  const aiAudioRef = useRef<HTMLAudioElement | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const lastSpokenCueRef = useRef<number>(-1);
  const baseVolumeRef = useRef<number>(1);
  const isDuckingRef = useRef<boolean>(false);
  const initialTimeRef = useRef<number>(initialTime);
  const appliedInitialTimeForRef = useRef<string>('');
  const latestRawTimeRef = useRef<number>(0);
  const lastReportSigRef = useRef<string>('');
  const hasStudioAudio = Boolean(aiDubEnabled && aiDubAudioUrl);

  // Only allow player.phimapi.com fallback for genuine KKPhim CDN URLs (prevents "Liên kết này không thuộc hệ thống" error)
  const officialPlayerUrl = useMemo(() => {
    if (embedUrl) return embedUrl;
    if (m3u8Url && isKkPhimAllowedUrl(m3u8Url)) {
      return `https://player.phimapi.com/player/?url=${encodeURIComponent(m3u8Url)}`;
    }
    return '';
  }, [m3u8Url, embedUrl]);

  // Automatic failover chain: ExoPlayer (Nuvio) -> ArtPlayer Pro -> HLS Cinema -> Embed
  const [fallbackToEmbed, setFallbackToEmbed] = useState(false);
  const [autoStep, setAutoStep] = useState<number>(0);

  useEffect(() => {
    setFallbackToEmbed(false);
    setAutoStep(0);
  }, [m3u8Url, embedUrl, engine]);

  const effectiveEngine: ConcretePlayerEngine = useMemo(() => {
    if (fallbackToEmbed && officialPlayerUrl) return 'embed';

    if (engine === 'auto') {
      if (!m3u8Url) {
        return officialPlayerUrl ? 'embed' : 'exo';
      }
      if (autoStep === 0) return 'exo';
      if (autoStep === 1) return 'artplayer';
      if (autoStep === 2) return 'hls-cinema';
      return officialPlayerUrl ? 'embed' : 'hls-cinema';
    }

    if (engine === 'embed') {
      if (officialPlayerUrl) return 'embed';
      return m3u8Url ? 'exo' : 'embed';
    }
    if (!m3u8Url) {
      return officialPlayerUrl ? 'embed' : engine;
    }
    return engine;
  }, [engine, autoStep, fallbackToEmbed, m3u8Url, officialPlayerUrl]);

  useEffect(() => {
    onResolvedEngineChange?.(effectiveEngine);
  }, [effectiveEngine, onResolvedEngineChange]);

  const useEmbed = effectiveEngine === 'embed';
  const useExoPlayer = effectiveEngine === 'exo' && Boolean(m3u8Url);
  const useArtPlayer = effectiveEngine === 'artplayer' && Boolean(m3u8Url);
  const useNativeControls = effectiveEngine === 'native';

  const [isPlaying, setIsPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [hlsError, setHlsError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [showResumeToast, setShowResumeToast] = useState(false);
  const [activeCueText, setActiveCueText] = useState('');
  const activeCueTextRef = useRef('');
  const [activeSecondaryCueText, setActiveSecondaryCueText] = useState('');
  const activeSecondaryCueTextRef = useRef('');
  const effectiveShowSubtitles = Boolean(showSubtitles && captionSettings.mode !== 'off');

  // 2026 HLS SSAI Ad-Stripper & Ad-Aware Content Clock state
  const [hlsAdStats, setHlsAdStats] = useState<{
    strippedAdCount: number;
    strippedSeconds: number;
    remainingAdIntervals: AdBreakInterval[];
  }>({ strippedAdCount: 0, strippedSeconds: 0, remainingAdIntervals: [] });
  const [isPausedForAd, setIsPausedForAd] = useState(false);
  const isPausedForAdRef = useRef(false);

  // Iframe Embed Subtitle & AI Dubbing Sync state (postMessage auto-sync + Virtual Sync Clock)
  const [embedClockSec, setEmbedClockSec] = useState<number>(initialTime || 0);
  const embedClockSecRef = useRef<number>(initialTime || 0);
  const [embedClockPlaying, setEmbedClockPlaying] = useState<boolean>(true);
  const [embedSyncMode, setEmbedSyncMode] = useState<'virtual' | 'auto'>('virtual');
  const [embedTimeInput, setEmbedTimeInput] = useState<string>('');
  const [embedBarCollapsed, setEmbedBarCollapsed] = useState<boolean>(false);
  const lastPostMessageAtRef = useRef<number>(0);

  const allowedEmbedOrigin = useMemo(() => {
    if (!officialPlayerUrl) return '';
    try {
      const parsed = new URL(officialPlayerUrl);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : '';
    } catch {
      return '';
    }
  }, [officialPlayerUrl]);

  // Reset HLS SSAI analysis whenever stream or ad-stripper mode changes
  useEffect(() => {
    setHlsAdStats({ strippedAdCount: 0, strippedSeconds: 0, remainingAdIntervals: [] });
    lastReportSigRef.current = '';
  }, [m3u8Url, stripHlsAds]);

  // Reset Embed clock when switching episode or embed source
  useEffect(() => {
    const startSec = initialTime > 5 ? initialTime : 0;
    embedClockSecRef.current = startSec;
    setEmbedClockSec(startSec);
    setEmbedSyncMode('virtual');
    lastPostMessageAtRef.current = 0;
  }, [officialPlayerUrl, episodeName, initialTime]);

  const combinedAdIntervals = useMemo<AdBreakInterval[]>(() => {
    const list: AdBreakInterval[] = [...hlsAdStats.remainingAdIntervals];
    if (aiDubAdOffset > 0 && aiDubAdStart > 0) {
      list.push({
        startSec: aiDubAdStart,
        endSec: aiDubAdStart + aiDubAdOffset,
        source: 'hieuga',
      });
    }
    if (manualAdIntervals && manualAdIntervals.length > 0) {
      list.push(...manualAdIntervals);
    }
    return list;
  }, [hlsAdStats.remainingAdIntervals, aiDubAdOffset, aiDubAdStart, manualAdIntervals]);

  const handleAdPlaylistAnalyzed = useCallback(
    (info: {
      strippedAdCount: number;
      strippedSeconds: number;
      remainingAdIntervals: AdBreakInterval[];
    }) => {
      setHlsAdStats(info);
      const sig = `${info.strippedAdCount}:${info.strippedSeconds}:${info.remainingAdIntervals.length}:${isPausedForAdRef.current ? 1 : 0}:0`;
      if (lastReportSigRef.current !== sig) {
        lastReportSigRef.current = sig;
        onAdFilterReport?.({
          strippedAdCount: info.strippedAdCount,
          strippedSeconds: info.strippedSeconds,
          detectedIntervalsCount: info.remainingAdIntervals.length,
          inAdNow: isPausedForAdRef.current,
          totalPastAdSec: 0,
        });
      }
    },
    [onAdFilterReport]
  );

  // Keep latest initialTime in a ref so switching episodes picks it up without restarting active HLS
  useEffect(() => {
    initialTimeRef.current = initialTime;
    if (initialTime > 15) {
      setShowResumeToast(true);
    }
  }, [initialTime]);

  const getActiveVideoElement = useCallback((): HTMLVideoElement | null => {
    return useExoPlayer || useArtPlayer ? externalVideoRef.current : videoRef.current;
  }, [useExoPlayer, useArtPlayer]);

  // Content clock already accounts for HLS SSAI, HieuGaPhim, and manual ad breaks — just apply fine delay
  const getAiAudioTargetTime = useCallback(
    (contentSec: number) => Math.max(0, contentSec - aiDubDelay),
    [aiDubDelay]
  );

  const pauseStudioAudio = useCallback(
    (restoreVolume = false) => {
      const audio = aiAudioRef.current;
      if (audio && !audio.paused) {
        try {
          audio.pause();
        } catch {}
      }
      if (restoreVolume) {
        const v = getActiveVideoElement();
        if (v && isDuckingRef.current) {
          v.volume = baseVolumeRef.current;
          isDuckingRef.current = false;
        }
      }
    },
    [getActiveVideoElement]
  );

  const syncStudioAudioPlay = useCallback(
    (forceSeek = false, overrideContentSec?: number, embedShouldPlay?: boolean) => {
      if (!hasStudioAudio) return;
      const audio = aiAudioRef.current;
      if (!audio) return;

      const video = useEmbed ? null : getActiveVideoElement();
      if (!useEmbed && !video) return;

      if (video && !video.muted) {
        if (!isDuckingRef.current) {
          baseVolumeRef.current = video.volume > 0 ? video.volume : volume;
        }
        video.volume = Math.max(0.05, Math.min(0.8, aiDubDuckVolume));
        isDuckingRef.current = true;
      }

      const rawTime =
        overrideContentSec !== undefined
          ? overrideContentSec
          : useEmbed
          ? mapRawTimeToContentTime(embedClockSecRef.current, combinedAdIntervals).contentSec
          : mapRawTimeToContentTime(video?.currentTime || 0, combinedAdIntervals).contentSec;
      const target = getAiAudioTargetTime(rawTime);

      if (audio.readyState >= 1) {
        const drift = Math.abs((audio.currentTime || 0) - target);
        if (forceSeek || drift > 0.45) {
          try {
            audio.currentTime = target;
          } catch {}
        }
      }

      const rate = video ? video.playbackRate || 1 : 1;
      if (Math.abs(audio.playbackRate - rate) > 0.01) {
        try {
          audio.playbackRate = rate;
        } catch {}
      }
      audio.muted = video ? video.muted : false;
      audio.volume = 1;

      const shouldPlay = useEmbed
        ? Boolean(embedShouldPlay ?? embedClockPlaying) && !isManualAdActive
        : Boolean(video && !video.paused && !video.ended);

      if (shouldPlay && audio.paused) {
        audio.play().catch(() => {});
      } else if (!shouldPlay && !audio.paused) {
        try {
          audio.pause();
        } catch {}
      }
    },
    [
      hasStudioAudio,
      useEmbed,
      getActiveVideoElement,
      volume,
      aiDubDuckVolume,
      combinedAdIntervals,
      getAiAudioTargetTime,
      embedClockPlaying,
      isManualAdActive,
    ]
  );

  const stopAiSpeech = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    pauseStudioAudio(!hasStudioAudio);
    if (!hasStudioAudio) {
      const v = getActiveVideoElement();
      if (v && isDuckingRef.current) {
        v.volume = baseVolumeRef.current;
        isDuckingRef.current = false;
      }
    }
  }, [getActiveVideoElement, pauseStudioAudio, hasStudioAudio]);

  // Keep HieuGaPhim AI Studio 48kHz audio track tightly synced when toggled or offset/volume changes
  useEffect(() => {
    if (!aiDubEnabled) {
      lastSpokenCueRef.current = -1;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {}
      }
      pauseStudioAudio(true);
      return;
    }

    if (hasStudioAudio) {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {}
      }
      syncStudioAudioPlay(true);
    } else {
      pauseStudioAudio(false);
    }

    return () => {
      pauseStudioAudio(true);
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {}
      }
    };
  }, [aiDubEnabled, hasStudioAudio, aiDubAudioUrl, aiDubDelay, aiDubDuckVolume, pauseStudioAudio, syncStudioAudioPlay]);

  useEffect(() => {
    lastSpokenCueRef.current = -1;
  }, [subtitleCues, subtitleOffset, subtitleFpsRatio]);

  const speakCueText = useCallback(
    (text: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      const clean = text.replace(/\s+/g, ' ').trim();
      if (!clean) return;

      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(clean);
        utter.lang = 'vi-VN';
        utter.rate = Math.max(0.75, Math.min(2.0, aiDubRate || 1.4));
        utter.volume = 1;

        const voices = window.speechSynthesis.getVoices();
        if (voices.length > 0) {
          const picked =
            (aiDubVoiceURI && voices.find((v) => v.voiceURI === aiDubVoiceURI)) ||
            voices.find((v) => v.lang.toLowerCase().startsWith('vi') && /google|microsoft|hoai|nam|linh/i.test(v.name)) ||
            voices.find((v) => v.lang.toLowerCase().startsWith('vi'));
          if (picked) {
            utter.voice = picked;
            utter.lang = picked.lang;
          }
        }

        const v = getActiveVideoElement();
        utter.onstart = () => {
          if (v && !v.muted) {
            if (!isDuckingRef.current) {
              baseVolumeRef.current = v.volume > 0 ? v.volume : volume;
            }
            v.volume = Math.max(0.05, Math.min(0.8, aiDubDuckVolume));
            isDuckingRef.current = true;
          }
        };
        const restoreVol = () => {
          const activeVid = getActiveVideoElement();
          if (activeVid && isDuckingRef.current) {
            activeVid.volume = baseVolumeRef.current;
            isDuckingRef.current = false;
          }
        };
        utter.onend = restoreVol;
        utter.onerror = restoreVol;

        window.speechSynthesis.speak(utter);
      } catch {
        // ignore speech synthesis errors
      }
    },
    [aiDubRate, aiDubVoiceURI, aiDubDuckVolume, volume, getActiveVideoElement]
  );

  const formatTime = (seconds: number) => {
    if (isNaN(seconds) || seconds < 0) return '00:00';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) return `${h < 10 ? '0' : ''}${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const resetControlsTimeout = useCallback(() => {
    setShowControls(true);
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    controlsTimeoutRef.current = setTimeout(() => {
      if (!videoRef.current?.paused) setShowControls(false);
    }, 3500);
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      v.pause();
      setIsPlaying(false);
      stopAiSpeech();
    }
    resetControlsTimeout();
  }, [resetControlsTimeout, stopAiSpeech]);

  const seek = useCallback(
    (seconds: number) => {
      const v = videoRef.current;
      if (!v) return;
      v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + seconds));
      lastSpokenCueRef.current = -1;
      stopAiSpeech();
      resetControlsTimeout();
    },
    [resetControlsTimeout, stopAiSpeech]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const el = document.activeElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      if (!videoRef.current || useEmbed) return;

      const key = e.key.toLowerCase();
      if (key === ' ' || key === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (key === 'f') {
        e.preventDefault();
        if (!document.fullscreenElement) containerRef.current?.requestFullscreen().catch(() => {});
        else document.exitFullscreen().catch(() => {});
      } else if (key === 'm') {
        e.preventDefault();
        videoRef.current.muted = !videoRef.current.muted;
        setIsMuted(videoRef.current.muted);
      } else if (key === 'arrowleft') {
        e.preventDefault();
        seek(-10);
      } else if (key === 'arrowright') {
        e.preventDefault();
        seek(10);
      } else if (key === 'n' && onNextEpisode) {
        e.preventDefault();
        onNextEpisode();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePlay, seek, onNextEpisode, useEmbed]);

  // HLS Stream Setup for HLS Cinema & Native HTML5 engines (ExoPlayer & ArtPlayer manage their own streaming)
  useEffect(() => {
    if (useEmbed || useExoPlayer || useArtPlayer) {
      setLoading(false);
      setHlsError(null);
      return;
    }

    const video = videoRef.current;
    if (!m3u8Url) {
      if (officialPlayerUrl) setFallbackToEmbed(true);
      setLoading(false);
      return;
    }

    if (!video) return;
    setLoading(true);
    setHlsError(null);

    const fallbackTimer = setTimeout(() => {
      if (video.readyState < 2) {
        if (officialPlayerUrl) {
          setFallbackToEmbed(true);
          setLoading(false);
        }
      }
    }, 20000);

    let mediaRecoveryCount = 0;
    let networkRetryCount = 0;
    let skipFragmentCount = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    if (Hls.isSupported()) {
      if (hlsRef.current) hlsRef.current.destroy();
      const SmartLoader = createSmartHlsLoader(stripHlsAds, handleAdPlaylistAnalyzed);
      const hls = new Hls({
        ...(SmartLoader ? { loader: SmartLoader } : {}),
        maxBufferLength: 24,
        maxMaxBufferLength: 60,
        backBufferLength: 25,
        maxBufferSize: 80 * 1024 * 1024,
        maxBufferHole: 2.5,
        enableWorker: true,
        lowLatencyMode: false,
        startFragPrefetch: true,
        abrEwmaDefaultEstimate: 8000000,
        fragLoadingTimeOut: 32000,
        fragLoadingMaxRetry: 4,
        fragLoadingRetryDelay: 1000,
        manifestLoadingTimeOut: 15000,
        manifestLoadingMaxRetry: 3,
        levelLoadingTimeOut: 15000,
        levelLoadingMaxRetry: 3,
      });
      hlsRef.current = hls;
      hls.loadSource(m3u8Url);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        clearTimeout(fallbackTimer);
        setLoading(false);
        setHlsError(null);
        const startAt = initialTimeRef.current;
        if (startAt > 5 && appliedInitialTimeForRef.current !== m3u8Url) {
          appliedInitialTimeForRef.current = m3u8Url;
          video.currentTime = startAt;
        }
        video.play().then(() => setIsPlaying(true)).catch(() => {
          video.muted = true;
          setIsMuted(true);
          video.play().then(() => setIsPlaying(true)).catch(() => {});
        });
      });

      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (disposed || !data.fatal) return;

        // Skip over occasional missing / 67-byte empty placeholder segments instead of aborting playback
        const frag: any = (data as any).frag;
        const isEmptyOrMissingFrag =
          frag &&
          typeof frag.start === 'number' &&
          typeof frag.duration === 'number' &&
          frag.sn !== 'initSegment' &&
          (data.response?.code === 404 ||
            data.details === Hls.ErrorDetails.FRAG_LOAD_ERROR ||
            data.details === Hls.ErrorDetails.FRAG_PARSING_ERROR);

        if (isEmptyOrMissingFrag && skipFragmentCount < 3) {
          const jumpTo = frag.start + Math.max(frag.duration, 2) + 0.5;
          if (Number.isFinite(jumpTo) && (!video.duration || jumpTo < video.duration - 1)) {
            skipFragmentCount += 1;
            try {
              video.currentTime = jumpTo;
              hls.startLoad(jumpTo);
              video.play().catch(() => {});
              return;
            } catch {}
          }
        }

        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveryCount < 3) {
          mediaRecoveryCount += 1;
          hls.recoverMediaError();
          return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetryCount < 4) {
          networkRetryCount += 1;
          const delay = Math.min(3000, 500 * Math.pow(2, networkRetryCount - 1));
          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            if (!disposed && hlsRef.current === hls) {
              hls.startLoad();
            }
          }, delay);
          return;
        }
        clearTimeout(fallbackTimer);
        if (officialPlayerUrl) {
          setFallbackToEmbed(true);
        } else {
          onHlsFatalError?.();
          setHlsError('Luồng HLS hiện không phản hồi từ máy chủ nguồn này. Hãy thử đổi trình phát hoặc chuyển sang nguồn khác.');
        }
        setLoading(false);
      });
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      const safariUrl = m3u8Url.replace(/[&?]directParts=1/g, '');
      video.src = safariUrl;
      const onLoadedMeta = () => {
        clearTimeout(fallbackTimer);
        setLoading(false);
        const startAt = initialTimeRef.current;
        if (startAt > 5 && appliedInitialTimeForRef.current !== m3u8Url) {
          appliedInitialTimeForRef.current = m3u8Url;
          video.currentTime = startAt;
        }
        video.play().catch(() => {});
      };
      video.addEventListener('loadedmetadata', onLoadedMeta, { once: true });
    } else if (officialPlayerUrl) {
      clearTimeout(fallbackTimer);
      setFallbackToEmbed(true);
      setLoading(false);
    } else {
      clearTimeout(fallbackTimer);
      setHlsError('Trình duyệt không hỗ trợ phát trực tiếp định dạng HLS này.');
      setLoading(false);
    }

    return () => {
      disposed = true;
      clearTimeout(fallbackTimer);
      if (retryTimer) clearTimeout(retryTimer);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [m3u8Url, officialPlayerUrl, useEmbed, useExoPlayer, useArtPlayer, useNativeControls, retryCount, stripHlsAds, handleAdPlaylistAnalyzed]);

  const syncSubtitlesAndAiDub = useCallback(
    (rawTime: number, paused: boolean) => {
      latestRawTimeRef.current = rawTime;
      const mapped = mapRawTimeToContentTime(rawTime, combinedAdIntervals);
      const inAdNow = Boolean(isManualAdActive || mapped.inAd);

      if (isPausedForAdRef.current !== inAdNow) {
        isPausedForAdRef.current = inAdNow;
        setIsPausedForAd(inAdNow);
      }

      const roundedPast = Math.round(mapped.pastAdSeconds);
      const reportSig = `${hlsAdStats.strippedAdCount}:${hlsAdStats.strippedSeconds}:${combinedAdIntervals.length}:${inAdNow ? 1 : 0}:${roundedPast}`;
      if (lastReportSigRef.current !== reportSig) {
        lastReportSigRef.current = reportSig;
        onAdFilterReport?.({
          strippedAdCount: hlsAdStats.strippedAdCount,
          strippedSeconds: hlsAdStats.strippedSeconds,
          detectedIntervalsCount: combinedAdIntervals.length,
          inAdNow,
          totalPastAdSec: roundedPast,
        });
      }

      // AD-AWARE ANTI-DRIFT GATE:
      // Pause AI Studio audio, silence TTS, and hide movie subtitles during ANY ad break
      if (inAdNow) {
        if (hasStudioAudio) pauseStudioAudio(false);
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          try {
            window.speechSynthesis.cancel();
          } catch {}
        }
        if (activeCueTextRef.current) {
          activeCueTextRef.current = '';
          setActiveCueText('');
          if (onActiveCueChange) onActiveCueChange('');
        }
        if (activeSecondaryCueTextRef.current) {
          activeSecondaryCueTextRef.current = '';
          setActiveSecondaryCueText('');
        }
        return;
      }

      const contentTime = mapped.contentSec;

      // Sync HieuGaPhim AI Studio 48kHz voiceover audio strictly to the ad-compensated content clock
      if (hasStudioAudio) {
        if (paused) {
          pauseStudioAudio(false);
        } else {
          syncStudioAudioPlay(false, contentTime, !paused);
        }
      }

      // Primary Vietnamese cue lookup with FPS-drift compensation
      if (subtitleCues.length > 0 && (effectiveShowSubtitles || aiDubEnabled)) {
        const idx = findSmartCueIndex(subtitleCues, contentTime, subtitleOffset, subtitleFpsRatio, 0);
        const nextText = idx >= 0 ? subtitleCues[idx].text : '';
        if (activeCueTextRef.current !== nextText) {
          activeCueTextRef.current = nextText;
          setActiveCueText(nextText);
          if (onActiveCueChange) {
            onActiveCueChange(nextText);
          }
        }

        // Only trigger browser SpeechSynthesis TTS fallback when no HieuGaPhim AI Studio audio track exists
        if (aiDubEnabled && !hasStudioAudio && !paused && idx >= 0 && idx !== lastSpokenCueRef.current) {
          lastSpokenCueRef.current = idx;
          speakCueText(nextText);
        }
      } else if (activeCueTextRef.current) {
        activeCueTextRef.current = '';
        setActiveCueText('');
        if (onActiveCueChange) onActiveCueChange('');
      }

      // Secondary English cue lookup for Bilingual (VI + EN) or English-only YouTube Captions
      const wantSecondary =
        effectiveShowSubtitles &&
        (captionSettings.mode === 'bilingual' || captionSettings.mode === 'en') &&
        secondarySubtitleCues.length > 0;
      if (wantSecondary) {
        const enIdx = findSmartCueIndex(
          secondarySubtitleCues,
          contentTime,
          secondarySubtitleOffset,
          subtitleFpsRatio,
          0.35
        );
        const nextEnText = enIdx >= 0 ? secondarySubtitleCues[enIdx].text : '';
        if (activeSecondaryCueTextRef.current !== nextEnText) {
          activeSecondaryCueTextRef.current = nextEnText;
          setActiveSecondaryCueText(nextEnText);
        }
      } else if (activeSecondaryCueTextRef.current) {
        activeSecondaryCueTextRef.current = '';
        setActiveSecondaryCueText('');
      }
    },
    [
      combinedAdIntervals,
      isManualAdActive,
      hlsAdStats.strippedAdCount,
      hlsAdStats.strippedSeconds,
      onAdFilterReport,
      hasStudioAudio,
      pauseStudioAudio,
      syncStudioAudioPlay,
      subtitleCues,
      secondarySubtitleCues,
      effectiveShowSubtitles,
      captionSettings.mode,
      aiDubEnabled,
      subtitleOffset,
      secondarySubtitleOffset,
      subtitleFpsRatio,
      onActiveCueChange,
      speakCueText,
    ]
  );

  // Immediately silence/resume when manual ad toggle or subtitle offset/mode changes
  useEffect(() => {
    if (isManualAdActive) {
      syncSubtitlesAndAiDub(latestRawTimeRef.current, true);
    } else if (effectiveShowSubtitles || aiDubEnabled) {
      lastSpokenCueRef.current = -1;
      const v = useEmbed ? null : getActiveVideoElement();
      const t = useEmbed ? embedClockSecRef.current : v?.currentTime ?? latestRawTimeRef.current;
      const isPausedNow = useEmbed ? !embedClockPlaying : Boolean(v?.paused);
      syncSubtitlesAndAiDub(t, isPausedNow);
    } else {
      if (activeCueTextRef.current) {
        activeCueTextRef.current = '';
        setActiveCueText('');
      }
      if (activeSecondaryCueTextRef.current) {
        activeSecondaryCueTextRef.current = '';
        setActiveSecondaryCueText('');
      }
    }
  }, [
    isManualAdActive,
    effectiveShowSubtitles,
    aiDubEnabled,
    useEmbed,
    embedClockPlaying,
    getActiveVideoElement,
    syncSubtitlesAndAiDub,
  ]);

  const hasAnySubTrack = subtitleCues.length > 0 || secondarySubtitleCues.length > 0;
  const embedSyncActive = (effectiveShowSubtitles && hasAnySubTrack) || aiDubEnabled;

  // Iframe Embed Mode: Safe Origin-Checked postMessage Auto-Sync Listener
  useEffect(() => {
    if (!useEmbed || !allowedEmbedOrigin || !embedSyncActive) return;

    const handleEmbedMessage = (event: MessageEvent) => {
      // Strict origin validation: ignore messages from any origin other than the active embed iframe
      if (event.origin !== allowedEmbedOrigin) return;
      const parsed = extractSafeEmbedClockMessage(event.data);
      if (!parsed) return;

      lastPostMessageAtRef.current = Date.now();
      setEmbedSyncMode('auto');

      if (typeof parsed.paused === 'boolean') {
        setEmbedClockPlaying(!parsed.paused);
      }
      if (typeof parsed.timeSec === 'number') {
        embedClockSecRef.current = parsed.timeSec;
        setEmbedClockSec(parsed.timeSec);
        syncSubtitlesAndAiDub(parsed.timeSec, Boolean(parsed.paused));
      }
    };

    window.addEventListener('message', handleEmbedMessage);
    return () => window.removeEventListener('message', handleEmbedMessage);
  }, [useEmbed, allowedEmbedOrigin, embedSyncActive, syncSubtitlesAndAiDub]);

  // Iframe Embed Mode: High-Precision Virtual Sync Clock (runs when postMessage is unavailable)
  useEffect(() => {
    if (!useEmbed || !embedSyncActive) return;

    let lastTick = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.5, Math.max(0, (now - lastTick) / 1000));
      lastTick = now;

      // If an origin-verified postMessage tick arrived within the last 1.5s, let it drive the clock
      if (Date.now() - lastPostMessageAtRef.current < 1500) return;

      if (embedClockPlaying && !isManualAdActive) {
        embedClockSecRef.current += dt;
        setEmbedClockSec(embedClockSecRef.current);
        syncSubtitlesAndAiDub(embedClockSecRef.current, false);
      } else {
        syncSubtitlesAndAiDub(embedClockSecRef.current, true);
      }
    }, 120);

    return () => clearInterval(timer);
  }, [useEmbed, embedSyncActive, embedClockPlaying, isManualAdActive, syncSubtitlesAndAiDub]);

  const adjustEmbedClock = useCallback(
    (deltaSec: number) => {
      const next = Math.max(0, embedClockSecRef.current + deltaSec);
      embedClockSecRef.current = next;
      setEmbedClockSec(next);
      lastSpokenCueRef.current = -1;
      syncSubtitlesAndAiDub(next, !embedClockPlaying);
      if (hasStudioAudio) {
        syncStudioAudioPlay(true, mapRawTimeToContentTime(next, combinedAdIntervals).contentSec, embedClockPlaying);
      }
    },
    [embedClockPlaying, syncSubtitlesAndAiDub, hasStudioAudio, syncStudioAudioPlay, combinedAdIntervals]
  );

  const snapEmbedClockFromInput = useCallback(() => {
    const parsed = parseClockInputToSec(embedTimeInput);
    if (parsed === null) return;
    embedClockSecRef.current = parsed;
    setEmbedClockSec(parsed);
    setEmbedTimeInput('');
    lastSpokenCueRef.current = -1;
    syncSubtitlesAndAiDub(parsed, !embedClockPlaying);
    if (hasStudioAudio) {
      syncStudioAudioPlay(true, mapRawTimeToContentTime(parsed, combinedAdIntervals).contentSec, embedClockPlaying);
    }
  }, [embedTimeInput, embedClockPlaying, syncSubtitlesAndAiDub, hasStudioAudio, syncStudioAudioPlay, combinedAdIntervals]);

  const createArtSmartLoader = useCallback(
    () => createSmartHlsLoader(stripHlsAds, handleAdPlaylistAnalyzed),
    [stripHlsAds, handleAdPlaylistAnalyzed]
  );

  const renderCaptionOverlay = (isControlsVisible = false, topOffsetPx = 12) => (
    <YouTubeCaptionOverlay
      primaryText={effectiveShowSubtitles ? activeCueText : ''}
      secondaryText={effectiveShowSubtitles ? activeSecondaryCueText : ''}
      settings={captionSettings}
      onChangeSettings={onCaptionSettingsChange}
      hasPrimaryTrack={subtitleCues.length > 0}
      hasSecondaryTrack={secondarySubtitleCues.length > 0}
      isControlsVisible={isControlsVisible}
      isPausedForAd={isPausedForAd}
      showQuickGear={Boolean(onCaptionSettingsChange)}
      topOffsetPx={topOffsetPx}
    />
  );

  const renderAdPausedOverlay = () => {
    if (!isPausedForAd || (!effectiveShowSubtitles && !aiDubEnabled)) return null;
    return (
      <div
        style={{
          position: 'absolute',
          left: '50%',
          bottom: '76px',
          transform: 'translateX(-50%)',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '8px',
          padding: '6px 14px',
          borderRadius: '20px',
          background: 'rgba(180, 83, 9, 0.92)',
          border: '1px solid rgba(251, 191, 36, 0.65)',
          color: '#fef3c7',
          fontSize: '0.76rem',
          fontWeight: 700,
          boxShadow: '0 6px 20px rgba(0,0,0,0.65)',
          zIndex: 45,
          pointerEvents: isManualAdActive ? 'auto' : 'none',
        }}
      >
        <i className="fas fa-shield-halved"></i>
        <span>Đang tạm dừng Phụ đề &amp; Thuyết minh AI (Quảng cáo)</span>
        {isManualAdActive && onRequestToggleManualAd && (
          <button
            type="button"
            onClick={() => onRequestToggleManualAd(latestRawTimeRef.current)}
            style={{
              background: '#fef3c7',
              color: '#78350f',
              border: 'none',
              padding: '2px 9px',
              borderRadius: '12px',
              fontSize: '0.7rem',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            Hết QC • Khớp lại
          </button>
        )}
      </div>
    );
  };

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    const t = v.currentTime;
    setCurrentTime(t);
    setDuration(v.duration || 0);
    if (v.buffered.length > 0) setBuffered(v.buffered.end(v.buffered.length - 1));
    if (onTimeUpdate && v.duration > 0) onTimeUpdate(t, v.duration);
    syncSubtitlesAndAiDub(t, v.paused);
  };

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0;
  const bufferedPercent = duration > 0 ? (buffered / duration) * 100 : 0;

  // ENGINE 1: Embed mode (Iframe + Origin-Checked postMessage Auto-Sync & Floating Virtual Sync Clock for Subtitles/AI Dubbing)
  if (useEmbed && officialPlayerUrl) {
    const needsNoReferrer = /(hieugaphim\.fun|loadvid\.com|phimapi\.com)/i.test(officialPlayerUrl);
    const embedOverlayActive = embedSyncActive;
    return (
      <div
        ref={containerRef}
        style={{ position: 'relative', width: '100%', height: '100%', background: '#000', overflow: 'hidden' }}
      >
        <iframe
          src={officialPlayerUrl}
          allowFullScreen
          {...(needsNoReferrer ? { referrerPolicy: 'no-referrer' as const } : {})}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write"
          style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
          title={`${movieTitle} - ${episodeName}`}
        />

        {/* Hidden HieuGaPhim AI Studio 48kHz Audio synced to Embed Clock */}
        {aiDubAudioUrl && (
          <audio
            ref={aiAudioRef}
            src={aiDubAudioUrl}
            preload="auto"
            onLoadedMetadata={() => {
              if (hasStudioAudio && embedClockPlaying && !isManualAdActive) {
                syncStudioAudioPlay(
                  true,
                  mapRawTimeToContentTime(embedClockSecRef.current, combinedAdIntervals).contentSec,
                  true
                );
              }
            }}
            style={{ display: 'none' }}
          />
        )}

        {/* Top-Right Quick Upgrade to ExoPlayer / HLS Source */}
        <div
          style={{
            position: 'absolute',
            top: '12px',
            right: '12px',
            display: 'flex',
            gap: '8px',
            zIndex: 35,
          }}
        >
          {m3u8Url && (
            <button
              type="button"
              onClick={() => {
                setFallbackToEmbed(false);
                setAutoStep(0);
                onRequestEngineChange?.('exo');
              }}
              style={{
                background: 'rgba(12,12,18,0.78)',
                backdropFilter: 'blur(8px)',
                border: '1px solid rgba(52,211,153,0.45)',
                color: '#ecfdf5',
                padding: '5px 11px',
                borderRadius: '6px',
                fontSize: '0.73rem',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <i className="fas fa-bolt" style={{ marginRight: 6, color: '#34d399' }}></i>
              Mở ExoPlayer (Nuvio)
            </button>
          )}
          {!m3u8Url && onRequestSwitchSource && (
            <button
              type="button"
              onClick={onRequestSwitchSource}
              style={{
                background: hasHlsSourceAlternative ? 'rgba(6, 78, 59, 0.86)' : 'rgba(12,12,18,0.78)',
                backdropFilter: 'blur(8px)',
                border: hasHlsSourceAlternative
                  ? '1px solid rgba(52,211,153,0.55)'
                  : '1px solid rgba(255,255,255,0.2)',
                color: '#ecfdf5',
                padding: '5px 11px',
                borderRadius: '6px',
                fontSize: '0.73rem',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <i className="fas fa-shuffle" style={{ marginRight: 6, color: '#34d399' }}></i>
              {hasHlsSourceAlternative && hlsAlternativeSourceName
                ? `Đổi ${hlsAlternativeSourceName} (Auto 100%)`
                : 'Chuyển nguồn ExoPlayer'}
            </button>
          )}
        </div>

        {/* Top-Left Floating Embed Sync Controller (Visible when Subtitles or AI Dubbing is ON) */}
        {embedOverlayActive && (
          <div
            style={{
              position: 'absolute',
              top: '12px',
              left: '12px',
              zIndex: 42,
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '6px',
              maxWidth: 'calc(100% - 210px)',
              padding: embedBarCollapsed ? '4px 10px' : '6px 10px',
              borderRadius: '10px',
              background: 'rgba(12, 12, 20, 0.86)',
              backdropFilter: 'blur(10px)',
              border: '1px solid rgba(167, 139, 250, 0.45)',
              color: '#fff',
              fontSize: '0.72rem',
              boxShadow: '0 8px 24px rgba(0,0,0,0.65)',
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                color: embedSyncMode === 'auto' ? '#34d399' : '#c4b5fd',
                fontWeight: 800,
              }}
              title={
                embedSyncMode === 'auto'
                  ? 'Đang tự động đồng bộ trực tiếp với trình phát Embed'
                  : 'Đồng hồ đồng bộ Phụ đề & Thuyết minh AI cho khung Embed'
              }
            >
              <i className={`fas ${embedSyncMode === 'auto' ? 'fa-link' : 'fa-clock'}`}></i>
              <span>{embedSyncMode === 'auto' ? 'Auto Sync' : 'Embed Sync'}</span>
              <span
                style={{
                  background: 'rgba(255,255,255,0.1)',
                  padding: '1px 6px',
                  borderRadius: '4px',
                  color: '#fff',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {formatTime(embedClockSec)}
              </span>
            </span>

            {!embedBarCollapsed && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const nextPlaying = !embedClockPlaying;
                    setEmbedClockPlaying(nextPlaying);
                    if (!nextPlaying) {
                      pauseStudioAudio(false);
                      stopAiSpeech();
                    } else if (hasStudioAudio && !isManualAdActive) {
                      syncStudioAudioPlay(
                        true,
                        mapRawTimeToContentTime(embedClockSecRef.current, combinedAdIntervals).contentSec,
                        true
                      );
                    }
                  }}
                  title={embedClockPlaying ? 'Tạm dừng đồng hồ đồng bộ' : 'Chạy đồng hồ đồng bộ'}
                  style={{
                    background: embedClockPlaying ? '#10b981' : '#e50914',
                    border: 'none',
                    color: '#fff',
                    padding: '3px 8px',
                    borderRadius: '5px',
                    cursor: 'pointer',
                    fontWeight: 800,
                    fontSize: '0.7rem',
                  }}
                >
                  <i className={`fas fa-${embedClockPlaying ? 'pause' : 'play'}`}></i>
                </button>

                {[-5, -1, 1, 5].map((delta) => (
                  <button
                    key={delta}
                    type="button"
                    onClick={() => adjustEmbedClock(delta)}
                    style={{
                      background: 'rgba(255,255,255,0.1)',
                      border: '1px solid rgba(255,255,255,0.15)',
                      color: '#e4e4e7',
                      padding: '2px 6px',
                      borderRadius: '4px',
                      cursor: 'pointer',
                      fontWeight: 700,
                      fontSize: '0.68rem',
                    }}
                  >
                    {delta > 0 ? `+${delta}s` : `${delta}s`}
                  </button>
                ))}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    snapEmbedClockFromInput();
                  }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  <input
                    type="text"
                    value={embedTimeInput}
                    onChange={(e) => setEmbedTimeInput(e.target.value)}
                    placeholder="MM:SS"
                    aria-label="Khớp thời gian Embed"
                    style={{
                      width: '54px',
                      background: 'rgba(0,0,0,0.55)',
                      border: '1px solid rgba(255,255,255,0.2)',
                      borderRadius: '4px',
                      color: '#fff',
                      padding: '2px 5px',
                      fontSize: '0.68rem',
                      textAlign: 'center',
                    }}
                  />
                  <button
                    type="submit"
                    style={{
                      background: 'rgba(124, 58, 237, 0.85)',
                      border: 'none',
                      color: '#fff',
                      padding: '2px 7px',
                      borderRadius: '4px',
                      cursor: 'pointer',
                      fontWeight: 700,
                      fontSize: '0.68rem',
                    }}
                  >
                    Khớp
                  </button>
                </form>

                {onRequestToggleManualAd && (
                  <button
                    type="button"
                    onClick={() => onRequestToggleManualAd(embedClockSecRef.current)}
                    style={{
                      background: isManualAdActive ? '#f59e0b' : 'rgba(245, 158, 11, 0.18)',
                      border: '1px solid rgba(251, 191, 36, 0.5)',
                      color: isManualAdActive ? '#1c1917' : '#fde68a',
                      padding: '2px 7px',
                      borderRadius: '4px',
                      cursor: 'pointer',
                      fontWeight: 800,
                      fontSize: '0.68rem',
                    }}
                  >
                    {isManualAdActive ? 'Hết QC' : 'Đang có QC'}
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => setEmbedBarCollapsed((c) => !c)}
              title={embedBarCollapsed ? 'Mở thanh đồng bộ Embed' : 'Thu gọn'}
              style={{
                background: 'none',
                border: 'none',
                color: '#a1a1aa',
                cursor: 'pointer',
                padding: '0 2px',
                fontSize: '0.72rem',
              }}
            >
              <i className={`fas fa-${embedBarCollapsed ? 'chevron-right' : 'chevron-left'}`}></i>
            </button>
          </div>
        )}

        {/* Bilingual YouTube-Style External Caption Overlay over Iframe Embed */}
        {renderCaptionOverlay(true, 52)}

        {renderAdPausedOverlay()}
      </div>
    );
  }

  // ENGINE 2: ExoPlayer (Nuvio / Google Shaka Adaptive Streaming Engine)
  if (useExoPlayer && m3u8Url) {
    return (
      <div
        ref={containerRef}
        style={{ position: 'relative', width: '100%', height: '100%', background: '#000', overflow: 'hidden' }}
      >
        <ExoWebPlayer
          url={m3u8Url}
          title={movieTitle}
          subtitle={episodeName}
          poster={posterUrl}
          initialTime={initialTime}
          stripHlsAds={stripHlsAds}
          unwrapBuffer={unwrapPngPolyglotBuffer}
          onAdPlaylistAnalyzed={handleAdPlaylistAnalyzed}
          onVideoElement={(vid) => {
            externalVideoRef.current = vid;
            if (vid && hasStudioAudio) {
              syncStudioAudioPlay(true);
            }
          }}
          onPlay={() => {
            if (hasStudioAudio) syncStudioAudioPlay(true);
          }}
          onTimeUpdate={(t, dur, paused) => {
            if (onTimeUpdate && dur > 0) onTimeUpdate(t, dur);
            syncSubtitlesAndAiDub(t, paused);
          }}
          onSeeked={() => {
            lastSpokenCueRef.current = -1;
            if (hasStudioAudio) syncStudioAudioPlay(true);
            else stopAiSpeech();
          }}
          onPause={() => {
            if (hasStudioAudio) pauseStudioAudio(false);
            else stopAiSpeech();
          }}
          onRateChange={(rate) => {
            if (aiAudioRef.current) {
              try {
                aiAudioRef.current.playbackRate = rate;
              } catch {}
            }
          }}
          onEnded={() => {
            pauseStudioAudio(true);
            stopAiSpeech();
            if (onNextEpisode) onNextEpisode();
          }}
          onNextEpisode={onNextEpisode}
          onFatalError={() => {
            if (m3u8Url?.startsWith('/api/fiml4k/hls?') && onHlsFatalError) {
              onHlsFatalError();
              return;
            }
            // In Auto mode (or manual Exo mode), seamlessly hand off to ArtPlayer Pro (hls.js)
            if (engine === 'auto') {
              setAutoStep(1);
            } else {
              onRequestEngineChange?.('artplayer');
            }
          }}
        />

        {aiDubAudioUrl && (
          <audio
            ref={aiAudioRef}
            src={aiDubAudioUrl}
            preload="auto"
            onLoadedMetadata={() => {
              if (hasStudioAudio) syncStudioAudioPlay(true);
            }}
            style={{ display: 'none' }}
          />
        )}

        {/* Bilingual YouTube-Style External Caption Overlay over ExoPlayer */}
        {renderCaptionOverlay(true, 14)}

        {aiDubEnabled && (
          <div
            style={{
              position: 'absolute',
              top: '50px',
              left: '18px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 10px',
              borderRadius: '20px',
              background: hasStudioAudio ? 'rgba(16, 185, 129, 0.9)' : 'rgba(124, 58, 237, 0.88)',
              border: '1px solid rgba(255,255,255,0.22)',
              color: '#fff',
              fontSize: '0.72rem',
              fontWeight: 700,
              zIndex: 40,
              pointerEvents: 'none',
            }}
          >
            <i className="fas fa-microphone-lines"></i>
            <span>
              {hasStudioAudio
                ? `AI Studio 48kHz${aiDubStudioVoice ? ` • ${aiDubStudioVoice.split('(')[0].trim()}` : ''}`
                : 'Thuyết minh AI (TTS)'}
            </span>
          </div>
        )}
        {renderAdPausedOverlay()}
      </div>
    );
  }

  // ENGINE 3: ArtPlayer Pro (Community-favorite ultra-fast HLS player with quality switcher & PiP)
  if (useArtPlayer && m3u8Url) {
    return (
      <div
        ref={containerRef}
        style={{ position: 'relative', width: '100%', height: '100%', background: '#000', overflow: 'hidden' }}
      >
        <ArtPlayerView
          key={`art-${stripHlsAds ? 'strip' : 'keep'}`}
          url={m3u8Url}
          title={`${movieTitle} • ${episodeName}`}
          poster={posterUrl}
          initialTime={initialTime}
          createLoader={createArtSmartLoader}
          onVideoElement={(vid) => {
            externalVideoRef.current = vid;
            if (vid && hasStudioAudio) {
              syncStudioAudioPlay(true);
            }
          }}
          onPlay={() => {
            if (hasStudioAudio) syncStudioAudioPlay(true);
          }}
          onTimeUpdate={(t, dur, paused) => {
            if (onTimeUpdate && dur > 0) onTimeUpdate(t, dur);
            syncSubtitlesAndAiDub(t, paused);
          }}
          onSeeked={() => {
            lastSpokenCueRef.current = -1;
            if (hasStudioAudio) {
              syncStudioAudioPlay(true);
            } else {
              stopAiSpeech();
            }
          }}
          onPause={() => {
            if (hasStudioAudio) pauseStudioAudio(false);
            else stopAiSpeech();
          }}
          onRateChange={(rate) => {
            if (aiAudioRef.current) {
              try {
                aiAudioRef.current.playbackRate = rate;
              } catch {}
            }
          }}
          onEnded={() => {
            pauseStudioAudio(true);
            stopAiSpeech();
            if (onNextEpisode) onNextEpisode();
          }}
          onFatalError={() => {
            if (m3u8Url?.startsWith('/api/fiml4k/hls?') && onHlsFatalError) {
              onHlsFatalError();
              return;
            }
            if (engine === 'auto') {
              setAutoStep(2);
            } else if (officialPlayerUrl) {
              setFallbackToEmbed(true);
            } else {
              onRequestEngineChange?.('hls-cinema');
            }
          }}
        />

        {aiDubAudioUrl && (
          <audio
            ref={aiAudioRef}
            src={aiDubAudioUrl}
            preload="auto"
            onLoadedMetadata={() => {
              if (hasStudioAudio) syncStudioAudioPlay(true);
            }}
            style={{ display: 'none' }}
          />
        )}

        {/* Bilingual YouTube-Style External Caption Overlay over ArtPlayer */}
        {renderCaptionOverlay(true, 14)}

        {aiDubEnabled && (
          <div
            style={{
              position: 'absolute',
              top: '14px',
              left: '14px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 10px',
              borderRadius: '20px',
              background: hasStudioAudio ? 'rgba(16, 185, 129, 0.9)' : 'rgba(124, 58, 237, 0.88)',
              border: '1px solid rgba(255,255,255,0.22)',
              color: '#fff',
              fontSize: '0.72rem',
              fontWeight: 700,
              zIndex: 40,
              pointerEvents: 'none',
            }}
          >
            <i className="fas fa-microphone-lines"></i>
            <span>
              {hasStudioAudio
                ? `AI Studio 48kHz${aiDubStudioVoice ? ` • ${aiDubStudioVoice.split('(')[0].trim()}` : ''}`
                : 'Thuyết minh AI (TTS)'}
            </span>
          </div>
        )}
        {renderAdPausedOverlay()}
      </div>
    );
  }

  // ENGINE 3: Native HTML5 Player (Minimal overhead browser controls + HLS.js)
  if (useNativeControls) {
    return (
      <div
        ref={containerRef}
        style={{ position: 'relative', width: '100%', height: '100%', background: '#000', overflow: 'hidden' }}
      >
        <video
          ref={videoRef}
          poster={posterUrl || undefined}
          controls
          playsInline
          onTimeUpdate={handleTimeUpdate}
          onPlay={() => {
            if (hasStudioAudio) syncStudioAudioPlay(true);
          }}
          onPlaying={() => {
            if (hasStudioAudio) syncStudioAudioPlay(true);
          }}
          onWaiting={() => {
            if (hasStudioAudio) pauseStudioAudio(false);
          }}
          onSeeked={() => {
            lastSpokenCueRef.current = -1;
            if (hasStudioAudio) syncStudioAudioPlay(true);
            else stopAiSpeech();
          }}
          onRateChange={(e) => {
            if (aiAudioRef.current) {
              try {
                aiAudioRef.current.playbackRate = e.currentTarget.playbackRate || 1;
              } catch {}
            }
          }}
          onEnded={() => {
            pauseStudioAudio(true);
            stopAiSpeech();
            if (onNextEpisode) onNextEpisode();
          }}
          onPause={() => {
            if (hasStudioAudio) pauseStudioAudio(false);
            else stopAiSpeech();
          }}
          style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
        />

        {aiDubAudioUrl && (
          <audio
            ref={aiAudioRef}
            src={aiDubAudioUrl}
            preload="auto"
            onLoadedMetadata={() => {
              if (hasStudioAudio) syncStudioAudioPlay(true);
            }}
            style={{ display: 'none' }}
          />
        )}

        {/* Bilingual YouTube-Style External Caption Overlay over Native HTML5 */}
        {renderCaptionOverlay(true, 14)}

        {renderAdPausedOverlay()}

        {hlsError && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(0,0,0,0.85)',
              color: '#fff',
              gap: '12px',
              padding: '20px',
              textAlign: 'center',
            }}
          >
            <p style={{ maxWidth: '420px', fontSize: '0.9rem', color: '#d4d4d8' }}>{hlsError}</p>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                type="button"
                onClick={() => setRetryCount((c) => c + 1)}
                style={{
                  background: '#e50914',
                  color: '#fff',
                  border: 'none',
                  padding: '8px 16px',
                  borderRadius: '6px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Thử lại
              </button>
              {onRequestSwitchSource && (
                <button
                  type="button"
                  onClick={onRequestSwitchSource}
                  style={{
                    background: 'rgba(255,255,255,0.12)',
                    color: '#fff',
                    border: '1px solid rgba(255,255,255,0.2)',
                    padding: '8px 16px',
                    borderRadius: '6px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Chuyển nguồn khác
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // ENGINE 4: Custom HLS Cinema Player (Netflix style)
  return (
    <div
      ref={containerRef}
      style={{ position: 'relative', width: '100%', height: '100%', background: '#000', overflow: 'hidden' }}
      onMouseMove={resetControlsTimeout}
      onMouseLeave={() => isPlaying && setShowControls(false)}
    >
      <video
        ref={videoRef}
        poster={posterUrl || undefined}
        playsInline
        onClick={togglePlay}
        onTimeUpdate={handleTimeUpdate}
        onSeeked={() => {
          lastSpokenCueRef.current = -1;
          if (hasStudioAudio) syncStudioAudioPlay(true);
          else stopAiSpeech();
        }}
        onEnded={() => {
          pauseStudioAudio(true);
          stopAiSpeech();
          if (onNextEpisode) onNextEpisode();
        }}
        onCanPlay={() => setLoading(false)}
        onLoadedData={() => setLoading(false)}
        onWaiting={() => {
          setLoading(true);
          if (hasStudioAudio) pauseStudioAudio(false);
        }}
        onPlaying={() => {
          setLoading(false);
          setIsPlaying(true);
          if (hasStudioAudio) syncStudioAudioPlay(true);
        }}
        onPause={() => {
          setLoading(false);
          setIsPlaying(false);
          if (hasStudioAudio) pauseStudioAudio(false);
          else stopAiSpeech();
        }}
        onRateChange={(e) => {
          if (aiAudioRef.current) {
            try {
              aiAudioRef.current.playbackRate = e.currentTarget.playbackRate || 1;
            } catch {}
          }
        }}
        style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
      />

      {aiDubAudioUrl && (
        <audio
          ref={aiAudioRef}
          src={aiDubAudioUrl}
          preload="auto"
          onLoadedMetadata={() => {
            if (hasStudioAudio) syncStudioAudioPlay(true);
          }}
          style={{ display: 'none' }}
        />
      )}

      {/* Bilingual YouTube-Style External Caption Overlay over HLS Cinema */}
      {renderCaptionOverlay(showControls, 56)}

      {renderAdPausedOverlay()}

      {/* Active AI Dubbing Badge */}
      {aiDubEnabled && (
        <div
          style={{
            position: 'absolute',
            top: '56px',
            left: '20px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '4px 10px',
            borderRadius: '20px',
            background: hasStudioAudio ? 'rgba(16, 185, 129, 0.9)' : 'rgba(124, 58, 237, 0.85)',
            border: '1px solid rgba(255,255,255,0.22)',
            color: '#fff',
            fontSize: '0.72rem',
            fontWeight: 700,
            zIndex: 21,
            pointerEvents: 'none',
          }}
        >
          <i className="fas fa-microphone-lines"></i>
          <span>
            {hasStudioAudio
              ? `AI Studio 48kHz${aiDubStudioVoice ? ` • ${aiDubStudioVoice.split('(')[0].trim()}` : ''}`
              : 'Thuyết minh AI (TTS)'}
          </span>
        </div>
      )}

      {/* Floating Header Overlay */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          padding: '16px 20px',
          background: 'linear-gradient(180deg, rgba(0,0,0,0.85) 0%, transparent 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          zIndex: 20,
          opacity: showControls ? 1 : 0,
          pointerEvents: showControls ? 'auto' : 'none',
          transition: 'opacity 0.3s ease',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span style={{ fontSize: '1rem', fontWeight: 800, color: '#fff' }}>{movieTitle}</span>
          <span style={{ fontSize: '0.85rem', color: 'var(--red, #e50914)', fontWeight: 700 }}>
            • {episodeName}
          </span>
        </div>

        {officialPlayerUrl && (
          <button
            type="button"
            onClick={() => {
              if (onRequestEngineChange) onRequestEngineChange('embed');
              else setFallbackToEmbed(true);
            }}
            style={{
              background: 'rgba(255,255,255,0.1)',
              border: '1px solid rgba(255,255,255,0.2)',
              color: '#fff',
              padding: '4px 10px',
              borderRadius: '4px',
              fontSize: '0.72rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <i className="fas fa-arrow-up-right-from-square" style={{ marginRight: 5 }}></i>
            Embed Player
          </button>
        )}
      </div>

      {/* HLS Fatal Error Overlay */}
      {hlsError && !loading && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            textAlign: 'center',
            background: 'radial-gradient(circle at center, #1b1216 0%, #050507 100%)',
            zIndex: 30,
          }}
        >
          <i className="fas fa-circle-exclamation" style={{ color: '#fbbf24', fontSize: '2.2rem', marginBottom: '12px' }}></i>
          <div style={{ fontSize: '1rem', fontWeight: 800, color: '#fff', marginBottom: '6px' }}>
            Không thể phát luồng trực tiếp
          </div>
          <p style={{ fontSize: '0.84rem', color: '#a3a3a3', maxWidth: '420px', marginBottom: '16px' }}>
            {hlsError}
          </p>
          <button
            type="button"
            onClick={() => setRetryCount((c) => c + 1)}
            style={{
              background: '#e50914',
              color: '#fff',
              border: 'none',
              padding: '8px 18px',
              borderRadius: '8px',
              fontWeight: 700,
              fontSize: '0.84rem',
              cursor: 'pointer',
            }}
          >
            <i className="fas fa-rotate-right" style={{ marginRight: 6 }}></i>
            Thử tải lại
          </button>
        </div>
      )}

      {/* Center Play Overlay */}
      {!isPlaying && !loading && !hlsError && (
        <div
          onClick={togglePlay}
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            background: 'rgba(0,0,0,0.35)',
            zIndex: 10,
          }}
        >
          <div
            style={{
              width: 72,
              height: 72,
              borderRadius: '50%',
              border: '2px solid rgba(255,255,255,0.8)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(20,20,20,0.6)',
              color: '#fff',
              fontSize: '1.6rem',
              boxShadow: '0 8px 30px rgba(0,0,0,0.7)',
              transition: 'transform 0.2s',
            }}
          >
            <i className="fas fa-play" style={{ marginLeft: 4 }}></i>
          </div>
        </div>
      )}

      {/* Loading Spinner */}
      {loading && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(0,0,0,0.65)',
            zIndex: 15,
          }}
        >
          <div className="vip-spinner"></div>
          {officialPlayerUrl && (
            <button
              type="button"
              onClick={() => {
                if (onRequestEngineChange) onRequestEngineChange('embed');
                else setFallbackToEmbed(true);
              }}
              style={{
                background: 'var(--red, #e50914)',
                border: 'none',
                color: '#fff',
                padding: '8px 18px',
                borderRadius: '20px',
                fontSize: '0.8rem',
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: '0 4px 15px rgba(229,9,20,0.4)',
              }}
            >
              <i className="fas fa-play" style={{ marginRight: 6 }}></i>Chuyển Embed Player
            </button>
          )}
        </div>
      )}

      {/* Resume Playback Toast */}
      {showResumeToast && initialTime > 15 && (
        <div
          style={{
            position: 'absolute',
            bottom: '70px',
            right: '24px',
            background: 'rgba(20,20,28,0.95)',
            backdropFilter: 'blur(12px)',
            border: '1px solid rgba(255,255,255,0.2)',
            borderRadius: '8px',
            padding: '10px 16px',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            zIndex: 40,
            boxShadow: '0 8px 30px rgba(0,0,0,0.85)',
          }}
        >
          <div style={{ fontSize: '0.85rem', color: '#fff', fontWeight: 600 }}>
            Tiếp tục xem từ <strong style={{ color: '#46d369' }}>{formatTime(initialTime)}</strong>?
          </div>
          <button
            type="button"
            onClick={() => {
              if (videoRef.current) videoRef.current.currentTime = 0;
              setShowResumeToast(false);
            }}
            style={{
              background: 'rgba(255,255,255,0.12)',
              border: '1px solid rgba(255,255,255,0.2)',
              color: '#fff',
              padding: '4px 10px',
              borderRadius: '4px',
              fontSize: '0.75rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Xem từ đầu
          </button>
          <button
            type="button"
            onClick={() => setShowResumeToast(false)}
            style={{ background: 'none', border: 'none', color: '#888', cursor: 'pointer', padding: '2px 4px' }}
          >
            <i className="fas fa-times"></i>
          </button>
        </div>
      )}

      {/* Netflix Bottom Controls Bar */}
      <div
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          padding: '24px 18px 14px',
          background: 'linear-gradient(to top, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.6) 60%, transparent 100%)',
          zIndex: 25,
          opacity: showControls ? 1 : 0,
          pointerEvents: showControls ? 'auto' : 'none',
          transition: 'opacity 0.3s ease',
        }}
      >
        {/* Progress Timeline Scrubber */}
        <div
          onClick={(e) => {
            const v = videoRef.current;
            if (!v || !v.duration) return;
            const rect = e.currentTarget.getBoundingClientRect();
            v.currentTime = ((e.clientX - rect.left) / rect.width) * v.duration;
            lastSpokenCueRef.current = -1;
            stopAiSpeech();
          }}
          style={{
            position: 'relative',
            width: '100%',
            height: 6,
            background: 'rgba(255,255,255,0.25)',
            borderRadius: 3,
            cursor: 'pointer',
            marginBottom: 12,
            transition: 'height 0.15s',
          }}
        >
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              height: '100%',
              width: `${bufferedPercent}%`,
              background: 'rgba(255,255,255,0.4)',
              borderRadius: 3,
              pointerEvents: 'none',
            }}
          />
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              height: '100%',
              width: `${progressPercent}%`,
              background: 'var(--red, #e50914)',
              borderRadius: 3,
              pointerEvents: 'none',
            }}
          />
        </div>

        {/* Buttons Row */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.9rem' }}>
          {/* Left Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <button
              type="button"
              onClick={togglePlay}
              style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1.2rem' }}
            >
              <i className={`fas fa-${isPlaying ? 'pause' : 'play'}`}></i>
            </button>
            <button
              type="button"
              onClick={() => seek(-10)}
              title="Lùi 10 giây"
              style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1.05rem' }}
            >
              <i className="fas fa-rotate-left"></i>
            </button>
            <button
              type="button"
              onClick={() => seek(10)}
              title="Tua 10 giây"
              style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1.05rem' }}
            >
              <i className="fas fa-rotate-right"></i>
            </button>
            {onNextEpisode && (
              <button
                type="button"
                onClick={onNextEpisode}
                title="Tập tiếp theo"
                style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1.05rem' }}
              >
                <i className="fas fa-forward-step"></i>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (videoRef.current) {
                  videoRef.current.muted = !videoRef.current.muted;
                  setIsMuted(videoRef.current.muted);
                }
              }}
              style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1.05rem' }}
            >
              <i className={`fas fa-${isMuted ? 'volume-xmark' : 'volume-high'}`}></i>
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={isMuted ? 0 : volume}
              aria-label="Âm lượng"
              onChange={(e) => {
                const val = parseFloat(e.target.value);
                setVolume(val);
                baseVolumeRef.current = val;
                if (videoRef.current) {
                  videoRef.current.volume = val;
                  videoRef.current.muted = val === 0;
                  setIsMuted(val === 0);
                }
              }}
              style={{ width: 68, accentColor: '#e50914', cursor: 'pointer' }}
            />
            <span style={{ fontSize: '0.8rem', color: '#ccc', fontVariantNumeric: 'tabular-nums' }}>
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
          </div>

          {/* Right Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                onClick={() => setShowSpeedMenu(!showSpeedMenu)}
                style={{
                  background: 'rgba(255,255,255,0.1)',
                  border: '1px solid rgba(255,255,255,0.15)',
                  color: '#fff',
                  borderRadius: 4,
                  padding: '3px 8px',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {speed}x
              </button>
              {showSpeedMenu && (
                <div
                  style={{
                    position: 'absolute',
                    bottom: '100%',
                    right: 0,
                    marginBottom: 8,
                    background: 'rgba(20,20,28,0.98)',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: 8,
                    padding: 4,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    zIndex: 30,
                  }}
                >
                  {[0.5, 0.75, 1, 1.25, 1.5, 2].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        if (videoRef.current) videoRef.current.playbackRate = s;
                        setSpeed(s);
                        setShowSpeedMenu(false);
                      }}
                      style={{
                        background: speed === s ? 'var(--red, #e50914)' : 'none',
                        border: 'none',
                        color: '#fff',
                        padding: '4px 14px',
                        borderRadius: 4,
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                    >
                      {s}x
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                if (!document.fullscreenElement) containerRef.current?.requestFullscreen().catch(() => {});
                else document.exitFullscreen().catch(() => {});
              }}
              style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1.1rem' }}
            >
              <i className="fas fa-expand"></i>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

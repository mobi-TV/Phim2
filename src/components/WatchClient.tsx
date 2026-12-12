'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MovieItem, MovieServer } from '@/types/movie';
import { useWatchHistory } from '@/hooks/useWatchHistory';
import { useMyList } from '@/hooks/useMyList';
import { getImageUrl, SourceType, SOURCES, fetchEpisodesFromSource } from '@/lib/api';
import {
  clientFetchFiml4kEpisodesForWatch,
  resolveFiml4kHlsViaClientBridge,
  revokeFiml4kBlobUrls,
} from '@/lib/fiml4kClientBridge';
import VideoPlayer, { PlayerEngine, ConcretePlayerEngine, PlayerSubtitleCue } from '@/components/VideoPlayer';
import type { AdBreakInterval } from '@/lib/hlsAdFilter';
import {
  YouTubeCaptionSettings,
  CaptionMode,
  CaptionEdgeStyle,
  CaptionPosition,
  EpisodeSyncConfig,
  DEFAULT_CAPTION_SETTINGS,
  DEFAULT_EPISODE_SYNC,
  FPS_SYNC_PRESETS,
  loadCaptionSettings,
  saveCaptionSettings,
  loadEpisodeSync,
  saveEpisodeSync,
  extractSeasonAndEpisode,
  findNearestCueWindow,
  analyzeTrackDurationFit,
} from '@/lib/captionSettings';

interface HarvestedSubTrack {
  id: string;
  source: string;
  releaseName: string;
  lang: 'vi' | 'en';
  verifiedVietnamese: boolean;
  episodeVerified?: boolean;
  durationSpanSec?: number;
  lastCueSec?: number;
  cueCount: number;
  matchScore: number;
  sampleLine: string;
  cues: PlayerSubtitleCue[];
}

interface HieuGaAiDubTrack {
  available: boolean;
  audioUrl: string;
  voice: string;
  title: string;
  delay: number;
  adOffset: number;
  adStart: number;
  availableEpisodes: string[];
}

interface WatchClientProps {
  movie: MovieItem;
  episodes: MovieServer[];
  initialTapSlug?: string;
  initialServerIndex?: number;
  initialSource?: SourceType;
}

interface SourceState {
  id: SourceType;
  name: string;
  label: string;
  desc: string;
  status: 'idle' | 'loading' | 'ok' | 'error';
  ping: string;
  episodes: MovieServer[];
}

const PLAYER_ENGINES: { id: PlayerEngine; label: string; icon: string; desc: string }[] = [
  { id: 'auto', label: 'Auto', icon: 'fa-wand-magic-sparkles', desc: 'Tự động chọn ExoPlayer / ArtPlayer / Embed tối ưu nhất & tự dự phòng' },
  { id: 'exo', label: 'ExoPlayer', icon: 'fa-bolt', desc: 'Trình phát Exo (Nuvio / Shaka) • Tối ưu 4K & chống giật' },
  { id: 'artplayer', label: 'ArtPlayer', icon: 'fa-sliders', desc: 'Tối ưu HLS • Chọn chất lượng • PiP' },
  { id: 'native', label: 'HTML5 Gốc', icon: 'fa-play', desc: 'Siêu nhẹ • Khởi chạy tức thì' },
  { id: 'embed', label: 'Iframe Embed', icon: 'fa-window-maximize', desc: 'Khung phát gốc từ máy chủ nguồn' },
];

const RESOLVED_ENGINE_SHORT: Record<ConcretePlayerEngine, string> = {
  exo: 'Exo',
  artplayer: 'Art',
  'hls-cinema': 'HLS',
  native: 'HTML5',
  embed: 'Embed',
};

const SOURCE_CONFIG: { id: SourceType; label: string; desc: string }[] = [
  { id: 'kkphim', label: 'KKPhim', desc: 'HLS tốc độ cao' },
  { id: 'ophim', label: 'OPhim', desc: 'Kho phim phong phú • HLS' },
  { id: 'vsmov', label: 'VSMOV', desc: 'Thuyết minh / Lồng tiếng' },
  { id: 'hieugaphim', label: 'HieuGaPhim', desc: 'CloudBeta VIP • LoadVid • HLS' },
  { id: 'film4k', label: 'Film4K', desc: '4K / 1080p • Thuyết Minh & Vietsub' },
  { id: 'phimhayvip', label: 'PhimHay VIP', desc: 'Vietsub / Thuyết minh / Lồng tiếng' },
  { id: 'auraflix', label: 'AuraFlix VIP', desc: 'ViCDN HLS • AuraFlix CMS • FHD' },
  { id: 'phimhd', label: 'PhimHD', desc: 'Stremio Addon • HLS' },
  { id: 'nguonc', label: 'NguonC', desc: 'Kho phim tổng hợp' },
];

function classifyServerAudioType(serverName: string, fallbackMovieLang = ''): 'dub' | 'sub' {
  const s = String(serverName || '').toLowerCase();
  if (/(thuy[eế]t\s*minh|l[oồ]ng\s*ti[eế]ng|\btm\b|\blt\b|dub|vi[eệ]t\s*l[oồ]ng|thuyetminh|longtieng)/i.test(s)) {
    return 'dub';
  }
  if (/(vietsub|ph[uụ]\s*đ[eề]|\bsub\b|\bvs\b|engsub)/i.test(s)) {
    return 'sub';
  }
  const m = String(fallbackMovieLang || '').toLowerCase();
  if (/(thuy[eế]t\s*minh|l[oồ]ng\s*ti[eế]ng)/i.test(m) && !/vietsub/i.test(m)) {
    return 'dub';
  }
  return 'sub';
}

export default function WatchClient({
  movie,
  episodes: initialEpisodes,
  initialTapSlug,
  initialServerIndex = 0,
  initialSource = 'kkphim',
}: WatchClientProps) {
  const router = useRouter();

  // Active Source (Defaults to initialSource detected by getMovieDetail)
  const [activeSource, setActiveSource] = useState<SourceType>(initialSource);
  const [activeServerIndex, setActiveServerIndex] = useState<number>(initialServerIndex);

  // Sources tracking state
  const [sources, setSources] = useState<SourceState[]>(() =>
    SOURCE_CONFIG.map((cfg) => ({
      id: cfg.id,
      name: SOURCES[cfg.id].name,
      label: cfg.label,
      desc: cfg.desc,
      status: cfg.id === initialSource ? 'ok' : 'idle',
      ping: cfg.id === initialSource ? '< 50ms' : '',
      episodes: cfg.id === initialSource ? initialEpisodes : [],
    }))
  );

  // Get current server list from active source
  const currentSourceState = sources.find((s) => s.id === activeSource) || sources[0];
  // IMPORTANT: Only use initialEpisodes for the INITIAL source.
  // For other sources, if they have no episodes, show empty — don't silently fallback to initialEpisodes.
  const currentSourceEpisodes = currentSourceState.episodes.length > 0
    ? currentSourceState.episodes
    : (activeSource === initialSource ? initialEpisodes : []);
  const currentServer = currentSourceEpisodes[activeServerIndex] || currentSourceEpisodes[0];
  const serverEpisodes = currentServer?.server_data || [];

  // Track if the active source has no episodes (unavailable)
  const sourceUnavailable = activeSource !== initialSource
    && currentSourceState.status === 'ok'
    && currentSourceState.episodes.length === 0;
  const sourceError = currentSourceState.status === 'error';

  // Active Episode Slug
  const [selectedEpSlug, setSelectedEpSlug] = useState<string>(() => {
    if (initialTapSlug) return initialTapSlug;
    return serverEpisodes[0]?.slug || 'tap-01';
  });

  // Toggles & Multi-Player Engine (Defaults to Auto smart mode -> ExoPlayer Nuvio first)
  const [autoNext, setAutoNext] = useState(true);
  const [theaterMode, setTheaterMode] = useState(false);
  const [playerEngine, setPlayerEngine] = useState<PlayerEngine>('auto');
  const [resolvedAutoEngine, setResolvedAutoEngine] = useState<ConcretePlayerEngine>('exo');
  const [showServerModal, setShowServerModal] = useState(false);
  const [resolvingEpisode, setResolvingEpisode] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  // Restore saved player engine preference on client without redundant remount
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('nuiphim_player_engine') as PlayerEngine | null;
      if (saved && saved !== 'auto' && ['exo', 'artplayer', 'hls-cinema', 'native', 'embed'].includes(saved)) {
        setPlayerEngine(saved);
      }
    } catch {}
  }, []);

  const handleSelectEngine = useCallback((next: PlayerEngine) => {
    setPlayerEngine(next);
    try {
      window.localStorage.setItem('nuiphim_player_engine', next);
    } catch {}
  }, []);

  // Integrated HieuGaPhim AI Studio Dubbing & Bilingual YouTube Caption Harvester state
  const [captionSettings, setCaptionSettings] = useState<YouTubeCaptionSettings>(DEFAULT_CAPTION_SETTINGS);
  const [aiDubEnabled, setAiDubEnabled] = useState(false);
  const [showAiDubPanel, setShowAiDubPanel] = useState(false);
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [aiDubTrack, setAiDubTrack] = useState<HieuGaAiDubTrack | null>(null);
  const [aiDubLookupStatus, setAiDubLookupStatus] = useState<'idle' | 'loading' | 'studio' | 'tts-fallback'>('idle');
  const [subStatus, setSubStatus] = useState<'idle' | 'loading' | 'ok' | 'empty'>('idle');
  const [subDeepLoading, setSubDeepLoading] = useState(false);
  const [subTracks, setSubTracks] = useState<HarvestedSubTrack[]>([]);
  const [selectedViSubId, setSelectedViSubId] = useState<string>('');
  const [selectedEnSubId, setSelectedEnSubId] = useState<string>('');
  const [epSync, setEpSync] = useState<EpisodeSyncConfig>(DEFAULT_EPISODE_SYNC);
  const [aiVoices, setAiVoices] = useState<{ voiceURI: string; name: string; lang: string }[]>([]);
  const [selectedVoiceURI, setSelectedVoiceURI] = useState<string>('');
  const [aiDubRate, setAiDubRate] = useState<number>(1.4);
  const [aiDubDuckVolume, setAiDubDuckVolume] = useState<number>(0.22);
  const [activeCuePreview, setActiveCuePreview] = useState<string>('');
  const [videoDurationSec, setVideoDurationSec] = useState<number>(0);
  const [livePlaybackSec, setLivePlaybackSec] = useState<number>(0);
  const lastUiClockTickRef = useRef<number>(0);
  const harvestSeqRef = useRef<number>(0);
  const harvestAbortRef = useRef<AbortController | null>(null);
  const autoPickedDurationForEpRef = useRef<string>('');

  // Hydrate YouTube caption preferences from localStorage on client
  useEffect(() => {
    const loaded = loadCaptionSettings();
    setCaptionSettings(loaded);
    setShowSubtitles(loaded.mode !== 'off');
  }, []);

  const handleCaptionSettingsChange = useCallback((next: YouTubeCaptionSettings) => {
    setCaptionSettings(next);
    setShowSubtitles(next.mode !== 'off');
    saveCaptionSettings(next);
  }, []);

  // Load saved per-episode sync offset & FPS ratio whenever movie or episode changes
  useEffect(() => {
    const loaded = loadEpisodeSync(movie.slug, selectedEpSlug);
    setEpSync(loaded);
    setVideoDurationSec(0);
    setLivePlaybackSec(0);
    autoPickedDurationForEpRef.current = '';
  }, [movie.slug, selectedEpSlug]);

  const updateEpisodeSync = useCallback(
    (updater: (prev: EpisodeSyncConfig) => EpisodeSyncConfig) => {
      setEpSync((prev) => {
        const next = updater(prev);
        saveEpisodeSync(movie.slug, selectedEpSlugRef.current, next);
        return next;
      });
    },
    [movie.slug]
  );

  // 2026 HLS SSAI Ad-Guard & Anti-Drift state
  const [stripHlsAds, setStripHlsAds] = useState<boolean>(true);
  const [adFilterReport, setAdFilterReport] = useState<{
    strippedAdCount: number;
    strippedSeconds: number;
    detectedIntervalsCount: number;
    inAdNow: boolean;
    totalPastAdSec: number;
  }>({ strippedAdCount: 0, strippedSeconds: 0, detectedIntervalsCount: 0, inAdNow: false, totalPastAdSec: 0 });
  const [manualAdIntervals, setManualAdIntervals] = useState<AdBreakInterval[]>([]);
  const [manualAdStartedAt, setManualAdStartedAt] = useState<number | null>(null);
  const latestRawTimeRef = useRef<number>(0);

  const selectedEpSlugRef = useRef(selectedEpSlug);
  useEffect(() => {
    selectedEpSlugRef.current = selectedEpSlug;
  }, [selectedEpSlug]);
  const activeSourceRef = useRef<SourceType>(activeSource);
  useEffect(() => {
    activeSourceRef.current = activeSource;
  }, [activeSource]);
  const currentEpNameRef = useRef<string>('');

  const inferredMediaType: 'movie' | 'series' = useMemo(() => {
    const t = String(movie.type || '').toLowerCase();
    if (t === 'series' || t === 'hoathinh' || t === 'tvshows') return 'series';
    if ((initialEpisodes?.[0]?.server_data?.length || 0) > 1) return 'series';
    return 'movie';
  }, [movie.type, initialEpisodes]);

  // Watch history & My List
  const { addToHistory, getMovieProgress } = useWatchHistory();
  const { isInMyList, toggleMyList } = useMyList();
  const isSaved = isInMyList(movie.slug);

  const lastHistorySaveAtRef = useRef<number>(0);
  // Hydrate resume timestamp in useEffect so SSR and initial client render never mismatch
  const [initialTime, setInitialTime] = useState<number>(0);
  useEffect(() => {
    const progress = getMovieProgress(movie.slug);
    setInitialTime(progress?.episode_slug === selectedEpSlug ? progress.current_time : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movie.slug, selectedEpSlug]);

  // Active episode object
  const currentEpisode = useMemo(() => {
    return (
      serverEpisodes.find((ep) => ep.slug === selectedEpSlug) ||
      serverEpisodes.find((ep) => ep.slug.includes(selectedEpSlug) || selectedEpSlug.includes(ep.slug)) ||
      serverEpisodes[0]
    );
  }, [serverEpisodes, selectedEpSlug]);

  useEffect(() => {
    currentEpNameRef.current = currentEpisode?.name || '';
  }, [currentEpisode?.name]);

  const currentEpIndex = serverEpisodes.findIndex((ep) => ep.slug === currentEpisode?.slug);
  const hasNextEpisode = currentEpIndex >= 0 && currentEpIndex < serverEpisodes.length - 1;

  // Compute URLs (never wrap non-KKPhim URLs into player.phimapi.com; never pass lazy phimhd:// to VideoPlayer)
  const rawM3u8Url = currentEpisode?.link_m3u8 || '';
  const isLazyPhimHd = activeSource === 'phimhd' && rawM3u8Url.startsWith('phimhd://');
  const [forcedFiml4kBridgeUrl, setForcedFiml4kBridgeUrl] = useState<string>('');
  const isFiml4kClientBridge =
    rawM3u8Url.startsWith('/api/fiml4k/hls?') &&
    (rawM3u8Url.includes('clientBridge=1') || forcedFiml4kBridgeUrl === rawM3u8Url);

  const [fiml4kBlobState, setFiml4kBlobState] = useState<{
    sourceUrl: string;
    blobUrl: string;
    allBlobs: string[];
  } | null>(null);
  const [fiml4kBridgeResolving, setFiml4kBridgeResolving] = useState<boolean>(false);
  const fiml4kBlobsRef = useRef<string[]>([]);

  useEffect(() => {
    if (!isFiml4kClientBridge) {
      setFiml4kBridgeResolving(false);
      return;
    }

    let cancelled = false;
    setFiml4kBridgeResolving(true);
    setResolveError(null);

    resolveFiml4kHlsViaClientBridge(rawM3u8Url)
      .then((res) => {
        if (cancelled) {
          if (res?.createdBlobUrls?.length) revokeFiml4kBlobUrls(res.createdBlobUrls);
          return;
        }
        if (res?.blobMasterUrl) {
          if (fiml4kBlobsRef.current.length > 0) {
            revokeFiml4kBlobUrls(fiml4kBlobsRef.current);
          }
          fiml4kBlobsRef.current = res.createdBlobUrls;
          setFiml4kBlobState({
            sourceUrl: rawM3u8Url,
            blobUrl: res.blobMasterUrl,
            allBlobs: res.createdBlobUrls,
          });
        } else {
          setResolveError('Không thể tải luồng phát Film4K trực tiếp trên trình duyệt.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolveError('Lỗi kết nối khi tải luồng Film4K.');
        }
      })
      .finally(() => {
        if (!cancelled) setFiml4kBridgeResolving(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isFiml4kClientBridge, rawM3u8Url]);

  useEffect(() => {
    return () => {
      if (fiml4kBlobsRef.current.length > 0) {
        revokeFiml4kBlobUrls(fiml4kBlobsRef.current);
        fiml4kBlobsRef.current = [];
      }
    };
  }, []);

  const m3u8Url = isLazyPhimHd
    ? ''
    : isFiml4kClientBridge
    ? fiml4kBlobState?.sourceUrl === rawM3u8Url
      ? fiml4kBlobState.blobUrl
      : ''
    : rawM3u8Url;
  const m3u8UrlRef = useRef<string>(m3u8Url);
  useEffect(() => {
    m3u8UrlRef.current = m3u8Url;
  }, [m3u8Url]);
  const isKkPhimCdn = /kkphimplayer|phimimg\.com|phimapi\.com/i.test(m3u8Url);
  const embedUrl =
    currentEpisode?.link_embed ||
    (isKkPhimCdn ? `https://player.phimapi.com/player/?url=${encodeURIComponent(m3u8Url)}` : '');

  const detectedSeasonEp = useMemo(
    () =>
      extractSeasonAndEpisode({
        movieName: movie.name,
        originName: movie.origin_name,
        movieSlug: movie.slug,
        epSlug: currentEpisode?.slug || selectedEpSlug,
        epName: currentEpisode?.name || '',
        isSeries: inferredMediaType === 'series',
        episodeIndex: currentEpIndex >= 0 ? currentEpIndex : 0,
      }),
    [movie.name, movie.origin_name, movie.slug, currentEpisode?.slug, currentEpisode?.name, selectedEpSlug, inferredMediaType, currentEpIndex]
  );
  const detectedSeasonEpRef = useRef(detectedSeasonEp);
  useEffect(() => {
    detectedSeasonEpRef.current = detectedSeasonEp;
  }, [detectedSeasonEp]);

  // Effective player engine: Auto intelligently picks ExoPlayer/ArtPlayer/Embed; upgrades to ExoPlayer if AI dubbing is enabled on HLS
  const effectivePlayerEngine: PlayerEngine = useMemo(() => {
    if (playerEngine === 'auto') return 'auto';
    if (!m3u8Url && embedUrl) return 'embed';
    if (aiDubEnabled && m3u8Url && playerEngine === 'embed') {
      return 'exo';
    }
    if (playerEngine === 'embed' && !embedUrl && m3u8Url) {
      return 'exo';
    }
    return playerEngine;
  }, [m3u8Url, embedUrl, aiDubEnabled, playerEngine]);

  // Best available HLS alternative source when current source only offers an Iframe Embed
  const hlsAlternativeSource = useMemo(() => {
    return (
      sources.find(
        (s) =>
          s.id !== activeSource &&
          s.status === 'ok' &&
          s.episodes.length > 0 &&
          Boolean(s.episodes[0]?.server_data?.[0]?.link_m3u8)
      ) || null
    );
  }, [sources, activeSource]);

  // Aggregate all available stream links across sources into dedicated "Thuyết minh" and "Vietsub" buckets
  const { dubStreamLinks, subStreamLinks } = useMemo(() => {
    const dub: {
      sourceId: SourceType;
      sourceName: string;
      ping: string;
      serverIndex: number;
      serverName: string;
      episodeCount: number;
    }[] = [];
    const sub: {
      sourceId: SourceType;
      sourceName: string;
      ping: string;
      serverIndex: number;
      serverName: string;
      episodeCount: number;
    }[] = [];

    for (const src of sources) {
      if (src.status !== 'ok' || !src.episodes || src.episodes.length === 0) continue;
      src.episodes.forEach((srv, sIdx) => {
        const epCount = srv?.server_data?.length || 0;
        if (epCount === 0) return;
        const entry = {
          sourceId: src.id,
          sourceName: src.label,
          ping: src.ping || '',
          serverIndex: sIdx,
          serverName: srv.server_name || `Server ${sIdx + 1}`,
          episodeCount: epCount,
        };
        const kind = classifyServerAudioType(entry.serverName, movie.lang || '');
        if (kind === 'dub') dub.push(entry);
        else sub.push(entry);
      });
    }
    return { dubStreamLinks: dub, subStreamLinks: sub };
  }, [sources, movie.lang]);

  // Reset ad-break tracking whenever user switches episode or source
  useEffect(() => {
    setManualAdIntervals([]);
    setManualAdStartedAt(null);
    setAdFilterReport({
      strippedAdCount: 0,
      strippedSeconds: 0,
      detectedIntervalsCount: 0,
      inAdNow: false,
      totalPastAdSec: 0,
    });
    latestRawTimeRef.current = 0;
  }, [selectedEpSlug, activeSource, activeServerIndex]);

  const handleToggleManualAd = useCallback(
    (overrideTime?: number) => {
      const nowTime =
        typeof overrideTime === 'number' && Number.isFinite(overrideTime)
          ? overrideTime
          : latestRawTimeRef.current;
      if (manualAdStartedAt === null) {
        setManualAdStartedAt(nowTime);
      } else {
        // In Embed mode virtual clock pauses during ad, so only add a timeline interval when player clock actually advanced
        if (nowTime > manualAdStartedAt + 0.5) {
          setManualAdIntervals((prev) => [
            ...prev,
            {
              startSec: manualAdStartedAt,
              endSec: nowTime,
              source: 'manual',
            },
          ]);
        }
        setManualAdStartedAt(null);
      }
    },
    [manualAdStartedAt]
  );

  // Load available browser SpeechSynthesis voices (prioritizing Vietnamese voices)
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      if (!list || list.length === 0) return;
      const sorted = [...list].sort((a, b) => {
        const aVi = a.lang.toLowerCase().startsWith('vi') ? 1 : 0;
        const bVi = b.lang.toLowerCase().startsWith('vi') ? 1 : 0;
        return bVi - aVi;
      });
      const mapped = sorted.map((v) => ({ voiceURI: v.voiceURI, name: v.name, lang: v.lang }));
      setAiVoices(mapped);
      setSelectedVoiceURI((prev) => {
        if (prev && mapped.some((m) => m.voiceURI === prev)) return prev;
        const bestVi =
          mapped.find((v) => v.lang.toLowerCase().startsWith('vi') && /google|microsoft|hoai|nam|linh/i.test(v.name)) ||
          mapped.find((v) => v.lang.toLowerCase().startsWith('vi'));
        return bestVi?.voiceURI || mapped[0]?.voiceURI || '';
      });
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, []);

  // HieuGaPhim AI Studio 48kHz voiceover lookup (using accurate season & episode detection)
  const fetchHieuGaAiDubbing = useCallback(async () => {
    setAiDubLookupStatus('loading');
    try {
      const { episode } = detectedSeasonEpRef.current;
      const params = new URLSearchParams({
        slug: movie.slug,
        episode: String(episode),
      });
      if (currentEpNameRef.current) params.set('episodeName', currentEpNameRef.current);
      if (movie.origin_name) params.set('originName', movie.origin_name);
      if (movie.name) params.set('name', movie.name);
      if (movie.year) params.set('year', String(movie.year));

      const res = await fetch(`/api/ai-dubbing?${params.toString()}`);
      const data = await res.json();
      if (data?.available && data?.audioUrl) {
        setAiDubTrack({
          available: true,
          audioUrl: data.audioUrl,
          voice: data.voice || 'HieuGaPhim AI Studio 48kHz',
          title: data.title || '',
          delay: typeof data.delay === 'number' ? data.delay : 0,
          adOffset: typeof data.adOffset === 'number' ? data.adOffset : 0,
          adStart: typeof data.adStart === 'number' ? data.adStart : 0,
          availableEpisodes: Array.isArray(data.availableEpisodes) ? data.availableEpisodes : [],
        });
        setAiDubLookupStatus('studio');
      } else {
        setAiDubTrack(null);
        setAiDubLookupStatus('tts-fallback');
      }
    } catch {
      setAiDubTrack(null);
      setAiDubLookupStatus('tts-fallback');
    }
  }, [movie.slug, movie.origin_name, movie.name, movie.year]);

  // 2-Thread Progressive Multi-source Bilingual (VI + EN) subtitle harvester:
  // Thread 1 (mode=fast): Film4K, HieuGaPhim, HLS Embedded, VipTorrent, OpenSubtitles -> displays in ~1.5-3s
  // Thread 2 (mode=deep): YTS-Subs, YIFYSubtitles, SubtitleCat, Subf2m, Gestdown, VNStream -> merges seamlessly
  const harvestSubtitles = useCallback(async () => {
    if (harvestAbortRef.current) {
      harvestAbortRef.current.abort();
    }
    const controller = new AbortController();
    harvestAbortRef.current = controller;

    const seq = ++harvestSeqRef.current;
    setSubStatus('loading');
    setSubDeepLoading(true);

    const { season, episode } = detectedSeasonEpRef.current;
    const baseParams = new URLSearchParams({
      slug: movie.slug,
      type: inferredMediaType,
      episode: String(episode),
    });
    if (movie.name) baseParams.set('title', movie.name);
    if (movie.origin_name) baseParams.set('originName', movie.origin_name);
    if (movie.year) baseParams.set('year', String(movie.year));
    if (movie.imdbId) baseParams.set('imdbId', movie.imdbId);
    if (movie.tmdbId) baseParams.set('tmdbId', movie.tmdbId);
    if (currentEpNameRef.current) baseParams.set('episodeName', currentEpNameRef.current);
    if (inferredMediaType === 'series') {
      baseParams.set('season', String(season));
    }
    const currentStream = m3u8UrlRef.current;
    if (currentStream && /^https?:\/\//i.test(currentStream) && currentStream.toLowerCase().includes('.m3u8')) {
      baseParams.set('streamUrl', currentStream);
    }

    const mergeAndSortTracks = (
      existing: HarvestedSubTrack[],
      incoming: HarvestedSubTrack[]
    ): HarvestedSubTrack[] => {
      const seen = new Set<string>();
      const combined: HarvestedSubTrack[] = [];
      for (const track of [...existing, ...incoming]) {
        const sourceFamily = String(track.source || 'sub')
          .replace(/\s*#\d+$/, '')
          .trim()
          .toLowerCase();
        const isVi = track.lang === 'vi' || track.verifiedVietnamese;
        const cueBucket = Math.round((track.cueCount || 0) / 8);
        const sampleNorm = String(track.sampleLine || '').toLowerCase().slice(0, 32);
        const fp = `${sourceFamily}:${isVi ? 'vi' : 'en'}:${cueBucket}:${sampleNorm}`;
        if (seen.has(fp)) continue;
        seen.add(fp);
        combined.push(track);
      }

      const sortBucket = (a: HarvestedSubTrack, b: HarvestedSubTrack) => {
        if (Boolean(a.episodeVerified) !== Boolean(b.episodeVerified)) {
          return a.episodeVerified ? -1 : 1;
        }
        return (b.matchScore || 0) - (a.matchScore || 0);
      };

      const viList = combined
        .filter((t) => t.lang === 'vi' || t.verifiedVietnamese)
        .sort(sortBucket)
        .slice(0, 22);
      const enList = combined
        .filter((t) => t.lang === 'en' && !t.verifiedVietnamese)
        .sort(sortBucket)
        .slice(0, 12);
      return [...viList, ...enList];
    };

    const fetchThread = async (
      mode: 'fast' | 'deep',
      timeoutMs: number
    ): Promise<HarvestedSubTrack[]> => {
      const reqController = new AbortController();
      const onParentAbort = () => reqController.abort();
      controller.signal.addEventListener('abort', onParentAbort, { once: true });
      const timerId = setTimeout(() => reqController.abort(), timeoutMs);
      try {
        const params = new URLSearchParams(baseParams);
        params.set('mode', mode);
        const res = await fetch(`/api/subtitles/harvest?${params.toString()}`, {
          signal: reqController.signal,
        });
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data?.candidates) ? (data.candidates as HarvestedSubTrack[]) : [];
      } catch {
        return [];
      } finally {
        clearTimeout(timerId);
        controller.signal.removeEventListener('abort', onParentAbort);
      }
    };

    let accumulated: HarvestedSubTrack[] = [];

    const applyIncoming = (incoming: HarvestedSubTrack[]) => {
      if (seq !== harvestSeqRef.current || controller.signal.aborted) return;
      if (incoming.length === 0) return;
      accumulated = mergeAndSortTracks(accumulated, incoming);
      const bestVi = accumulated.find((t) => t.lang === 'vi' || t.verifiedVietnamese) || null;
      const bestEn = accumulated.find((t) => t.lang === 'en' && !t.verifiedVietnamese) || null;
      setSubTracks(accumulated);
      setSelectedViSubId((prev) =>
        prev && accumulated.some((t) => t.id === prev) ? prev : bestVi?.id || ''
      );
      setSelectedEnSubId((prev) =>
        prev && accumulated.some((t) => t.id === prev) ? prev : bestEn?.id || ''
      );
      setSubStatus('ok');
    };

    const fastTask = fetchThread('fast', 9500).then(applyIncoming);
    const deepTask = fetchThread('deep', 12500)
      .then(applyIncoming)
      .finally(() => {
        if (seq === harvestSeqRef.current) {
          setSubDeepLoading(false);
        }
      });

    await Promise.allSettled([fastTask, deepTask]);

    if (seq !== harvestSeqRef.current || controller.signal.aborted) return;
    setSubDeepLoading(false);
    if (accumulated.length === 0) {
      setSubTracks([]);
      setSelectedViSubId('');
      setSelectedEnSubId('');
      setSubStatus('empty');
    }
  }, [movie.slug, movie.name, movie.origin_name, movie.year, movie.imdbId, movie.tmdbId, inferredMediaType]);

  // Auto-harvest bilingual subtitles on initial load & episode switch.
  // Isolated from showSubtitles/aiDubEnabled and using clean timer/AbortController cleanup (no ref lockout)
  // so React Strict Mode remounts or caption-setting hydration NEVER cancel harvesting permanently.
  useEffect(() => {
    setSubTracks([]);
    setSelectedViSubId('');
    setSelectedEnSubId('');
    setActiveCuePreview('');
    setSubStatus('loading');
    setSubDeepLoading(true);

    const timer = setTimeout(() => {
      void harvestSubtitles();
    }, 250);

    return () => {
      clearTimeout(timer);
      if (harvestAbortRef.current) {
        harvestAbortRef.current.abort();
        harvestAbortRef.current = null;
      }
    };
  }, [
    movie.slug,
    selectedEpSlug,
    detectedSeasonEp.season,
    detectedSeasonEp.episode,
    harvestSubtitles,
  ]);

  const lastFetchedEpForAiRef = useRef<string>('');
  useEffect(() => {
    if (!aiDubEnabled) return;
    const epKey = `${movie.slug}::${selectedEpSlug}::S${detectedSeasonEp.season}E${detectedSeasonEp.episode}`;
    if (lastFetchedEpForAiRef.current !== epKey) {
      lastFetchedEpForAiRef.current = epKey;
      void fetchHieuGaAiDubbing();
    }
  }, [
    aiDubEnabled,
    movie.slug,
    selectedEpSlug,
    detectedSeasonEp.season,
    detectedSeasonEp.episode,
    fetchHieuGaAiDubbing,
  ]);

  const viSubTracks = useMemo(
    () => subTracks.filter((t) => t.lang === 'vi' || t.verifiedVietnamese),
    [subTracks]
  );
  const enSubTracks = useMemo(
    () => subTracks.filter((t) => t.lang === 'en' && !t.verifiedVietnamese),
    [subTracks]
  );

  const activeViSubTrack = useMemo(
    () => viSubTracks.find((t) => t.id === selectedViSubId) || viSubTracks[0] || null,
    [viSubTracks, selectedViSubId]
  );
  const activeEnSubTrack = useMemo(
    () => enSubTracks.find((t) => t.id === selectedEnSubId) || enSubTracks[0] || null,
    [enSubTracks, selectedEnSubId]
  );

  // Smart Episode Duration Auto-Verification: when video duration becomes known, if current VI track has severe
  // duration mismatch (wrong cut/episode), automatically swap to a verified duration-matching candidate once per episode
  useEffect(() => {
    if (videoDurationSec < 180 || viSubTracks.length < 2 || !activeViSubTrack) return;
    const epKey = `${movie.slug}::${selectedEpSlug}`;
    if (autoPickedDurationForEpRef.current === epKey) return;

    const currentFit = analyzeTrackDurationFit(activeViSubTrack.cues, videoDurationSec);
    if (currentFit.status === 'mismatch') {
      const better = viSubTracks.find(
        (tr) => tr.id !== activeViSubTrack.id && analyzeTrackDurationFit(tr.cues, videoDurationSec).status === 'good'
      );
      if (better) {
        autoPickedDurationForEpRef.current = epKey;
        setSelectedViSubId(better.id);
      }
    } else if (currentFit.status === 'good') {
      autoPickedDurationForEpRef.current = epKey;
    }
  }, [videoDurationSec, viSubTracks, activeViSubTrack, movie.slug, selectedEpSlug]);

  const activeTrackDurationFit = useMemo(
    () => analyzeTrackDurationFit(activeViSubTrack?.cues || [], videoDurationSec),
    [activeViSubTrack, videoDurationSec]
  );

  const nearbyAnchorCues = useMemo(
    () =>
      showAiDubPanel && activeViSubTrack?.cues?.length
        ? findNearestCueWindow(activeViSubTrack.cues, livePlaybackSec, epSync.viOffset, epSync.fpsRatio, 1)
        : [],
    [showAiDubPanel, activeViSubTrack, livePlaybackSec, epSync.viOffset, epSync.fpsRatio]
  );

  const handleToggleAiDub = () => {
    const next = !aiDubEnabled;
    setAiDubEnabled(next);
    if (next) {
      setShowAiDubPanel(true);
      if (captionSettings.mode === 'off') {
        handleCaptionSettingsChange({ ...captionSettings, mode: 'bilingual' });
      }
      if (m3u8Url && playerEngine === 'embed') handleSelectEngine('exo');
      const epKey = `${movie.slug}::${selectedEpSlug}::S${detectedSeasonEp.season}E${detectedSeasonEp.episode}`;
      lastFetchedEpForAiRef.current = epKey;
      void fetchHieuGaAiDubbing();
      if (subStatus === 'idle' || subStatus === 'empty') {
        void harvestSubtitles();
      }
    }
  };

  const handleToggleSubtitlesPanel = () => {
    if (!showSubtitles) {
      const restoredMode: CaptionMode = captionSettings.mode === 'off' ? 'bilingual' : captionSettings.mode;
      handleCaptionSettingsChange({ ...captionSettings, mode: restoredMode });
      setShowAiDubPanel(true);
      if (subStatus === 'idle' || subStatus === 'empty') {
        void harvestSubtitles();
      }
    } else {
      setShowAiDubPanel((v) => !v);
    }
  };

  // On-demand resolution for lazy PhimHD series episodes (phimhd://<videoId>)
  useEffect(() => {
    if (!isLazyPhimHd || !currentEpisode) {
      setResolvingEpisode(false);
      setResolveError(null);
      return;
    }

    let cancelled = false;
    const videoId = rawM3u8Url.replace(/^phimhd:\/\//, '').trim();
    const epNum = currentEpisode.slug.replace(/\D/g, '') || currentEpisode.name.replace(/\D/g, '') || '1';

    setResolvingEpisode(true);
    setResolveError(null);

    const params = new URLSearchParams({
      slug: movie.slug,
      source: 'phimhd',
      videoId,
      mediaType: 'series',
      episode: epNum,
    });
    if (movie.name) params.set('title', movie.name);

    fetch(`/api/source?${params.toString()}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        const resolvedEp = data?.ok ? data?.episodes?.[0]?.server_data?.[0] : null;
        if (resolvedEp && (resolvedEp.link_m3u8 || resolvedEp.link_embed)) {
          setSources((prev) =>
            prev.map((s) => {
              if (s.id !== 'phimhd') return s;
              return {
                ...s,
                episodes: s.episodes.map((srv, sIdx) =>
                  sIdx !== activeServerIndex
                    ? srv
                    : {
                        ...srv,
                        server_data: srv.server_data.map((ep) =>
                          ep.slug === currentEpisode.slug
                            ? {
                                ...ep,
                                link_m3u8: resolvedEp.link_m3u8 || '',
                                link_embed: resolvedEp.link_embed || '',
                              }
                            : ep
                        ),
                      }
                ),
              };
            })
          );
          setResolvingEpisode(false);
        } else {
          setResolveError('Không tìm thấy luồng phát cho tập này trên PhimHD.');
          setResolvingEpisode(false);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setResolveError('Lỗi kết nối khi tải luồng PhimHD.');
        setResolvingEpisode(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isLazyPhimHd, rawM3u8Url, currentEpisode?.slug, activeServerIndex, movie.slug, movie.name]);

  // Fetch episodes from another source when user selects it
  const fetchSourceData = useCallback(
    async (sourceId: SourceType) => {
      setSources((prev) =>
        prev.map((s) => (s.id === sourceId ? { ...s, status: 'loading' } : s))
      );

      const startTime = Date.now();
      const resolvedTmdbId = String(movie.tmdbId || (movie as any)?.tmdb?.id || '').trim();
      const resolvedImdbId = String(movie.imdbId || (movie as any)?.imdb?.id || '').trim().toLowerCase();
      const epNum = selectedEpSlugRef.current.replace(/\D/g, '');
      const matchOpts = {
        title: movie.name || undefined,
        originName: movie.origin_name || undefined,
        year: movie.year || undefined,
        mediaType: inferredMediaType,
        episode: epNum || undefined,
        tmdbId: /^\d{1,10}$/.test(resolvedTmdbId) ? resolvedTmdbId : undefined,
        imdbId: /^tt\d{4,12}$/.test(resolvedImdbId) ? resolvedImdbId : undefined,
      };

      try {
        const params = new URLSearchParams({
          slug: movie.slug,
          source: sourceId,
          mediaType: inferredMediaType,
        });
        if (movie.name) params.set('title', movie.name);
        if (movie.origin_name) params.set('originName', movie.origin_name);
        if (movie.year) params.set('year', String(movie.year));
        if (epNum) params.set('episode', epNum);
        if (matchOpts.tmdbId) params.set('tmdbId', matchOpts.tmdbId);
        if (matchOpts.imdbId) params.set('imdbId', matchOpts.imdbId);

        const res = await fetch(`/api/source?${params.toString()}`);
        const data = await res.json();
        const ping = `${Date.now() - startTime}ms`;

        let isOk = Boolean(data.ok);
        let episodes = data.ok ? data.episodes : [];

        // If server proxy returned false for nguonc, ophim, or film4k (datacenter IP block on Vercel/cloud),
        // fallback to client-side fetch in viewer's own residential browser.
        if (!isOk && (sourceId === 'nguonc' || sourceId === 'ophim')) {
          try {
            const clientRes = await fetchEpisodesFromSource(movie.slug, sourceId, matchOpts);
            if (clientRes.ok && clientRes.episodes && clientRes.episodes.length > 0) {
              episodes = clientRes.episodes;
              isOk = true;
            }
          } catch {}
        } else if (!isOk && sourceId === 'film4k') {
          try {
            const f4kClientEps = await clientFetchFiml4kEpisodesForWatch(movie.slug, matchOpts);
            if (f4kClientEps.length > 0) {
              episodes = f4kClientEps;
              isOk = true;
            }
          } catch {}
        }

        setSources((prev) =>
          prev.map((s) =>
            s.id === sourceId
              ? {
                  ...s,
                  status: isOk ? 'ok' : 'error',
                  ping: isOk ? ping : 'Không khả dụng',
                  episodes: isOk ? episodes : [],
                }
              : s
          )
        );
        return isOk ? episodes : [];
      } catch {
        // Direct client fallback on network error
        if (sourceId === 'nguonc') {
          try {
            const clientRes = await fetchEpisodesFromSource(movie.slug, 'nguonc', matchOpts);
            if (clientRes.ok && clientRes.episodes && clientRes.episodes.length > 0) {
              const ping = `${Date.now() - startTime}ms`;
              setSources((prev) =>
                prev.map((s) =>
                  s.id === sourceId
                    ? {
                        ...s,
                        status: 'ok',
                        ping,
                        episodes: clientRes.episodes,
                      }
                    : s
                )
              );
              return clientRes.episodes;
            }
          } catch {}
        } else if (sourceId === 'film4k') {
          try {
            const f4kClientEps = await clientFetchFiml4kEpisodesForWatch(movie.slug, matchOpts);
            if (f4kClientEps.length > 0) {
              const ping = `${Date.now() - startTime}ms`;
              setSources((prev) =>
                prev.map((s) =>
                  s.id === sourceId
                    ? {
                        ...s,
                        status: 'ok',
                        ping,
                        episodes: f4kClientEps,
                      }
                    : s
                )
              );
              return f4kClientEps;
            }
          } catch {}
        }

        setSources((prev) =>
          prev.map((s) =>
            s.id === sourceId
              ? { ...s, status: 'error', ping: 'Lỗi kết nối', episodes: [] }
              : s
          )
        );
        return [];
      }
    },
    [movie.slug, movie.name, movie.origin_name, movie.year, movie.tmdbId, movie.imdbId, inferredMediaType]
  );

  // Defer & stagger secondary source probes so initial playback gets 100% of browser connections & server CPU
  useEffect(() => {
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];

    const knownSet = new Set<string>(movie.sources || []);
    const primaryOrder: Partial<Record<SourceType, number>> = { kkphim: 3, vsmov: 2, ophim: 1 };
    const candidates = SOURCE_CONFIG.filter((cfg) => cfg.id !== initialSource).sort((a, b) => {
      // Probe primary classic sources (KKPhim, VSMOV, OPhim) and known catalog sources first; keep slow Render PhimHD at tail
      const aTail = a.id === 'phimhd' ? 1 : 0;
      const bTail = b.id === 'phimhd' ? 1 : 0;
      if (aTail !== bTail) return aTail - bTail;
      const aScore = (primaryOrder[a.id] || 0) + (knownSet.has(a.id) ? 2 : 0);
      const bScore = (primaryOrder[b.id] || 0) + (knownSet.has(b.id) ? 2 : 0);
      return bScore - aScore;
    });

    const needsImmediateFailover =
      initialSource === 'nguonc' && !initialEpisodes?.[0]?.server_data?.[0]?.link_m3u8;

    const runStaggered = async (queue: typeof candidates) => {
      for (let i = 0; i < queue.length; i += 2) {
        if (cancelled) return;
        const batch = queue.slice(i, i + 2);
        await Promise.allSettled(batch.map((cfg) => fetchSourceData(cfg.id)));
        if (cancelled) return;
        await new Promise((r) => setTimeout(r, 250));
      }
    };

    if (needsImmediateFailover) {
      const fastTwo = candidates.slice(0, 2);
      const rest = candidates.slice(2);
      void Promise.allSettled(fastTwo.map((cfg) => fetchSourceData(cfg.id))).then(() => {
        if (cancelled || rest.length === 0) return;
        const t = setTimeout(() => {
          if (!cancelled) void runStaggered(rest);
        }, 1800);
        timers.push(t);
      });
    } else {
      // Let ExoPlayer/ArtPlayer + HLS manifest + first frames download completely uncontested first
      const startTimer = setTimeout(() => {
        if (!cancelled) void runStaggered(candidates);
      }, 2200);
      timers.push(startTimer);
    }

    return () => {
      cancelled = true;
      timers.forEach((t) => clearTimeout(t));
    };
  }, [fetchSourceData, initialSource, initialEpisodes, movie.slug, movie.sources]);

  // Auto-failover: if page initially landed on NguonC with a blocked streamc.xyz iframe (no m3u8),
  // immediately promote the first live HLS source (KKPhim / OPhim / VSMOV / HieuGaPhim) once ready
  const autoFailedOverRef = useRef(false);
  useEffect(() => {
    if (autoFailedOverRef.current) return;
    if (activeSource === 'nguonc' && !m3u8Url && /streamc\.xyz/i.test(embedUrl)) {
      const hlsFallback = sources.find(
        (s) =>
          s.id !== 'nguonc' &&
          s.status === 'ok' &&
          s.episodes.length > 0 &&
          s.episodes[0]?.server_data?.[0]?.link_m3u8
      );
      if (hlsFallback) {
        autoFailedOverRef.current = true;
        activeSourceRef.current = hlsFallback.id;
        setActiveSource(hlsFallback.id);
        setActiveServerIndex(0);
      }
    }
  }, [activeSource, m3u8Url, embedUrl, sources]);

  // Manual source switch handler (optionally targeting a specific serverIndex for Thuyết minh / Vietsub quick-pick)
  const handleSourceSelect = async (sourceId: SourceType, targetServerIndex = 0) => {
    const src = sources.find((s) => s.id === sourceId);
    let episodesList = src?.episodes || [];

    // Switch immediately so user sees loading state without delay
    activeSourceRef.current = sourceId;
    setActiveSource(sourceId);
    setActiveServerIndex(targetServerIndex);
    setResolveError(null);

    if (!src || src.status === 'idle' || src.status === 'error' || episodesList.length === 0) {
      episodesList = await fetchSourceData(sourceId);
    }

    if (activeSourceRef.current === sourceId && episodesList && episodesList.length > 0) {
      const safeSrvIdx = Math.min(targetServerIndex, episodesList.length - 1);
      setActiveServerIndex(safeSrvIdx);
      const newEps = episodesList[safeSrvIdx]?.server_data || [];
      const matched = newEps.find(
        (ep: any) =>
          ep.slug === selectedEpSlug ||
          ep.name === currentEpisode?.name ||
          (ep.slug.replace(/\D/g, '') !== '' &&
            ep.slug.replace(/\D/g, '') === selectedEpSlug.replace(/\D/g, ''))
      );
      setSelectedEpSlug(matched ? matched.slug : newEps[0]?.slug || 'tap-01');
    }
  };

  // Switch to next working HLS source when user clicks failover button
  const handleAutoSwitchWorkingSource = useCallback(() => {
    const nextWorking =
      sources.find(
        (s) =>
          s.id !== activeSource &&
          s.status === 'ok' &&
          s.episodes.length > 0 &&
          Boolean(s.episodes[0]?.server_data?.[0]?.link_m3u8)
      ) ||
      sources.find((s) => s.id !== activeSource && s.status === 'ok' && s.episodes.length > 0);
    if (nextWorking) {
      void handleSourceSelect(nextWorking.id);
    }
  }, [sources, activeSource]);

  // Next episode handler
  const handleNextEpisode = useCallback(() => {
    if (hasNextEpisode) {
      const nextEp = serverEpisodes[currentEpIndex + 1];
      if (nextEp) {
        setSelectedEpSlug(nextEp.slug);
      }
    }
  }, [hasNextEpisode, currentEpIndex, serverEpisodes]);

  // Watch history & throttled duration/clock update (avoids re-render churn during playback)
  const handleTimeUpdate = useCallback(
    (time: number, dur: number) => {
      latestRawTimeRef.current = time;
      const now = Date.now();
      if (dur > 0 && Math.abs(dur - videoDurationSec) > 3) {
        setVideoDurationSec(dur);
      }
      if (now - lastUiClockTickRef.current >= 1000) {
        lastUiClockTickRef.current = now;
        setLivePlaybackSec(time);
      }
      if (now - lastHistorySaveAtRef.current < 5000) return;
      lastHistorySaveAtRef.current = now;
      if (currentEpisode) {
        addToHistory({
          slug: movie.slug,
          name: movie.name,
          poster_url: movie.poster_url || '',
          thumb_url: movie.thumb_url || '',
          episode_slug: currentEpisode.slug,
          episode_name: currentEpisode.name,
          server_index: activeServerIndex,
          current_time: time,
          duration: dur,
        });
      }
    },
    [movie, currentEpisode, activeServerIndex, addToHistory, videoDurationSec]
  );

  // Auto-record history on episode load
  useEffect(() => {
    if (currentEpisode && movie) {
      addToHistory({
        slug: movie.slug,
        name: movie.name,
        poster_url: movie.poster_url || '',
        thumb_url: movie.thumb_url || '',
        episode_slug: currentEpisode.slug,
        episode_name: currentEpisode.name,
        server_index: activeServerIndex,
        current_time: initialTime || 0,
        duration: 0,
      });
    }
  }, [movie.slug, currentEpisode?.slug, activeServerIndex]);

  return (
    <div
      className="netflix-watch-page"
      style={{
        background: '#0a0a0f',
        minHeight: '100vh',
        color: '#fff',
        paddingTop: '68px',
        paddingBottom: '80px',
      }}
    >
      <div
        style={{
          maxWidth: theaterMode ? '100%' : '1360px',
          margin: '0 auto',
          padding: theaterMode ? '0' : '0 24px',
          transition: 'max-width 0.3s ease, padding 0.3s ease',
        }}
      >
        {/* Top Breadcrumb & Back button */}
        {!theaterMode && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '12px 0 16px',
              fontSize: '0.88rem',
              color: 'var(--t2, #a3a3a3)',
            }}
          >
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined' && window.history.length > 1) {
                  router.back();
                } else {
                  router.push('/');
                }
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                color: '#e5e5e5',
                fontWeight: 600,
                background: 'none',
                border: 'none',
                padding: 0,
                cursor: 'pointer',
                fontSize: 'inherit',
                transition: 'color 0.2s',
              }}
            >
              <i className="fas fa-arrow-left"></i>
              <span>Quay lại · {movie.name}</span>
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {(() => {
                const liveSourceIds = sources
                  .filter((s) => s.status === 'ok' && s.episodes.length > 0)
                  .map((s) => s.id);
                const mergedIds = Array.from(
                  new Set<SourceType>([
                    activeSource,
                    ...liveSourceIds,
                    ...((movie.sources || []) as SourceType[]),
                  ])
                );
                const sourceNames = mergedIds
                  .map((id) => SOURCES[id]?.name || id)
                  .slice(0, 4)
                  .join(' · ');
                const extraCount = mergedIds.length > 4 ? ` +${mergedIds.length - 4}` : '';
                return (
                  <span
                    title={`Nguồn khả dụng: ${mergedIds.map((id) => SOURCES[id]?.name || id).join(', ')}`}
                    style={{
                      background: mergedIds.length >= 2 ? 'rgba(16,185,129,0.16)' : 'rgba(255,255,255,0.08)',
                      color: mergedIds.length >= 2 ? '#6ee7b7' : '#d4d4d8',
                      border: mergedIds.length >= 2 ? '1px solid rgba(16,185,129,0.35)' : '1px solid rgba(255,255,255,0.14)',
                      padding: '3px 10px',
                      borderRadius: '20px',
                      fontSize: '0.74rem',
                      fontWeight: 700,
                    }}
                  >
                    <i className="fas fa-server" style={{ marginRight: 5 }}></i>
                    {sourceNames}
                    {extraCount}
                  </span>
                );
              })()}
              <span
                style={{
                  background: 'rgba(229,9,20,0.15)',
                  color: 'var(--red, #e50914)',
                  border: '1px solid rgba(229,9,20,0.3)',
                  padding: '3px 10px',
                  borderRadius: '20px',
                  fontSize: '0.75rem',
                  fontWeight: 700,
                }}
              >
                <i className="fas fa-signal" style={{ marginRight: 5 }}></i>
                {SOURCES[activeSource].name} • {currentServer?.server_name || 'Server 1'}
              </span>
            </div>
          </div>
        )}

        {/* Netflix Cinema Video Player Box */}
        <div
          style={{
            position: 'relative',
            width: '100%',
            aspectRatio: '16/9',
            background: '#000',
            borderRadius: theaterMode ? '0' : '12px',
            overflow: 'hidden',
            boxShadow: '0 25px 60px rgba(0,0,0,0.9)',
            border: theaterMode ? 'none' : '1px solid rgba(255,255,255,0.08)',
          }}
        >
          {currentSourceState.status === 'loading' ? (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '24px',
                textAlign: 'center',
                background: 'radial-gradient(circle at center, #141422 0%, #050507 100%)',
              }}
            >
              <i
                className="fas fa-circle-notch fa-spin"
                style={{ color: '#e50914', fontSize: '2.4rem', marginBottom: '16px' }}
              ></i>
              <h3 style={{ fontSize: '1.1rem', fontWeight: 800, color: '#fff', marginBottom: '6px' }}>
                {`Đang tải nguồn ${SOURCES[activeSource].name}...`}
              </h3>
              <p style={{ fontSize: '0.86rem', color: 'var(--t2, #a3a3a3)', maxWidth: '440px' }}>
                Đang tìm luồng phát phù hợp cho bộ phim này.
              </p>
            </div>
          ) : resolvingEpisode ||
            fiml4kBridgeResolving ||
            (isLazyPhimHd && !resolveError) ||
            (isFiml4kClientBridge && !m3u8Url && !resolveError) ? (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '24px',
                textAlign: 'center',
                background: 'radial-gradient(circle at center, #141422 0%, #050507 100%)',
              }}
            >
              <i
                className="fas fa-circle-notch fa-spin"
                style={{ color: '#e50914', fontSize: '2.2rem', marginBottom: '14px' }}
              ></i>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 800, color: '#fff', marginBottom: '6px' }}>
                {isFiml4kClientBridge
                  ? `Đang kết nối luồng Film4K (${currentEpisode?.name || 'Full'})...`
                  : `Đang tải luồng PhimHD (${currentEpisode?.name || 'Tập phim'})...`}
              </h3>
            </div>
          ) : resolveError ? (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '24px',
                textAlign: 'center',
                background: 'radial-gradient(circle at center, #1a1215 0%, #050507 100%)',
              }}
            >
              <i
                className="fas fa-triangle-exclamation"
                style={{ color: '#fbbf24', fontSize: '2.3rem', marginBottom: '12px' }}
              ></i>
              <h3 style={{ fontSize: '1.1rem', fontWeight: 800, color: '#fff', marginBottom: '8px' }}>
                {resolveError}
              </h3>
              <button
                type="button"
                onClick={() => {
                  const available = sources.find((s) => s.id !== 'phimhd' && s.episodes.length > 0);
                  if (available) handleSourceSelect(available.id);
                }}
                style={{
                  background: '#e50914',
                  color: '#fff',
                  border: 'none',
                  padding: '10px 20px',
                  borderRadius: '8px',
                  fontWeight: 700,
                  fontSize: '0.88rem',
                  cursor: 'pointer',
                  marginTop: '10px',
                }}
              >
                Chuyển sang nguồn khả dụng
              </button>
            </div>
          ) : (sourceUnavailable || sourceError) ? (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '24px',
                textAlign: 'center',
                background: 'radial-gradient(circle at center, #1a1215 0%, #050507 100%)',
              }}
            >
              <i
                className="fas fa-triangle-exclamation"
                style={{ color: '#fbbf24', fontSize: '2.5rem', marginBottom: '14px' }}
              ></i>
              <h3 style={{ fontSize: '1.15rem', fontWeight: 800, color: '#fff', marginBottom: '8px' }}>
                Nguồn {SOURCES[activeSource].name} không có phim này
              </h3>
              <p style={{ fontSize: '0.88rem', color: 'var(--t2, #a3a3a3)', maxWidth: '420px', marginBottom: '18px' }}>
                Vui lòng chọn một nguồn khả dụng bên dưới hoặc bấm quay lại nguồn đang phát.
              </p>
              <button
                type="button"
                onClick={() => {
                  const available = sources.find((s) => s.episodes.length > 0);
                  if (available) handleSourceSelect(available.id);
                }}
                style={{
                  background: '#e50914',
                  color: '#fff',
                  border: 'none',
                  padding: '10px 20px',
                  borderRadius: '8px',
                  fontWeight: 700,
                  fontSize: '0.88rem',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <i className="fas fa-arrow-rotate-left"></i>
                Quay lại nguồn khả dụng
              </button>
            </div>
          ) : (
            <VideoPlayer
              key={`${activeSource}-${activeServerIndex}-${selectedEpSlug}-${effectivePlayerEngine}-${m3u8Url ? 'ready' : 'wait'}`}
              m3u8Url={m3u8Url}
              embedUrl={embedUrl}
              engine={effectivePlayerEngine}
              preferDirectHls={effectivePlayerEngine !== 'embed'}
              movieTitle={movie.name}
              episodeName={currentEpisode?.name || 'Tập 01'}
              posterUrl={getImageUrl(movie.thumb_url || movie.poster_url || '')}
              initialTime={initialTime}
              subtitleCues={activeViSubTrack?.cues || []}
              secondarySubtitleCues={activeEnSubTrack?.cues || []}
              subtitleOffset={epSync.viOffset}
              secondarySubtitleOffset={epSync.enOffset}
              subtitleFpsRatio={epSync.fpsRatio}
              showSubtitles={showSubtitles}
              captionSettings={captionSettings}
              onCaptionSettingsChange={handleCaptionSettingsChange}
              aiDubEnabled={aiDubEnabled}
              aiDubAudioUrl={aiDubTrack?.available ? aiDubTrack.audioUrl : ''}
              aiDubDelay={(aiDubTrack?.delay || 0) + epSync.viOffset}
              aiDubAdOffset={aiDubTrack?.adOffset || 0}
              aiDubAdStart={aiDubTrack?.adStart || 0}
              aiDubStudioVoice={aiDubTrack?.voice || ''}
              aiDubVoiceURI={selectedVoiceURI}
              aiDubRate={aiDubRate}
              aiDubDuckVolume={aiDubDuckVolume}
              stripHlsAds={stripHlsAds}
              manualAdIntervals={manualAdIntervals}
              isManualAdActive={manualAdStartedAt !== null}
              hasHlsSourceAlternative={Boolean(hlsAlternativeSource)}
              hlsAlternativeSourceName={hlsAlternativeSource?.name || ''}
              onAdFilterReport={setAdFilterReport}
              onRequestToggleManualAd={handleToggleManualAd}
              onActiveCueChange={setActiveCuePreview}
              onTimeUpdate={handleTimeUpdate}
              onNextEpisode={hasNextEpisode ? handleNextEpisode : undefined}
              onRequestEngineChange={handleSelectEngine}
              onResolvedEngineChange={setResolvedAutoEngine}
              onRequestSwitchSource={handleAutoSwitchWorkingSource}
              onHlsFatalError={() => {
                if (rawM3u8Url.startsWith('/api/fiml4k/hls?') && !isFiml4kClientBridge) {
                  setForcedFiml4kBridgeUrl(rawM3u8Url);
                }
              }}
            />
          )}
        </div>

        {/* Player Quick Controls & Multi-Player Engine Bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
            padding: '14px 8px',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            fontSize: '0.85rem',
          }}
        >
          {/* Left Actions */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setAutoNext(!autoNext)}
              style={{
                background: 'none',
                border: 'none',
                color: autoNext ? '#fff' : 'var(--t3, #6d6d6d)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                cursor: 'pointer',
                fontWeight: 600,
                fontSize: '0.82rem',
              }}
            >
              <i className="fas fa-forward-step" style={{ color: autoNext ? '#46d369' : 'inherit' }}></i>
              <span>Tự chuyển tập:</span>
              <span
                style={{
                  background: autoNext ? '#46d369' : '#333',
                  color: autoNext ? '#000' : '#888',
                  padding: '1px 6px',
                  borderRadius: '4px',
                  fontWeight: 800,
                  fontSize: '0.7rem',
                }}
              >
                {autoNext ? 'BẬT' : 'TẮT'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setTheaterMode(!theaterMode)}
              style={{
                background: 'none',
                border: 'none',
                color: theaterMode ? 'var(--red, #e50914)' : 'var(--t2, #a3a3a3)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                cursor: 'pointer',
                fontWeight: 600,
                fontSize: '0.82rem',
              }}
            >
              <i className="fas fa-tv"></i>
              <span>Rạp phim: {theaterMode ? 'BẬT' : 'TẮT'}</span>
            </button>

            {/* Multi-Player Engine Switcher */}
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                background: 'rgba(255,255,255,0.04)',
                border: '1px solid rgba(255,255,255,0.1)',
                borderRadius: '8px',
                padding: '3px',
                flexWrap: 'wrap',
              }}
              title="Chọn trình phát phù hợp với từng nguồn phim"
            >
              <span
                style={{
                  fontSize: '0.72rem',
                  color: '#9ca3af',
                  fontWeight: 700,
                  padding: '0 6px',
                }}
              >
                Trình phát:
              </span>
              {PLAYER_ENGINES.map((eng) => {
                const isActive = effectivePlayerEngine === eng.id;
                const isDisabled =
                  eng.id !== 'auto' &&
                  ((eng.id === 'embed' && !embedUrl) || (eng.id !== 'embed' && !m3u8Url));
                const buttonLabel =
                  eng.id === 'auto' && isActive
                    ? `Auto · ${RESOLVED_ENGINE_SHORT[resolvedAutoEngine]}`
                    : eng.label;
                return (
                  <button
                    key={eng.id}
                    type="button"
                    disabled={isDisabled}
                    title={isDisabled ? 'Nguồn hiện tại không hỗ trợ trình phát này' : eng.desc}
                    onClick={() => handleSelectEngine(eng.id)}
                    style={{
                      background: isActive
                        ? eng.id === 'auto'
                          ? 'linear-gradient(135deg, #10b981 0%, #059669 100%)'
                          : '#e50914'
                        : 'transparent',
                      border: 'none',
                      color: isDisabled ? '#52525b' : isActive ? '#fff' : '#d4d4d8',
                      padding: '4px 9px',
                      borderRadius: '5px',
                      cursor: isDisabled ? 'not-allowed' : 'pointer',
                      fontWeight: 700,
                      fontSize: '0.74rem',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      transition: 'background 0.15s, color 0.15s',
                    }}
                  >
                    <i className={`fas ${eng.icon}`} style={{ fontSize: '0.68rem' }}></i>
                    <span>{buttonLabel}</span>
                  </button>
                );
              })}
            </div>

            {/* Thuyết minh AI Button (inside selected div:nth-of-type(3)) */}
            <button
              type="button"
              onClick={handleToggleAiDub}
              style={{
                background: aiDubEnabled
                  ? 'linear-gradient(135deg, #7c3aed 0%, #5b21b6 100%)'
                  : 'rgba(124, 58, 237, 0.16)',
                border: '1px solid ' + (aiDubEnabled ? '#a78bfa' : 'rgba(167, 139, 250, 0.4)'),
                color: '#fff',
                padding: '5px 13px',
                borderRadius: '6px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.79rem',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '7px',
                boxShadow: aiDubEnabled ? '0 0 16px rgba(124, 58, 237, 0.5)' : 'none',
                transition: 'all 0.2s ease',
              }}
            >
              <i
                className={`fas ${
                  aiDubLookupStatus === 'loading' || subStatus === 'loading'
                    ? 'fa-spinner fa-spin'
                    : 'fa-microphone-lines'
                }`}
              ></i>
              <span>{aiDubTrack?.available ? 'Thuyết minh AI Studio' : 'Thuyết minh AI'}</span>
              <span
                style={{
                  background: aiDubEnabled ? '#4ade80' : 'rgba(255,255,255,0.14)',
                  color: aiDubEnabled ? '#052e16' : '#ddd',
                  padding: '1px 6px',
                  borderRadius: '4px',
                  fontSize: '0.68rem',
                  fontWeight: 800,
                }}
              >
                {aiDubEnabled ? 'BẬT' : 'TẮT'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleToggleSubtitlesPanel}
              style={{
                background: showSubtitles ? 'rgba(14, 165, 233, 0.22)' : 'rgba(255,255,255,0.06)',
                border: '1px solid ' + (showSubtitles ? '#38bdf8' : 'rgba(255,255,255,0.12)'),
                color: showSubtitles ? '#38bdf8' : '#d4d4d8',
                padding: '5px 11px',
                borderRadius: '6px',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '0.78rem',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <i className={`fas ${subStatus === 'loading' ? 'fa-spinner fa-spin' : 'fa-closed-captioning'}`}></i>
              <span>
                {captionSettings.mode === 'bilingual'
                  ? 'CC Song ngữ (VI+EN)'
                  : captionSettings.mode === 'vi'
                  ? 'CC Tiếng Việt'
                  : captionSettings.mode === 'en'
                  ? 'CC Tiếng Anh'
                  : 'Phụ đề rời'}
                {subTracks.length > 0 ? ` · ${viSubTracks.length}VI/${enSubTracks.length}EN` : ''}
              </span>
            </button>
          </div>

          {/* Right Actions */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <button
              type="button"
              onClick={() =>
                toggleMyList({
                  slug: movie.slug,
                  name: movie.name,
                  origin_name: movie.origin_name || '',
                  poster_url: movie.poster_url || '',
                  thumb_url: movie.thumb_url || '',
                  quality: movie.quality || '',
                  lang: movie.lang || '',
                  episode_current: movie.episode_current || '',
                  year: movie.year || 0,
                })
              }
              style={{
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.12)',
                color: isSaved ? '#46d369' : '#fff',
                padding: '6px 14px',
                borderRadius: '6px',
                cursor: 'pointer',
                fontWeight: 600,
                fontSize: '0.8rem',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <i className={`fas ${isSaved ? 'fa-check' : 'fa-plus'}`}></i>
              <span>{isSaved ? 'Đã lưu' : 'Lưu phim'}</span>
            </button>

            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('open-feedback'))}
              style={{
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid rgba(255,255,255,0.12)',
                color: 'var(--t2, #a3a3a3)',
                padding: '6px 14px',
                borderRadius: '6px',
                cursor: 'pointer',
                fontWeight: 600,
                fontSize: '0.8rem',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <i className="fas fa-flag"></i> Báo lỗi
            </button>
          </div>
        </div>

        {/* ==================== AI DUBBING & SUBTITLE HARVESTER PANEL ==================== */}
        {showAiDubPanel && (
          <div
            style={{
              background: 'linear-gradient(135deg, rgba(30, 20, 48, 0.92) 0%, rgba(18, 18, 26, 0.96) 100%)',
              border: '1px solid rgba(167, 139, 250, 0.3)',
              borderRadius: '12px',
              padding: '16px 20px',
              marginTop: '14px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <i className="fas fa-wand-magic-sparkles" style={{ color: '#a78bfa' }}></i>
                <strong style={{ fontSize: '0.92rem', color: '#fff' }}>
                  Phụ đề Song ngữ YouTube Caption &amp; Thuyết minh AI
                </strong>
                {inferredMediaType === 'series' && (
                  <span
                    style={{
                      background: 'rgba(14, 165, 233, 0.2)',
                      border: '1px solid rgba(56, 189, 248, 0.4)',
                      color: '#7dd3fc',
                      padding: '2px 8px',
                      borderRadius: '5px',
                      fontSize: '0.7rem',
                      fontWeight: 800,
                    }}
                  >
                    Phần {detectedSeasonEp.season} · Tập {detectedSeasonEp.episode}
                  </span>
                )}
                <span style={{ fontSize: '0.75rem', color: '#c4b5fd' }}>
                  {subStatus === 'loading'
                    ? 'Đang cào song ngữ Việt + Anh từ HieuGaPhim, Film4K, Subf2m, YIFY, SubtitleCat, OpenSubtitles v3...'
                    : subStatus === 'ok'
                    ? `Đã cào ${viSubTracks.length} bản Việt & ${enSubTracks.length} bản Anh${activeViSubTrack ? ` (${activeViSubTrack.source} • ${activeViSubTrack.cueCount} dòng)` : ''}`
                    : subStatus === 'empty'
                    ? 'Chưa tìm thấy phụ đề rời chuẩn cho tập này'
                    : 'Đang chuẩn bị kho phụ đề song ngữ...'}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => {
                    void fetchHieuGaAiDubbing();
                    void harvestSubtitles();
                  }}
                  disabled={subStatus === 'loading' || aiDubLookupStatus === 'loading'}
                  style={{
                    background: 'rgba(167, 139, 250, 0.18)',
                    border: '1px solid rgba(167, 139, 250, 0.4)',
                    color: '#e9d5ff',
                    padding: '5px 11px',
                    borderRadius: '6px',
                    fontSize: '0.76rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  <i
                    className={`fas ${
                      subStatus === 'loading' || aiDubLookupStatus === 'loading'
                        ? 'fa-spinner fa-spin'
                        : 'fa-rotate'
                    }`}
                    style={{ marginRight: 5 }}
                  ></i>
                  Cào lại AI Studio &amp; Phụ đề
                </button>
                <button
                  type="button"
                  onClick={() => setShowAiDubPanel(false)}
                  style={{
                    background: 'rgba(255,255,255,0.06)',
                    border: '1px solid rgba(255,255,255,0.12)',
                    color: '#a1a1aa',
                    padding: '5px 9px',
                    borderRadius: '6px',
                    fontSize: '0.76rem',
                    cursor: 'pointer',
                  }}
                >
                  <i className="fas fa-chevron-up"></i>
                </button>
              </div>
            </div>

            {/* HieuGaPhim AI Studio 48kHz Status Banner */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
                padding: '9px 13px',
                borderRadius: '8px',
                background: aiDubTrack?.available
                  ? 'rgba(16, 185, 129, 0.14)'
                  : 'rgba(124, 58, 237, 0.12)',
                border: aiDubTrack?.available
                  ? '1px solid rgba(16, 185, 129, 0.35)'
                  : '1px solid rgba(167, 139, 250, 0.25)',
                fontSize: '0.78rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <i
                  className={`fas ${
                    aiDubLookupStatus === 'loading'
                      ? 'fa-spinner fa-spin'
                      : aiDubTrack?.available
                      ? 'fa-circle-check'
                      : 'fa-waveform-lines'
                  }`}
                  style={{ color: aiDubTrack?.available ? '#34d399' : '#c4b5fd' }}
                ></i>
                {aiDubLookupStatus === 'loading' ? (
                  <span style={{ color: '#e9d5ff' }}>
                    Đang tìm bản thu Thuyết minh AI Studio 48kHz trên HieuGaPhim...
                  </span>
                ) : aiDubTrack?.available ? (
                  <span style={{ color: '#d1fae5' }}>
                    <strong style={{ color: '#34d399' }}>HieuGaPhim AI Studio 48kHz:</strong>{' '}
                    {aiDubTrack.voice}
                    {aiDubTrack.delay !== 0 ? ` • Đồng bộ gốc ${aiDubTrack.delay > 0 ? '+' : ''}${aiDubTrack.delay}s` : ''}
                    {aiDubTrack.availableEpisodes.length > 0
                      ? ` • Hỗ trợ ${aiDubTrack.availableEpisodes.length} tập`
                      : ''}
                  </span>
                ) : (
                  <span style={{ color: '#ddd6fe' }}>
                    <strong>Chế độ dự phòng AI TTS:</strong> Tập này chưa có bản thu AI Studio trên HieuGaPhim — hệ thống tự động đọc phụ đề Tiếng Việt từ HieuGaPhim / Bộ cào tự động.
                  </span>
                )}
              </div>
              {aiDubTrack?.available && !aiDubEnabled && (
                <button
                  type="button"
                  onClick={handleToggleAiDub}
                  style={{
                    background: '#10b981',
                    color: '#052e16',
                    border: 'none',
                    padding: '4px 10px',
                    borderRadius: '5px',
                    fontSize: '0.74rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  Bật giọng AI Studio
                </button>
              )}
            </div>

            {/* 2026 HLS Ad-Guard & Anti-Drift Control Row */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
                padding: '9px 13px',
                borderRadius: '8px',
                background:
                  manualAdStartedAt !== null || adFilterReport.inAdNow
                    ? 'rgba(217, 119, 6, 0.16)'
                    : 'rgba(15, 23, 42, 0.65)',
                border:
                  manualAdStartedAt !== null || adFilterReport.inAdNow
                    ? '1px solid rgba(251, 191, 36, 0.45)'
                    : '1px solid rgba(52, 211, 153, 0.25)',
                fontSize: '0.76rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setStripHlsAds((v) => !v)}
                  style={{
                    background: stripHlsAds ? 'rgba(16, 185, 129, 0.2)' : 'rgba(255,255,255,0.08)',
                    border: '1px solid ' + (stripHlsAds ? 'rgba(52, 211, 153, 0.5)' : 'rgba(255,255,255,0.18)'),
                    color: stripHlsAds ? '#6ee7b7' : '#d4d4d8',
                    padding: '4px 10px',
                    borderRadius: '6px',
                    fontWeight: 700,
                    fontSize: '0.74rem',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <i className="fas fa-shield-halved"></i>
                  <span>Chặn QC HLS tự động: {stripHlsAds ? 'BẬT' : 'TẮT'}</span>
                </button>

                {adFilterReport.strippedAdCount > 0 ? (
                  <span style={{ color: '#6ee7b7', fontWeight: 600 }}>
                    Đã lọc {adFilterReport.strippedAdCount} đoạn QC (-{adFilterReport.strippedSeconds}s) • Đồng bộ 0.0s
                  </span>
                ) : adFilterReport.totalPastAdSec > 0 ? (
                  <span style={{ color: '#93c5fd', fontWeight: 600 }}>
                    Đã tự bù lệch -{adFilterReport.totalPastAdSec}s quảng cáo
                  </span>
                ) : (
                  <span style={{ color: '#a1a1aa' }}>
                    Tự lọc chèn quảng cáo HLS &amp; khóa đồng bộ chống lệch thời gian
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => handleToggleManualAd()}
                  style={{
                    background:
                      manualAdStartedAt !== null
                        ? 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)'
                        : 'rgba(245, 158, 11, 0.16)',
                    border: '1px solid rgba(251, 191, 36, 0.5)',
                    color: manualAdStartedAt !== null ? '#1c1917' : '#fde68a',
                    padding: '4px 11px',
                    borderRadius: '6px',
                    fontWeight: 800,
                    fontSize: '0.74rem',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <i className={`fas ${manualAdStartedAt !== null ? 'fa-play' : 'fa-pause'}`}></i>
                  <span>{manualAdStartedAt !== null ? 'Hết QC • Tự khớp lại' : 'Đang có QC (Tạm dừng AI/Sub)'}</span>
                </button>

                {manualAdIntervals.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setManualAdIntervals([]);
                      setManualAdStartedAt(null);
                    }}
                    style={{
                      background: 'rgba(255,255,255,0.08)',
                      border: '1px solid rgba(255,255,255,0.16)',
                      color: '#d4d4d8',
                      padding: '4px 8px',
                      borderRadius: '6px',
                      fontSize: '0.72rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Xóa mốc QC ({manualAdIntervals.length})
                  </button>
                )}
              </div>
            </div>

            {!m3u8Url && (
              <div
                style={{
                  padding: '10px 13px',
                  borderRadius: '8px',
                  background: 'rgba(14, 165, 233, 0.12)',
                  border: '1px solid rgba(56, 189, 248, 0.35)',
                  color: '#e0f2fe',
                  fontSize: '0.78rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '10px',
                }}
              >
                <div>
                  <i className="fas fa-clock" style={{ marginRight: 6, color: '#38bdf8' }}></i>
                  <strong>Đồng bộ Embed đã bật:</strong> Khung phát đang chạy chế độ <strong>Auto Sync + Đồng hồ đồng bộ trực tiếp</strong> cho Phụ đề &amp; Thuyết minh AI. Nhập phút:giây (VD: <code>05:20</code>) ngay góc trái khung phim để khớp tức thì.
                </div>
                {hlsAlternativeSource && (
                  <button
                    type="button"
                    onClick={() => void handleSourceSelect(hlsAlternativeSource.id)}
                    style={{
                      background: '#10b981',
                      color: '#052e16',
                      border: 'none',
                      padding: '5px 11px',
                      borderRadius: '6px',
                      fontWeight: 800,
                      fontSize: '0.74rem',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    Đổi sang {hlsAlternativeSource.name} (Đồng bộ tự động 100%)
                  </button>
                )}
              </div>
            )}

            {/* Bilingual YouTube Caption Mode & Quick Style Strip */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                padding: '10px 13px',
                borderRadius: '8px',
                background: 'rgba(14, 165, 233, 0.08)',
                border: '1px solid rgba(56, 189, 248, 0.25)',
                fontSize: '0.76rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span style={{ color: '#7dd3fc', fontWeight: 800, marginRight: 2 }}>
                  <i className="fas fa-closed-captioning" style={{ marginRight: 5 }}></i>
                  Hiển thị:
                </span>
                {(
                  [
                    { id: 'bilingual', label: 'Song ngữ VI + EN' },
                    { id: 'vi', label: 'Chỉ Tiếng Việt' },
                    { id: 'en', label: 'Chỉ Tiếng Anh' },
                    { id: 'off', label: 'Tắt phụ đề rời' },
                  ] as { id: CaptionMode; label: string }[]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleCaptionSettingsChange({ ...captionSettings, mode: m.id })}
                    style={{
                      padding: '4px 9px',
                      borderRadius: '5px',
                      fontSize: '0.73rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: '1px solid ' + (captionSettings.mode === m.id ? '#38bdf8' : 'rgba(255,255,255,0.14)'),
                      background: captionSettings.mode === m.id ? 'rgba(14, 165, 233, 0.35)' : 'rgba(255,255,255,0.05)',
                      color: captionSettings.mode === m.id ? '#f0f9ff' : '#cbd5e1',
                    }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {/* YouTube Caption Appearance Quick Controls */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <span style={{ color: '#94a3b8', fontWeight: 600 }}>Cỡ chữ:</span>
                  {[75, 100, 125, 150, 180].map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => handleCaptionSettingsChange({ ...captionSettings, fontSize: sz })}
                      style={{
                        padding: '2px 6px',
                        borderRadius: '4px',
                        fontSize: '0.7rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: '1px solid ' + (captionSettings.fontSize === sz ? '#38bdf8' : 'rgba(255,255,255,0.12)'),
                        background: captionSettings.fontSize === sz ? 'rgba(14, 165, 233, 0.32)' : 'rgba(255,255,255,0.05)',
                        color: '#fff',
                      }}
                    >
                      {sz}%
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Kiểu viền phụ đề"
                  value={captionSettings.edgeStyle}
                  onChange={(e) =>
                    handleCaptionSettingsChange({ ...captionSettings, edgeStyle: e.target.value as CaptionEdgeStyle })
                  }
                  style={{
                    background: 'rgba(10,10,16,0.9)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    color: '#fff',
                    padding: '3px 7px',
                    borderRadius: '5px',
                    fontSize: '0.72rem',
                  }}
                >
                  <option value="drop-shadow">Viền: Bóng đổ</option>
                  <option value="outline">Viền: Nét đen</option>
                  <option value="raised">Viền: Nổi 3D</option>
                  <option value="none">Không viền</option>
                </select>

                <select
                  aria-label="Vị trí phụ đề"
                  value={captionSettings.position}
                  onChange={(e) =>
                    handleCaptionSettingsChange({ ...captionSettings, position: e.target.value as CaptionPosition })
                  }
                  style={{
                    background: 'rgba(10,10,16,0.9)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    color: '#fff',
                    padding: '3px 7px',
                    borderRadius: '5px',
                    fontSize: '0.72rem',
                  }}
                >
                  <option value="low">Vị trí: Dưới thấp</option>
                  <option value="mid">Vị trí: Nâng nhẹ</option>
                  <option value="high">Vị trí: Cao</option>
                </select>

                <select
                  aria-label="Độ mờ nền phụ đề"
                  value={captionSettings.bgOpacity}
                  onChange={(e) =>
                    handleCaptionSettingsChange({ ...captionSettings, bgOpacity: Number(e.target.value) })
                  }
                  style={{
                    background: 'rgba(10,10,16,0.9)',
                    border: '1px solid rgba(255,255,255,0.16)',
                    color: '#fff',
                    padding: '3px 7px',
                    borderRadius: '5px',
                    fontSize: '0.72rem',
                  }}
                >
                  <option value={0}>Nền: Trong suốt 0%</option>
                  <option value={0.45}>Nền: Mờ 45%</option>
                  <option value={0.78}>Nền: Chuẩn YT 78%</option>
                  <option value={0.95}>Nền: Đậm 95%</option>
                </select>
              </div>
            </div>

            {/* Dual Track Pickers: Vietnamese + English */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '0.76rem', color: '#e4e4e7', whiteSpace: 'nowrap', fontWeight: 700 }}>
                  🇻🇳 Phụ đề Việt:
                </span>
                <select
                  value={activeViSubTrack?.id || ''}
                  onChange={(e) => setSelectedViSubId(e.target.value)}
                  disabled={viSubTracks.length === 0}
                  style={{
                    flex: 1,
                    background: 'rgba(10, 10, 16, 0.9)',
                    border: '1px solid rgba(255,255,255,0.15)',
                    color: '#fff',
                    padding: '6px 10px',
                    borderRadius: '6px',
                    fontSize: '0.76rem',
                    minWidth: '160px',
                  }}
                >
                  {viSubTracks.length === 0 ? (
                    <option value="">Chưa có phụ đề Việt cho tập này</option>
                  ) : (
                    viSubTracks.map((tr) => (
                      <option key={tr.id} value={tr.id}>
                        {tr.episodeVerified ? '✓ ' : ''}
                        {tr.source} • {tr.matchScore}% ({tr.cueCount} dòng
                        {tr.lastCueSec ? ` · ${Math.round(tr.lastCueSec / 60)}p` : ''})
                        {tr.releaseName ? ` - ${tr.releaseName.slice(0, 26)}` : ''}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '0.76rem', color: '#fde68a', whiteSpace: 'nowrap', fontWeight: 700 }}>
                  🇬🇧 Phụ đề Anh:
                </span>
                <select
                  value={activeEnSubTrack?.id || ''}
                  onChange={(e) => setSelectedEnSubId(e.target.value)}
                  disabled={enSubTracks.length === 0}
                  style={{
                    flex: 1,
                    background: 'rgba(10, 10, 16, 0.9)',
                    border: '1px solid rgba(253, 230, 138, 0.25)',
                    color: '#fff',
                    padding: '6px 10px',
                    borderRadius: '6px',
                    fontSize: '0.76rem',
                    minWidth: '160px',
                  }}
                >
                  {enSubTracks.length === 0 ? (
                    <option value="">Chưa có phụ đề Anh rời cho tập này</option>
                  ) : (
                    enSubTracks.map((tr) => (
                      <option key={tr.id} value={tr.id}>
                        {tr.episodeVerified ? '✓ ' : ''}
                        {tr.source} • {tr.matchScore}% ({tr.cueCount} dòng
                        {tr.lastCueSec ? ` · ${Math.round(tr.lastCueSec / 60)}p` : ''})
                        {tr.releaseName ? ` - ${tr.releaseName.slice(0, 26)}` : ''}
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            {/* Smart Per-Episode Timeline Alignment Engine (Duration/FPS Check + Independent VI/EN Offset + 1-Click Dialogue Anchor Snap) */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '9px',
                padding: '10px 13px',
                borderRadius: '8px',
                background: 'rgba(15, 23, 42, 0.6)',
                border: '1px solid rgba(148, 163, 184, 0.2)',
                fontSize: '0.75rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span style={{ color: '#e2e8f0', fontWeight: 800 }}>
                    <i className="fas fa-crosshairs" style={{ color: '#38bdf8', marginRight: 5 }}></i>
                    Khớp timeline riêng cho {currentEpisode?.name || `Tập ${detectedSeasonEp.episode}`}:
                  </span>
                  {activeTrackDurationFit.status === 'good' && activeTrackDurationFit.message && (
                    <span
                      style={{
                        background: 'rgba(16, 185, 129, 0.18)',
                        border: '1px solid rgba(52, 211, 153, 0.4)',
                        color: '#6ee7b7',
                        padding: '2px 8px',
                        borderRadius: '5px',
                        fontSize: '0.7rem',
                        fontWeight: 700,
                      }}
                    >
                      ✓ {activeTrackDurationFit.message}
                    </span>
                  )}
                  {activeTrackDurationFit.status === 'fps-23to25' && (
                    <button
                      type="button"
                      onClick={() =>
                        updateEpisodeSync((prev) => ({
                          ...prev,
                          fpsRatio: activeTrackDurationFit.suggestedFpsRatio,
                        }))
                      }
                      style={{
                        background: 'rgba(245, 158, 11, 0.22)',
                        border: '1px solid rgba(251, 191, 36, 0.55)',
                        color: '#fde68a',
                        padding: '2px 9px',
                        borderRadius: '5px',
                        fontSize: '0.7rem',
                        fontWeight: 800,
                        cursor: 'pointer',
                      }}
                    >
                      ⚡ {activeTrackDurationFit.message}
                    </button>
                  )}
                  {activeTrackDurationFit.status === 'mismatch' && (
                    <span
                      style={{
                        background: 'rgba(239, 68, 68, 0.2)',
                        border: '1px solid rgba(248, 113, 113, 0.45)',
                        color: '#fca5a5',
                        padding: '2px 8px',
                        borderRadius: '5px',
                        fontSize: '0.7rem',
                        fontWeight: 700,
                      }}
                    >
                      ⚠ {activeTrackDurationFit.message}
                    </span>
                  )}
                </div>

                {/* FPS Ratio Presets */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                  <span style={{ color: '#94a3b8', fontWeight: 600 }}>Tỉ lệ FPS:</span>
                  {FPS_SYNC_PRESETS.map((preset) => {
                    const isPicked = Math.abs(epSync.fpsRatio - preset.ratio) < 0.002;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        title={preset.desc}
                        onClick={() => updateEpisodeSync((prev) => ({ ...prev, fpsRatio: preset.ratio }))}
                        style={{
                          padding: '3px 7px',
                          borderRadius: '4px',
                          fontSize: '0.7rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: '1px solid ' + (isPicked ? '#38bdf8' : 'rgba(255,255,255,0.12)'),
                          background: isPicked ? 'rgba(14, 165, 233, 0.32)' : 'rgba(255,255,255,0.05)',
                          color: '#fff',
                        }}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Independent Fine Sync Offsets for VI & EN (saved per episode) */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                  <span style={{ color: '#e4e4e7', fontWeight: 700 }}>
                    🇻🇳 Lệch Việt ({epSync.viOffset >= 0 ? `+${epSync.viOffset.toFixed(1)}s` : `${epSync.viOffset.toFixed(1)}s`}):
                  </span>
                  {[-2.5, -0.5, 0, 0.5, 2.5].map((delta) => (
                    <button
                      key={`vi-${delta}`}
                      type="button"
                      onClick={() =>
                        updateEpisodeSync((prev) => ({
                          ...prev,
                          viOffset: delta === 0 ? 0 : +(prev.viOffset + delta).toFixed(1),
                        }))
                      }
                      style={{
                        padding: '3px 7px',
                        borderRadius: '4px',
                        fontSize: '0.71rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        border: '1px solid rgba(255,255,255,0.12)',
                        background: delta === 0 ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.05)',
                        color: '#e4e4e7',
                      }}
                    >
                      {delta === 0 ? '0s' : delta > 0 ? `+${delta}s` : `${delta}s`}
                    </button>
                  ))}
                </div>

                {enSubTracks.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                    <span style={{ color: '#fde68a', fontWeight: 700 }}>
                      🇬🇧 Lệch Anh ({epSync.enOffset >= 0 ? `+${epSync.enOffset.toFixed(1)}s` : `${epSync.enOffset.toFixed(1)}s`}):
                    </span>
                    {[-2.5, -0.5, 0, 0.5, 2.5].map((delta) => (
                      <button
                        key={`en-${delta}`}
                        type="button"
                        onClick={() =>
                          updateEpisodeSync((prev) => ({
                            ...prev,
                            enOffset: delta === 0 ? 0 : +(prev.enOffset + delta).toFixed(1),
                          }))
                        }
                        style={{
                          padding: '3px 7px',
                          borderRadius: '4px',
                          fontSize: '0.71rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: '1px solid rgba(253,230,138,0.2)',
                          background: delta === 0 ? 'rgba(253,230,138,0.16)' : 'rgba(255,255,255,0.05)',
                          color: '#fef3c7',
                        }}
                      >
                        {delta === 0 ? '0s' : delta > 0 ? `+${delta}s` : `${delta}s`}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 1-Click Dialogue Anchor Snap ("Bấm đúng câu nhân vật vừa nói để khớp 100%") */}
              {nearbyAnchorCues.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', paddingTop: '6px', borderTop: '1px solid rgba(255,255,255,0.07)' }}>
                  <span style={{ fontSize: '0.71rem', color: '#94a3b8', fontWeight: 600 }}>
                    <i className="fas fa-bullseye" style={{ color: '#34d399', marginRight: 5 }}></i>
                    Khớp tức thì 1 chạm — bấm vào đúng câu nhân vật vừa nói để khóa timeline tập này:
                  </span>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    {nearbyAnchorCues.map(({ index, cue }) => (
                      <button
                        key={`anchor-${index}`}
                        type="button"
                        onClick={() => {
                          const nowSec = latestRawTimeRef.current;
                          const nextViOffset = +(nowSec * (epSync.fpsRatio || 1) - cue.startSec).toFixed(1);
                          const deltaShift = nextViOffset - epSync.viOffset;
                          updateEpisodeSync((prev) => ({
                            ...prev,
                            viOffset: nextViOffset,
                            enOffset: +(prev.enOffset + deltaShift).toFixed(1),
                          }));
                        }}
                        style={{
                          background: 'rgba(16, 185, 129, 0.12)',
                          border: '1px solid rgba(52, 211, 153, 0.3)',
                          color: '#d1fae5',
                          padding: '4px 9px',
                          borderRadius: '6px',
                          fontSize: '0.72rem',
                          cursor: 'pointer',
                          textAlign: 'left',
                          maxWidth: '320px',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={`Khớp câu "${cue.text}" vào đúng giây hiện tại`}
                      >
                        “{cue.text.replace(/\s+/g, ' ').slice(0, 48)}”
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* AI Dubbing Voice / Speed / Ducking Row */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
              {/* Voice Selector */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 210px' }}>
                <span style={{ fontSize: '0.78rem', color: '#a1a1aa', whiteSpace: 'nowrap', fontWeight: 600 }}>
                  Giọng đọc AI:
                </span>
                <select
                  value={selectedVoiceURI}
                  onChange={(e) => setSelectedVoiceURI(e.target.value)}
                  style={{
                    flex: 1,
                    background: 'rgba(10, 10, 16, 0.9)',
                    border: '1px solid rgba(255,255,255,0.15)',
                    color: '#fff',
                    padding: '6px 10px',
                    borderRadius: '6px',
                    fontSize: '0.78rem',
                    minWidth: '150px',
                  }}
                >
                  {aiVoices.length === 0 ? (
                    <option value="">Mặc định (Tiếng Việt)</option>
                  ) : (
                    aiVoices.slice(0, 20).map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.lang.toLowerCase().startsWith('vi') ? '🇻🇳 ' : ''}
                        {v.name} ({v.lang})
                      </option>
                    ))
                  )}
                </select>
              </div>

              {/* Speed */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '0.78rem', color: '#a1a1aa', fontWeight: 600 }}>Tốc độ AI:</span>
                {[1.0, 1.2, 1.4, 1.6].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setAiDubRate(r)}
                    style={{
                      padding: '4px 8px',
                      borderRadius: '5px',
                      fontSize: '0.74rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: '1px solid ' + (aiDubRate === r ? '#a78bfa' : 'rgba(255,255,255,0.12)'),
                      background: aiDubRate === r ? 'rgba(124, 58, 237, 0.5)' : 'rgba(255,255,255,0.05)',
                      color: '#fff',
                    }}
                  >
                    {r}x
                  </button>
                ))}
              </div>

              {/* Original Audio Ducking */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontSize: '0.78rem', color: '#a1a1aa', fontWeight: 600 }}>Nền phim:</span>
                {[0.12, 0.22, 0.35].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setAiDubDuckVolume(d)}
                    style={{
                      padding: '4px 8px',
                      borderRadius: '5px',
                      fontSize: '0.74rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: '1px solid ' + (aiDubDuckVolume === d ? '#a78bfa' : 'rgba(255,255,255,0.12)'),
                      background: aiDubDuckVolume === d ? 'rgba(124, 58, 237, 0.5)' : 'rgba(255,255,255,0.05)',
                      color: '#fff',
                    }}
                  >
                    {Math.round(d * 100)}%
                  </button>
                ))}
              </div>
            </div>

            {activeCuePreview && (
              <div
                style={{
                  fontSize: '0.8rem',
                  color: '#e9d5ff',
                  background: 'rgba(0,0,0,0.35)',
                  padding: '6px 12px',
                  borderRadius: '6px',
                  borderLeft: '3px solid #a78bfa',
                }}
              >
                <span style={{ opacity: 0.7, marginRight: 6 }}>Đang hiển thị:</span>
                {activeCuePreview}
              </div>
            )}
          </div>
        )}

        {/* ==================== MANUAL SOURCE & SERVER SELECTOR ==================== */}
        <div
          style={{
            background: 'var(--surface, #181818)',
            border: '1px solid var(--border, #333)',
            borderRadius: '12px',
            padding: '16px 20px',
            marginTop: '20px',
            boxShadow: '0 8px 30px rgba(0,0,0,0.5)',
          }}
        >
          {/* Header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', gap: '10px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.92rem', fontWeight: 800, color: '#fff' }}>
              <i className="fas fa-server" style={{ color: 'var(--red, #e50914)' }}></i>
              <span>CHỌN NGUỒN PHÁT (Đổi nguồn khi giật / lag):</span>
            </div>
            <span style={{ fontSize: '0.76rem', color: 'var(--t2, #a3a3a3)' }}>
              Đang phát: <strong style={{ color: '#fff' }}>{SOURCES[activeSource].name}</strong>
              {currentServer?.server_name ? ` · ${currentServer.server_name}` : ''}
            </span>
          </div>

          {/* Compact Single-Row Sources Bar: "Tên nguồn + tốc độ phản hồi (ms)" */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'nowrap',
              alignItems: 'center',
              gap: '7px',
              overflowX: 'auto',
              paddingBottom: '4px',
              marginBottom: '14px',
              scrollbarWidth: 'thin',
            }}
          >
            {sources.map((src) => {
              const isActive = activeSource === src.id;
              const isAvailable = src.status === 'ok';
              const isLoading = src.status === 'loading';
              const pingText = isAvailable
                ? (src.ping || '<50ms').replace(/\s+/g, '')
                : src.status === 'error'
                ? '—'
                : '...';

              return (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => handleSourceSelect(src.id)}
                  disabled={isLoading}
                  title={src.desc}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '6px 11px',
                    borderRadius: '8px',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    cursor: isLoading ? 'wait' : 'pointer',
                    opacity: src.status === 'error' && !isActive ? 0.52 : 1,
                    border: '1px solid ' + (isActive ? 'var(--red, #e50914)' : 'rgba(255,255,255,0.12)'),
                    background: isActive
                      ? 'linear-gradient(135deg, var(--red, #e50914) 0%, #b20710 100%)'
                      : 'rgba(255,255,255,0.05)',
                    color: isActive ? '#fff' : '#d4d4d8',
                    boxShadow: isActive ? '0 3px 12px rgba(229,9,20,0.38)' : 'none',
                    transition: 'all 0.16s ease',
                  }}
                >
                  <span>{src.label}</span>
                  <span
                    style={{
                      fontSize: '0.68rem',
                      fontWeight: 700,
                      fontVariantNumeric: 'tabular-nums',
                      color: isActive
                        ? '#fde047'
                        : isAvailable
                        ? '#4ade80'
                        : src.status === 'error'
                        ? '#71717a'
                        : '#fbbf24',
                    }}
                  >
                    {isLoading ? <i className="fas fa-spinner fa-spin"></i> : pingText}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Dedicated 3-Column Quick-Pick Sections: "Thuyết minh" | "Vietsub" | "Phụ đề" */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
              gap: '10px',
              marginBottom: '14px',
              paddingTop: '12px',
              borderTop: '1px solid rgba(255,255,255,0.07)',
            }}
          >
            {/* Mục 1: Thuyết minh */}
            <div
              style={{
                background: 'rgba(16, 185, 129, 0.06)',
                border: '1px solid rgba(16, 185, 129, 0.22)',
                borderRadius: '9px',
                padding: '10px 12px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '8px',
                  fontSize: '0.78rem',
                  fontWeight: 800,
                  color: '#6ee7b7',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <i className="fas fa-volume-high"></i>
                  <span>Thuyết minh</span>
                </span>
                <span style={{ fontSize: '0.7rem', opacity: 0.85 }}>{dubStreamLinks.length} link</span>
              </div>
              {dubStreamLinks.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {dubStreamLinks.map((item) => {
                    const isPicked = activeSource === item.sourceId && activeServerIndex === item.serverIndex;
                    return (
                      <button
                        key={`dub-${item.sourceId}-${item.serverIndex}`}
                        type="button"
                        onClick={() => void handleSourceSelect(item.sourceId, item.serverIndex)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '5px 10px',
                          borderRadius: '6px',
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: '1px solid ' + (isPicked ? '#34d399' : 'rgba(52, 211, 153, 0.25)'),
                          background: isPicked ? 'rgba(16, 185, 129, 0.28)' : 'rgba(0,0,0,0.28)',
                          color: isPicked ? '#ecfdf5' : '#d1fae5',
                        }}
                      >
                        <span>{item.sourceName}</span>
                        <span style={{ opacity: 0.72, fontWeight: 600 }}>· {item.serverName}</span>
                        {item.ping && (
                          <span style={{ fontSize: '0.66rem', color: '#4ade80', fontVariantNumeric: 'tabular-nums' }}>
                            {item.ping.replace(/\s+/g, '')}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div style={{ fontSize: '0.74rem', color: '#a1a1aa' }}>
                  Chưa có bản Thuyết minh rời từ nguồn — bạn có thể bật <strong>Thuyết minh AI</strong> phía trên.
                </div>
              )}
            </div>

            {/* Mục 2: Vietsub */}
            <div
              style={{
                background: 'rgba(56, 189, 248, 0.06)',
                border: '1px solid rgba(56, 189, 248, 0.22)',
                borderRadius: '9px',
                padding: '10px 12px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '8px',
                  fontSize: '0.78rem',
                  fontWeight: 800,
                  color: '#7dd3fc',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <i className="fas fa-closed-captioning"></i>
                  <span>Vietsub</span>
                </span>
                <span style={{ fontSize: '0.7rem', opacity: 0.85 }}>{subStreamLinks.length} link</span>
              </div>
              {subStreamLinks.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {subStreamLinks.map((item) => {
                    const isPicked = activeSource === item.sourceId && activeServerIndex === item.serverIndex;
                    return (
                      <button
                        key={`sub-${item.sourceId}-${item.serverIndex}`}
                        type="button"
                        onClick={() => void handleSourceSelect(item.sourceId, item.serverIndex)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '5px 10px',
                          borderRadius: '6px',
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: '1px solid ' + (isPicked ? '#38bdf8' : 'rgba(56, 189, 248, 0.25)'),
                          background: isPicked ? 'rgba(14, 165, 233, 0.28)' : 'rgba(0,0,0,0.28)',
                          color: isPicked ? '#f0f9ff' : '#bae6fd',
                        }}
                      >
                        <span>{item.sourceName}</span>
                        <span style={{ opacity: 0.72, fontWeight: 600 }}>· {item.serverName}</span>
                        {item.ping && (
                          <span style={{ fontSize: '0.66rem', color: '#4ade80', fontVariantNumeric: 'tabular-nums' }}>
                            {item.ping.replace(/\s+/g, '')}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div style={{ fontSize: '0.74rem', color: '#a1a1aa' }}>
                  Đang quét các link phát Vietsub khả dụng...
                </div>
              )}
            </div>

            {/* Mục 3: Phụ đề (Toàn bộ các link cào phụ đề rời VI/EN) */}
            <div
              style={{
                background: 'rgba(168, 85, 247, 0.06)',
                border: '1px solid rgba(192, 132, 252, 0.24)',
                borderRadius: '9px',
                padding: '10px 12px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '8px',
                  fontSize: '0.78rem',
                  fontWeight: 800,
                  color: '#d8b4fe',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <i className="fas fa-file-lines"></i>
                  <span>Phụ đề</span>
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '0.7rem', opacity: 0.9 }}>
                  {subTracks.length > 0 && subDeepLoading && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#c4b5fd', fontSize: '0.66rem' }}>
                      <i className="fas fa-spinner fa-spin"></i>
                      <span>Đang quét thêm...</span>
                    </span>
                  )}
                  <span>
                    {subTracks.length} link
                    {subTracks.length > 0
                      ? ` · ${
                          new Set(
                            subTracks.map((t) => String(t.source || '').replace(/\s*#\d+$/, '').trim())
                          ).size
                        } nguồn`
                      : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => void harvestSubtitles()}
                    disabled={subStatus === 'loading' || subDeepLoading}
                    title="Quét lại toàn bộ nguồn phụ đề"
                    style={{
                      background: 'rgba(192, 132, 252, 0.14)',
                      border: '1px solid rgba(192, 132, 252, 0.28)',
                      color: '#e9d5ff',
                      borderRadius: '4px',
                      padding: '1px 6px',
                      fontSize: '0.66rem',
                      fontWeight: 700,
                      cursor: subStatus === 'loading' || subDeepLoading ? 'wait' : 'pointer',
                    }}
                  >
                    <i className={`fas ${subStatus === 'loading' || subDeepLoading ? 'fa-spinner fa-spin' : 'fa-rotate-right'}`}></i>
                  </button>
                </span>
              </div>

              {subTracks.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', maxHeight: '300px', overflowY: 'auto', paddingRight: '2px' }}>
                  {subTracks.map((track) => {
                    const isVi = track.lang === 'vi' || track.verifiedVietnamese;
                    const isPicked =
                      showSubtitles &&
                      ((isVi && activeViSubTrack?.id === track.id) ||
                        (!isVi && activeEnSubTrack?.id === track.id));
                    const shortRelease =
                      track.releaseName && track.releaseName.length > 26
                        ? `${track.releaseName.slice(0, 26)}…`
                        : track.releaseName;

                    return (
                      <button
                        key={`harvest-sub-${track.id}`}
                        type="button"
                        title={`${track.source} • ${track.releaseName} (${track.cueCount} dòng)${track.sampleLine ? `\n“${track.sampleLine}”` : ''}`}
                        onClick={() => {
                          if (isVi) {
                            setSelectedViSubId(track.id);
                            if (captionSettings.mode === 'off' || captionSettings.mode === 'en') {
                              handleCaptionSettingsChange({
                                ...captionSettings,
                                mode: captionSettings.mode === 'en' ? 'bilingual' : 'vi',
                              });
                            }
                          } else {
                            setSelectedEnSubId(track.id);
                            if (captionSettings.mode === 'off') {
                              handleCaptionSettingsChange({ ...captionSettings, mode: 'en' });
                            } else if (captionSettings.mode === 'vi') {
                              handleCaptionSettingsChange({ ...captionSettings, mode: 'bilingual' });
                            }
                          }
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '5px 9px',
                          borderRadius: '6px',
                          fontSize: '0.73rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          maxWidth: '100%',
                          border:
                            '1px solid ' +
                            (isPicked ? '#c084fc' : 'rgba(192, 132, 252, 0.25)'),
                          background: isPicked
                            ? 'rgba(168, 85, 247, 0.3)'
                            : 'rgba(0,0,0,0.28)',
                          color: isPicked ? '#faf5ff' : '#e9d5ff',
                        }}
                      >
                        <span
                          style={{
                            fontSize: '0.62rem',
                            fontWeight: 800,
                            padding: '1px 4px',
                            borderRadius: '3px',
                            background: isVi ? 'rgba(16, 185, 129, 0.24)' : 'rgba(251, 191, 36, 0.22)',
                            color: isVi ? '#6ee7b7' : '#fde68a',
                            flexShrink: 0,
                          }}
                        >
                          {isVi ? 'VI' : 'EN'}
                        </span>
                        <span style={{ flexShrink: 0 }}>{track.source}</span>
                        {shortRelease && (
                          <span
                            style={{
                              opacity: 0.72,
                              fontWeight: 600,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            · {shortRelease}
                          </span>
                        )}
                        <span style={{ fontSize: '0.64rem', color: '#c4b5fd', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                          {track.cueCount} dòng
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : subStatus === 'loading' || subStatus === 'idle' ? (
                <div style={{ fontSize: '0.74rem', color: '#c4b5fd', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <i className="fas fa-spinner fa-spin"></i>
                  <span>Đang cào phụ đề đa luồng (Film4K, HieuGaPhim, VipTorrent, OpenSubtitles, YTS, YIFY, SubtitleCat)...</span>
                </div>
              ) : (
                <div style={{ fontSize: '0.74rem', color: '#a1a1aa' }}>
                  Chưa tìm thấy phụ đề rời cho tập này.
                </div>
              )}
            </div>
          </div>

          {/* Source Unavailable Warning */}
          {(sourceUnavailable || sourceError) && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                padding: '14px 18px',
                borderRadius: '10px',
                background: 'rgba(251, 191, 36, 0.08)',
                border: '1px solid rgba(251, 191, 36, 0.25)',
                marginBottom: '16px',
              }}
            >
              <i
                className="fas fa-triangle-exclamation"
                style={{ color: '#fbbf24', fontSize: '1.1rem', flexShrink: 0 }}
              ></i>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.88rem', color: '#fbbf24', marginBottom: '2px' }}>
                  Nguồn {SOURCES[activeSource].name} không có phim này
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--t2, #a3a3a3)', lineHeight: 1.4 }}>
                  Phim chỉ có trên{' '}
                  {sources
                    .filter((s) => s.status === 'ok' && s.episodes.length > 0)
                    .map((s) => s.label)
                    .join(', ') || 'nguồn ban đầu'}
                  . Hãy chọn nguồn có sẵn để xem tiếp.
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  // Switch back to a source that has episodes
                  const available = sources.find((s) => s.episodes.length > 0);
                  if (available) handleSourceSelect(available.id);
                }}
                style={{
                  background: '#fbbf24',
                  color: '#000',
                  border: 'none',
                  padding: '6px 14px',
                  borderRadius: '6px',
                  fontWeight: 700,
                  fontSize: '0.78rem',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                <i className="fas fa-arrow-rotate-left" style={{ marginRight: 5 }}></i>
                Quay lại
              </button>
            </div>
          )}

          {/* Server / Bản Chiếu Tabs (If multiple servers exist) */}
          {currentSourceEpisodes.length > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '16px', paddingTop: '12px', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--t3, #6d6d6d)', fontWeight: 600, marginRight: '4px' }}>
                Bản chiếu:
              </span>
              {currentSourceEpisodes.map((server, sIdx) => (
                <button
                  key={sIdx}
                  type="button"
                  onClick={() => {
                    setActiveServerIndex(sIdx);
                    const eps = server.server_data || [];
                    if (eps.length > 0) {
                      const matched = eps.find((ep) => ep.slug === selectedEpSlug) || eps[0];
                      setSelectedEpSlug(matched.slug);
                    }
                  }}
                  style={{
                    padding: '5px 12px',
                    borderRadius: '6px',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    background: activeServerIndex === sIdx ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.04)',
                    border: '1px solid ' + (activeServerIndex === sIdx ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.08)'),
                    color: '#fff',
                  }}
                >
                  <i className="fas fa-layer-group" style={{ marginRight: 5, opacity: 0.7 }}></i>
                  {server.server_name}
                </button>
              ))}
            </div>
          )}

          {/* ==================== NETFLIX EPISODE SELECTOR GRID ==================== */}
          <div style={{ paddingTop: '12px', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
              <h3 style={{ fontSize: '0.92rem', fontWeight: 800, color: '#fff', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <i className="fas fa-list" style={{ color: 'var(--red, #e50914)' }}></i>
                <span>Danh Sách Tập ({serverEpisodes.length} tập)</span>
              </h3>
              <span style={{ fontSize: '0.75rem', color: 'var(--t3, #6d6d6d)' }}>
                Bấm vào tập để phát trực tiếp
              </span>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(85px, 1fr))',
                gap: '8px',
                maxHeight: '320px',
                overflowY: 'auto',
                paddingRight: '4px',
              }}
            >
              {serverEpisodes.map((ep, idx) => {
                const isSelected = (currentEpisode?.slug || selectedEpSlug) === ep.slug;
                return (
                  <button
                    key={`${ep.slug || 'ep'}-${idx}`}
                    type="button"
                    onClick={() => setSelectedEpSlug(ep.slug)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      padding: '10px 6px',
                      borderRadius: '8px',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: '1px solid ' + (isSelected ? 'var(--red, #e50914)' : 'rgba(255,255,255,0.08)'),
                      background: isSelected ? 'var(--red, #e50914)' : 'rgba(255,255,255,0.06)',
                      color: '#fff',
                      boxShadow: isSelected ? '0 4px 14px rgba(229,9,20,0.4)' : 'none',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    {isSelected && <i className="fas fa-play" style={{ fontSize: '0.65rem' }}></i>}
                    <span>{ep.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* ==================== MOVIE INFO SECTION (Netflix Layout) ==================== */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 340px',
            gap: '32px',
            marginTop: '32px',
            background: 'var(--surface, #181818)',
            border: '1px solid var(--border, #333)',
            borderRadius: '12px',
            padding: '28px',
          }}
          className="watch__info-grid"
        >
          {/* Main Details */}
          <div>
            <h1 style={{ fontSize: '1.8rem', fontWeight: 900, margin: '0 0 4px', lineHeight: 1.2 }}>
              {movie.name} — <span style={{ color: 'var(--red, #e50914)' }}>{currentEpisode?.name || 'Tập 01'}</span>
            </h1>
            {movie.origin_name && (
              <p style={{ fontSize: '0.92rem', color: 'var(--t2, #a3a3a3)', margin: '0 0 16px', fontWeight: 500 }}>
                {movie.origin_name} {movie.year ? `(${movie.year})` : ''}
              </p>
            )}

            {/* Badges */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginBottom: '18px' }}>
              <span style={{ background: '#46d369', color: '#000', padding: '2px 8px', borderRadius: '4px', fontSize: '0.72rem', fontWeight: 800 }}>
                98% Trùng khớp
              </span>
              <span style={{ border: '1px solid rgba(255,255,255,0.3)', color: '#fff', padding: '2px 8px', borderRadius: '4px', fontSize: '0.72rem', fontWeight: 700 }}>
                18+
              </span>
              <span style={{ background: '#0d9488', color: '#fff', padding: '2px 8px', borderRadius: '4px', fontSize: '0.72rem', fontWeight: 700 }}>
                {movie.quality || 'FHD'}
              </span>
              <span style={{ background: '#7c3aed', color: '#fff', padding: '2px 8px', borderRadius: '4px', fontSize: '0.72rem', fontWeight: 700 }}>
                {movie.lang || 'Vietsub'}
              </span>
              <span style={{ background: 'rgba(255,255,255,0.08)', color: '#fff', padding: '2px 8px', borderRadius: '4px', fontSize: '0.72rem', fontWeight: 600 }}>
                {serverEpisodes.length} Tập
              </span>
              {movie.year && (
                <span style={{ background: 'rgba(255,255,255,0.08)', color: '#fff', padding: '2px 8px', borderRadius: '4px', fontSize: '0.72rem', fontWeight: 600 }}>
                  {movie.year}
                </span>
              )}
            </div>

            {/* Synopsis */}
            <div style={{ fontSize: '0.9rem', lineHeight: 1.7, color: 'var(--t2, #a3a3a3)' }}>
              {movie.content
                ? movie.content.replace(/<[^>]*>?/gm, '')
                : 'Nội dung bộ phim đang được đội ngũ Núi Phim cập nhật.'}
            </div>
          </div>

          {/* Right Meta Column */}
          <div
            style={{
              borderLeft: '1px solid rgba(255,255,255,0.08)',
              paddingLeft: '24px',
              fontSize: '0.85rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px',
            }}
          >
            {movie.director && movie.director.length > 0 && (
              <div>
                <span style={{ color: 'var(--t3, #6d6d6d)', fontWeight: 600 }}>Đạo diễn:</span>
                <div style={{ color: '#fff', fontWeight: 600, marginTop: '2px' }}>
                  {movie.director.join(', ')}
                </div>
              </div>
            )}

            {movie.actor && movie.actor.length > 0 && (
              <div>
                <span style={{ color: 'var(--t3, #6d6d6d)', fontWeight: 600 }}>Diễn viên:</span>
                <div style={{ color: '#fff', fontWeight: 500, marginTop: '2px', lineHeight: 1.5 }}>
                  {movie.actor.slice(0, 8).join(', ')}
                </div>
              </div>
            )}

            {movie.country && movie.country.length > 0 && (
              <div>
                <span style={{ color: 'var(--t3, #6d6d6d)', fontWeight: 600 }}>Quốc gia:</span>
                <div style={{ color: '#fff', fontWeight: 600, marginTop: '2px' }}>
                  {movie.country.map((c) => c.name).join(', ')}
                </div>
              </div>
            )}

            {movie.category && movie.category.length > 0 && (
              <div>
                <span style={{ color: 'var(--t3, #6d6d6d)', fontWeight: 600 }}>Thể loại:</span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '6px' }}>
                  {movie.category.map((cat, idx) => (
                    <Link
                      key={`${cat.id || cat.slug || 'cat'}-${idx}`}
                      href={`/the-loai/${cat.slug}`}
                      style={{
                        background: 'rgba(255,255,255,0.06)',
                        border: '1px solid rgba(255,255,255,0.1)',
                        color: 'var(--t2, #a3a3a3)',
                        padding: '3px 8px',
                        borderRadius: '4px',
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        textDecoration: 'none',
                      }}
                    >
                      {cat.name}
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

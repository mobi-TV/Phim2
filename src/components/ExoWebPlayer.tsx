'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { analyzeAndCleanHlsPlaylist, AdBreakInterval } from '@/lib/hlsAdFilter';

interface VariantOption {
  id: number;
  height: number;
  bandwidth: number;
  label: string;
}

interface ExoWebPlayerProps {
  url: string;
  title?: string;
  subtitle?: string;
  poster?: string;
  initialTime?: number;
  stripHlsAds?: boolean;
  unwrapBuffer?: (data: ArrayBuffer) => ArrayBuffer;
  onAdPlaylistAnalyzed?: (info: {
    strippedAdCount: number;
    strippedSeconds: number;
    remainingAdIntervals: AdBreakInterval[];
  }) => void;
  onVideoElement?: (video: HTMLVideoElement | null) => void;
  onTimeUpdate?: (currentTime: number, duration: number, paused: boolean) => void;
  onPlay?: () => void;
  onPause?: () => void;
  onSeeked?: () => void;
  onRateChange?: (rate: number) => void;
  onEnded?: () => void;
  onNextEpisode?: () => void;
  onFatalError?: () => void;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function ExoWebPlayer({
  url,
  title = '',
  subtitle = '',
  poster = '',
  initialTime = 0,
  stripHlsAds = true,
  unwrapBuffer,
  onAdPlaylistAnalyzed,
  onVideoElement,
  onTimeUpdate,
  onPlay,
  onPause,
  onSeeked,
  onRateChange,
  onEnded,
  onNextEpisode,
  onFatalError,
}: ExoWebPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const shakaPlayerRef = useRef<any>(null);
  const hideControlsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialTimeRef = useRef<number>(initialTime);
  const stripHlsAdsRef = useRef<boolean>(stripHlsAds);
  const appliedStartRef = useRef<string>('');
  const fatalNotifiedRef = useRef<boolean>(false);

  const callbacksRef = useRef({
    unwrapBuffer,
    onAdPlaylistAnalyzed,
    onVideoElement,
    onTimeUpdate,
    onPlay,
    onPause,
    onSeeked,
    onRateChange,
    onEnded,
    onNextEpisode,
    onFatalError,
  });

  useEffect(() => {
    initialTimeRef.current = initialTime;
  }, [initialTime]);

  useEffect(() => {
    stripHlsAdsRef.current = stripHlsAds;
  }, [stripHlsAds]);

  useEffect(() => {
    callbacksRef.current = {
      unwrapBuffer,
      onAdPlaylistAnalyzed,
      onVideoElement,
      onTimeUpdate,
      onPlay,
      onPause,
      onSeeked,
      onRateChange,
      onEnded,
      onNextEpisode,
      onFatalError,
    };
  }, [
    unwrapBuffer,
    onAdPlaylistAnalyzed,
    onVideoElement,
    onTimeUpdate,
    onPlay,
    onPause,
    onSeeked,
    onRateChange,
    onEnded,
    onNextEpisode,
    onFatalError,
  ]);

  const [loading, setLoading] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [showControls, setShowControls] = useState(true);
  const [openMenu, setOpenMenu] = useState<'none' | 'speed' | 'quality'>('none');
  const [variants, setVariants] = useState<VariantOption[]>([]);
  const [selectedHeight, setSelectedHeight] = useState<number>(0); // 0 = Auto ABR
  const [activeHeight, setActiveHeight] = useState<number>(0);
  const [seekBadge, setSeekBadge] = useState<string>('');

  const resetHideTimer = useCallback(() => {
    setShowControls(true);
    if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
    hideControlsTimerRef.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setShowControls(false);
        setOpenMenu('none');
      }
    }, 3200);
  }, []);

  const flashSeekBadge = useCallback((label: string) => {
    setSeekBadge(label);
    setTimeout(() => setSeekBadge((prev) => (prev === label ? '' : prev)), 650);
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    setOpenMenu('none');
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
    resetHideTimer();
  }, [resetHideTimer]);

  const seekBy = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v) return;
      const dur = v.duration || 0;
      v.currentTime = Math.max(0, Math.min(dur || v.currentTime + delta, v.currentTime + delta));
      flashSeekBadge(delta > 0 ? `+${delta}s` : `${delta}s`);
      resetHideTimer();
    },
    [flashSeekBadge, resetHideTimer]
  );

  // Initialize Google Shaka Player (Web ExoPlayer / Media3 counterpart)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) return;

    let destroyed = false;
    fatalNotifiedRef.current = false;
    setLoading(true);
    setVariants([]);
    setSelectedHeight(0);
    setActiveHeight(0);

    callbacksRef.current.onVideoElement?.(video);

    const triggerFatal = () => {
      if (destroyed || fatalNotifiedRef.current) return;
      fatalNotifiedRef.current = true;
      callbacksRef.current.onFatalError?.();
    };

    const initShaka = async () => {
      try {
        const shakaModule = await import('shaka-player');
        const shaka = (shakaModule as any).default || shakaModule;
        if (destroyed) return;

        shaka.polyfill.installAll();
        if (!shaka.Player.isBrowserSupported()) {
          // Safari / iOS native HLS fallback
          if (video.canPlayType('application/vnd.apple.mpegurl')) {
            const safariUrl = url.replace(/[&?]directParts=1/g, '');
            video.src = safariUrl;
            video.addEventListener(
              'loadedmetadata',
              () => {
                if (destroyed) return;
                setLoading(false);
                if (initialTimeRef.current > 5 && appliedStartRef.current !== url) {
                  appliedStartRef.current = url;
                  video.currentTime = initialTimeRef.current;
                }
                video.play().catch(() => {});
              },
              { once: true }
            );
            return;
          }
          triggerFatal();
          return;
        }

        const player = new shaka.Player();
        shakaPlayerRef.current = player;
        await player.attach(video);
        if (destroyed) {
          await player.destroy().catch(() => {});
          return;
        }

        // ExoPlayer-style 2026 adaptive low-latency streaming profile (tuned for 4K 20s segments & CDN bursts)
        player.configure({
          streaming: {
            bufferingGoal: 24,
            rebufferingGoal: 1.5,
            bufferBehind: 25,
            jumpLargeGaps: true,
            smallGapLimit: 2.5,
            stallEnabled: true,
            stallThreshold: 1.5,
            stallSkip: 0.5,
            retryParameters: {
              maxAttempts: 4,
              baseDelay: 500,
              backoffFactor: 1.8,
              fuzzFactor: 0.25,
              timeout: 35000,
            },
          },
          manifest: {
            hls: {
              ignoreTextStreamFailures: true,
              ignoreImageStreamFailures: true,
            },
            retryParameters: {
              maxAttempts: 3,
              baseDelay: 400,
              timeout: 15000,
            },
          },
          abr: {
            enabled: true,
            defaultBandwidthEstimate: 8_000_000,
            switchInterval: 4,
          },
        });

        // 1) Strip SSAI ad splice blocks directly in HLS media manifests (2026 zero-drift pipeline)
        // 2) Unwrap Film4K PNG-polyglot fMP4 segments transparently inside Shaka networking engine
        const net = player.getNetworkingEngine();
        if (net) {
          const textDecoder = new TextDecoder('utf-8');
          const textEncoder = new TextEncoder();
          net.registerResponseFilter((type: number, response: any) => {
            if (
              type === shaka.net.NetworkingEngine.RequestType.MANIFEST &&
              response?.data &&
              (response.data instanceof ArrayBuffer || ArrayBuffer.isView(response.data))
            ) {
              try {
                const rawBytes =
                  response.data instanceof ArrayBuffer
                    ? new Uint8Array(response.data)
                    : new Uint8Array(response.data.buffer, response.data.byteOffset, response.data.byteLength);
                const text = textDecoder.decode(rawBytes);
                if (text.includes('#EXTM3U') && text.includes('#EXTINF:')) {
                  const analysis = analyzeAndCleanHlsPlaylist(
                    text,
                    response.uri || url,
                    stripHlsAdsRef.current
                  );
                  if (analysis.strippedAdCount > 0) {
                    const encoded = textEncoder.encode(analysis.cleanedPlaylist);
                    response.data = encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength);
                  }
                  if (analysis.strippedAdCount > 0 || analysis.remainingAdIntervals.length > 0) {
                    callbacksRef.current.onAdPlaylistAnalyzed?.({
                      strippedAdCount: analysis.strippedAdCount,
                      strippedSeconds: analysis.strippedSeconds,
                      remainingAdIntervals: analysis.remainingAdIntervals,
                    });
                  }
                }
              } catch {
                // Keep original manifest on unexpected encoding
              }
              return;
            }

            const fn = callbacksRef.current.unwrapBuffer;
            if (
              fn &&
              type === shaka.net.NetworkingEngine.RequestType.SEGMENT &&
              response?.data &&
              (response.data instanceof ArrayBuffer || ArrayBuffer.isView(response.data))
            ) {
              // Shaka v4 passes BufferSource (Uint8Array), not always raw ArrayBuffer
              const rawBuf: ArrayBuffer =
                response.data instanceof ArrayBuffer
                  ? response.data
                  : response.data.buffer.slice(
                      response.data.byteOffset,
                      response.data.byteOffset + response.data.byteLength
                    );
              const unwrapped = fn(rawBuf);
              // Guard against Film4K 67-byte empty PNG placeholder segments (0 bytes after unwrap)
              if (rawBuf.byteLength > 0 && rawBuf.byteLength <= 128 && unwrapped.byteLength === 0) {
                throw new shaka.util.Error(
                  shaka.util.Error.Severity.RECOVERABLE,
                  shaka.util.Error.Category.NETWORK,
                  shaka.util.Error.Code.BAD_HTTP_STATUS,
                  response.uri || '',
                  404
                );
              }
              response.data = unwrapped;
            }
          });
        }

        let midStreamRecoveryCount = 0;
        player.addEventListener('error', (evt: any) => {
          const detail = evt?.detail;
          if (detail?.severity === shaka.util.Error.Severity.CRITICAL) {
            if (!destroyed && video.currentTime > 1 && midStreamRecoveryCount < 2) {
              midStreamRecoveryCount += 1;
              try {
                if (detail?.category === shaka.util.Error.Category.MEDIA) {
                  video.currentTime = video.currentTime + 1.5;
                }
                if (typeof player.retryStreaming === 'function') {
                  player.retryStreaming(0.5);
                  return;
                }
              } catch {
                // Fall through to triggerFatal
              }
            }
            triggerFatal();
          }
        });

        player.addEventListener('adaptation', () => {
          if (destroyed) return;
          const active = player.getVariantTracks().find((t: any) => t.active);
          if (active?.height) setActiveHeight(active.height);
        });

        const startAt =
          initialTimeRef.current > 5 && appliedStartRef.current !== url
            ? initialTimeRef.current
            : undefined;
        if (startAt) appliedStartRef.current = url;

        await player.load(url, startAt);
        if (destroyed) return;

        // Build clean deduplicated resolution selector
        const rawTracks: any[] = player.getVariantTracks() || [];
        const byHeight = new Map<number, VariantOption>();
        for (const t of rawTracks) {
          const h = Number(t.height || 0);
          if (!h) continue;
          const existing = byHeight.get(h);
          if (!existing || (t.bandwidth || 0) > existing.bandwidth) {
            byHeight.set(h, {
              id: t.id,
              height: h,
              bandwidth: Number(t.bandwidth || 0),
              label: h >= 2000 ? '4K' : `${h}p`,
            });
          }
        }
        const sortedVariants = Array.from(byHeight.values()).sort((a, b) => b.height - a.height);
        setVariants(sortedVariants);

        const activeTrack = rawTracks.find((t: any) => t.active);
        if (activeTrack?.height) setActiveHeight(activeTrack.height);

        setLoading(false);
        video.play().catch(() => {
          if (destroyed) return;
          video.muted = true;
          setIsMuted(true);
          video.play().catch(() => {});
        });
      } catch {
        triggerFatal();
      }
    };

    void initShaka();

    return () => {
      destroyed = true;
      if (hideControlsTimerRef.current) clearTimeout(hideControlsTimerRef.current);
      callbacksRef.current.onVideoElement?.(null);
      const p = shakaPlayerRef.current;
      shakaPlayerRef.current = null;
      if (p) {
        p.destroy().catch(() => {});
      }
    };
  }, [url, stripHlsAds]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      const v = videoRef.current;
      if (!v) return;
      const k = e.key.toLowerCase();
      if (k === ' ' || k === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (k === 'arrowleft') {
        e.preventDefault();
        seekBy(-10);
      } else if (k === 'arrowright') {
        e.preventDefault();
        seekBy(10);
      } else if (k === 'f') {
        e.preventDefault();
        if (!document.fullscreenElement) containerRef.current?.requestFullscreen().catch(() => {});
        else document.exitFullscreen().catch(() => {});
      } else if (k === 'm') {
        e.preventDefault();
        v.muted = !v.muted;
        setIsMuted(v.muted);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, seekBy]);

  const handleSelectQuality = (height: number) => {
    const player = shakaPlayerRef.current;
    setSelectedHeight(height);
    setOpenMenu('none');
    if (!player) return;
    if (height === 0) {
      player.configure({ abr: { enabled: true } });
    } else {
      player.configure({ abr: { enabled: false } });
      const target = player.getVariantTracks().find((t: any) => t.height === height);
      if (target) {
        player.selectVariantTrack(target, true);
        setActiveHeight(height);
      }
    }
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (buffered / duration) * 100) : 0;
  const qualityPill =
    activeHeight >= 2000 ? '4K' : activeHeight > 0 ? `${activeHeight}p` : selectedHeight > 0 ? `${selectedHeight}p` : 'AUTO';

  return (
    <div
      ref={containerRef}
      onMouseMove={resetHideTimer}
      onMouseLeave={() => {
        if (isPlaying) {
          setShowControls(false);
          setOpenMenu('none');
        }
      }}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: '#000',
        overflow: 'hidden',
        userSelect: 'none',
      }}
    >
      <video
        ref={videoRef}
        poster={poster || undefined}
        playsInline
        onClick={togglePlay}
        onDoubleClick={() => {
          if (!document.fullscreenElement) containerRef.current?.requestFullscreen().catch(() => {});
          else document.exitFullscreen().catch(() => {});
        }}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          const t = v.currentTime || 0;
          const d = v.duration || 0;
          setCurrentTime(t);
          setDuration(d);
          if (v.buffered.length > 0) {
            setBuffered(v.buffered.end(v.buffered.length - 1));
          }
          callbacksRef.current.onTimeUpdate?.(t, d, v.paused);
        }}
        onPlay={() => {
          setIsPlaying(true);
          callbacksRef.current.onPlay?.();
        }}
        onPlaying={() => {
          setLoading(false);
          setIsPlaying(true);
          callbacksRef.current.onPlay?.();
        }}
        onWaiting={() => {
          setLoading(true);
          callbacksRef.current.onPause?.();
        }}
        onCanPlay={() => setLoading(false)}
        onPause={() => {
          setIsPlaying(false);
          callbacksRef.current.onPause?.();
        }}
        onSeeked={() => {
          callbacksRef.current.onSeeked?.();
        }}
        onRateChange={(e) => {
          const rate = e.currentTarget.playbackRate || 1;
          setSpeed(rate);
          callbacksRef.current.onRateChange?.(rate);
        }}
        onEnded={() => {
          setIsPlaying(false);
          callbacksRef.current.onEnded?.();
        }}
        style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block', cursor: 'pointer' }}
      />

      {/* Nuvio-style Minimal Top HUD */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          padding: '14px 18px',
          background: 'linear-gradient(180deg, rgba(0,0,0,0.82) 0%, transparent 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          opacity: showControls ? 1 : 0,
          pointerEvents: showControls ? 'auto' : 'none',
          transition: 'opacity 0.25s ease',
          zIndex: 20,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
          <span
            style={{
              background: 'rgba(16, 185, 129, 0.2)',
              border: '1px solid rgba(52, 211, 153, 0.5)',
              color: '#6ee7b7',
              padding: '2px 8px',
              borderRadius: '5px',
              fontSize: '0.68rem',
              fontWeight: 800,
              letterSpacing: '0.5px',
              flexShrink: 0,
            }}
          >
            EXO • {qualityPill}
          </span>
          <span
            style={{
              color: '#fff',
              fontWeight: 700,
              fontSize: '0.92rem',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {title}
          </span>
          {subtitle && (
            <span style={{ color: '#e50914', fontWeight: 700, fontSize: '0.82rem', flexShrink: 0 }}>
              • {subtitle}
            </span>
          )}
        </div>
      </div>

      {/* Seek Feedback Pill */}
      {seekBadge && (
        <div
          style={{
            position: 'absolute',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            background: 'rgba(0,0,0,0.78)',
            border: '1px solid rgba(255,255,255,0.2)',
            color: '#fff',
            padding: '10px 22px',
            borderRadius: '30px',
            fontSize: '1.15rem',
            fontWeight: 800,
            pointerEvents: 'none',
            zIndex: 28,
          }}
        >
          {seekBadge}
        </div>
      )}

      {/* Center Play Button when paused */}
      {!isPlaying && !loading && (
        <div
          onClick={togglePlay}
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(0,0,0,0.28)',
            cursor: 'pointer',
            zIndex: 12,
          }}
        >
          <div
            style={{
              width: 68,
              height: 68,
              borderRadius: '50%',
              background: 'rgba(15,15,20,0.72)',
              backdropFilter: 'blur(8px)',
              border: '2px solid rgba(255,255,255,0.85)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
              fontSize: '1.5rem',
              boxShadow: '0 8px 28px rgba(0,0,0,0.75)',
            }}
          >
            <i className="fas fa-play" style={{ marginLeft: 4 }}></i>
          </div>
        </div>
      )}

      {/* Buffering Spinner */}
      {loading && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(0,0,0,0.35)',
            pointerEvents: 'none',
            zIndex: 15,
          }}
        >
          <i className="fas fa-circle-notch fa-spin" style={{ color: '#e50914', fontSize: '2.2rem' }}></i>
        </div>
      )}

      {/* Nuvio-style Bottom Glass Control Bar */}
      <div
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          padding: '28px 18px 14px',
          background: 'linear-gradient(to top, rgba(0,0,0,0.94) 0%, rgba(0,0,0,0.55) 60%, transparent 100%)',
          opacity: showControls ? 1 : 0,
          pointerEvents: showControls ? 'auto' : 'none',
          transition: 'opacity 0.25s ease',
          zIndex: 25,
        }}
      >
        {/* Timeline Scrubber */}
        <div
          onClick={(e) => {
            const v = videoRef.current;
            if (!v || !v.duration) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            v.currentTime = ratio * v.duration;
          }}
          style={{
            position: 'relative',
            width: '100%',
            height: 6,
            background: 'rgba(255,255,255,0.22)',
            borderRadius: 3,
            cursor: 'pointer',
            marginBottom: 12,
          }}
        >
          <div
            style={{
              position: 'absolute',
              inset: 0,
              width: `${bufferedPct}%`,
              background: 'rgba(255,255,255,0.38)',
              borderRadius: 3,
              pointerEvents: 'none',
            }}
          />
          <div
            style={{
              position: 'absolute',
              inset: 0,
              width: `${progressPct}%`,
              background: '#e50914',
              borderRadius: 3,
              pointerEvents: 'none',
            }}
          />
        </div>

        {/* Controls Row */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <button
              type="button"
              onClick={togglePlay}
              style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1.15rem' }}
            >
              <i className={`fas fa-${isPlaying ? 'pause' : 'play'}`}></i>
            </button>
            <button
              type="button"
              onClick={() => seekBy(-10)}
              title="Lùi 10s"
              style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1rem' }}
            >
              <i className="fas fa-rotate-left"></i>
            </button>
            <button
              type="button"
              onClick={() => seekBy(10)}
              title="Tua 10s"
              style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1rem' }}
            >
              <i className="fas fa-rotate-right"></i>
            </button>
            {onNextEpisode && (
              <button
                type="button"
                onClick={onNextEpisode}
                title="Tập tiếp theo"
                style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1rem' }}
              >
                <i className="fas fa-forward-step"></i>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const v = videoRef.current;
                if (!v) return;
                v.muted = !v.muted;
                setIsMuted(v.muted);
              }}
              style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1rem' }}
            >
              <i className={`fas fa-${isMuted || volume === 0 ? 'volume-xmark' : 'volume-high'}`}></i>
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
                if (videoRef.current) {
                  videoRef.current.volume = val;
                  videoRef.current.muted = val === 0;
                  setIsMuted(val === 0);
                }
              }}
              style={{ width: 64, accentColor: '#e50914', cursor: 'pointer' }}
            />
            <span style={{ fontSize: '0.78rem', color: '#d4d4d8', fontVariantNumeric: 'tabular-nums' }}>
              {formatDuration(currentTime)} / {formatDuration(duration)}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {/* Resolution Switcher */}
            {variants.length > 0 && (
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  onClick={() => setOpenMenu((m) => (m === 'quality' ? 'none' : 'quality'))}
                  style={{
                    background: 'rgba(255,255,255,0.1)',
                    border: '1px solid rgba(255,255,255,0.18)',
                    color: '#fff',
                    borderRadius: 5,
                    padding: '3px 8px',
                    fontSize: '0.74rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {selectedHeight === 0 ? `Auto (${qualityPill})` : qualityPill}
                </button>
                {openMenu === 'quality' && (
                  <div
                    style={{
                      position: 'absolute',
                      bottom: '100%',
                      right: 0,
                      marginBottom: 8,
                      background: 'rgba(18,18,26,0.97)',
                      border: '1px solid rgba(255,255,255,0.14)',
                      borderRadius: 8,
                      padding: 4,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                      minWidth: 105,
                      zIndex: 35,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectQuality(0)}
                      style={{
                        background: selectedHeight === 0 ? '#e50914' : 'transparent',
                        border: 'none',
                        color: '#fff',
                        padding: '5px 10px',
                        borderRadius: 5,
                        fontSize: '0.74rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        textAlign: 'left',
                      }}
                    >
                      Tự động
                    </button>
                    {variants.map((v) => (
                      <button
                        key={v.height}
                        type="button"
                        onClick={() => handleSelectQuality(v.height)}
                        style={{
                          background: selectedHeight === v.height ? '#e50914' : 'transparent',
                          border: 'none',
                          color: '#fff',
                          padding: '5px 10px',
                          borderRadius: 5,
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Playback Speed */}
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'speed' ? 'none' : 'speed'))}
                style={{
                  background: 'rgba(255,255,255,0.1)',
                  border: '1px solid rgba(255,255,255,0.18)',
                  color: '#fff',
                  borderRadius: 5,
                  padding: '3px 8px',
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {speed}x
              </button>
              {openMenu === 'speed' && (
                <div
                  style={{
                    position: 'absolute',
                    bottom: '100%',
                    right: 0,
                    marginBottom: 8,
                    background: 'rgba(18,18,26,0.97)',
                    border: '1px solid rgba(255,255,255,0.14)',
                    borderRadius: 8,
                    padding: 4,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    zIndex: 35,
                  }}
                >
                  {[0.75, 1, 1.25, 1.5, 2].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        if (videoRef.current) videoRef.current.playbackRate = s;
                        setSpeed(s);
                        setOpenMenu('none');
                      }}
                      style={{
                        background: speed === s ? '#e50914' : 'transparent',
                        border: 'none',
                        color: '#fff',
                        padding: '4px 12px',
                        borderRadius: 5,
                        fontSize: '0.74rem',
                        fontWeight: 700,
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

            {/* Picture-in-Picture */}
            <button
              type="button"
              title="Hình trong hình (PiP)"
              onClick={() => {
                const v = videoRef.current as any;
                if (!v) return;
                if (document.pictureInPictureElement) {
                  document.exitPictureInPicture?.().catch(() => {});
                } else {
                  v.requestPictureInPicture?.().catch(() => {});
                }
              }}
              style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '0.96rem' }}
            >
              <i className="fas fa-clone"></i>
            </button>

            {/* Fullscreen */}
            <button
              type="button"
              title="Toàn màn hình"
              onClick={() => {
                if (!document.fullscreenElement) containerRef.current?.requestFullscreen().catch(() => {});
                else document.exitFullscreen().catch(() => {});
              }}
              style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1.05rem' }}
            >
              <i className="fas fa-expand"></i>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

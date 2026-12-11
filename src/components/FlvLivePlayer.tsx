'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import type Mpegts from 'mpegts.js';

interface FlvLivePlayerProps {
  streamUrl: string;
  rawStreamUrl: string;
  title: string;
  subtitle?: string;
  useProxy: boolean;
  hasAlternativeStream?: boolean;
  hasHlsAlternative?: boolean;
  onToggleProxy?: () => void;
  onRequestSwitchSource?: () => void;
  onRequestSwitchHls?: () => void;
}

type PlayerStatus = 'loading' | 'playing' | 'reconnecting' | 'error' | 'unsupported';

const MAX_AUTO_RETRIES = 3;

export default function FlvLivePlayer({
  streamUrl,
  rawStreamUrl,
  title,
  subtitle,
  useProxy,
  hasAlternativeStream = false,
  hasHlsAlternative = false,
  onToggleProxy,
  onRequestSwitchSource,
  onRequestSwitchHls,
}: FlvLivePlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerRef = useRef<Mpegts.Player | null>(null);
  const retryCountRef = useRef<number>(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [status, setStatus] = useState<PlayerStatus>('loading');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [isMutedByPolicy, setIsMutedByPolicy] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const cleanupPlayer = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    const existing = playerRef.current;
    if (existing) {
      playerRef.current = null;
      try {
        existing.pause();
        existing.unload();
        existing.detachMediaElement();
        existing.destroy();
      } catch {
        // ignore teardown errors
      }
    }
  }, []);

  const handleManualRetry = useCallback(() => {
    retryCountRef.current = 0;
    setErrorMessage('');
    setStatus('loading');
    setReloadNonce((n) => n + 1);
  }, []);

  const handleJumpLive = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.buffered || video.buffered.length === 0) return;
    try {
      const liveEdge = video.buffered.end(video.buffered.length - 1);
      if (Number.isFinite(liveEdge) && liveEdge > 0.5) {
        video.currentTime = Math.max(0, liveEdge - 0.5);
        void video.play().catch(() => {});
      }
    } catch {
      // ignore seek errors
    }
  }, []);

  const handleUnmute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = false;
    video.volume = 1;
    setIsMutedByPolicy(false);
    void video.play().catch(() => {});
  }, []);

  const handleCopyRaw = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(rawStreamUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }, [rawStreamUrl]);

  useEffect(() => {
    let cancelled = false;

    const mountPlayer = async () => {
      cleanupPlayer();
      setStatus('loading');
      setErrorMessage('');
      setIsMutedByPolicy(false);

      const video = videoRef.current;
      if (!video || !streamUrl) return;

      try {
        const mpegtsMod = await import('mpegts.js');
        if (cancelled) return;
        const mpegts = mpegtsMod.default;

        // Silence verbose internal mpegts logs in production browser consoles
        if (mpegts.LoggingControl) {
          mpegts.LoggingControl.enableAll = false;
          mpegts.LoggingControl.enableError = false;
          mpegts.LoggingControl.enableWarn = false;
          mpegts.LoggingControl.enableInfo = false;
          mpegts.LoggingControl.enableVerbose = false;
        }

        const features = mpegts.getFeatureList();
        if (!mpegts.isSupported() || !features.mseLivePlayback) {
          setStatus('unsupported');
          setErrorMessage(
            'Trình duyệt trên thiết bị này không hỗ trợ giải mã MSE cho luồng HTTP-FLV (thường gặp trên iOS Safari).'
          );
          return;
        }

        // Convert relative proxy URLs to absolute URLs so Blob Web Workers resolve them properly
        const resolvedUrl = streamUrl.startsWith('/')
          ? new URL(streamUrl, window.location.origin).toString()
          : streamUrl;

        const player = mpegts.createPlayer(
          {
            type: 'flv',
            isLive: true,
            url: resolvedUrl,
            cors: true,
            hasAudio: true,
            hasVideo: true,
          },
          {
            enableWorker: true,
            enableStashBuffer: false,
            stashInitialSize: 128,
            isLive: true,
            liveBufferLatencyChasing: true,
            liveBufferLatencyMaxLatency: 3.5,
            liveBufferLatencyMinRemain: 0.8,
            autoCleanupSourceBuffer: true,
            autoCleanupMaxBackwardDuration: 20,
            autoCleanupMinBackwardDuration: 10,
            reuseRedirectedURL: true,
            fixAudioTimestampGap: true,
          }
        );

        playerRef.current = player;
        player.attachMediaElement(video);

        player.on(mpegts.Events.ERROR, (errorType: string, errorDetail: string) => {
          if (cancelled) return;
          if (retryCountRef.current < MAX_AUTO_RETRIES) {
            retryCountRef.current += 1;
            const delayMs = retryCountRef.current * 1600;
            setStatus('reconnecting');
            cleanupPlayer();
            retryTimerRef.current = setTimeout(() => {
              if (!cancelled) {
                setReloadNonce((n) => n + 1);
              }
            }, delayMs);
            return;
          }

          setStatus('error');
          if (errorDetail === 'HttpStatusCodeInvalid' || errorType === 'NetworkError') {
            setErrorMessage(
              'Luồng FLV hiện đang ngoại tuyến, hết phiên phát hoặc bị máy chủ nguồn hạn chế kết nối.'
            );
          } else {
            setErrorMessage(
              'Không thể giải mã luồng FLV này trên trình duyệt. Hãy thử đổi chế độ Proxy/Trực tiếp hoặc chuyển luồng BLV khác.'
            );
          }
        });

        player.load();

        try {
          await player.play();
        } catch (playErr) {
          if (cancelled) return;
          const name = playErr instanceof Error ? playErr.name : '';
          if (name === 'NotAllowedError') {
            video.muted = true;
            setIsMutedByPolicy(true);
            try {
              await video.play();
            } catch {
              // user will click play manually
            }
          }
        }
      } catch {
        if (!cancelled) {
          setStatus('error');
          setErrorMessage('Không thể khởi tạo trình phát HTTP-FLV.');
        }
      }
    };

    void mountPlayer();

    return () => {
      cancelled = true;
      cleanupPlayer();
    };
  }, [streamUrl, reloadNonce, cleanupPlayer]);

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minHeight: 360,
        background: '#05070d',
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <video
        ref={videoRef}
        controls
        playsInline
        autoPlay
        onPlaying={() => {
          retryCountRef.current = 0;
          setStatus('playing');
        }}
        onWaiting={() => {
          setStatus((prev) => (prev === 'playing' ? 'loading' : prev));
        }}
        style={{
          width: '100%',
          height: '100%',
          maxHeight: '76vh',
          objectFit: 'contain',
          background: '#000',
          display: status === 'error' || status === 'unsupported' ? 'none' : 'block',
        }}
      />

      {/* Top live edge pill & latency jump */}
      {(status === 'playing' || status === 'loading') && (
        <div
          style={{
            position: 'absolute',
            top: 12,
            left: 12,
            zIndex: 10,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            pointerEvents: 'auto',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
              borderRadius: 6,
              background: 'rgba(10, 14, 24, 0.78)',
              border: '1px solid rgba(56, 217, 245, 0.35)',
              color: '#38d9f5',
              fontSize: '0.72rem',
              fontWeight: 700,
              letterSpacing: '0.03em',
              backdropFilter: 'blur(8px)',
            }}
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: '#ef4444',
                boxShadow: '0 0 8px #ef4444',
              }}
            />
            FLV LOW-LATENCY
          </span>

          {status === 'playing' && (
            <button
              type="button"
              onClick={handleJumpLive}
              title="Bắt kịp tín hiệu trực tiếp mới nhất"
              style={{
                padding: '4px 9px',
                borderRadius: 6,
                background: 'rgba(10, 14, 24, 0.78)',
                border: '1px solid rgba(255, 255, 255, 0.14)',
                color: '#e2e8f0',
                fontSize: '0.7rem',
                fontWeight: 600,
                cursor: 'pointer',
                backdropFilter: 'blur(8px)',
              }}
            >
              <i className="fas fa-forward-fast" style={{ marginRight: 5 }} />
              Bắt kịp LIVE
            </button>
          )}
        </div>
      )}

      {/* Unmute prompt if browser autoplay policy muted playback */}
      {isMutedByPolicy && status === 'playing' && (
        <button
          type="button"
          onClick={handleUnmute}
          style={{
            position: 'absolute',
            top: 12,
            right: 12,
            zIndex: 12,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 7,
            padding: '7px 14px',
            borderRadius: 8,
            background: 'linear-gradient(135deg, #f59e0b, #eab308)',
            color: '#090b10',
            border: 'none',
            fontWeight: 800,
            fontSize: '0.78rem',
            cursor: 'pointer',
            boxShadow: '0 8px 24px rgba(245, 158, 11, 0.35)',
          }}
        >
          <i className="fas fa-volume-high" />
          Bật âm thanh
        </button>
      )}

      {/* Buffering / Reconnecting overlay */}
      {(status === 'loading' || status === 'reconnecting') && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 8,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            background: 'rgba(5, 8, 16, 0.62)',
            pointerEvents: 'none',
          }}
        >
          <i
            className="fas fa-circle-notch fa-spin"
            style={{ color: '#38d9f5', fontSize: '1.85rem' }}
          />
          <div style={{ color: '#f1f5f9', fontSize: '0.88rem', fontWeight: 700 }}>
            {status === 'reconnecting'
              ? `Đang tự kết nối lại luồng FLV (${retryCountRef.current}/${MAX_AUTO_RETRIES})...`
              : `Đang mở luồng trực tiếp FLV (${useProxy ? 'Proxy' : 'Trực tiếp'})...`}
          </div>
          <div style={{ color: '#94a3b8', fontSize: '0.76rem' }}>
            {title}
            {subtitle ? ` · ${subtitle}` : ''}
          </div>
        </div>
      )}

      {/* Error / Unsupported browser fallback */}
      {(status === 'error' || status === 'unsupported') && (
        <div className="lf-player__fallback">
          <div className="lf-player__fallback-icon">
            <i className="fas fa-tower-broadcast" />
          </div>
          <h3 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: 6 }}>
            {status === 'unsupported'
              ? 'Thiết bị không hỗ trợ giải mã FLV trực tiếp'
              : `Không thể phát luồng FLV (${subtitle || title})`}
          </h3>
          <p
            style={{
              fontSize: '0.82rem',
              color: '#94a3b8',
              maxWidth: 460,
              marginBottom: 18,
              lineHeight: 1.5,
            }}
          >
            {errorMessage}
          </p>
          <div
            style={{
              display: 'flex',
              gap: 10,
              flexWrap: 'wrap',
              justifyContent: 'center',
            }}
          >
            {status === 'error' && (
              <button
                type="button"
                onClick={handleManualRetry}
                className="lf-sort-btn active"
              >
                <i className="fas fa-rotate-right" />
                Thử phát lại
              </button>
            )}

            {status === 'error' && onToggleProxy && (
              <button
                type="button"
                onClick={onToggleProxy}
                className="lf-tool-btn"
              >
                <i className="fas fa-shield-halved" />
                {useProxy ? 'Thử link trực tiếp' : 'Bật Proxy chống chặn'}
              </button>
            )}

            {hasHlsAlternative && onRequestSwitchHls && (
              <button
                type="button"
                onClick={onRequestSwitchHls}
                className="lf-tool-btn"
              >
                <i className="fas fa-play" />
                Chuyển sang luồng HLS
              </button>
            )}

            {!hasHlsAlternative && hasAlternativeStream && onRequestSwitchSource && (
              <button
                type="button"
                onClick={onRequestSwitchSource}
                className="lf-tool-btn"
              >
                <i className="fas fa-shuffle" />
                Đổi luồng BLV khác
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleCopyRaw()}
              className="lf-tool-btn"
            >
              <i className={`fas ${copied ? 'fa-check' : 'fa-copy'}`} />
              {copied ? 'Đã sao chép link FLV' : 'Sao chép link mở VLC'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

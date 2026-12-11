'use client';

import React, { useEffect, useRef } from 'react';
import Artplayer from 'artplayer';
import Hls from 'hls.js';

interface ArtPlayerViewProps {
  url: string;
  title?: string;
  poster?: string;
  initialTime?: number;
  createLoader?: () => any;
  onTimeUpdate?: (currentTime: number, duration: number, paused: boolean) => void;
  onPlay?: () => void;
  onSeeked?: () => void;
  onPause?: () => void;
  onEnded?: () => void;
  onRateChange?: (rate: number) => void;
  onFatalError?: () => void;
  onVideoElement?: (video: HTMLVideoElement | null) => void;
}

export default function ArtPlayerView({
  url,
  title,
  poster,
  initialTime = 0,
  createLoader,
  onTimeUpdate,
  onPlay,
  onSeeked,
  onPause,
  onEnded,
  onRateChange,
  onFatalError,
  onVideoElement,
}: ArtPlayerViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const initialTimeRef = useRef<number>(initialTime);
  const appliedForUrlRef = useRef<string>('');
  const callbacksRef = useRef({
    onTimeUpdate,
    onPlay,
    onSeeked,
    onPause,
    onEnded,
    onRateChange,
    onFatalError,
    onVideoElement,
    createLoader,
  });

  useEffect(() => {
    initialTimeRef.current = initialTime;
  }, [initialTime]);

  useEffect(() => {
    callbacksRef.current = {
      onTimeUpdate,
      onPlay,
      onSeeked,
      onPause,
      onEnded,
      onRateChange,
      onFatalError,
      onVideoElement,
      createLoader,
    };
  }, [onTimeUpdate, onPlay, onSeeked, onPause, onEnded, onRateChange, onFatalError, onVideoElement, createLoader]);

  useEffect(() => {
    if (!containerRef.current || !url) return;

    let hlsInstance: Hls | null = null;
    let destroyed = false;

    const container = containerRef.current;
    container.innerHTML = '';

    const art = new Artplayer({
      container,
      url,
      poster: poster || '',
      type: 'm3u8',
      volume: 1,
      isLive: false,
      muted: false,
      autoplay: true,
      pip: true,
      autoSize: false,
      autoMini: false,
      screenshot: false,
      setting: true,
      loop: false,
      flip: true,
      playbackRate: true,
      aspectRatio: true,
      fullscreen: true,
      fullscreenWeb: true,
      subtitleOffset: false,
      miniProgressBar: true,
      mutex: true,
      backdrop: true,
      playsInline: true,
      autoPlayback: false,
      airplay: true,
      hotkey: true,
      theme: '#e50914',
      lang: 'vi',
      moreVideoAttr: {
        playsInline: true,
      },
      customType: {
        m3u8: function playM3u8(video: HTMLVideoElement, streamUrl: string, player: Artplayer) {
          if (destroyed) return;
          if (Hls.isSupported()) {
            if (hlsInstance) {
              try {
                hlsInstance.destroy();
              } catch {}
              hlsInstance = null;
            }
            const PngLoader = callbacksRef.current.createLoader?.();
            const hls = new Hls({
              ...(PngLoader ? { loader: PngLoader } : {}),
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
            hlsInstance = hls;
            let mediaRecovery = 0;
            let netRecovery = 0;
            let skipCount = 0;
            let retryTimer: ReturnType<typeof setTimeout> | null = null;

            hls.loadSource(streamUrl);
            hls.attachMedia(video);

            hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
              if (destroyed || player.isDestroy) return;
              // Add dynamic HLS quality selector to ArtPlayer settings menu
              if (data.levels && data.levels.length > 1) {
                const qualityList = [
                  {
                    default: true,
                    html: 'Tự động (Auto)',
                    level: -1,
                  },
                  ...data.levels
                    .map((lvl, idx) => ({
                      html: lvl.height ? `${lvl.height}p` : `Mức ${idx + 1}`,
                      level: idx,
                    }))
                    .reverse(),
                ];
                try {
                  player.setting.update({
                    name: 'hls-quality',
                    html: 'Chất lượng',
                    tooltip: 'Tự động',
                    selector: qualityList,
                    onSelect: (item: any) => {
                      hls.currentLevel = item.level;
                      return item.html;
                    },
                  });
                } catch {}
              }

              const startAt = initialTimeRef.current;
              if (startAt > 5 && appliedForUrlRef.current !== streamUrl) {
                appliedForUrlRef.current = streamUrl;
                try {
                  video.currentTime = startAt;
                } catch {}
              }

              video.play().catch(() => {
                if (destroyed) return;
                video.muted = true;
                video.play().catch(() => {});
              });
            });

            hls.on(Hls.Events.ERROR, (_e, data) => {
              if (destroyed || !data.fatal) return;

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

              if (isEmptyOrMissingFrag && skipCount < 3) {
                const jumpTo = frag.start + Math.max(frag.duration, 2) + 0.5;
                if (Number.isFinite(jumpTo) && (!video.duration || jumpTo < video.duration - 1)) {
                  skipCount += 1;
                  try {
                    video.currentTime = jumpTo;
                    hls.startLoad(jumpTo);
                    video.play().catch(() => {});
                    return;
                  } catch {}
                }
              }

              if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecovery < 3) {
                mediaRecovery += 1;
                hls.recoverMediaError();
                return;
              }
              if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netRecovery < 4) {
                netRecovery += 1;
                const delay = Math.min(3000, 500 * Math.pow(2, netRecovery - 1));
                if (retryTimer) clearTimeout(retryTimer);
                retryTimer = setTimeout(() => {
                  if (!destroyed && hlsInstance === hls) {
                    hls.startLoad();
                  }
                }, delay);
                return;
              }
              callbacksRef.current.onFatalError?.();
            });

            const origDestroy = hls.destroy.bind(hls);
            hls.destroy = () => {
              if (retryTimer) {
                clearTimeout(retryTimer);
                retryTimer = null;
              }
              origDestroy();
            };
          } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
            const safariUrl = streamUrl.replace(/[&?]directParts=1/g, '');
            video.src = safariUrl;
            video.addEventListener(
              'loadedmetadata',
              () => {
                if (destroyed) return;
                const startAt = initialTimeRef.current;
                if (startAt > 5 && appliedForUrlRef.current !== streamUrl) {
                  appliedForUrlRef.current = streamUrl;
                  try {
                    video.currentTime = startAt;
                  } catch {}
                }
                video.play().catch(() => {});
              },
              { once: true }
            );
          } else {
            callbacksRef.current.onFatalError?.();
          }
        },
      },
    });

    art.on('ready', () => {
      if (destroyed || art.isDestroy || !art.video) return;
      callbacksRef.current.onVideoElement?.(art.video);
      if (title) {
        try {
          art.notice.show = `${title}`;
        } catch {}
      }
    });

    art.on('video:timeupdate', () => {
      if (destroyed || art.isDestroy || !art.video) return;
      callbacksRef.current.onTimeUpdate?.(
        art.video.currentTime || 0,
        art.video.duration || 0,
        art.video.paused
      );
    });

    art.on('video:play', () => {
      if (!destroyed && !art.isDestroy) callbacksRef.current.onPlay?.();
    });

    art.on('video:playing', () => {
      if (!destroyed && !art.isDestroy) callbacksRef.current.onPlay?.();
    });

    art.on('video:waiting', () => {
      if (!destroyed && !art.isDestroy) callbacksRef.current.onPause?.();
    });

    art.on('video:seeked', () => {
      if (!destroyed && !art.isDestroy) callbacksRef.current.onSeeked?.();
    });

    art.on('video:pause', () => {
      if (!destroyed && !art.isDestroy) callbacksRef.current.onPause?.();
    });

    art.on('video:ratechange', () => {
      if (!destroyed && !art.isDestroy && art.video) {
        callbacksRef.current.onRateChange?.(art.video.playbackRate || 1);
      }
    });

    art.on('video:ended', () => {
      if (!destroyed && !art.isDestroy) callbacksRef.current.onEnded?.();
    });

    return () => {
      destroyed = true;
      callbacksRef.current.onVideoElement?.(null);
      if (hlsInstance) {
        try {
          hlsInstance.destroy();
        } catch {}
        hlsInstance = null;
      }
      try {
        art.destroy(true);
      } catch {}
      try {
        container.innerHTML = '';
      } catch {}
    };
  }, [url, title, poster]);

  return (
    <div
      ref={containerRef}
      style={{ width: '100%', height: '100%', background: '#000' }}
    />
  );
}

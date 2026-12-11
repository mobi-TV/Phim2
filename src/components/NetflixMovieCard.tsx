'use client';

import React, { useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MovieItem } from '@/types/movie';
import { getImageUrl, getMovieAudioBadge, SOURCES } from '@/lib/api';

interface NetflixMovieCardProps {
  movie: MovieItem;
}

const preloadedSlugs = new Set<string>();
const preconnectedOrigins = new Set<string>();

const SHORT_SOURCE_LABELS: Record<string, string> = {
  kkphim: 'KKPhim',
  nguonc: 'NguonC',
  vsmov: 'VSMOV',
  phimhayvip: 'PhimHay',
  film4k: 'Film4K',
  ophim: 'OPhim',
  hieugaphim: 'HieuGa',
  phimhd: 'PhimHD',
  auraflix: 'AuraFlix',
};

function preconnectOrigin(origin?: string) {
  if (!origin || typeof document === 'undefined' || preconnectedOrigins.has(origin)) return;
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin)) return;
  preconnectedOrigins.add(origin);
  const link = document.createElement('link');
  link.rel = 'preconnect';
  link.href = origin;
  link.crossOrigin = 'anonymous';
  document.head.appendChild(link);
}

function preloadMovieWatch(slug: string, router: ReturnType<typeof useRouter>) {
  if (!slug) return;
  const href = `/xem-phim/${slug}`;
  router.prefetch(href);
  if (!preloadedSlugs.has(slug)) {
    preloadedSlugs.add(slug);
    if (preloadedSlugs.size > 120) preloadedSlugs.clear();
    fetch(`/api/source?slug=${encodeURIComponent(slug)}&preload=1`, { priority: 'low' } as RequestInit)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.m3u8Origin) preconnectOrigin(d.m3u8Origin);
      })
      .catch(() => {});
  }
}

export default function NetflixMovieCard({ movie }: NetflixMovieCardProps) {
  const router = useRouter();
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const poster = getImageUrl(movie.poster_url || movie.thumb_url);
  const audioBadge = getMovieAudioBadge(movie);
  const href = `/xem-phim/${movie.slug}`;
  const sourceList = Array.isArray(movie.sources) && movie.sources.length > 0 ? movie.sources : ['kkphim'];
  const fullSourceNames = sourceList.map((s) => SOURCES[s as keyof typeof SOURCES]?.name || SHORT_SOURCE_LABELS[s] || s);
  const shortLabels = sourceList.map((s) => SHORT_SOURCE_LABELS[s] || SOURCES[s as keyof typeof SOURCES]?.name || s);
  const visibleSourceLabel =
    shortLabels.length <= 2
      ? shortLabels.join(' · ')
      : `${shortLabels.slice(0, 2).join(' · ')} +${shortLabels.length - 2}`;
  const sourceTooltip = `Nguồn phim: ${fullSourceNames.join(', ')}`;
  const isMultiSource = sourceList.length >= 2;

  const handleMouseEnter = () => {
    if (!movie.slug) return;
    router.prefetch(href);
    if (preloadedSlugs.has(movie.slug)) return;
    hoverTimerRef.current = setTimeout(() => {
      preloadMovieWatch(movie.slug, router);
    }, 70);
  };

  const handleMouseLeave = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  const handlePointerDown = () => {
    if (movie.slug) preloadMovieWatch(movie.slug, router);
  };

  return (
    <Link
      href={href}
      prefetch={false}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onPointerDown={handlePointerDown}
      className="card"
      style={{
        display: 'block',
        position: 'relative',
        borderRadius: '12px',
        overflow: 'hidden',
        background: '#16161f',
        cursor: 'pointer',
        aspectRatio: '2/3',
        border: '1px solid rgba(255,255,255,0.08)',
        boxShadow: '0 8px 24px rgba(0,0,0,0.55)',
        textDecoration: 'none',
        transition: 'transform 0.22s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.22s, border-color 0.22s',
      }}
    >
      {/* Poster Image */}
      <img
        src={poster}
        alt={movie.name}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={(e) => {
          const target = e.currentTarget;
          const fallbackThumb = movie.thumb_url ? getImageUrl(movie.thumb_url) : '';
          if (fallbackThumb && !target.dataset.triedThumb && target.getAttribute('src') !== fallbackThumb) {
            target.dataset.triedThumb = '1';
            target.src = fallbackThumb;
          } else if (!target.dataset.triedPlaceholder) {
            target.dataset.triedPlaceholder = '1';
            target.src = 'https://placehold.co/300x450/141414/8b5cf6?text=NUI+PHIM';
          }
        }}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          objectPosition: 'center center',
          display: 'block',
        }}
      />

      {/* Top Metadata Labels */}
      <div
        style={{
          position: 'absolute',
          top: '8px',
          left: '8px',
          right: '8px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: '6px',
          zIndex: 2,
          pointerEvents: 'none',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
          {movie.quality ? (
            <span
              style={{
                background: 'rgba(139, 92, 246, 0.92)',
                color: '#fff',
                padding: '2px 7px',
                borderRadius: '5px',
                fontSize: '0.65rem',
                fontWeight: 800,
                letterSpacing: '0.3px',
                boxShadow: '0 2px 8px rgba(0,0,0,0.55)',
              }}
            >
              {movie.quality}
            </span>
          ) : null}

          <span
            className={`fp-audio-badge ${
              audioBadge.kind === 'dub' ? 'fp-audio-badge--dub' : 'fp-audio-badge--sub'
            }`}
          >
            {audioBadge.label}
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-end', maxWidth: '62%' }}>
          {movie.episode_current ? (
            <span
              style={{
                background: 'rgba(10, 10, 16, 0.82)',
                backdropFilter: 'blur(6px)',
                border: '1px solid rgba(255,255,255,0.14)',
                color: '#e9d5ff',
                padding: '2px 7px',
                borderRadius: '5px',
                fontSize: '0.65rem',
                fontWeight: 700,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                maxWidth: '100%',
              }}
            >
              {movie.episode_current}
            </span>
          ) : null}

          <span
            title={sourceTooltip}
            style={{
              background: isMultiSource ? 'rgba(16, 185, 129, 0.92)' : 'rgba(20, 20, 30, 0.88)',
              border: isMultiSource ? '1px solid rgba(110, 231, 183, 0.55)' : '1px solid rgba(255,255,255,0.18)',
              color: isMultiSource ? '#ecfdf5' : '#e4e4e7',
              padding: '2px 6px',
              borderRadius: '5px',
              fontSize: '0.6rem',
              fontWeight: 800,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              maxWidth: '100%',
              boxShadow: '0 2px 6px rgba(0,0,0,0.5)',
            }}
          >
            {visibleSourceLabel}
          </span>
        </div>
      </div>

      {/* Bottom Gradient Caption */}
      <div
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          padding: '38px 10px 10px',
          background:
            'linear-gradient(180deg, transparent 0%, rgba(10,10,16,0.72) 38%, rgba(10,10,16,0.98) 100%)',
          zIndex: 3,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
        }}
      >
        <div
          style={{
            fontSize: '0.86rem',
            fontWeight: 700,
            color: '#fff',
            lineHeight: 1.3,
            marginBottom: '4px',
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
            textShadow: '0 2px 8px rgba(0,0,0,0.9)',
          }}
          title={movie.name}
        >
          {movie.name}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '0.72rem',
            color: 'rgba(212, 212, 224, 0.78)',
            fontWeight: 500,
          }}
        >
          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '75%' }}>
            {movie.origin_name || movie.category?.[0]?.name || 'Phim HD'}
          </span>
          {movie.year && <span style={{ color: '#9ca3af', fontVariantNumeric: 'tabular-nums' }}>{movie.year}</span>}
        </div>
      </div>
    </Link>
  );
}

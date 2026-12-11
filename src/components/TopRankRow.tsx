'use client';

import React, { useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MovieItem } from '@/types/movie';
import { getImageUrl } from '@/lib/api';
import { useDraggableScroll } from '@/hooks/useDraggableScroll';

interface TopRankRowProps {
  title: string;
  movies: MovieItem[];
}

export default function TopRankRow({ title, movies }: TopRankRowProps) {
  const router = useRouter();
  const prefetchedSlugsRef = useRef<Set<string>>(new Set());
  const { ref: sliderRef, scroll, isGrabbing } = useDraggableScroll<HTMLDivElement>();

  if (!movies || movies.length === 0) return null;

  const top10 = movies.slice(0, 10);

  return (
    <section className="row row--top10" id="section-top10">
      <div className="row__header">
        <h2 className="row__title">{title}</h2>
        <div className="row__pagination-dots">
          <span className="row__dot active" />
          <span className="row__dot" />
        </div>
      </div>

      <div className="row__slider-wrap">
        <button
          className="row__arrow row__arrow--left"
          type="button"
          aria-label="Previous"
          onClick={() => scroll('left')}
        >
          <i className="fas fa-chevron-left"></i>
        </button>

        <div
          ref={sliderRef}
          className="row__slider"
          style={{
            overflowX: 'auto',
            scrollBehavior: 'smooth',
            WebkitOverflowScrolling: 'touch',
            cursor: isGrabbing ? 'grabbing' : 'grab',
            userSelect: 'none',
          }}
        >
          <div className="row__track" style={{ display: 'flex', gap: 12 }}>
            {top10.map((movie, idx) => {
              const rank = idx + 1;
              const poster = getImageUrl(movie.poster_url || movie.thumb_url);
              const shortNamesMap: Record<string, string> = {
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
              const srcList = Array.isArray(movie.sources) && movie.sources.length > 0 ? movie.sources : ['kkphim'];
              const labels = srcList.map((s) => shortNamesMap[s] || s);
              const sourceLabel =
                labels.length <= 2 ? labels.join(' · ') : `${labels.slice(0, 2).join(' · ')} +${labels.length - 2}`;

              return (
                <Link
                  key={`${movie.slug || 'top'}-${idx}`}
                  href={`/xem-phim/${movie.slug}`}
                  prefetch={false}
                  onMouseEnter={() => {
                    if (movie.slug && !prefetchedSlugsRef.current.has(movie.slug)) {
                      prefetchedSlugsRef.current.add(movie.slug);
                      router.prefetch(`/xem-phim/${movie.slug}`);
                      fetch(`/api/source?slug=${encodeURIComponent(movie.slug)}&preload=1`).catch(() => {});
                    }
                  }}
                  onPointerDown={() => {
                    if (movie.slug && !prefetchedSlugsRef.current.has(movie.slug)) {
                      prefetchedSlugsRef.current.add(movie.slug);
                      router.prefetch(`/xem-phim/${movie.slug}`);
                      fetch(`/api/source?slug=${encodeURIComponent(movie.slug)}&preload=1`).catch(() => {});
                    }
                  }}
                  className="top10-card"
                  style={{ textDecoration: 'none', position: 'relative' }}
                >
                  <div className="top10-card__number">{rank}</div>
                  <img
                    className="top10-card__poster"
                    src={poster}
                    alt={movie.name}
                    loading={idx < 4 ? 'eager' : 'lazy'}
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
                        target.src = 'https://placehold.co/300x450/141414/e50914?text=NUI+PHIM';
                      }
                    }}
                    style={{ objectFit: 'cover', objectPosition: 'center center' }}
                  />
                  <span
                    title={`Nguồn phim: ${labels.join(', ')}`}
                    style={{
                      position: 'absolute',
                      top: 8,
                      right: 8,
                      zIndex: 4,
                      background:
                        srcList.length >= 2
                          ? 'rgba(16, 185, 129, 0.92)'
                          : 'rgba(15, 15, 22, 0.88)',
                      border: '1px solid rgba(255,255,255,0.2)',
                      color: '#fff',
                      padding: '2px 6px',
                      borderRadius: '5px',
                      fontSize: '0.6rem',
                      fontWeight: 800,
                      maxWidth: '72%',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {sourceLabel}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>

        <button
          className="row__arrow row__arrow--right"
          type="button"
          aria-label="Next"
          onClick={() => scroll('right')}
        >
          <i className="fas fa-chevron-right"></i>
        </button>
      </div>
    </section>
  );
}

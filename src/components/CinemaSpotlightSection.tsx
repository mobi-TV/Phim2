'use client';

import React, { useState, useRef, useCallback, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MovieItem } from '@/types/movie';
import { getImageUrl } from '@/lib/api';
import { useMyList } from '@/hooks/useMyList';

interface CinemaSpotlightSectionProps {
  id: string;
  title: string;
  viewAllLink?: string;
  movies: MovieItem[];
}

function getBackdropUrl(movie: MovieItem): string {
  const raw = movie.thumb_url || movie.poster_url || '';
  const resolved = getImageUrl(raw);
  if (resolved.includes('image.tmdb.org/t/p/')) {
    return resolved.replace(/\/t\/p\/(w300|w400|w500|w780)\//i, '/t/p/w1280/');
  }
  return resolved;
}

function getPosterUrl(movie: MovieItem): string {
  return getImageUrl(movie.poster_url || movie.thumb_url || '');
}

export default function CinemaSpotlightSection({
  id,
  title,
  viewAllLink,
  movies,
}: CinemaSpotlightSectionProps) {
  const router = useRouter();
  const { isInMyList, toggleMyList } = useMyList();
  const prefetchedRef = useRef<Set<string>>(new Set());
  const stripTrackRef = useRef<HTMLDivElement>(null);

  const items = movies.slice(0, 12);
  const [activeIdx, setActiveIdx] = useState(0);
  const [backdropFallbackIdx, setBackdropFallbackIdx] = useState<Record<number, number>>({});

  useEffect(() => {
    if (activeIdx >= items.length && items.length > 0) {
      setActiveIdx(0);
    }
  }, [activeIdx, items.length]);

  const prefetchMovie = useCallback(
    (slug: string) => {
      if (!slug || prefetchedRef.current.has(slug)) return;
      prefetchedRef.current.add(slug);
      router.prefetch(`/xem-phim/${slug}`);
      fetch(`/api/source?slug=${encodeURIComponent(slug)}&preload=1`).catch(() => {});
    },
    [router]
  );

  if (!items || items.length === 0) return null;

  const activeMovie = items[activeIdx] || items[0];
  const saved = isInMyList(activeMovie.slug);

  const fallbackStage = backdropFallbackIdx[activeIdx] || 0;
  const primaryBackdrop = getBackdropUrl(activeMovie);
  const secondaryPoster = getPosterUrl(activeMovie);
  const activeBackdropSrc = fallbackStage === 0 ? primaryBackdrop : secondaryPoster;

  const qualityLabel = (activeMovie.quality || 'FHD').toUpperCase();
  const ratingText =
    typeof activeMovie.rating === 'number' && activeMovie.rating > 0
      ? activeMovie.rating.toFixed(1)
      : '';
  const episodeLabel = activeMovie.episode_current?.trim() || activeMovie.lang?.trim() || '';
  const durationLabel = activeMovie.time?.trim() || '';
  const genres = Array.isArray(activeMovie.category) ? activeMovie.category.slice(0, 5) : [];

  const handleSelectMovie = (idx: number) => {
    setActiveIdx(idx);
    const chosen = items[idx];
    if (chosen?.slug) {
      prefetchMovie(chosen.slug);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      handleSelectMovie((activeIdx + 1) % items.length);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      handleSelectMovie((activeIdx - 1 + items.length) % items.length);
    }
  };

  const handleToggleFavorite = () => {
    toggleMyList({
      slug: activeMovie.slug,
      name: activeMovie.name,
      origin_name: activeMovie.origin_name,
      poster_url: activeMovie.poster_url,
      thumb_url: activeMovie.thumb_url,
      quality: activeMovie.quality,
      lang: activeMovie.lang,
      episode_current: activeMovie.episode_current,
      year: activeMovie.year,
    });
  };

  return (
    <section
      className="spotlight-section"
      id={id}
      aria-label={title}
      onKeyDown={handleKeyDown}
    >
      {/* Header Row: Title + Circular Chevron Link */}
      <div className="spotlight-header">
        {viewAllLink ? (
          <Link href={viewAllLink} prefetch={false} className="spotlight-header__link">
            <h2 className="spotlight-header__title">{title}</h2>
            <span className="spotlight-header__circle" aria-hidden="true">
              <i className="fas fa-chevron-right"></i>
            </span>
          </Link>
        ) : (
          <h2 className="spotlight-header__title">{title}</h2>
        )}
      </div>

      {/* Main Rounded Showcase Card + Overlapping Poster Strip */}
      <div className="spotlight-wrap">
        <div className="spotlight-stage">
          {/* Right-side High-Res Backdrop Artwork */}
          <div className="spotlight-backdrop" key={`${activeMovie.slug}-${activeIdx}`}>
            {fallbackStage < 2 && activeBackdropSrc ? (
              <img
                src={activeBackdropSrc}
                alt={activeMovie.name}
                className="spotlight-backdrop__img"
                referrerPolicy="no-referrer"
                decoding="async"
                loading="eager"
                onError={() => {
                  setBackdropFallbackIdx((prev) => ({
                    ...prev,
                    [activeIdx]: (prev[activeIdx] || 0) + 1,
                  }));
                }}
              />
            ) : (
              <div className="spotlight-backdrop__fallback" aria-hidden="true" />
            )}
            <div className="spotlight-scrim" aria-hidden="true" />
          </div>

          {/* Left Info Column */}
          <div className="spotlight-info">
            <Link
              href={`/xem-phim/${activeMovie.slug}`}
              prefetch={false}
              onMouseEnter={() => prefetchMovie(activeMovie.slug)}
              className="spotlight-info__title-link"
            >
              <h3 className="spotlight-info__title">{activeMovie.name}</h3>
            </Link>

            {activeMovie.origin_name && (
              <p className="spotlight-info__origin">{activeMovie.origin_name}</p>
            )}

            {/* Metadata Specs Row */}
            <div className="spotlight-specs">
              {ratingText && (
                <span className="spotlight-spec spotlight-spec--rating">
                  <span className="spotlight-spec__im">IMDb</span>
                  <span>{ratingText}</span>
                </span>
              )}
              {qualityLabel && (
                <span className="spotlight-spec spotlight-spec--quality">{qualityLabel}</span>
              )}
              {activeMovie.year ? (
                <span className="spotlight-spec">{activeMovie.year}</span>
              ) : null}
              {durationLabel && (
                <span className="spotlight-spec">{durationLabel}</span>
              )}
              {episodeLabel && (
                <span className="spotlight-spec">{episodeLabel}</span>
              )}
            </div>

            {/* Genre Links Row */}
            {genres.length > 0 && (
              <div className="spotlight-genres">
                {genres.map((cat) => (
                  <Link
                    key={cat.slug || cat.name}
                    href={cat.slug ? `/the-loai/${cat.slug}` : '/'}
                    prefetch={false}
                    className="spotlight-genre"
                  >
                    {cat.name}
                  </Link>
                ))}
              </div>
            )}

            {/* Action Buttons: Warm-Gold Play Circle + Heart/Info Split Capsule */}
            <div className="spotlight-actions">
              <Link
                href={`/xem-phim/${activeMovie.slug}`}
                prefetch={false}
                onMouseEnter={() => prefetchMovie(activeMovie.slug)}
                onPointerDown={() => prefetchMovie(activeMovie.slug)}
                className="spotlight-play-btn"
                aria-label={`Xem ngay ${activeMovie.name}`}
                title={`Xem ngay ${activeMovie.name}`}
              >
                <i className="fas fa-play"></i>
              </Link>

              <div className="spotlight-pill-group">
                <button
                  type="button"
                  onClick={handleToggleFavorite}
                  className={`spotlight-pill-btn${saved ? ' is-saved' : ''}`}
                  aria-label={saved ? 'Bỏ khỏi danh sách yêu thích' : 'Thêm vào yêu thích'}
                  title={saved ? 'Đã lưu vào yêu thích' : 'Thêm vào yêu thích'}
                >
                  <i className={saved ? 'fas fa-heart' : 'far fa-heart'}></i>
                </button>
                <span className="spotlight-pill-divider" aria-hidden="true" />
                <Link
                  href={`/phim/${activeMovie.slug}`}
                  prefetch={false}
                  className="spotlight-pill-btn"
                  aria-label={`Chi tiết phim ${activeMovie.name}`}
                  title="Thông tin chi tiết phim"
                >
                  <i className="fas fa-circle-info"></i>
                </Link>
              </div>
            </div>
          </div>
        </div>

        {/* Overlapping Centered Bottom Poster Strip */}
        <div className="spotlight-strip">
          <div className="spotlight-strip__track" ref={stripTrackRef} role="tablist" aria-label={`Danh sách ${title}`}>
            {items.map((movie, idx) => {
              const isActive = idx === activeIdx;
              const posterSrc = getPosterUrl(movie);
              return (
                <button
                  key={`${movie.slug || 'spot'}-${idx}`}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-label={movie.name}
                  title={movie.name}
                  onClick={() => handleSelectMovie(idx)}
                  onMouseEnter={() => prefetchMovie(movie.slug)}
                  className={`spotlight-poster-btn${isActive ? ' is-active' : ''}`}
                >
                  <img
                    src={posterSrc}
                    alt={movie.name}
                    loading={idx < 6 ? 'eager' : 'lazy'}
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      const target = e.currentTarget;
                      const fallback = movie.thumb_url ? getImageUrl(movie.thumb_url) : '';
                      if (fallback && !target.dataset.triedThumb && target.getAttribute('src') !== fallback) {
                        target.dataset.triedThumb = '1';
                        target.src = fallback;
                      } else if (!target.dataset.triedPlaceholder) {
                        target.dataset.triedPlaceholder = '1';
                        target.src = 'https://placehold.co/200x300/1b1e29/f3c969?text=PHIM';
                      }
                    }}
                  />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

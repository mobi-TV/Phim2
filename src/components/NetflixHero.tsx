'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import Link from 'next/link';
import { MovieItem } from '@/types/movie';
import { getImageUrl } from '@/lib/api';
import { useMyList } from '@/hooks/useMyList';

interface NetflixHeroProps {
  movies?: MovieItem[];
  movie?: MovieItem;
}

const BILLBOARD_MS = 7500;
const SEEN_STORAGE_KEY = 'nuiphim_hero_seen_v1';
const MIN_LANDSCAPE_RATIO = 1.32;
const MIN_SHARP_WIDTH = 750;

/** Fisher-Yates in-place shuffle returning a fresh array */
function shuffleIndices(indices: number[]): number[] {
  const arr = [...indices];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Build a non-repeating shuffle where the first element never equals avoidFirst */
function buildFreshCycle(length: number, avoidFirst?: number): number[] {
  const base = Array.from({ length }, (_, i) => i);
  if (length <= 1) return base;
  const shuffled = shuffleIndices(base);
  if (avoidFirst !== undefined && shuffled[0] === avoidFirst) {
    const swapIdx = 1 + Math.floor(Math.random() * (length - 1));
    [shuffled[0], shuffled[swapIdx]] = [shuffled[swapIdx], shuffled[0]];
  }
  return shuffled;
}

function readSeenSlugs(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(SEEN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

function writeSeenSlugs(slugs: string[]) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(slugs));
  } catch {
    // ignore storage quota errors
  }
}

export default function NetflixHero({ movies = [], movie }: NetflixHeroProps) {
  const rawHeroList = useMemo(() => {
    const raw = movies.length > 0 ? movies.slice(0, 15) : movie ? [movie] : [];
    const seen = new Set<string>();
    return raw.filter((m) => {
      const s = (m.slug || '').trim();
      if (!s || seen.has(s)) return false;
      seen.add(s);
      return true;
    });
  }, [movies, movie]);

  // Client-side guard: automatically exclude any slide whose image fails or isn't sharp landscape
  const [rejectedSlugs, setRejectedSlugs] = useState<Set<string>>(() => new Set());

  const heroList = useMemo(() => {
    if (rejectedSlugs.size === 0) return rawHeroList;
    const filtered = rawHeroList.filter((m) => !rejectedSlugs.has(m.slug));
    return filtered.length > 0 ? filtered : rawHeroList;
  }, [rawHeroList, rejectedSlugs]);

  const markRejected = useCallback((slug: string) => {
    setRejectedSlugs((prev) => {
      if (prev.has(slug)) return prev;
      const next = new Set(prev);
      next.add(slug);
      return next;
    });
  }, []);

  // Deterministic SSR order [0, 1, 2, ...] so initial HTML matches hydration cleanly;
  // shuffled into a non-repeating queue immediately after mount in useEffect.
  const defaultOrder = useMemo(() => heroList.map((_, i) => i), [heroList]);
  const [queue, setQueue] = useState<number[]>(defaultOrder);
  const [queuePos, setQueuePos] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [isTabHidden, setIsTabHidden] = useState(false);
  const [progress, setProgress] = useState(0);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const hasHydratedQueueRef = useRef(false);

  const { isInMyList, toggleMyList } = useMyList();

  // Initialize non-repeating queue on mount prioritizing unseen blockbusters across reloads
  useEffect(() => {
    if (heroList.length <= 1) {
      setQueue(heroList.map((_, i) => i));
      setQueuePos(0);
      return;
    }

    const seenSlugs = readSeenSlugs();
    const seenSet = new Set(seenSlugs);
    const unseenIdx: number[] = [];
    const seenIdx: number[] = [];

    heroList.forEach((m, idx) => {
      if (seenSet.has(m.slug)) seenIdx.push(idx);
      else unseenIdx.push(idx);
    });

    let initialQueue: number[];
    if (unseenIdx.length > 0) {
      initialQueue = [...shuffleIndices(unseenIdx), ...shuffleIndices(seenIdx)];
    } else {
      const lastSeenSlug = seenSlugs[seenSlugs.length - 1];
      const lastIdx = heroList.findIndex((m) => m.slug === lastSeenSlug);
      initialQueue = buildFreshCycle(heroList.length, lastIdx >= 0 ? lastIdx : undefined);
      writeSeenSlugs([]);
    }

    hasHydratedQueueRef.current = true;
    setQueue(initialQueue);
    setQueuePos(0);
    setProgress(0);
  }, [heroList]);

  // Pause auto-rotation cleanly when browser tab is hidden
  useEffect(() => {
    const onVisChange = () => setIsTabHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, []);

  const activeQueue = queue.length === heroList.length ? queue : defaultOrder;
  const safeQueuePos = activeQueue.length > 0 ? queuePos % activeQueue.length : 0;
  const currentMovieIndex = activeQueue[safeQueuePos] ?? 0;
  const currentMovie = heroList[currentMovieIndex];

  // Record displayed movie slug so navigating away & returning won't repeat immediately
  useEffect(() => {
    if (!hasHydratedQueueRef.current || !currentMovie?.slug || heroList.length <= 1) return;
    const prev = readSeenSlugs().filter((s) => s !== currentMovie.slug);
    prev.push(currentMovie.slug);
    const maxTracked = Math.max(1, heroList.length - 1);
    writeSeenSlugs(prev.slice(-maxTracked));
  }, [currentMovie?.slug, heroList.length]);

  const advanceNonRepeating = useCallback(() => {
    if (heroList.length <= 1) return;
    setQueuePos((prevPos) => {
      const nextPos = prevPos + 1;
      if (nextPos >= heroList.length) {
        const finishedMovieIdx = activeQueue[prevPos];
        const nextCycle = buildFreshCycle(heroList.length, finishedMovieIdx);
        setQueue(nextCycle);
        return 0;
      }
      return nextPos;
    });
    setProgress(0);
  }, [heroList.length, activeQueue]);

  useEffect(() => {
    if (heroList.length <= 1 || isPaused || isTabHidden) return;
    const interval = 100;
    const step = (interval / BILLBOARD_MS) * 100;

    const timer = setInterval(() => {
      setProgress((prev) => {
        if (prev >= 100) {
          advanceNonRepeating();
          return 0;
        }
        return prev + step;
      });
    }, interval);

    return () => clearInterval(timer);
  }, [heroList.length, isPaused, isTabHidden, advanceNonRepeating]);

  const goPrev = () => {
    if (heroList.length <= 1) return;
    setQueuePos((pos) => (pos - 1 + activeQueue.length) % activeQueue.length);
    setProgress(0);
  };

  const goNext = () => {
    advanceNonRepeating();
  };

  const selectQueuePos = (targetQueuePos: number) => {
    setQueuePos(targetQueuePos);
    setProgress(0);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    setTouchStartX(e.touches[0].clientX);
    setIsPaused(true);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    setIsPaused(false);
    if (touchStartX === null) return;
    const diff = touchStartX - e.changedTouches[0].clientX;
    if (Math.abs(diff) > 40) {
      if (diff > 0) goNext();
      else goPrev();
    }
    setTouchStartX(null);
  };

  const handleHeroImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    if (!currentMovie || heroList.length <= 1) return;
    const img = e.currentTarget;
    const w = img.naturalWidth || 0;
    const h = img.naturalHeight || 0;
    if (w > 0 && h > 0) {
      const ratio = w / h;
      if (ratio < MIN_LANDSCAPE_RATIO || w < MIN_SHARP_WIDTH) {
        markRejected(currentMovie.slug);
      }
    }
  };

  const handleHeroImageError = () => {
    if (!currentMovie || heroList.length <= 1) return;
    markRejected(currentMovie.slug);
  };

  if (!currentMovie) return null;

  const backdrop = getImageUrl(currentMovie.thumb_url || currentMovie.poster_url);
  const isSaved = isInMyList(currentMovie.slug);

  // Build visible window of 6 thumbnails following the non-repeating queue order
  const maxVisibleThumbs = 6;
  const thumbStart =
    activeQueue.length <= maxVisibleThumbs
      ? 0
      : Math.min(
          Math.max(0, safeQueuePos - 1),
          Math.max(0, activeQueue.length - maxVisibleThumbs)
        );
  const visibleThumbQueuePositions = activeQueue
    .slice(thumbStart, thumbStart + maxVisibleThumbs)
    .map((movieIdx, offset) => ({
      movie: heroList[movieIdx],
      qPos: thumbStart + offset,
    }))
    .filter((entry) => Boolean(entry.movie));

  const pad2 = (n: number) => String(n).padStart(2, '0');
  const genresList =
    currentMovie.category && currentMovie.category.length > 0
      ? currentMovie.category.slice(0, 3).map((c) => c.name)
      : [];
  const countriesList =
    currentMovie.country && currentMovie.country.length > 0
      ? currentMovie.country.slice(0, 1).map((c) => c.name)
      : [];
  const genresText =
    genresList.length > 0
      ? [...genresList, ...countriesList].join(' • ')
      : currentMovie.origin_name || 'Phim Bom Tấn Tuyển Chọn';

  const durationOrEp = currentMovie.time || currentMovie.episode_current || 'Full HD';
  const cleanSynopsis = currentMovie.content
    ? currentMovie.content.replace(/<[^>]*>?/gm, '').trim()
    : `Khám phá siêu phẩm ${currentMovie.name} (${currentMovie.origin_name || currentMovie.year || '2026'}) đang dẫn đầu bảng xếp hạng với hình ảnh sắc nét tại Núi Phim.`;

  const displayRank = currentMovie.heroRank || currentMovieIndex + 1;
  const displayChartTag =
    currentMovie.chartTag || (currentMovie.chieurap ? 'BOM TẤN CHIẾU RẠP' : 'TOP BXH MỚI NHẤT');

  return (
    <header
      className="fp-hero"
      id="billboard"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Full-bleed Sharp Landscape Backdrop */}
      <div className="fp-hero__bg" key={currentMovie.slug}>
        <img
          src={backdrop}
          alt={currentMovie.name}
          className="fp-hero__bg-img"
          referrerPolicy="no-referrer"
          decoding="async"
          fetchPriority="high"
          onLoad={handleHeroImageLoad}
          onError={handleHeroImageError}
        />
      </div>

      {/* Cinematic Directional Vignette (protects left text legibility while keeping artwork vivid) */}
      <div className="fp-hero__scrim" />

      {/* Left / Right Navigation Chevrons */}
      {heroList.length > 1 && (
        <>
          <button
            type="button"
            className="fp-hero__arrow fp-hero__arrow--left"
            aria-label="Phim trước"
            onClick={goPrev}
          >
            <i className="fas fa-chevron-left"></i>
          </button>
          <button
            type="button"
            className="fp-hero__arrow fp-hero__arrow--right"
            aria-label="Phim tiếp theo"
            onClick={goNext}
          >
            <i className="fas fa-chevron-right"></i>
          </button>
        </>
      )}

      {/* Compact Bottom-Left Showcase Card */}
      <div className="fp-hero__center">
        {/* Top Chart & Blockbuster Rank Eyebrow */}
        <div className="fp-hero__rank-row">
          <span className="fp-hero__rank-badge">
            <i className="fas fa-fire"></i> TOP #{displayRank} BXH
          </span>
          <span className="fp-hero__chart-tag">
            <i className="fas fa-crown"></i> {displayChartTag}
          </span>
        </div>

        <h1 className="fp-hero__title" id="billboard-title">
          {currentMovie.name}
        </h1>

        {/* Compact Meta Line: Rating / Quality / Year / Language */}
        <div className="fp-hero__meta">
          {typeof currentMovie.rating === 'number' && currentMovie.rating > 0 && (
            <span className="fp-hero__meta-item fp-hero__meta-item--rating">
              <i className="fas fa-star"></i> {currentMovie.rating.toFixed(1)}
            </span>
          )}
          <span className="fp-hero__meta-item fp-hero__meta-item--gold">
            <i className="fas fa-bolt"></i> {currentMovie.quality || 'FHD'}
          </span>
          <span className="fp-hero__meta-item fp-hero__meta-item--year">
            {currentMovie.year || '2026'}
          </span>
          <span className="fp-hero__meta-item fp-hero__meta-item--lang">
            {currentMovie.lang || 'Vietsub'}
          </span>
        </div>

        {/* Duration • Genres */}
        <div className="fp-hero__subline">
          <span>{durationOrEp}</span>
          <span className="fp-hero__dot-sep">•</span>
          <span>{genresText}</span>
        </div>

        {/* Synopsis */}
        <p className="fp-hero__desc" id="billboard-desc">
          {cleanSynopsis}
        </p>

        {/* Primary CTA Row */}
        <div className="fp-hero__actions">
          <Link
            href={`/xem-phim/${currentMovie.slug}`}
            prefetch={true}
            className="fp-hero__play-btn"
            id="billboard-play"
          >
            <i className="fas fa-play"></i>
            <span>XEM NGAY</span>
          </Link>

          <button
            type="button"
            className={`fp-hero__bookmark-btn ${isSaved ? 'saved' : ''}`}
            aria-label={isSaved ? 'Đã lưu vào tủ phim' : 'Lưu vào tủ phim'}
            title={isSaved ? 'Đã lưu vào tủ phim' : 'Lưu vào tủ phim'}
            onClick={() =>
              toggleMyList({
                slug: currentMovie.slug,
                name: currentMovie.name,
                origin_name: currentMovie.origin_name || '',
                poster_url: currentMovie.poster_url || '',
                thumb_url: currentMovie.thumb_url || '',
                quality: currentMovie.quality || '',
                lang: currentMovie.lang || '',
                episode_current: currentMovie.episode_current || '',
                year: currentMovie.year || 0,
              })
            }
          >
            <i className={`fas ${isSaved ? 'fa-bookmark' : 'fa-plus'}`}></i>
          </button>
        </div>
      </div>

      {/* Bottom-Right Thumbnail Strip + Counter */}
      {heroList.length > 1 && (
        <div className="fp-hero__thumbs-panel">
          <div className="fp-hero__counter-row">
            <span className="fp-hero__counter">
              <strong>{pad2(safeQueuePos + 1)}</strong>
              <span> / {pad2(heroList.length)}</span>
            </span>
            <div className="fp-hero__progress-track">
              <div
                className="fp-hero__progress-fill"
                style={{ width: `${Math.min(100, Math.max(8, progress))}%` }}
              />
            </div>
          </div>

          <div className="fp-hero__thumbs">
            {visibleThumbQueuePositions.map(({ movie: m, qPos }) => {
              const isActive = qPos === safeQueuePos;
              const thumbSrc = getImageUrl(m.thumb_url || m.poster_url);
              return (
                <button
                  key={`${m.slug}-${qPos}`}
                  type="button"
                  className={`fp-hero__thumb ${isActive ? 'active' : ''}`}
                  aria-label={`Xem ${m.name}`}
                  title={`#${m.heroRank || qPos + 1} • ${m.name}`}
                  onClick={() => selectQueuePos(qPos)}
                >
                  <img src={thumbSrc} alt={m.name} referrerPolicy="no-referrer" />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </header>
  );
}

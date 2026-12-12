'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { MovieItem } from '@/types/movie';
import NetflixMovieCard from './NetflixMovieCard';
import { useDraggableScroll } from '@/hooks/useDraggableScroll';
import { CatalogEnrichTarget, clientEnrichMissingSources } from '@/lib/clientCatalogEnricher';

interface NetflixRowProps {
  title: string;
  viewAllLink?: string;
  movies: MovieItem[];
  enrichTarget?: CatalogEnrichTarget;
}

export default function NetflixRow({ title, viewAllLink, movies, enrichTarget }: NetflixRowProps) {
  const { ref: sliderRef, scroll, isGrabbing } = useDraggableScroll<HTMLDivElement>();
  const [displayMovies, setDisplayMovies] = useState<MovieItem[]>(movies);

  useEffect(() => {
    setDisplayMovies(movies);
  }, [movies]);

  useEffect(() => {
    if (!enrichTarget || !movies || movies.length === 0) return;
    let cancelled = false;
    clientEnrichMissingSources(movies, enrichTarget)
      .then((enriched) => {
        if (!cancelled && enriched && enriched.length > 0) {
          setDisplayMovies(enriched);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [movies, enrichTarget]);

  if (!displayMovies || displayMovies.length === 0) return null;

  return (
    <section className="row">
      <div className="row__header">
        {viewAllLink ? (
          <Link href={viewAllLink} prefetch={false} className="row__title">
            {title} <i className="fas fa-chevron-right" style={{ fontSize: '0.8rem' }}></i>
          </Link>
        ) : (
          <h2 className="row__title">{title}</h2>
        )}
        <div className="row__pagination-dots">
          <span className="row__dot active" />
          <span className="row__dot" />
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
          <div className="row__track" style={{ display: 'flex', gap: 10 }}>
            {displayMovies.map((movie, idx) => (
              <NetflixMovieCard key={`${movie.slug || 'movie'}-${idx}`} movie={movie} />
            ))}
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

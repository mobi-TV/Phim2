'use client';

import React, { useEffect, useState } from 'react';
import { MovieItem } from '@/types/movie';
import BrowseMoviesView from '@/components/BrowseMoviesView';
import { clientFetchFiml4kCatalog } from '@/lib/fiml4kClientBridge';

interface Film4kCatalogSectionProps {
  title: string;
  initialMovies: MovieItem[];
  initialTotalItems: number;
  currentPage: number;
  initialTotalPages: number;
  basePath: string;
  initialSort?: string;
  initialYear?: string;
  initialLang?: string;
}

/**
 * Client wrapper for Kho Phim Film4K Ultra HD (`/danh-sach/kho-film4k`).
 * - When SSR succeeds (e.g. AI Studio / unblocked server), renders SSR movies immediately with zero delay.
 * - When SSR returns 0 items (e.g. deployed on Vercel/AWS where `fiml4k.fun` blocks datacenter IPs),
 *   automatically loads the catalog directly from the viewer's residential browser IP via the Origin:null bridge.
 */
export default function Film4kCatalogSection({
  title,
  initialMovies,
  initialTotalItems,
  currentPage,
  initialTotalPages,
  basePath,
  initialSort,
  initialYear,
  initialLang,
}: Film4kCatalogSectionProps) {
  const [movies, setMovies] = useState<MovieItem[]>(initialMovies);
  const [totalItems, setTotalItems] = useState<number>(initialTotalItems);
  const [totalPages, setTotalPages] = useState<number>(initialTotalPages);
  const [loadingClient, setLoadingClient] = useState<boolean>(initialMovies.length === 0);

  useEffect(() => {
    setMovies(initialMovies);
    setTotalItems(initialTotalItems);
    setTotalPages(initialTotalPages);

    if (initialMovies.length > 0) {
      setLoadingClient(false);
      return;
    }

    let cancelled = false;
    setLoadingClient(true);

    clientFetchFiml4kCatalog({
      page: currentPage,
      limit: 24,
      timeoutMs: 9500,
    })
      .then((res) => {
        if (cancelled) return;
        if (res.items.length > 0) {
          setMovies(res.items);
          setTotalItems(res.total || res.items.length);
          setTotalPages(Math.max(1, res.totalPages || 1));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingClient(false);
      });

    return () => {
      cancelled = true;
    };
  }, [initialMovies, initialTotalItems, initialTotalPages, currentPage]);

  return (
    <section className="browse" id="browse" style={{ display: 'block', paddingTop: 84 }}>
      <div
        style={{
          padding: '16px var(--row-pad, 24px) 6px',
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
        }}
      >
        <h1 className="browse__hero-title" id="browse-title" style={{ fontSize: '1.85rem', marginBottom: 0 }}>
          {title}
        </h1>
        <p className="browse__hero-count" id="browse-count" style={{ margin: 0 }}>
          {loadingClient ? 'Đang tải kho Film4K...' : `Tổng cộng ${totalItems} bộ phim`}
        </p>
      </div>

      {loadingClient && movies.length === 0 ? (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))',
            gap: '18px',
            padding: '24px var(--row-pad, 24px)',
          }}
        >
          {Array.from({ length: 12 }).map((_, i) => (
            <div
              key={i}
              style={{
                aspectRatio: '2 / 3',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, rgba(255,255,255,0.05), rgba(255,255,255,0.02))',
                border: '1px solid rgba(255,255,255,0.06)',
              }}
            />
          ))}
        </div>
      ) : (
        <BrowseMoviesView
          initialMovies={movies}
          currentPage={currentPage}
          totalPages={totalPages}
          basePath={basePath}
          initialSort={initialSort}
          initialYear={initialYear}
          initialLang={initialLang}
        />
      )}
    </section>
  );
}

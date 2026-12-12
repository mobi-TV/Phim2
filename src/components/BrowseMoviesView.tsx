'use client';

import React, { useState, useMemo, useEffect } from 'react';
import { MovieItem } from '@/types/movie';
import { getMovieAudioType } from '@/lib/api';
import BrowseCard from '@/components/BrowseCard';
import { Pagination } from '@/components/Pagination';
import { CatalogEnrichTarget, clientEnrichMissingSources } from '@/lib/clientCatalogEnricher';

interface BrowseMoviesViewProps {
  initialMovies: MovieItem[];
  currentPage: number;
  totalPages: number;
  basePath: string;
  initialSort?: string;
  initialYear?: string;
  initialLang?: string;
  enrichTarget?: CatalogEnrichTarget;
}

export default function BrowseMoviesView({
  initialMovies,
  currentPage,
  totalPages,
  basePath,
  initialSort = 'default',
  initialYear = 'all',
  initialLang = 'all',
  enrichTarget,
}: BrowseMoviesViewProps) {
  const [sortBy, setSortBy] = useState<string>(initialSort);
  const [yearFilter, setYearFilter] = useState<string>(initialYear);
  const [langFilter, setLangFilter] = useState<string>(initialLang);
  const [sourceMovies, setSourceMovies] = useState<MovieItem[]>(initialMovies);

  useEffect(() => {
    setSourceMovies(initialMovies);
  }, [initialMovies]);

  useEffect(() => {
    if (!enrichTarget || !initialMovies || initialMovies.length === 0) return;
    let cancelled = false;
    clientEnrichMissingSources(initialMovies, { ...enrichTarget, page: currentPage })
      .then((enriched) => {
        if (!cancelled && enriched && enriched.length > 0) {
          setSourceMovies(enriched);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [initialMovies, enrichTarget, currentPage]);

  // Sync state if props change (e.g. Navigation)
  useEffect(() => {
    setSortBy(initialSort || 'default');
    setYearFilter(initialYear || 'all');
    setLangFilter(initialLang || 'all');
  }, [initialSort, initialYear, initialLang]);

  // Update browser URL query params without reloading
  const updateUrl = (newSort: string, newYear: string, newLang: string) => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      if (newSort && newSort !== 'default') {
        url.searchParams.set('sort', newSort);
      } else {
        url.searchParams.delete('sort');
      }

      if (newYear && newYear !== 'all') {
        url.searchParams.set('year', newYear);
      } else {
        url.searchParams.delete('year');
      }

      if (newLang && newLang !== 'all') {
        url.searchParams.set('lang', newLang);
      } else {
        url.searchParams.delete('lang');
      }

      window.history.replaceState(null, '', url.toString());
    } catch {}
  };

  const handleSortChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    setSortBy(val);
    updateUrl(val, yearFilter, langFilter);
  };

  const handleYearChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    setYearFilter(val);
    updateUrl(sortBy, val, langFilter);
  };

  const handleLangChange = (val: string) => {
    setLangFilter(val);
    updateUrl(sortBy, yearFilter, val);
  };

  const handleReset = () => {
    setSortBy('default');
    setYearFilter('all');
    setLangFilter('all');
    updateUrl('default', 'all', 'all');
  };

  // Count audio types on current page for quick visibility
  const audioCounts = useMemo(() => {
    let dub = 0;
    let sub = 0;
    const seen = new Set<string>();
    for (const m of sourceMovies) {
      const slug = (m.slug || '').trim();
      if (slug && seen.has(slug)) continue;
      if (slug) seen.add(slug);
      if (getMovieAudioType(m) === 'thuyet-minh') dub++;
      else sub++;
    }
    return { dub, sub, total: dub + sub };
  }, [sourceMovies]);

  // Process movies based on filter & sort
  const displayedMovies = useMemo(() => {
    const seen = new Set<string>();
    let result = sourceMovies.filter((m) => {
      const slug = (m.slug || '').trim();
      if (!slug) return true;
      if (seen.has(slug)) return false;
      seen.add(slug);
      return true;
    });

    // 1. Filter by Audio / Subtitle (Thuyết Minh vs Phụ Đề Vietsub)
    if (langFilter === 'thuyet-minh') {
      result = result.filter((m) => getMovieAudioType(m) === 'thuyet-minh');
    } else if (langFilter === 'vietsub') {
      result = result.filter((m) => getMovieAudioType(m) === 'vietsub');
    }

    // 2. Filter by Year
    if (yearFilter !== 'all') {
      if (yearFilter === 'older') {
        result = result.filter((m) => (m.year ? m.year < 2020 : false));
      } else {
        const targetYear = parseInt(yearFilter, 10);
        result = result.filter((m) => m.year === targetYear);
      }
    }

    // 3. Sort
    switch (sortBy) {
      case 'name-asc':
      case 'name':
        result.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'vi'));
        break;
      case 'name-desc':
        result.sort((a, b) => (b.name || '').localeCompare(a.name || '', 'vi'));
        break;
      case 'year-desc':
      case 'year':
        result.sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
        break;
      case 'year-asc':
        result.sort((a, b) => (Number(a.year) || 9999) - (Number(b.year) || 9999));
        break;
      case 'default':
      default:
        break;
    }

    return result;
  }, [sourceMovies, sortBy, yearFilter, langFilter]);

  // Compute pagination basePath preserving sort & filter query params
  const paginationBasePath = useMemo(() => {
    const params = new URLSearchParams();
    if (sortBy && sortBy !== 'default') params.set('sort', sortBy);
    if (yearFilter && yearFilter !== 'all') params.set('year', yearFilter);
    if (langFilter && langFilter !== 'all') params.set('lang', langFilter);
    const queryString = params.toString();
    if (!queryString) return basePath;
    const sep = basePath.includes('?') ? '&' : '?';
    return `${basePath}${sep}${queryString}`;
  }, [basePath, sortBy, yearFilter, langFilter]);

  const isFiltered =
    (sortBy && sortBy !== 'default') ||
    (yearFilter && yearFilter !== 'all') ||
    (langFilter && langFilter !== 'all');

  return (
    <>
      {/* Toolbar with Interactive Thuyết Minh / Vietsub, Sắp xếp & Năm */}
      <div className="browse__toolbar" style={{ flexWrap: 'wrap', gap: '14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
          {/* Audio / Subtitle Segmented Filter */}
          <div className="fp-lang-filter" role="group" aria-label="Lọc theo Thuyết minh hoặc Phụ đề">
            <button
              type="button"
              onClick={() => handleLangChange('all')}
              className={`fp-lang-filter__btn ${langFilter === 'all' ? 'active' : ''}`}
            >
              Tất cả ({audioCounts.total})
            </button>
            <button
              type="button"
              onClick={() => handleLangChange('thuyet-minh')}
              className={`fp-lang-filter__btn fp-lang-filter__btn--dub ${
                langFilter === 'thuyet-minh' ? 'active' : ''
              }`}
            >
              <i className="fas fa-microphone-lines"></i>
              <span>Thuyết Minh ({audioCounts.dub})</span>
            </button>
            <button
              type="button"
              onClick={() => handleLangChange('vietsub')}
              className={`fp-lang-filter__btn fp-lang-filter__btn--sub ${
                langFilter === 'vietsub' ? 'active' : ''
              }`}
            >
              <i className="fas fa-closed-captioning"></i>
              <span>Chỉ Phụ Đề / Vietsub ({audioCounts.sub})</span>
            </button>
          </div>

          {/* Sort Dropdown */}
          <div className="browse__sort" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <label htmlFor="browse-sort" style={{ fontWeight: 600, color: 'var(--white, #fff)', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <i className="fas fa-arrow-down-wide-short" style={{ color: '#a855f7' }}></i>
              <span>Sắp xếp:</span>
            </label>
            <select
              id="browse-sort"
              className="browse__sort-select"
              value={sortBy}
              onChange={handleSortChange}
              style={{
                background: '#1a1a24',
                color: '#fff',
                border: '1px solid rgba(255,255,255,0.18)',
                borderRadius: '8px',
                padding: '6px 14px',
                fontSize: '0.85rem',
                cursor: 'pointer',
                outline: 'none',
              }}
            >
              <option value="default">Mặc định (Mới cập nhật)</option>
              <option value="name-asc">Tên A-Z</option>
              <option value="name-desc">Tên Z-A</option>
              <option value="year-desc">Năm mới nhất</option>
              <option value="year-asc">Năm cũ nhất</option>
            </select>
          </div>

          {/* Year Filter Dropdown */}
          <div className="browse__sort" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <label htmlFor="browse-year" style={{ fontWeight: 600, color: 'var(--white, #fff)', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <i className="fas fa-calendar-days" style={{ color: '#a855f7' }}></i>
              <span>Năm:</span>
            </label>
            <select
              id="browse-year"
              className="browse__sort-select"
              value={yearFilter}
              onChange={handleYearChange}
              style={{
                background: '#1a1a24',
                color: '#fff',
                border: '1px solid rgba(255,255,255,0.18)',
                borderRadius: '8px',
                padding: '6px 14px',
                fontSize: '0.85rem',
                cursor: 'pointer',
                outline: 'none',
              }}
            >
              <option value="all">Tất cả các năm</option>
              <option value="2026">Năm 2026</option>
              <option value="2025">Năm 2025</option>
              <option value="2024">Năm 2024</option>
              <option value="2023">Năm 2023</option>
              <option value="2022">Năm 2022</option>
              <option value="2021">Năm 2021</option>
              <option value="2020">Năm 2020</option>
              <option value="older">Trước năm 2020</option>
            </select>
          </div>

          {/* Reset Filters Button */}
          {isFiltered && (
            <button
              type="button"
              onClick={handleReset}
              style={{
                background: 'rgba(139, 61, 255, 0.16)',
                color: '#d8b4fe',
                border: '1px solid rgba(168, 85, 247, 0.4)',
                borderRadius: '8px',
                padding: '6px 12px',
                fontSize: '0.8rem',
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                transition: 'all 0.2s',
              }}
              title="Đặt lại bộ lọc và sắp xếp"
            >
              <i className="fas fa-rotate-left"></i>
              <span>Đặt lại</span>
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          {isFiltered && (
            <span style={{ fontSize: '0.82rem', color: '#c084fc', fontWeight: 600 }}>
              (Hiển thị {displayedMovies.length} phim)
            </span>
          )}
          <span className="browse__page-indicator" id="browse-page-indicator">
            Trang {currentPage} / {totalPages}
          </span>
        </div>
      </div>

      {/* Top Pagination */}
      <Pagination
        currentPage={currentPage}
        totalPages={totalPages}
        basePath={paginationBasePath}
        isTop={true}
      />

      {/* Movies Grid or Empty State */}
      {displayedMovies.length > 0 ? (
        <div className="browse__grid" id="browse-grid">
          {displayedMovies.map((movie, idx) => (
            <BrowseCard key={`${(movie.slug || 'movie').trim()}-${idx}`} movie={movie} />
          ))}
        </div>
      ) : (
        <div
          className="browse__empty"
          style={{
            textAlign: 'center',
            padding: '60px 20px',
            color: 'var(--t2, #a3a3a3)',
            background: 'rgba(255,255,255,0.02)',
            borderRadius: '12px',
            border: '1px dashed rgba(255,255,255,0.1)',
            margin: '20px var(--row-pad, 24px)',
          }}
        >
          <i className="fas fa-filter" style={{ fontSize: '2.5rem', marginBottom: '14px', color: '#666' }}></i>
          <p style={{ fontSize: '1.05rem', fontWeight: 700, color: '#fff', marginBottom: '8px' }}>
            Không có phim nào phù hợp với bộ lọc đã chọn ở trang này
          </p>
          <p style={{ fontSize: '0.85rem', marginBottom: '18px' }}>
            Vui lòng thử chuyển sang trang khác hoặc đặt lại bộ lọc Thuyết Minh / Vietsub.
          </p>
          <button
            type="button"
            onClick={handleReset}
            style={{
              background: 'linear-gradient(135deg, #8b3dff 0%, #6d28d9 100%)',
              color: '#fff',
              border: 'none',
              padding: '9px 22px',
              borderRadius: '20px',
              fontSize: '0.85rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Đặt lại bộ lọc
          </button>
        </div>
      )}

      {/* Bottom Pagination */}
      <Pagination
        currentPage={currentPage}
        totalPages={totalPages}
        basePath={paginationBasePath}
      />
    </>
  );
}

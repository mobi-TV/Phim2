'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Play,
  Clapperboard,
  Plus,
  Check,
  Bell,
  Star,
  Share2,
  ChevronRight,
  ChevronLeft,
  X,
} from 'lucide-react';
import { MovieItem, MovieServer } from '@/types/movie';
import { getImageUrl } from '@/lib/api';
import { useMyList } from '@/hooks/useMyList';
import { useWatchHistory } from '@/hooks/useWatchHistory';
import NetflixRow from '@/components/NetflixRow';

interface MovieDetailClientProps {
  movie: MovieItem;
  episodes: MovieServer[];
  relatedMovies: MovieItem[];
}

const AVATAR_GRADIENTS = [
  'linear-gradient(135deg, #4c1d95 0%, #7c3aed 100%)',
  'linear-gradient(135deg, #1e3a8a 0%, #3b82f6 100%)',
  'linear-gradient(135deg, #831843 0%, #db2777 100%)',
  'linear-gradient(135deg, #065f46 0%, #10b981 100%)',
  'linear-gradient(135deg, #78350f 0%, #d97706 100%)',
  'linear-gradient(135deg, #312e81 0%, #6366f1 100%)',
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getYouTubeEmbedUrl(url?: string): string | null {
  if (!url) return null;
  const match = url.match(
    /(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([a-zA-Z0-9_-]{11})/
  );
  if (match && match[1]) {
    return `https://www.youtube.com/embed/${match[1]}?autoplay=1&rel=0`;
  }
  return null;
}

export default function MovieDetailClient({
  movie,
  episodes,
  relatedMovies,
}: MovieDetailClientProps) {
  const router = useRouter();
  const { isInMyList, toggleMyList } = useMyList();
  const { getMovieProgress } = useWatchHistory();

  const [selectedServerIndex, setSelectedServerIndex] = useState(0);
  const [isFollowing, setIsFollowing] = useState(false);
  const [userRating, setUserRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [showRatingPopover, setShowRatingPopover] = useState(false);
  const [showTrailerModal, setShowTrailerModal] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const castTrackRef = useRef<HTMLDivElement>(null);

  const isSaved = isInMyList(movie.slug);
  const savedProgress = getMovieProgress(movie.slug);

  const currentServer = episodes[selectedServerIndex] || episodes[0];
  const serverEpisodes = currentServer?.server_data || [];

  const poster = getImageUrl(movie.poster_url || movie.thumb_url);
  const backdrop = getImageUrl(movie.thumb_url || movie.poster_url);
  const firstEpSlug = serverEpisodes[0]?.slug || 'tap-01';

  useEffect(() => {
    try {
      setIsFollowing(localStorage.getItem(`lphim_follow_${movie.slug}`) === '1');
      const r = localStorage.getItem(`lphim_rating_${movie.slug}`);
      setUserRating(r ? parseInt(r, 10) || 0 : 0);
    } catch {}
  }, [movie.slug]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 2200);
  };

  const handleBookmark = () => {
    toggleMyList({
      slug: movie.slug,
      name: movie.name,
      origin_name: movie.origin_name || '',
      poster_url: movie.poster_url || '',
      thumb_url: movie.thumb_url || '',
      quality: movie.quality || '',
      lang: movie.lang || '',
      episode_current: movie.episode_current || '',
      year: movie.year || 0,
    });
    showToast(isSaved ? 'Đã xóa khỏi Tủ phim' : 'Đã thêm vào Tủ phim');
  };

  const handleToggleFollow = () => {
    const next = !isFollowing;
    setIsFollowing(next);
    try {
      if (next) localStorage.setItem(`lphim_follow_${movie.slug}`, '1');
      else localStorage.removeItem(`lphim_follow_${movie.slug}`);
    } catch {}
    showToast(next ? 'Đã bật theo dõi tập mới' : 'Đã tắt theo dõi phim');
  };

  const handleRate = (stars: number) => {
    setUserRating(stars);
    setShowRatingPopover(false);
    try {
      localStorage.setItem(`lphim_rating_${movie.slug}`, String(stars));
    } catch {}
    showToast(`Bạn đã đánh giá ${stars}/5 sao`);
  };

  const handleShare = async () => {
    const url = typeof window !== 'undefined' ? window.location.href : '';
    try {
      if (navigator.clipboard && url) {
        await navigator.clipboard.writeText(url);
        showToast('Đã sao chép liên kết phim');
      }
    } catch {
      showToast('Không thể sao chép liên kết');
    }
  };

  const handleBack = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
    } else {
      router.push('/');
    }
  };

  const scrollCast = (dir: 'left' | 'right') => {
    if (!castTrackRef.current) return;
    castTrackRef.current.scrollBy({
      left: dir === 'right' ? 360 : -360,
      behavior: 'smooth',
    });
  };

  const playTargetUrl = `/xem-phim/${movie.slug}${
    savedProgress?.episode_slug
      ? `?tap=${savedProgress.episode_slug}`
      : `?tap=${firstEpSlug}`
  }`;

  const castMembers = useMemo(() => {
    const list: { name: string; role: string }[] = [];
    const seen = new Set<string>();
    const addPerson = (rawName: string, role: string) => {
      const clean = (rawName || '').trim();
      if (!clean || clean === 'Đang cập nhật' || seen.has(clean.toLowerCase())) return;
      seen.add(clean.toLowerCase());
      list.push({ name: clean, role });
    };

    if (Array.isArray(movie.director)) {
      movie.director.forEach((d) =>
        d.split(',').forEach((name) => addPerson(name, 'Đạo diễn'))
      );
    }
    if (Array.isArray(movie.actor)) {
      movie.actor.forEach((a) =>
        a.split(',').forEach((name) => addPerson(name, 'Diễn viên'))
      );
    }
    return list.slice(0, 16);
  }, [movie.director, movie.actor]);

  const primaryGenre = movie.category?.[0];
  const primaryCountry = movie.country?.[0];
  const isCompleted =
    movie.status === 'completed' ||
    (movie.episode_current || '').toLowerCase().includes('full') ||
    (movie.episode_current || '').toLowerCase().includes('hoàn tất');

  const trailerEmbed = getYouTubeEmbedUrl(movie.trailer_url);
  const cleanSynopsis = movie.content
    ? movie.content.replace(/<[^>]*>?/gm, '').trim()
    : 'Nội dung bộ phim đang được cập nhật.';

  return (
    <div className="fp-detail">
      {/* Full-Width Atmospheric Backdrop */}
      <div className="fp-detail__backdrop-wrap" aria-hidden="true">
        <div
          className="fp-detail__backdrop"
          style={{ backgroundImage: `url(${backdrop})` }}
        />
        <div className="fp-detail__backdrop-scrim" />
      </div>

      {/* Toast Feedback */}
      {toastMsg && (
        <div className="fp-toast" role="status">
          {toastMsg}
        </div>
      )}

      <div className="fp-detail__container">
        {/* Top Breadcrumb Bar (Matching Image 3) */}
        <div className="fp-detail__breadcrumb-bar">
          <button type="button" onClick={handleBack} className="fp-detail__back-btn">
            <ArrowLeft size={15} />
            <span>Quay lại</span>
          </button>

          <nav className="fp-detail__crumbs" aria-label="Breadcrumb">
            <Link href="/" prefetch={false}>
              Trang chủ
            </Link>
            {primaryGenre && (
              <>
                <span className="fp-detail__crumb-sep">›</span>
                <Link href={`/the-loai/${primaryGenre.slug}`} prefetch={false}>
                  {primaryGenre.name}
                </Link>
              </>
            )}
            {movie.year && (
              <>
                <span className="fp-detail__crumb-sep">›</span>
                <Link href={`/tim-kiem?q=${movie.year}`} prefetch={false}>
                  {movie.year}
                </Link>
              </>
            )}
            {primaryCountry && (
              <>
                <span className="fp-detail__crumb-sep">›</span>
                <Link href={`/quoc-gia/${primaryCountry.slug}`} prefetch={false}>
                  {primaryCountry.name}
                </Link>
              </>
            )}
            <span className="fp-detail__crumb-sep">›</span>
            <span className="fp-detail__crumb-current">{movie.slug}</span>
          </nav>
        </div>

        {/* 2-Column Hero Showcase: Left Info + Right Poster (Matching Image 3) */}
        <div className="fp-detail__hero">
          <div className="fp-detail__hero-left">
            <h1 className="fp-detail__title">{movie.name}</h1>

            {movie.origin_name && (
              <p className="fp-detail__origin">{movie.origin_name}</p>
            )}

            {/* Compact Meta Badges Row */}
            <div className="fp-detail__badges">
              <span className="fp-detail__badge fp-detail__badge--quality">
                {movie.quality || 'HD'}
              </span>
              <span className="fp-detail__badge fp-detail__badge--lang">
                <i className="fas fa-language"></i> {movie.lang || 'Vietsub'}
              </span>
              {movie.year && (
                <span className="fp-detail__badge fp-detail__badge--year">
                  {movie.year}
                </span>
              )}
              {userRating > 0 && (
                <span className="fp-detail__badge fp-detail__badge--star">
                  <Star size={12} fill="#facc15" color="#facc15" /> {userRating}/5
                </span>
              )}
            </div>

            {/* Action Buttons Row */}
            <div className="fp-detail__actions">
              <Link href={playTargetUrl} prefetch={true} className="fp-detail__play-btn">
                <Play size={17} fill="currentColor" />
                <span>
                  {savedProgress && savedProgress.current_time > 10
                    ? 'Xem tiếp'
                    : 'Xem phim'}
                </span>
              </Link>

              <button
                type="button"
                className="fp-detail__trailer-btn"
                onClick={() => setShowTrailerModal(true)}
              >
                <Clapperboard size={16} />
                <span>TRAILER</span>
              </button>

              <div className="fp-detail__icon-actions">
                <button
                  type="button"
                  onClick={handleBookmark}
                  className={`fp-detail__circle-action ${isSaved ? 'active' : ''}`}
                >
                  <span className="fp-detail__circle-icon">
                    {isSaved ? <Check size={17} /> : <Plus size={17} />}
                  </span>
                  <span className="fp-detail__circle-label">TỦ PHIM</span>
                </button>

                <button
                  type="button"
                  onClick={handleToggleFollow}
                  className={`fp-detail__circle-action ${isFollowing ? 'active' : ''}`}
                >
                  <span className="fp-detail__circle-icon">
                    <Bell size={16} />
                  </span>
                  <span className="fp-detail__circle-label">THEO DÕI</span>
                </button>

                <div style={{ position: 'relative' }}>
                  <button
                    type="button"
                    onClick={() => setShowRatingPopover((v) => !v)}
                    className={`fp-detail__circle-action ${userRating > 0 ? 'active' : ''}`}
                  >
                    <span className="fp-detail__circle-icon">
                      <Star size={16} fill={userRating > 0 ? 'currentColor' : 'none'} />
                    </span>
                    <span className="fp-detail__circle-label">ĐÁNH GIÁ</span>
                  </button>

                  {showRatingPopover && (
                    <div className="fp-detail__rating-pop">
                      <span className="fp-detail__rating-title">Đánh giá phim</span>
                      <div className="fp-detail__rating-stars">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <button
                            key={star}
                            type="button"
                            aria-label={`Đánh giá ${star} sao`}
                            onMouseEnter={() => setHoverRating(star)}
                            onMouseLeave={() => setHoverRating(0)}
                            onClick={() => handleRate(star)}
                            className="fp-detail__star-btn"
                          >
                            <Star
                              size={20}
                              fill={(hoverRating || userRating) >= star ? '#facc15' : 'none'}
                              color={(hoverRating || userRating) >= star ? '#facc15' : '#71717a'}
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleShare}
                  className="fp-detail__circle-action"
                >
                  <span className="fp-detail__circle-icon">
                    <Share2 size={16} />
                  </span>
                  <span className="fp-detail__circle-label">CHIA SẺ</span>
                </button>
              </div>
            </div>
          </div>

          {/* Right Poster Card */}
          <div className="fp-detail__hero-right">
            <div className="fp-detail__poster-card">
              <img
                src={poster}
                alt={movie.name}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  const target = e.currentTarget;
                  if (movie.thumb_url && target.src !== movie.thumb_url) {
                    target.src = movie.thumb_url;
                  } else {
                    target.src = 'https://placehold.co/300x450/141414/8b5cf6?text=LPHIM';
                  }
                }}
              />
            </div>
          </div>
        </div>

        {/* Full-Width Translucent Metadata Bar (Matching Image 3) */}
        <div className="fp-detail__meta-strip">
          <div className="fp-detail__meta-row">
            <div className="fp-detail__meta-group">
              <span className="fp-detail__meta-key">THỂ LOẠI:</span>
              <div className="fp-detail__meta-links">
                {movie.category && movie.category.length > 0 ? (
                  movie.category.map((cat, idx) => (
                    <Link
                      key={`${cat.id || cat.slug || 'cat'}-${idx}`}
                      href={`/the-loai/${cat.slug}`}
                      prefetch={false}
                      className="fp-detail__meta-chip"
                    >
                      {cat.name}
                    </Link>
                  ))
                ) : (
                  <span className="fp-detail__meta-chip">Phim Hay</span>
                )}
              </div>
            </div>

            <div className="fp-detail__meta-group">
              <span className="fp-detail__meta-key">QUỐC GIA:</span>
              <div className="fp-detail__meta-links">
                {movie.country && movie.country.length > 0 ? (
                  movie.country.map((c, idx) => (
                    <Link
                      key={`${c.id || c.slug || 'country'}-${idx}`}
                      href={`/quoc-gia/${c.slug}`}
                      prefetch={false}
                      className="fp-detail__meta-chip"
                    >
                      {c.name}
                    </Link>
                  ))
                ) : (
                  <span className="fp-detail__meta-chip">Quốc tế</span>
                )}
              </div>
            </div>
          </div>

          <div className="fp-detail__meta-divider" />

          <div className="fp-detail__meta-row fp-detail__meta-row--bottom">
            <div className="fp-detail__meta-facts">
              <span>
                Thời lượng: <strong>{movie.time || 'Đang cập nhật'}</strong>
              </span>
              <span className="fp-detail__fact-dot">·</span>
              <span>
                Số tập:{' '}
                <strong>
                  {movie.episode_current ||
                    (movie.episode_total ? `${movie.episode_total} tập` : 'Full')}
                </strong>
              </span>
            </div>

            <span className={`fp-detail__status ${isCompleted ? 'done' : 'ongoing'}`}>
              {isCompleted ? 'Đã hoàn thành' : 'Đang phát sóng'}
            </span>
          </div>
        </div>

        {/* DIỄN VIÊN THAM GIA (Cast & Director Carousel Matching Image 3) */}
        {castMembers.length > 0 && (
          <section className="fp-detail__section">
            <div className="fp-detail__section-head">
              <h2 className="fp-detail__section-title">DIỄN VIÊN THAM GIA</h2>
              <div className="fp-detail__cast-arrows">
                <button
                  type="button"
                  aria-label="Cuộn trái"
                  onClick={() => scrollCast('left')}
                  className="fp-detail__cast-arrow"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  aria-label="Cuộn phải"
                  onClick={() => scrollCast('right')}
                  className="fp-detail__cast-arrow"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>

            <div className="fp-detail__cast-track" ref={castTrackRef}>
              {castMembers.map((person, idx) => (
                <Link
                  key={`${person.name}-${idx}`}
                  href={`/tim-kiem?q=${encodeURIComponent(person.name)}`}
                  prefetch={false}
                  className="fp-detail__cast-card"
                >
                  <div
                    className="fp-detail__cast-avatar"
                    style={{
                      background: AVATAR_GRADIENTS[idx % AVATAR_GRADIENTS.length],
                    }}
                  >
                    <span>{getInitials(person.name)}</span>
                  </div>
                  <div className="fp-detail__cast-name">{person.name}</div>
                  <div className="fp-detail__cast-role">{person.role}</div>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Synopsis Section */}
        <section className="fp-detail__section">
          <h2 className="fp-detail__section-title">NỘI DUNG PHIM</h2>
          <p className="fp-detail__synopsis">{cleanSynopsis}</p>
        </section>

        {/* Episodes Grid Section */}
        {episodes && episodes.length > 0 && (
          <section className="fp-detail__episodes-box">
            <div className="fp-detail__episodes-head">
              <h2 className="fp-detail__section-title" style={{ margin: 0 }}>
                DANH SÁCH TẬP PHIM
              </h2>
              {episodes.length > 1 && (
                <div className="fp-detail__server-tabs">
                  {episodes.map((server, sIdx) => (
                    <button
                      key={`srv-${sIdx}`}
                      type="button"
                      onClick={() => setSelectedServerIndex(sIdx)}
                      className={`fp-detail__server-tab ${
                        selectedServerIndex === sIdx ? 'active' : ''
                      }`}
                    >
                      {server.server_name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="fp-detail__episodes-grid">
              {serverEpisodes.map((ep, eIdx) => {
                const isLastWatched = savedProgress?.episode_slug === ep.slug;
                return (
                  <Link
                    key={`${ep.slug || 'ep'}-${eIdx}`}
                    href={`/xem-phim/${movie.slug}?tap=${ep.slug}&server=${selectedServerIndex}`}
                    prefetch={false}
                    className={`fp-detail__ep-btn ${isLastWatched ? 'watched' : ''}`}
                  >
                    <Play size={11} fill="currentColor" style={{ opacity: 0.75 }} />
                    <span>{ep.name}</span>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        {/* Related Movies */}
        {relatedMovies && relatedMovies.length > 0 && (
          <div className="fp-detail__related">
            <NetflixRow title="Phim đề xuất cho bạn" movies={relatedMovies} />
          </div>
        )}
      </div>

      {/* Trailer Modal */}
      {showTrailerModal && (
        <div
          className="fp-trailer-modal"
          onClick={() => setShowTrailerModal(false)}
          role="dialog"
          aria-modal="true"
          aria-label={`Trailer ${movie.name}`}
        >
          <div className="fp-trailer-modal__box" onClick={(e) => e.stopPropagation()}>
            <div className="fp-trailer-modal__header">
              <span>Trailer — {movie.name}</span>
              <button
                type="button"
                aria-label="Đóng trailer"
                onClick={() => setShowTrailerModal(false)}
                className="fp-trailer-modal__close"
              >
                <X size={18} />
              </button>
            </div>
            {trailerEmbed ? (
              <div className="fp-trailer-modal__frame">
                <iframe
                  src={trailerEmbed}
                  title={`Trailer ${movie.name}`}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            ) : (
              <div className="fp-trailer-modal__empty">
                <Clapperboard size={40} style={{ color: '#a855f7', marginBottom: 12 }} />
                <p style={{ fontWeight: 700, fontSize: '1.05rem', marginBottom: 6 }}>
                  Chưa có video trailer riêng cho phim này
                </p>
                <p style={{ color: '#a1a1aa', fontSize: '0.88rem', marginBottom: 20 }}>
                  Bạn có thể phát trực tiếp tập phim ngay bây giờ với chất lượng Full HD.
                </p>
                <Link
                  href={playTargetUrl}
                  prefetch={false}
                  onClick={() => setShowTrailerModal(false)}
                  className="fp-detail__play-btn"
                >
                  <Play size={16} fill="currentColor" />
                  <span>Xem phim ngay</span>
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { MovieItem } from '@/types/movie';
import { getImageUrl, searchMovies } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { PRIVATE_VAULT_CONFIG } from '@/config/privateVaultSources';

const VAULT_SESSION_KEY = 'nuiphim_private_vault_unlocked';

const GENRES = [
  { name: 'Hành Động', slug: 'hanh-dong' },
  { name: 'Tình Cảm', slug: 'tinh-cam' },
  { name: 'Hài Hước', slug: 'hai-huoc' },
  { name: 'Cổ Trang', slug: 'co-trang' },
  { name: 'Tâm Lý', slug: 'tam-ly' },
  { name: 'Hình Sự', slug: 'hinh-su' },
  { name: 'Chiến Tranh', slug: 'chien-tranh' },
  { name: 'Thể Thao', slug: 'the-thao' },
  { name: 'Võ Thuật', slug: 'vo-thuat' },
  { name: 'Viễn Tưởng', slug: 'vien-tuong' },
  { name: 'Phiêu Lưu', slug: 'phieu-luu' },
  { name: 'Khoa Học', slug: 'khoa-hoc' },
  { name: 'Kinh Dị', slug: 'kinh-di' },
  { name: 'Âm Nhạc', slug: 'am-nhac' },
  { name: 'Thần Thoại', slug: 'than-thoai' },
  { name: 'Tài Liệu', slug: 'tai-lieu' },
  { name: 'Gia Đình', slug: 'gia-dinh' },
  { name: 'Chính Kịch', slug: 'chinh-kich' },
  { name: 'Bí Ẩn', slug: 'bi-an' },
  { name: 'Học Đường', slug: 'hoc-duong' },
  { name: 'Kinh Điển', slug: 'kinh-dien' },
  { name: 'Anime', slug: 'anime' },
];

const COUNTRIES = [
  { name: 'Trung Quốc', slug: 'trung-quoc' },
  { name: 'Hàn Quốc', slug: 'han-quoc' },
  { name: 'Nhật Bản', slug: 'nhat-ban' },
  { name: 'Thái Lan', slug: 'thai-lan' },
  { name: 'Âu Mỹ', slug: 'au-my' },
  { name: 'Đài Loan', slug: 'dai-loan' },
  { name: 'Hồng Kông', slug: 'hong-kong' },
  { name: 'Ấn Độ', slug: 'an-do' },
  { name: 'Anh', slug: 'anh' },
  { name: 'Pháp', slug: 'phap' },
  { name: 'Canada', slug: 'canada' },
  { name: 'Đức', slug: 'duc' },
  { name: 'Tây Ban Nha', slug: 'tay-ban-nha' },
  { name: 'Thổ Nhĩ Kỳ', slug: 'tho-nhi-ky' },
  { name: 'Hà Lan', slug: 'ha-lan' },
  { name: 'Việt Nam', slug: 'viet-nam' },
];

const YEARS = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017, 2016];

export default function Navbar() {
  const router = useRouter();
  const pathname = usePathname();
  const { user, logout } = useAuth();

  const [keyword, setKeyword] = useState('');
  const [searchResults, setSearchResults] = useState<MovieItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const [mobileGenreOpen, setMobileGenreOpen] = useState(false);
  const [mobileCountryOpen, setMobileCountryOpen] = useState(false);
  const [mobileYearOpen, setMobileYearOpen] = useState(false);
  const [vaultUnlocked, setVaultUnlocked] = useState(false);

  const searchContainerRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const logoTapCountRef = useRef<number>(0);
  const logoLastTapAtRef = useRef<number>(0);

  // Sync Private Vault session unlock state (hidden completely until unlocked via 7 logo clicks)
  useEffect(() => {
    const syncVault = () => {
      try {
        setVaultUnlocked(window.sessionStorage.getItem(VAULT_SESSION_KEY) === '1');
      } catch {
        setVaultUnlocked(false);
      }
    };
    syncVault();
    const onVaultEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ unlocked?: boolean }>).detail;
      if (typeof detail?.unlocked === 'boolean') setVaultUnlocked(detail.unlocked);
      else syncVault();
    };
    window.addEventListener('private-vault-state', onVaultEvent);
    return () => window.removeEventListener('private-vault-state', onVaultEvent);
  }, []);

  const handleLogoSecretClick = (e: React.MouseEvent<HTMLAnchorElement>, closeMobile = false) => {
    const now = Date.now();
    const tapWindow = Number(PRIVATE_VAULT_CONFIG?.tapWindowMs) || 3500;
    const needed = Number(PRIVATE_VAULT_CONFIG?.unlockClicks) || 7;

    if (now - logoLastTapAtRef.current > tapWindow) {
      logoTapCountRef.current = 1;
    } else {
      logoTapCountRef.current += 1;
    }
    logoLastTapAtRef.current = now;

    if (logoTapCountRef.current >= needed) {
      e.preventDefault();
      logoTapCountRef.current = 0;
      try {
        window.sessionStorage.setItem(VAULT_SESSION_KEY, '1');
      } catch {}
      setVaultUnlocked(true);
      window.dispatchEvent(new CustomEvent('private-vault-state', { detail: { unlocked: true } }));
      if (closeMobile) setIsMobileMenuOpen(false);
      router.push('/kho-rieng-tu');
      return;
    }

    // On homepage, prevent redundant reload during rapid tapping while keeping normal navigation from subpages
    if (pathname === '/') {
      e.preventDefault();
    } else if (closeMobile) {
      setIsMobileMenuOpen(false);
    }
  };

  useEffect(() => {
    setIsMobileMenuOpen(false);
    setIsSearchOpen(false);
    setIsUserMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    document.body.style.overflow = isMobileMenuOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobileMenuOpen]);

  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 24);
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Global Cmd+K / Ctrl+K shortcut for instant search focus
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setIsSearchOpen(true);
      } else if (e.key === 'Escape') {
        setIsSearchOpen(false);
        setIsUserMenuOpen(false);
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setIsSearchOpen(false);
      }
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    const trimmed = keyword.trim();
    if (!trimmed) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await searchMovies(trimmed, 6);
        if (!cancelled) {
          setSearchResults(res?.data?.items || []);
        }
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setIsSearching(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [keyword]);

  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (keyword.trim()) {
      setIsSearchOpen(false);
      setIsMobileMenuOpen(false);
      router.push(`/tim-kiem?q=${encodeURIComponent(keyword.trim())}`);
    }
  };

  return (
    <>
      <nav className={`fp-nav ${isScrolled ? 'fp-nav--solid' : ''}`} id="navbar">
        {/* LEFT: Mobile Toggle + Brand */}
        <div className="fp-nav__brand-zone">
          <button
            className="fp-nav__mobile-btn"
            type="button"
            aria-label="Mở menu"
            onClick={() => setIsMobileMenuOpen(true)}
          >
            <i className="fas fa-bars"></i>
          </button>

          <Link
            href="/"
            prefetch={true}
            className="fp-nav__logo"
            id="nav-logo"
            onClick={(e) => handleLogoSecretClick(e, false)}
          >
            <span className="fp-nav__logo-badge">
              <i className="fas fa-mountain"></i>
            </span>
            <span className="fp-nav__logo-text">
              NÚI <span>PHIM</span>
            </span>
          </Link>
        </div>

        {/* CENTER: Clean Single-Line Navigation */}
        <ul className="fp-nav__menu" id="nav-menu">
          <li className="fp-nav__dropdown">
            <button type="button" className="fp-nav__link fp-nav__link--dropdown">
              Thể Loại <i className="fas fa-chevron-down"></i>
            </button>
            <div className="fp-nav__dropdown-menu fp-nav__dropdown-menu--wide">
              {GENRES.map((g) => (
                <Link key={g.slug} href={`/the-loai/${g.slug}`} prefetch={false}>
                  {g.name}
                </Link>
              ))}
            </div>
          </li>

          <li className="fp-nav__dropdown">
            <button type="button" className="fp-nav__link fp-nav__link--dropdown">
              Quốc Gia <i className="fas fa-chevron-down"></i>
            </button>
            <div className="fp-nav__dropdown-menu fp-nav__dropdown-menu--wide">
              {COUNTRIES.map((c) => (
                <Link key={c.slug} href={`/quoc-gia/${c.slug}`} prefetch={false}>
                  {c.name}
                </Link>
              ))}
            </div>
          </li>

          <li className="fp-nav__dropdown">
            <button type="button" className="fp-nav__link fp-nav__link--dropdown">
              Thêm <i className="fas fa-chevron-down"></i>
            </button>
            <div className="fp-nav__dropdown-menu fp-nav__dropdown-menu--more">
              <Link href="/danh-sach/phim-thuyet-minh" prefetch={false}>
                Phim Thuyết Minh
              </Link>
              <Link href="/danh-sach/phim-long-tieng" prefetch={false}>
                Phim Lồng Tiếng
              </Link>
              <Link href="/danh-sach/phim-vietsub" prefetch={false}>
                Phim Phụ Đề (Vietsub)
              </Link>
              <Link href="/danh-sach/hoat-hinh" prefetch={false}>
                Hoạt Hình & Anime
              </Link>
              <Link href="/danh-sach/tv-shows" prefetch={false}>
                TV Shows
              </Link>
              <Link href="/danh-sach/phim-moi-cap-nhat" prefetch={false}>
                Phim Mới Cập Nhật
              </Link>
              <Link href="/danh-sach/kho-auraflix" prefetch={false}>
                Kho AuraFlix VIP
              </Link>
              <Link href="/danh-sach/kho-hieugaphim" prefetch={false}>
                Kho HieuGaPhim AI
              </Link>
              <Link href="/danh-sach/kho-film4k" prefetch={false}>
                Kho Film4K Ultra HD
              </Link>
              <Link href="/danh-sach-cua-toi" prefetch={false}>
                Tủ Phim Của Tôi
              </Link>
              <div className="fp-nav__dropdown-divider" />
              <div className="fp-nav__dropdown-years">
                {YEARS.slice(0, 8).map((y) => (
                  <Link key={y} href={`/tim-kiem?q=${y}`} prefetch={false}>
                    {y}
                  </Link>
                ))}
              </div>
            </div>
          </li>

          <li>
            <Link
              href="/danh-sach/phim-bo"
              prefetch={false}
              className={`fp-nav__link ${pathname === '/danh-sach/phim-bo' ? 'active' : ''}`}
            >
              Phim Bộ
            </Link>
          </li>

          <li>
            <Link
              href="/danh-sach/phim-le"
              prefetch={false}
              className={`fp-nav__link ${pathname === '/danh-sach/phim-le' ? 'active' : ''}`}
            >
              Phim Lẻ
            </Link>
          </li>

          <li>
            <Link
              href="/danh-sach/phim-thuyet-minh"
              prefetch={false}
              className={`fp-nav__link ${pathname === '/danh-sach/phim-thuyet-minh' ? 'active' : ''}`}
            >
              Thuyết Minh
            </Link>
          </li>

          <li>
            <Link
              href="/live-bong"
              prefetch={false}
              className={`fp-nav__link ${pathname === '/live-bong' ? 'active' : ''}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                color: pathname === '/live-bong' ? '#38d9f5' : '#f8fafc',
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: '#ff3b4e',
                  boxShadow: '0 0 8px rgba(255, 59, 78, 0.85)',
                  display: 'inline-block',
                  flexShrink: 0,
                }}
              />
              Live Bóng
            </Link>
          </li>

          {vaultUnlocked && (
            <li>
              <Link
                href="/kho-rieng-tu"
                prefetch={false}
                className={`fp-nav__link ${pathname === '/kho-rieng-tu' ? 'active' : ''}`}
                style={{ color: '#d8b4fe' }}
              >
                <i className="fas fa-lock" style={{ marginRight: 5, fontSize: '0.72rem' }}></i>
                Kho riêng tư
              </Link>
            </li>
          )}
        </ul>

        {/* RIGHT: Pill Search (⌘K) + Notification + Account/Login */}
        <div className="fp-nav__actions">
          <div ref={searchContainerRef} className="fp-nav__search-wrap">
            <form onSubmit={handleSearchSubmit} className="fp-nav__search-form">
              <i className="fas fa-search fp-nav__search-icon" />
              <input
                ref={searchInputRef}
                type="text"
                className="fp-nav__search-input"
                id="search-input"
                placeholder="Tìm kiếm phim, diễn viên, đạo diễn..."
                autoComplete="off"
                value={keyword}
                onFocus={() => setIsSearchOpen(true)}
                onChange={(e) => {
                  setKeyword(e.target.value);
                  setIsSearchOpen(true);
                }}
              />
              {keyword ? (
                <button
                  type="button"
                  aria-label="Xóa từ khóa"
                  className="fp-nav__search-clear"
                  onClick={() => {
                    setKeyword('');
                    setSearchResults([]);
                    searchInputRef.current?.focus();
                  }}
                >
                  <i className="fas fa-times"></i>
                </button>
              ) : (
                <kbd className="fp-nav__kbd">⌘K</kbd>
              )}
            </form>

            {/* Instant Search Dropdown */}
            {isSearchOpen && keyword.trim().length > 0 && (
              <div className="fp-search-dropdown">
                <div style={{ maxHeight: '380px', overflowY: 'auto' }}>
                  {isSearching ? (
                    <div style={{ padding: '24px 16px', textAlign: 'center', color: '#a1a1aa' }}>
                      <div className="vip-spinner" style={{ margin: '0 auto 10px' }}></div>
                      <div style={{ fontSize: '0.82rem' }}>Đang tìm kiếm phim...</div>
                    </div>
                  ) : searchResults.length > 0 ? (
                    searchResults.map((item, idx) => (
                      <Link
                        key={`${item.slug || 'nav-search'}-${idx}`}
                        href={`/xem-phim/${item.slug}`}
                        prefetch={false}
                        onClick={() => setIsSearchOpen(false)}
                        className="fp-search-item"
                      >
                        <img
                          src={getImageUrl(item.poster_url || item.thumb_url)}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          className="fp-search-item__thumb"
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="fp-search-item__title">{item.name}</div>
                          <div className="fp-search-item__sub">
                            {item.origin_name || 'Phim HD'}
                            {item.year ? ` · ${item.year}` : ''}
                            {item.lang ? ` · ${item.lang}` : ''}
                          </div>
                        </div>
                      </Link>
                    ))
                  ) : (
                    <div style={{ padding: '24px 16px', textAlign: 'center', color: '#a1a1aa', fontSize: '0.84rem' }}>
                      Không tìm thấy kết quả cho &ldquo;{keyword}&rdquo;
                    </div>
                  )}
                </div>
                <div className="fp-search-dropdown__footer">
                  <button type="button" onClick={() => handleSearchSubmit()} className="fp-search-all-btn">
                    <span>Xem tất cả kết quả</span>
                    <i className="fas fa-chevron-right" style={{ fontSize: '0.72rem' }}></i>
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            className="fp-nav__icon-btn"
            id="notification-btn"
            type="button"
            aria-label="Thông báo cập nhật"
            title="Cập nhật mới"
            onClick={() => window.dispatchEvent(new CustomEvent('open-changelog'))}
          >
            <i className="far fa-bell"></i>
          </button>

          {user ? (
            <div ref={userMenuRef} className="fp-user-menu-wrap">
              <button
                type="button"
                className={`fp-nav__icon-btn fp-nav__avatar-btn ${isUserMenuOpen ? 'active' : ''}`}
                aria-label="Tài khoản của tôi"
                title={user.displayName || user.email || 'Tài khoản'}
                onClick={() => setIsUserMenuOpen((v) => !v)}
              >
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Avatar'}
                    referrerPolicy="no-referrer"
                    className="fp-nav__avatar-img"
                  />
                ) : (
                  <span className="fp-nav__avatar-fallback">
                    {(user.displayName || user.email || 'U').slice(0, 1).toUpperCase()}
                  </span>
                )}
              </button>

              {isUserMenuOpen && (
                <div className="fp-user-dropdown">
                  <div className="fp-user-dropdown__head">
                    <div className="fp-user-dropdown__name">
                      {user.displayName || 'Thành viên Núi Phim'}
                    </div>
                    <div className="fp-user-dropdown__email">{user.email}</div>
                  </div>
                  <Link
                    href="/danh-sach-cua-toi"
                    prefetch={false}
                    onClick={() => setIsUserMenuOpen(false)}
                    className="fp-user-dropdown__item"
                  >
                    <i className="fas fa-bookmark"></i>
                    <span>Tủ phim của tôi</span>
                  </Link>
                  <button
                    type="button"
                    onClick={async () => {
                      setIsUserMenuOpen(false);
                      await logout();
                    }}
                    className="fp-user-dropdown__item fp-user-dropdown__item--danger"
                  >
                    <i className="fas fa-right-from-bracket"></i>
                    <span>Đăng xuất</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <Link
              href="/dang-nhap"
              prefetch={false}
              className={`fp-nav__icon-btn ${pathname === '/dang-nhap' ? 'active' : ''}`}
              aria-label="Đăng nhập tài khoản"
              title="Đăng nhập / Đăng ký"
            >
              <i className="far fa-user"></i>
            </Link>
          )}
        </div>
      </nav>

      {/* MOBILE DRAWER MENU */}
      {isMobileMenuOpen && (
        <div
          className="mobile-drawer-overlay"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1100,
            background: 'rgba(0, 0, 0, 0.78)',
            backdropFilter: 'blur(10px)',
            display: 'flex',
          }}
          onClick={() => setIsMobileMenuOpen(false)}
        >
          <div
            className="mobile-drawer-content"
            style={{
              width: '84%',
              maxWidth: '330px',
              height: '100%',
              background: '#111119',
              borderRight: '1px solid rgba(255, 255, 255, 0.08)',
              display: 'flex',
              flexDirection: 'column',
              overflowY: 'auto',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '18px',
                borderBottom: '1px solid rgba(255,255,255,0.08)',
                position: 'sticky',
                top: 0,
                background: '#111119',
                zIndex: 10,
              }}
            >
              <Link
                href="/"
                onClick={(e) => handleLogoSecretClick(e, true)}
                className="fp-nav__logo"
              >
                <span className="fp-nav__logo-badge">
                  <i className="fas fa-mountain"></i>
                </span>
                <span className="fp-nav__logo-text">
                  NÚI <span>PHIM</span>
                </span>
              </Link>
              <button
                type="button"
                aria-label="Đóng menu"
                onClick={() => setIsMobileMenuOpen(false)}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: '50%',
                  background: 'rgba(255,255,255,0.08)',
                  border: 'none',
                  color: '#fff',
                  cursor: 'pointer',
                }}
              >
                <i className="fas fa-times"></i>
              </button>
            </div>

            <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <Link href="/" prefetch={false} className={`sidebar__link ${pathname === '/' ? 'active' : ''}`}>
                <i className="fas fa-house"></i> Trang chủ
              </Link>
              <Link href="/danh-sach/phim-bo" prefetch={false} className={`sidebar__link ${pathname === '/danh-sach/phim-bo' ? 'active' : ''}`}>
                <i className="fas fa-tv"></i> Phim Bộ
              </Link>
              <Link href="/danh-sach/phim-le" prefetch={false} className={`sidebar__link ${pathname === '/danh-sach/phim-le' ? 'active' : ''}`}>
                <i className="fas fa-film"></i> Phim Lẻ
              </Link>
              <Link href="/danh-sach/hoat-hinh" prefetch={false} className={`sidebar__link ${pathname === '/danh-sach/hoat-hinh' ? 'active' : ''}`}>
                <i className="fas fa-dragon"></i> Hoạt Hình
              </Link>
              <Link href="/danh-sach/phim-thuyet-minh" prefetch={false} className={`sidebar__link ${pathname === '/danh-sach/phim-thuyet-minh' ? 'active' : ''}`}>
                <i className="fas fa-microphone-lines"></i> Phim Thuyết Minh
              </Link>
              <Link href="/danh-sach/phim-vietsub" prefetch={false} className={`sidebar__link ${pathname === '/danh-sach/phim-vietsub' ? 'active' : ''}`}>
                <i className="fas fa-closed-captioning"></i> Phim Phụ Đề (Vietsub)
              </Link>
              <Link
                href="/live-bong"
                prefetch={false}
                className={`sidebar__link ${pathname === '/live-bong' ? 'active' : ''}`}
                style={{ color: pathname === '/live-bong' ? '#38d9f5' : '#fca5a5' }}
              >
                <i className="fas fa-futbol"></i> Live Bóng
              </Link>
              <Link href="/danh-sach/kho-auraflix" prefetch={false} className={`sidebar__link ${pathname === '/danh-sach/kho-auraflix' ? 'active' : ''}`}>
                <i className="fas fa-bolt"></i> Kho AuraFlix VIP
              </Link>
              <Link href="/danh-sach/kho-hieugaphim" prefetch={false} className={`sidebar__link ${pathname === '/danh-sach/kho-hieugaphim' ? 'active' : ''}`}>
                <i className="fas fa-wand-magic-sparkles"></i> Kho HieuGaPhim AI
              </Link>
              <Link href="/danh-sach/kho-film4k" prefetch={false} className={`sidebar__link ${pathname === '/danh-sach/kho-film4k' ? 'active' : ''}`}>
                <i className="fas fa-gem"></i> Kho Film4K Ultra HD
              </Link>
              <Link href="/danh-sach-cua-toi" prefetch={false} className={`sidebar__link ${pathname === '/danh-sach-cua-toi' ? 'active' : ''}`}>
                <i className="fas fa-bookmark"></i> Tủ Phim & Lịch Sử
              </Link>
              {vaultUnlocked && (
                <Link
                  href="/kho-rieng-tu"
                  prefetch={false}
                  className={`sidebar__link ${pathname === '/kho-rieng-tu' ? 'active' : ''}`}
                  style={{ color: '#d8b4fe' }}
                >
                  <i className="fas fa-user-shield"></i> Kho Phim Riêng Tư
                </Link>
              )}
              {!user && (
                <Link href="/dang-nhap" prefetch={false} className={`sidebar__link ${pathname === '/dang-nhap' ? 'active' : ''}`}>
                  <i className="fas fa-right-to-bracket"></i> Đăng nhập / Đăng ký
                </Link>
              )}

              <div className={`sidebar__accordion ${mobileGenreOpen ? 'open' : ''}`}>
                <button type="button" className="sidebar__accordion-btn" onClick={() => setMobileGenreOpen((v) => !v)}>
                  <i className="fas fa-masks-theater"></i> Thể Loại
                  <i className="fas fa-chevron-down sidebar__accordion-icon"></i>
                </button>
                <div className="sidebar__accordion-body">
                  {GENRES.map((g) => (
                    <Link key={g.slug} href={`/the-loai/${g.slug}`} prefetch={false}>
                      {g.name}
                    </Link>
                  ))}
                </div>
              </div>

              <div className={`sidebar__accordion ${mobileCountryOpen ? 'open' : ''}`}>
                <button type="button" className="sidebar__accordion-btn" onClick={() => setMobileCountryOpen((v) => !v)}>
                  <i className="fas fa-globe"></i> Quốc Gia
                  <i className="fas fa-chevron-down sidebar__accordion-icon"></i>
                </button>
                <div className="sidebar__accordion-body">
                  {COUNTRIES.map((c) => (
                    <Link key={c.slug} href={`/quoc-gia/${c.slug}`} prefetch={false}>
                      {c.name}
                    </Link>
                  ))}
                </div>
              </div>

              <div className={`sidebar__accordion ${mobileYearOpen ? 'open' : ''}`}>
                <button type="button" className="sidebar__accordion-btn" onClick={() => setMobileYearOpen((v) => !v)}>
                  <i className="fas fa-calendar"></i> Năm Phát Hành
                  <i className="fas fa-chevron-down sidebar__accordion-icon"></i>
                </button>
                <div className="sidebar__accordion-body">
                  {YEARS.map((y) => (
                    <Link key={y} href={`/tim-kiem?q=${y}`} prefetch={false}>
                      Năm {y}
                    </Link>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

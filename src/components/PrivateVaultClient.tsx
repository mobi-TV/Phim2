'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import VideoPlayer from '@/components/VideoPlayer';
import { PRIVATE_VAULT_CONFIG } from '@/config/privateVaultSources';
import type {
  PrivateVaultSourcePublicMeta,
  PrivateVaultMovieItem,
  PrivateVaultDetail,
  PrivateVaultFilterOption,
  PrivateVaultActorItem,
} from '@/lib/privateVaultEngine';

const VAULT_SESSION_KEY = 'nuiphim_private_vault_unlocked';

const VAULT_COUNTRIES: PrivateVaultFilterOption[] = [
  { slug: 'han-quoc', name: 'Hàn Quốc' },
  { slug: 'trung-quoc', name: 'Trung Quốc' },
  { slug: 'nhat-ban', name: 'Nhật Bản' },
  { slug: 'au-my', name: 'Âu Mỹ' },
  { slug: 'thai-lan', name: 'Thái Lan' },
  { slug: 'viet-nam', name: 'Việt Nam' },
  { slug: 'dai-loan', name: 'Đài Loan' },
  { slug: 'hong-kong', name: 'Hồng Kông' },
];

export default function PrivateVaultClient() {
  const router = useRouter();
  const [unlocked, setUnlocked] = useState<boolean | null>(null);

  const [sources, setSources] = useState<PrivateVaultSourcePublicMeta[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [activeSourceId, setActiveSourceId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'movies' | 'actors'>('movies');

  const [categories, setCategories] = useState<PrivateVaultFilterOption[]>([]);
  const [years, setYears] = useState<string[]>([]);
  const [codes, setCodes] = useState<PrivateVaultFilterOption[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [selectedYear, setSelectedYear] = useState<string>('');
  const [selectedCountry, setSelectedCountry] = useState<string>('');
  const [selectedType, setSelectedType] = useState<string>('');
  const [selectedStatus, setSelectedStatus] = useState<string>('');
  const [selectedCode, setSelectedCode] = useState<string>('');
  const [searchInput, setSearchInput] = useState<string>('');
  const [activeKeyword, setActiveKeyword] = useState<string>('');

  const [items, setItems] = useState<PrivateVaultMovieItem[]>([]);
  const [actors, setActors] = useState<PrivateVaultActorItem[]>([]);
  const [page, setPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [listLoading, setListLoading] = useState<boolean>(false);
  const [listError, setListError] = useState<string>('');
  const [cardOrientation, setCardOrientation] = useState<'landscape' | 'portrait'>('landscape');

  // Isolated inline player modal state (never touches global watch history)
  const [activeDetail, setActiveDetail] = useState<PrivateVaultDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string>('');
  const [selectedServerIdx, setSelectedServerIdx] = useState<number>(0);
  const [selectedEpIdx, setSelectedEpIdx] = useState<number>(0);

  // Sync unlock state from sessionStorage & custom vault events
  useEffect(() => {
    const checkUnlock = () => {
      try {
        setUnlocked(window.sessionStorage.getItem(VAULT_SESSION_KEY) === '1');
      } catch {
        setUnlocked(false);
      }
    };
    checkUnlock();
    const onVaultEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ unlocked?: boolean }>).detail;
      if (typeof detail?.unlocked === 'boolean') {
        setUnlocked(detail.unlocked);
      } else {
        checkUnlock();
      }
    };
    window.addEventListener('private-vault-state', onVaultEvent);
    return () => window.removeEventListener('private-vault-state', onVaultEvent);
  }, []);

  const handleLockVault = useCallback(() => {
    try {
      window.sessionStorage.removeItem(VAULT_SESSION_KEY);
    } catch {}
    setUnlocked(false);
    setActiveDetail(null);
    setItems([]);
    window.dispatchEvent(new CustomEvent('private-vault-state', { detail: { unlocked: false } }));
    router.push('/');
  }, [router]);

  // Load independent sources list ONLY when unlocked
  useEffect(() => {
    if (!unlocked) return;
    let cancelled = false;
    setSourcesLoading(true);
    fetch('/api/private-vault?action=sources', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        const list: PrivateVaultSourcePublicMeta[] = Array.isArray(data?.sources) ? data.sources : [];
        setSources(list);
        if (list.length > 0) {
          setActiveSourceId((prev) => (prev && list.some((s) => s.id === prev) ? prev : list[0].id));
        } else {
          setActiveSourceId('');
        }
      })
      .catch(() => {
        if (!cancelled) setSources([]);
      })
      .finally(() => {
        if (!cancelled) setSourcesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [unlocked]);

  // Load categories, years & codes when switching active independent source
  useEffect(() => {
    if (!unlocked || !activeSourceId) {
      setCategories([]);
      setYears([]);
      setCodes([]);
      return;
    }
    let cancelled = false;
    setActiveTab('movies');
    setSelectedCategory('');
    setSelectedYear('');
    setSelectedCountry('');
    setSelectedType('');
    setSelectedStatus('');
    setSelectedCode('');
    setSearchInput('');
    setActiveKeyword('');
    setPage(1);

    fetch(`/api/private-vault?action=meta&sourceId=${encodeURIComponent(activeSourceId)}`, { cache: 'no-store' })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        setCategories(Array.isArray(data?.categories) ? data.categories : []);
        setYears(Array.isArray(data?.years) ? data.years : []);
        setCodes(Array.isArray(data?.codes) ? data.codes : []);
      })
      .catch(() => {
        if (!cancelled) {
          setCategories([]);
          setYears([]);
          setCodes([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [unlocked, activeSourceId]);

  // Fetch movie list, search results, or actor directory strictly from the selected independent source
  const loadMovies = useCallback(async () => {
    if (!unlocked || !activeSourceId) return;
    setListLoading(true);
    setListError('');
    try {
      const params = new URLSearchParams({
        sourceId: activeSourceId,
        page: String(page),
        limit: '24',
      });

      if (activeTab === 'actors') {
        params.set('action', 'actors');
        if (activeKeyword.trim()) params.set('keyword', activeKeyword.trim());
        const res = await fetch(`/api/private-vault?${params.toString()}`, { cache: 'no-store' });
        const data = await res.json();
        if (data?.ok) {
          setActors(Array.isArray(data.actors) ? data.actors : []);
          setTotalPages(Math.max(1, Number(data.totalPages) || 1));
        } else {
          setActors([]);
          setListError(data?.error || 'Không tải được danh sách diễn viên.');
        }
        return;
      }

      if (activeKeyword.trim()) {
        params.set('action', 'search');
        params.set('keyword', activeKeyword.trim());
      } else {
        params.set('action', 'list');
        if (selectedCode) params.set('code', selectedCode);
        if (selectedCategory) params.set('category', selectedCategory);
        if (selectedYear) params.set('year', selectedYear);
        if (selectedCountry) params.set('country', selectedCountry);
        if (selectedType) params.set('type', selectedType);
        if (selectedStatus) params.set('status', selectedStatus);
      }
      const res = await fetch(`/api/private-vault?${params.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (data?.ok) {
        setItems(Array.isArray(data.items) ? data.items : []);
        setTotalPages(Math.max(1, Number(data.totalPages) || 1));
      } else {
        setItems([]);
        setListError(data?.error || 'Không tải được danh sách từ nguồn độc lập.');
      }
    } catch {
      setItems([]);
      setActors([]);
      setListError('Lỗi kết nối tới nguồn độc lập.');
    } finally {
      setListLoading(false);
    }
  }, [
    unlocked,
    activeSourceId,
    activeTab,
    page,
    activeKeyword,
    selectedCategory,
    selectedYear,
    selectedCountry,
    selectedType,
    selectedStatus,
    selectedCode,
  ]);

  useEffect(() => {
    void loadMovies();
  }, [loadMovies]);

  const handleOpenMovie = async (movie: PrivateVaultMovieItem) => {
    setDetailLoading(true);
    setDetailError('');
    setActiveDetail(null);
    setSelectedServerIdx(0);
    setSelectedEpIdx(0);
    try {
      const params = new URLSearchParams({
        action: 'detail',
        sourceId: movie.sourceId,
        slug: movie.slug || movie.id,
      });
      const res = await fetch(`/api/private-vault?${params.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (data?.ok && data?.detail) {
        setActiveDetail(data.detail);
      } else {
        setDetailError(data?.error || 'Không lấy được luồng phát cho mục này.');
      }
    } catch {
      setDetailError('Lỗi kết nối khi mở chi tiết phim.');
    } finally {
      setDetailLoading(false);
    }
  };

  // Initial client hydration check
  if (unlocked === null) {
    return (
      <div style={{ minHeight: '75vh', background: 'transparent', paddingTop: '110px' }} />
    );
  }

  // LOCKED GATE SCREEN (direct URL visits before 7 logo clicks stay completely sealed)
  if (!unlocked) {
    return (
      <div
        style={{
          minHeight: '82vh',
          background: 'transparent',
          color: '#fff',
          padding: '120px 20px 80px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            maxWidth: '440px',
            width: '100%',
            background: 'rgba(18, 18, 26, 0.92)',
            border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: '16px',
            padding: '36px 28px',
            textAlign: 'center',
            boxShadow: '0 24px 60px rgba(0,0,0,0.75)',
          }}
        >
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: '50%',
              margin: '0 auto 18px',
              background: 'rgba(229, 9, 20, 0.14)',
              border: '1px solid rgba(229, 9, 20, 0.35)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#f87171',
              fontSize: '1.6rem',
            }}
          >
            <i className="fas fa-lock"></i>
          </div>
          <h1 style={{ fontSize: '1.35rem', fontWeight: 800, marginBottom: '10px' }}>
            Khu vực đang khóa
          </h1>
          <p style={{ fontSize: '0.88rem', color: '#a1a1aa', lineHeight: 1.6, marginBottom: '22px' }}>
            {PRIVATE_VAULT_CONFIG.vaultTitle} chỉ hiển thị sau khi mở khóa bằng thao tác bấm{' '}
            <strong style={{ color: '#fff' }}>{PRIVATE_VAULT_CONFIG.unlockClicks} lần liên tiếp</strong> vào biểu tượng
            logo trên thanh điều hướng.
          </p>
          <button
            type="button"
            onClick={() => router.push('/')}
            style={{
              background: '#e50914',
              color: '#fff',
              border: 'none',
              padding: '10px 22px',
              borderRadius: '8px',
              fontSize: '0.88rem',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <i className="fas fa-arrow-left" style={{ marginRight: 8 }}></i>
            Quay về Trang chủ
          </button>
        </div>
      </div>
    );
  }

  const activeSource = sources.find((s) => s.id === activeSourceId) || null;
  const activeServer = activeDetail?.servers?.[selectedServerIdx] || activeDetail?.servers?.[0] || null;
  const activeEpisode = activeServer?.episodes?.[selectedEpIdx] || activeServer?.episodes?.[0] || null;

  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'transparent',
        color: '#fff',
        padding: '88px 24px 80px',
      }}
    >
      <div style={{ maxWidth: '1360px', margin: '0 auto' }}>
        {/* Private Vault Top Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '14px',
            padding: '18px 22px',
            borderRadius: '14px',
            background: 'linear-gradient(135deg, rgba(28, 18, 38, 0.92) 0%, rgba(15, 15, 24, 0.96) 100%)',
            border: '1px solid rgba(168, 85, 247, 0.32)',
            marginBottom: '22px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: '12px',
                background: 'rgba(168, 85, 247, 0.2)',
                border: '1px solid rgba(192, 132, 252, 0.45)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#d8b4fe',
                fontSize: '1.15rem',
              }}
            >
              <i className="fas fa-user-shield"></i>
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <h1 style={{ fontSize: '1.35rem', fontWeight: 900, margin: 0 }}>
                  {PRIVATE_VAULT_CONFIG.vaultTitle}
                </h1>
                <span
                  style={{
                    background: 'rgba(16, 185, 129, 0.16)',
                    border: '1px solid rgba(52, 211, 153, 0.38)',
                    color: '#6ee7b7',
                    padding: '2px 9px',
                    borderRadius: '6px',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                  }}
                >
                  Độc lập · Không lưu lịch sử chung
                </span>
              </div>
              <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: '#a1a1aa' }}>
                Nguồn riêng được quản lý độc lập tại tệp cấu hình{' '}
                <code style={{ color: '#e9d5ff' }}>src/config/privateVaultSources.js</code> trên GitHub.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLockVault}
            style={{
              background: 'rgba(239, 68, 68, 0.18)',
              border: '1px solid rgba(248, 113, 113, 0.45)',
              color: '#fecaca',
              padding: '9px 16px',
              borderRadius: '8px',
              fontSize: '0.82rem',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <i className="fas fa-lock"></i>
            <span>Khóa &amp; Ẩn ngay</span>
          </button>
        </div>

        {/* Independent Sources Tabs */}
        {sourcesLoading ? (
          <div style={{ padding: '48px 0', textAlign: 'center', color: '#a1a1aa' }}>
            <i className="fas fa-circle-notch fa-spin" style={{ fontSize: '1.6rem', color: '#a855f7', marginBottom: 10 }}></i>
            <div>Đang nạp danh sách nguồn độc lập...</div>
          </div>
        ) : sources.length === 0 ? (
          /* Clean GitHub Setup Guide when user hasn't added private sources yet */
          <div
            style={{
              background: 'rgba(18, 18, 26, 0.9)',
              border: '1px solid rgba(255,255,255,0.1)',
              borderRadius: '14px',
              padding: '32px 26px',
              maxWidth: '780px',
              margin: '28px auto 0',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '14px' }}>
              <i className="fas fa-code-branch" style={{ fontSize: '1.4rem', color: '#c084fc' }}></i>
              <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800 }}>
                Chưa có nguồn riêng nào được kích hoạt
              </h2>
            </div>
            <p style={{ fontSize: '0.88rem', color: '#d4d4d8', lineHeight: 1.65, marginBottom: '16px' }}>
              Góc ẩn cá nhân đã sẵn sàng và chạy hoàn toàn độc lập với toàn bộ trang web. Để thêm một hoặc nhiều nguồn API
              riêng của bạn trên GitHub:
            </p>
            <ol
              style={{
                margin: '0 0 18px',
                paddingLeft: '20px',
                fontSize: '0.86rem',
                color: '#cbd5e1',
                lineHeight: 1.8,
              }}
            >
              <li>
                Mở tệp riêng <strong style={{ color: '#e9d5ff' }}>src/config/privateVaultSources.js</strong> trên GitHub.
              </li>
              <li>
                Bỏ comment mẫu cấu hình có sẵn (hỗ trợ cả chuẩn <strong>REST JSON</strong> lẫn{' '}
                <strong>MacCMS VOD JSON</strong>), điền <code>baseUrl</code> và các <code>endpoints</code> của nguồn riêng.
              </li>
              <li>
                Đặt <code>enabled: true</code> rồi commit — mỗi nguồn bạn thêm sẽ tự động xuất hiện thành 1 tab độc lập ngay
                tại đây (có sẵn tìm kiếm riêng, lọc thể loại/năm và trình phát độc lập).
              </li>
            </ol>
            <div
              style={{
                background: 'rgba(0,0,0,0.45)',
                border: '1px solid rgba(255,255,255,0.08)',
                borderRadius: '8px',
                padding: '12px 14px',
                fontSize: '0.78rem',
                color: '#94a3b8',
              }}
            >
              <i className="fas fa-shield-halved" style={{ color: '#34d399', marginRight: 7 }}></i>
              Bảo mật: Mọi yêu cầu tới nguồn riêng đều đi qua bộ lọc URL công khai an toàn phía máy chủ, không lưu cache công
              khai và không trộn vào lịch sử xem của trình duyệt.
            </div>
          </div>
        ) : (
          <>
            {/* Source Switcher Row */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
                marginBottom: '16px',
              }}
            >
              <span style={{ fontSize: '0.8rem', color: '#a1a1aa', fontWeight: 700, marginRight: 4 }}>
                Nguồn độc lập:
              </span>
              {sources.map((src) => {
                const isActive = src.id === activeSourceId;
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => setActiveSourceId(src.id)}
                    title={src.description || src.name}
                    style={{
                      padding: '7px 14px',
                      borderRadius: '8px',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: '1px solid ' + (isActive ? '#c084fc' : 'rgba(255,255,255,0.12)'),
                      background: isActive ? 'rgba(168, 85, 247, 0.28)' : 'rgba(255,255,255,0.05)',
                      color: isActive ? '#f5f3ff' : '#d4d4d8',
                    }}
                  >
                    <i className="fas fa-database" style={{ marginRight: 6, fontSize: '0.74rem' }}></i>
                    {src.name}
                  </button>
                );
              })}
            </div>

            {/* Mode Switcher (Phim / Diễn viên) */}
            {activeSource?.hasActors && (
              <div style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('movies');
                    setPage(1);
                  }}
                  style={{
                    padding: '7px 14px',
                    borderRadius: '8px',
                    fontSize: '0.82rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: '1px solid ' + (activeTab === 'movies' ? '#c084fc' : 'rgba(255,255,255,0.12)'),
                    background: activeTab === 'movies' ? 'rgba(168, 85, 247, 0.25)' : 'rgba(255,255,255,0.04)',
                    color: '#fff',
                  }}
                >
                  <i className="fas fa-film" style={{ marginRight: 6 }}></i>
                  Danh sách phim
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('actors');
                    setPage(1);
                  }}
                  style={{
                    padding: '7px 14px',
                    borderRadius: '8px',
                    fontSize: '0.82rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: '1px solid ' + (activeTab === 'actors' ? '#c084fc' : 'rgba(255,255,255,0.12)'),
                    background: activeTab === 'actors' ? 'rgba(168, 85, 247, 0.25)' : 'rgba(255,255,255,0.04)',
                    color: '#fff',
                  }}
                >
                  <i className="fas fa-users" style={{ marginRight: 6 }}></i>
                  Diễn viên
                </button>
              </div>
            )}

            {/* Independent Search & Filter Bar */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: '10px',
                padding: '12px 14px',
                borderRadius: '10px',
                background: 'rgba(18, 22, 34, 0.72)',
                border: '1px solid rgba(255,255,255,0.08)',
                backdropFilter: 'blur(10px)',
                marginBottom: '20px',
              }}
            >
              {(activeSource?.hasSearch || activeTab === 'actors') && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setPage(1);
                    setActiveKeyword(searchInput.trim());
                  }}
                  style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: '1 1 240px' }}
                >
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={
                      activeTab === 'actors'
                        ? 'Tìm tên diễn viên...'
                        : `Tìm riêng trong ${activeSource?.name || 'kho riêng'}...`
                    }
                    style={{
                      flex: 1,
                      background: 'rgba(10,10,16,0.9)',
                      border: '1px solid rgba(255,255,255,0.14)',
                      borderRadius: '7px',
                      padding: '7px 12px',
                      color: '#fff',
                      fontSize: '0.82rem',
                    }}
                  />
                  <button
                    type="submit"
                    style={{
                      background: '#9333ea',
                      border: 'none',
                      color: '#fff',
                      padding: '7px 14px',
                      borderRadius: '7px',
                      fontSize: '0.8rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Tìm
                  </button>
                  {(activeKeyword || selectedCategory || selectedYear || selectedCountry || selectedType || selectedStatus || selectedCode) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchInput('');
                        setActiveKeyword('');
                        setSelectedCategory('');
                        setSelectedYear('');
                        setSelectedCountry('');
                        setSelectedType('');
                        setSelectedStatus('');
                        setSelectedCode('');
                        setPage(1);
                      }}
                      style={{
                        background: 'rgba(255,255,255,0.08)',
                        border: 'none',
                        color: '#d4d4d8',
                        padding: '7px 10px',
                        borderRadius: '7px',
                        fontSize: '0.78rem',
                        cursor: 'pointer',
                      }}
                    >
                      Xóa lọc
                    </button>
                  )}
                </form>
              )}

              {activeTab === 'movies' && (
                <>
                  {categories.length > 0 && (
                    <select
                      aria-label="Thể loại nguồn riêng"
                      value={selectedCategory}
                      onChange={(e) => {
                        setActiveKeyword('');
                        setSelectedCategory(e.target.value);
                        setPage(1);
                      }}
                      style={{
                        background: 'rgba(10,10,16,0.9)',
                        border: '1px solid rgba(255,255,255,0.14)',
                        color: '#fff',
                        padding: '7px 10px',
                        borderRadius: '7px',
                        fontSize: '0.8rem',
                      }}
                    >
                      <option value="">Tất cả thể loại</option>
                      {categories.map((c) => (
                        <option key={c.slug} value={c.slug}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  )}

                  {codes.length > 0 && (
                    <select
                      aria-label="Mã / Bộ sưu tập nguồn riêng"
                      value={selectedCode}
                      onChange={(e) => {
                        setActiveKeyword('');
                        setSelectedCode(e.target.value);
                        setPage(1);
                      }}
                      style={{
                        background: 'rgba(10,10,16,0.9)',
                        border: '1px solid rgba(255,255,255,0.14)',
                        color: '#fff',
                        padding: '7px 10px',
                        borderRadius: '7px',
                        fontSize: '0.8rem',
                      }}
                    >
                      <option value="">Tất cả mã / Code</option>
                      {codes.map((c) => (
                        <option key={c.slug} value={c.slug}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  )}

                  <select
                    aria-label="Quốc gia"
                    value={selectedCountry}
                    onChange={(e) => {
                      setActiveKeyword('');
                      setSelectedCountry(e.target.value);
                      setPage(1);
                    }}
                    style={{
                      background: 'rgba(10,10,16,0.9)',
                      border: '1px solid rgba(255,255,255,0.14)',
                      color: '#fff',
                      padding: '7px 10px',
                      borderRadius: '7px',
                      fontSize: '0.8rem',
                    }}
                  >
                    <option value="">Tất cả quốc gia</option>
                    {VAULT_COUNTRIES.map((c) => (
                      <option key={c.slug} value={c.slug}>
                        {c.name}
                      </option>
                    ))}
                  </select>

                  {years.length > 0 && (
                    <select
                      aria-label="Năm phát hành nguồn riêng"
                      value={selectedYear}
                      onChange={(e) => {
                        setActiveKeyword('');
                        setSelectedYear(e.target.value);
                        setPage(1);
                      }}
                      style={{
                        background: 'rgba(10,10,16,0.9)',
                        border: '1px solid rgba(255,255,255,0.14)',
                        color: '#fff',
                        padding: '7px 10px',
                        borderRadius: '7px',
                        fontSize: '0.8rem',
                      }}
                    >
                      <option value="">Tất cả năm</option>
                      {years.map((y) => (
                        <option key={y} value={y}>
                          Năm {y}
                        </option>
                      ))}
                    </select>
                  )}

                  <select
                    aria-label="Định dạng phim"
                    value={selectedType}
                    onChange={(e) => {
                      setActiveKeyword('');
                      setSelectedType(e.target.value);
                      setPage(1);
                    }}
                    style={{
                      background: 'rgba(10,10,16,0.9)',
                      border: '1px solid rgba(255,255,255,0.14)',
                      color: '#fff',
                      padding: '7px 10px',
                      borderRadius: '7px',
                      fontSize: '0.8rem',
                    }}
                  >
                    <option value="">Mọi định dạng</option>
                    <option value="single">Phim lẻ</option>
                    <option value="series">Phim bộ</option>
                  </select>

                  <select
                    aria-label="Trạng thái phim"
                    value={selectedStatus}
                    onChange={(e) => {
                      setActiveKeyword('');
                      setSelectedStatus(e.target.value);
                      setPage(1);
                    }}
                    style={{
                      background: 'rgba(10,10,16,0.9)',
                      border: '1px solid rgba(255,255,255,0.14)',
                      color: '#fff',
                      padding: '7px 10px',
                      borderRadius: '7px',
                      fontSize: '0.8rem',
                    }}
                  >
                    <option value="">Mọi trạng thái</option>
                    <option value="ongoing">Đang chiếu</option>
                    <option value="completed">Hoàn tất</option>
                  </select>

                  <div
                    role="group"
                    aria-label="Kiểu hiển thị thẻ"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      background: 'rgba(10,10,16,0.9)',
                      border: '1px solid rgba(255,255,255,0.14)',
                      borderRadius: '7px',
                      padding: '2px',
                      gap: '2px',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setCardOrientation('landscape')}
                      title="Hiển thị catalog nằm ngang (16:9)"
                      style={{
                        border: 'none',
                        borderRadius: '5px',
                        padding: '5px 9px',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        background: cardOrientation === 'landscape' ? 'rgba(168, 85, 247, 0.35)' : 'transparent',
                        color: cardOrientation === 'landscape' ? '#f5f3ff' : '#94a3b8',
                      }}
                    >
                      <svg
                        width="14"
                        height="10"
                        viewBox="0 0 14 10"
                        fill="none"
                        aria-hidden="true"
                      >
                        <rect
                          x="0.75"
                          y="0.75"
                          width="12.5"
                          height="8.5"
                          rx="1.5"
                          stroke="currentColor"
                          strokeWidth="1.4"
                        />
                      </svg>
                      Ngang
                    </button>
                    <button
                      type="button"
                      onClick={() => setCardOrientation('portrait')}
                      title="Hiển thị catalog dọc (2:3)"
                      style={{
                        border: 'none',
                        borderRadius: '5px',
                        padding: '5px 9px',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        background: cardOrientation === 'portrait' ? 'rgba(168, 85, 247, 0.35)' : 'transparent',
                        color: cardOrientation === 'portrait' ? '#f5f3ff' : '#94a3b8',
                      }}
                    >
                      <svg
                        width="10"
                        height="13"
                        viewBox="0 0 10 13"
                        fill="none"
                        aria-hidden="true"
                      >
                        <rect
                          x="0.75"
                          y="0.75"
                          width="8.5"
                          height="11.5"
                          rx="1.5"
                          stroke="currentColor"
                          strokeWidth="1.4"
                        />
                      </svg>
                      Dọc
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Movie Grid OR Actor Grid */}
            {listLoading ? (
              <div style={{ padding: '60px 0', textAlign: 'center', color: '#a1a1aa' }}>
                <i className="fas fa-circle-notch fa-spin" style={{ fontSize: '1.8rem', color: '#c084fc', marginBottom: 10 }}></i>
                <div>
                  {activeTab === 'actors'
                    ? `Đang tải danh sách diễn viên từ ${activeSource?.name}...`
                    : `Đang tải danh sách từ ${activeSource?.name}...`}
                </div>
              </div>
            ) : listError ? (
              <div
                style={{
                  padding: '24px',
                  borderRadius: '10px',
                  background: 'rgba(239, 68, 68, 0.1)',
                  border: '1px solid rgba(248, 113, 113, 0.3)',
                  color: '#fecaca',
                  textAlign: 'center',
                }}
              >
                {listError}
              </div>
            ) : activeTab === 'actors' ? (
              actors.length === 0 ? (
                <div style={{ padding: '48px 0', textAlign: 'center', color: '#a1a1aa' }}>
                  Không tìm thấy diễn viên nào.
                </div>
              ) : (
                <>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
                      gap: '16px',
                    }}
                  >
                    {actors.map((actor) => (
                      <button
                        key={`actor-${actor.id}-${actor.name}`}
                        type="button"
                        onClick={() => {
                          setActiveTab('movies');
                          setSearchInput(actor.name);
                          setActiveKeyword(actor.name);
                          setPage(1);
                        }}
                        style={{
                          background: 'rgba(20, 22, 34, 0.88)',
                          border: '1px solid rgba(255,255,255,0.08)',
                          borderRadius: '10px',
                          overflow: 'hidden',
                          padding: 0,
                          textAlign: 'left',
                          cursor: 'pointer',
                          color: '#fff',
                          display: 'flex',
                          flexDirection: 'column',
                        }}
                      >
                        <div style={{ position: 'relative', width: '100%', aspectRatio: '1/1', background: '#111420' }}>
                          {actor.avatarUrl ? (
                            <img
                              src={actor.avatarUrl}
                              alt={actor.name}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                            />
                          ) : (
                            <div
                              style={{
                                width: '100%',
                                height: '100%',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#64748b',
                              }}
                            >
                              <i className="fas fa-user" style={{ fontSize: '2.2rem' }}></i>
                            </div>
                          )}
                        </div>
                        <div style={{ padding: '10px' }}>
                          <div style={{ fontSize: '0.86rem', fontWeight: 700, lineHeight: 1.3 }}>
                            {actor.name}
                          </div>
                          {(actor.area || actor.alias) && (
                            <div
                              style={{
                                fontSize: '0.72rem',
                                color: '#94a3b8',
                                marginTop: '4px',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {actor.area || actor.alias}
                            </div>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>

                  {/* Pagination for Actors */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '12px',
                      marginTop: '28px',
                    }}
                  >
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      style={{
                        background: 'rgba(255,255,255,0.08)',
                        border: '1px solid rgba(255,255,255,0.14)',
                        color: page <= 1 ? '#52525b' : '#fff',
                        padding: '7px 14px',
                        borderRadius: '7px',
                        fontSize: '0.82rem',
                        fontWeight: 700,
                        cursor: page <= 1 ? 'not-allowed' : 'pointer',
                      }}
                    >
                      ← Trang trước
                    </button>
                    <span style={{ fontSize: '0.84rem', color: '#cbd5e1', fontWeight: 700 }}>
                      Trang {page} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      style={{
                        background: 'rgba(255,255,255,0.08)',
                        border: '1px solid rgba(255,255,255,0.14)',
                        color: page >= totalPages ? '#52525b' : '#fff',
                        padding: '7px 14px',
                        borderRadius: '7px',
                        fontSize: '0.82rem',
                        fontWeight: 700,
                        cursor: page >= totalPages ? 'not-allowed' : 'pointer',
                      }}
                    >
                      Trang sau →
                    </button>
                  </div>
                </>
              )
            ) : items.length === 0 ? (
              <div style={{ padding: '48px 0', textAlign: 'center', color: '#a1a1aa' }}>
                Không tìm thấy mục nào trên nguồn này.
              </div>
            ) : (
              <>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns:
                      cardOrientation === 'landscape'
                        ? 'repeat(auto-fill, minmax(260px, 1fr))'
                        : 'repeat(auto-fill, minmax(170px, 1fr))',
                    gap: cardOrientation === 'landscape' ? '18px' : '16px',
                  }}
                >
                  {items.map((item) => {
                    const isLandscape = cardOrientation === 'landscape';
                    const primaryImg = isLandscape
                      ? item.thumbUrl || item.posterUrl
                      : item.posterUrl || item.thumbUrl;
                    const fallbackImg = isLandscape ? item.posterUrl : item.thumbUrl;

                    return (
                      <button
                        key={`${item.sourceId}-${item.slug}-${item.id}`}
                        type="button"
                        onClick={() => void handleOpenMovie(item)}
                        style={{
                          background: 'rgba(20, 20, 28, 0.92)',
                          border: '1px solid rgba(255,255,255,0.08)',
                          borderRadius: '11px',
                          overflow: 'hidden',
                          padding: 0,
                          textAlign: 'left',
                          cursor: 'pointer',
                          color: '#fff',
                          display: 'flex',
                          flexDirection: 'column',
                          transition: 'transform 0.2s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.2s ease',
                        }}
                      >
                        <div
                          style={{
                            position: 'relative',
                            width: '100%',
                            aspectRatio: isLandscape ? '16 / 9' : '2 / 3',
                            background: '#111420',
                            overflow: 'hidden',
                          }}
                        >
                          {primaryImg ? (
                            <img
                              src={primaryImg}
                              alt={item.name}
                              referrerPolicy="no-referrer"
                              loading="lazy"
                              decoding="async"
                              onError={(e) => {
                                const img = e.currentTarget;
                                if (
                                  fallbackImg &&
                                  fallbackImg !== primaryImg &&
                                  !img.dataset.fallbackTried
                                ) {
                                  img.dataset.fallbackTried = '1';
                                  img.src = fallbackImg;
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
                          ) : (
                            <div
                              style={{
                                width: '100%',
                                height: '100%',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#52525b',
                              }}
                            >
                              <i className="fas fa-film" style={{ fontSize: '2rem' }}></i>
                            </div>
                          )}
                          <div
                            aria-hidden="true"
                            style={{
                              position: 'absolute',
                              inset: 0,
                              background:
                                'linear-gradient(180deg, rgba(0,0,0,0.22) 0%, transparent 45%, rgba(0,0,0,0.55) 100%)',
                              pointerEvents: 'none',
                            }}
                          />
                          {(item.quality || item.episodeCurrent) && (
                            <span
                              style={{
                                position: 'absolute',
                                top: 8,
                                left: 8,
                                background: 'rgba(10, 10, 16, 0.82)',
                                border: '1px solid rgba(192, 132, 252, 0.32)',
                                color: '#e9d5ff',
                                padding: '2px 7px',
                                borderRadius: '5px',
                                fontSize: '0.68rem',
                                fontWeight: 700,
                                backdropFilter: 'blur(4px)',
                              }}
                            >
                              {item.episodeCurrent || item.quality}
                            </span>
                          )}
                          {item.lang && (
                            <span
                              style={{
                                position: 'absolute',
                                top: 8,
                                right: 8,
                                background: 'rgba(10, 10, 16, 0.82)',
                                color: '#cbd5e1',
                                padding: '2px 7px',
                                borderRadius: '5px',
                                fontSize: '0.66rem',
                                fontWeight: 600,
                              }}
                            >
                              {item.lang}
                            </span>
                          )}
                        </div>
                        <div style={{ padding: isLandscape ? '11px 12px 12px' : '10px' }}>
                          <div
                            style={{
                              fontSize: isLandscape ? '0.88rem' : '0.84rem',
                              fontWeight: 700,
                              lineHeight: 1.35,
                              overflow: 'hidden',
                              display: '-webkit-box',
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: 'vertical',
                            }}
                          >
                            {item.name}
                          </div>
                          {(item.originName || item.year) && (
                            <div
                              style={{
                                fontSize: '0.74rem',
                                color: '#94a3b8',
                                marginTop: '4px',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {item.year ? `${item.year} · ` : ''}
                              {item.originName}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Pagination */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '12px',
                    marginTop: '28px',
                  }}
                >
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    style={{
                      background: 'rgba(255,255,255,0.08)',
                      border: '1px solid rgba(255,255,255,0.14)',
                      color: page <= 1 ? '#52525b' : '#fff',
                      padding: '7px 14px',
                      borderRadius: '7px',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      cursor: page <= 1 ? 'not-allowed' : 'pointer',
                    }}
                  >
                    ← Trang trước
                  </button>
                  <span style={{ fontSize: '0.84rem', color: '#cbd5e1', fontWeight: 700 }}>
                    Trang {page} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    style={{
                      background: 'rgba(255,255,255,0.08)',
                      border: '1px solid rgba(255,255,255,0.14)',
                      color: page >= totalPages ? '#52525b' : '#fff',
                      padding: '7px 14px',
                      borderRadius: '7px',
                      fontSize: '0.82rem',
                      fontWeight: 700,
                      cursor: page >= totalPages ? 'not-allowed' : 'pointer',
                    }}
                  >
                    Trang sau →
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </div>

      {/* Isolated Inline Player Modal (Zero Watch History Leakage) */}
      {(detailLoading || activeDetail || detailError) && (
        <div
          onClick={() => {
            setActiveDetail(null);
            setDetailError('');
            setDetailLoading(false);
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1200,
            background: 'rgba(0,0,0,0.86)',
            backdropFilter: 'blur(10px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '18px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              maxWidth: '980px',
              maxHeight: '92vh',
              overflowY: 'auto',
              background: '#12121a',
              border: '1px solid rgba(192, 132, 252, 0.3)',
              borderRadius: '14px',
              padding: '18px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
              <strong style={{ fontSize: '1.05rem', color: '#fff' }}>
                {activeDetail?.name || 'Đang mở luồng riêng...'}
              </strong>
              <button
                type="button"
                aria-label="Đóng trình phát"
                onClick={() => {
                  setActiveDetail(null);
                  setDetailError('');
                  setDetailLoading(false);
                }}
                style={{
                  background: 'rgba(255,255,255,0.1)',
                  border: 'none',
                  color: '#fff',
                  width: 34,
                  height: 34,
                  borderRadius: '50%',
                  cursor: 'pointer',
                }}
              >
                <i className="fas fa-times"></i>
              </button>
            </div>

            {detailLoading ? (
              <div style={{ padding: '64px 0', textAlign: 'center', color: '#a1a1aa' }}>
                <i className="fas fa-circle-notch fa-spin" style={{ fontSize: '1.8rem', color: '#c084fc' }}></i>
              </div>
            ) : detailError ? (
              <div style={{ padding: '32px', textAlign: 'center', color: '#fca5a5' }}>{detailError}</div>
            ) : activeDetail ? (
              <>
                <div style={{ width: '100%', aspectRatio: '16/9', background: '#000', borderRadius: '10px', overflow: 'hidden' }}>
                  {activeEpisode && (activeEpisode.m3u8Url || activeEpisode.embedUrl) ? (
                    <VideoPlayer
                      key={`vault-${activeDetail.slug}-${selectedServerIdx}-${selectedEpIdx}`}
                      m3u8Url={activeEpisode.m3u8Url}
                      embedUrl={activeEpisode.embedUrl}
                      engine="auto"
                      movieTitle={activeDetail.name}
                      episodeName={activeEpisode.name}
                      posterUrl={activeDetail.posterUrl}
                    />
                  ) : (
                    <div
                      style={{
                        width: '100%',
                        height: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#a1a1aa',
                      }}
                    >
                      Nguồn chưa trả về đường dẫn phát hợp lệ cho mục này.
                    </div>
                  )}
                </div>

                {activeDetail.servers.length > 1 && (
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '14px' }}>
                    {activeDetail.servers.map((srv, idx) => (
                      <button
                        key={`${srv.serverName}-${idx}`}
                        type="button"
                        onClick={() => {
                          setSelectedServerIdx(idx);
                          setSelectedEpIdx(0);
                        }}
                        style={{
                          padding: '5px 11px',
                          borderRadius: '6px',
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: '1px solid ' + (idx === selectedServerIdx ? '#c084fc' : 'rgba(255,255,255,0.14)'),
                          background: idx === selectedServerIdx ? 'rgba(168, 85, 247, 0.3)' : 'rgba(255,255,255,0.05)',
                          color: '#fff',
                        }}
                      >
                        {srv.serverName}
                      </button>
                    ))}
                  </div>
                )}

                {activeServer && activeServer.episodes.length > 1 && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '12px', maxHeight: '160px', overflowY: 'auto' }}>
                    {activeServer.episodes.map((ep, idx) => (
                      <button
                        key={`${ep.slug}-${idx}`}
                        type="button"
                        onClick={() => setSelectedEpIdx(idx)}
                        style={{
                          padding: '5px 10px',
                          borderRadius: '6px',
                          fontSize: '0.78rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: '1px solid ' + (idx === selectedEpIdx ? '#e50914' : 'rgba(255,255,255,0.12)'),
                          background: idx === selectedEpIdx ? '#e50914' : 'rgba(255,255,255,0.06)',
                          color: '#fff',
                        }}
                      >
                        {ep.name}
                      </button>
                    ))}
                  </div>
                )}

                {activeDetail.content && (
                  <p style={{ marginTop: '14px', fontSize: '0.84rem', color: '#a1a1aa', lineHeight: 1.6 }}>
                    {activeDetail.content}
                  </p>
                )}
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

'use client';

import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import VideoPlayer, { PlayerEngine } from '@/components/VideoPlayer';
import type {
  CommentatorChannel,
  LiveFootballMatch,
  LiveFootballPayload,
  LiveMatchStream,
} from '@/lib/liveFootball';

interface LiveFootballClientProps {
  initialData: LiveFootballPayload;
}

type SortMode = 'priority' | 'time';
type ViewTab = 'all' | 'live' | 'upcoming' | 'blv' | 'other';

interface ActivePlayback {
  kind: 'match' | 'channel';
  title: string;
  subtitle: string;
  badgeText: string;
  isLive: boolean;
  match?: LiveFootballMatch;
  channel?: CommentatorChannel;
  streams: LiveMatchStream[];
  activeStreamIdx: number;
}

function getTeamMonogram(teamName: string): string {
  const clean = teamName
    .replace(/^(nữ|phụ nữ|fc|clb|cd|ca|ud|sc|ac|rc|atl\.?)\s+/i, '')
    .trim();
  if (!clean) return '?';
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2 && words[0].length <= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 1).toUpperCase();
}

function getMonogramBg(teamName: string): string {
  let hash = 0;
  for (let i = 0; i < teamName.length; i++) {
    hash = teamName.charCodeAt(i) + ((hash << 5) - hash);
  }
  const palette = ['#1e2536', '#252131', '#1a2a2f', '#28231d', '#222634', '#2a1f28'];
  return palette[Math.abs(hash) % palette.length];
}

function TeamCrest({ logo, name }: { logo: string; name: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [logo]);

  if (!logo || failed) {
    return (
      <div
        aria-hidden="true"
        className="lf-crest lf-crest--mono"
        style={{ background: getMonogramBg(name) }}
      >
        {getTeamMonogram(name)}
      </div>
    );
  }

  return (
    <div className="lf-crest">
      <img
        src={logo}
        alt={name}
        width={38}
        height={38}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

function buildStreamPlaybackUrl(stream: LiveMatchStream, useProxy: boolean): string {
  if (!useProxy || stream.protocol === 'flv') return stream.url;
  const params = new URLSearchParams();
  params.set('url', stream.url);
  if (stream.referer) params.set('ref', stream.referer);
  if (stream.userAgent) params.set('ua', stream.userAgent);
  return `/api/live-football/stream?${params.toString()}`;
}

export default function LiveFootballClient({ initialData }: LiveFootballClientProps) {
  const [data, setData] = useState<LiveFootballPayload>(initialData);
  const [sortMode, setSortMode] = useState<SortMode>('priority');
  const [viewTab, setViewTab] = useState<ViewTab>('all');
  const [blvGroupFilter, setBlvGroupFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activePlayback, setActivePlayback] = useState<ActivePlayback | null>(null);
  const [useProxyMode, setUseProxyMode] = useState<boolean>(true);
  const [playerEngine, setPlayerEngine] = useState<PlayerEngine>('hls-cinema');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [probingBestStream, setProbingBestStream] = useState(false);
  const [visibleRows, setVisibleRows] = useState<number>(3);
  const [colsPerRow, setColsPerRow] = useState<number>(4);

  const playerSectionRef = useRef<HTMLDivElement>(null);

  // Sync grid columns with CSS breakpoints so 3 rows always equals an exact full grid block
  useEffect(() => {
    const computeCols = () => {
      const w = window.innerWidth;
      if (w <= 620) setColsPerRow(1);
      else if (w <= 960) setColsPerRow(2);
      else if (w <= 1280) setColsPerRow(3);
      else setColsPerRow(4);
    };
    computeCols();
    window.addEventListener('resize', computeCols);
    return () => window.removeEventListener('resize', computeCols);
  }, []);

  // Reset pagination to 3 rows when switching tabs or searching
  useEffect(() => {
    setVisibleRows(3);
  }, [viewTab, searchQuery]);

  const fetchLatest = useCallback(async (force = false) => {
    setIsRefreshing(true);
    try {
      const res = await fetch(`/api/live-football${force ? '?refresh=1' : ''}`, {
        cache: 'no-store',
      });
      if (res.ok) {
        const next: LiveFootballPayload = await res.json();
        if (next && next.ok) {
          setData(next);
        }
      }
    } catch {
      // keep existing live catalog
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      void fetchLatest(false);
    }, 60_000);
    return () => clearInterval(timer);
  }, [fetchLatest]);

  const footballMatches = useMemo(
    () => data.matches.filter((m) => m.sportType === 'football'),
    [data.matches]
  );

  const otherSportMatches = useMemo(
    () => data.matches.filter((m) => m.sportType !== 'football'),
    [data.matches]
  );

  const liveFootballCount = useMemo(
    () => footballMatches.filter((m) => m.status === 'live').length,
    [footballMatches]
  );

  const upcomingFootballCount = useMemo(
    () => footballMatches.filter((m) => m.status === 'upcoming').length,
    [footballMatches]
  );

  const sortedAndFilteredMatches = useMemo(() => {
    const base =
      viewTab === 'other'
        ? otherSportMatches
        : viewTab === 'live'
        ? footballMatches.filter((m) => m.status === 'live')
        : viewTab === 'upcoming'
        ? footballMatches.filter((m) => m.status === 'upcoming')
        : footballMatches;

    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? base.filter(
          (m) =>
            m.homeTeam.toLowerCase().includes(q) ||
            m.awayTeam.toLowerCase().includes(q) ||
            m.leagueName.toLowerCase().includes(q) ||
            m.blvNames.some((b) => b.toLowerCase().includes(q)) ||
            m.channelGroups.some((g) => g.toLowerCase().includes(q))
        )
      : base;

    const statusWeight: Record<LiveFootballMatch['status'], number> = {
      live: 1,
      upcoming: 2,
      undated: 3,
      ended: 4,
    };

    return [...filtered].sort((a, b) => {
      const wA = statusWeight[a.status] || 3;
      const wB = statusWeight[b.status] || 3;
      if (wA !== wB) return wA - wB;

      // Always keep matches that already have playable streams ahead of schedule-only fixtures
      const hasStA = a.streams.length > 0 ? 1 : 0;
      const hasStB = b.streams.length > 0 ? 1 : 0;
      if (hasStA !== hasStB) return hasStB - hasStA;

      if (sortMode === 'priority') {
        const sA =
          a.priorityScore +
          (a.isCatalogEnriched ? 10 : 0) +
          Math.min(18, a.streams.length * 3) +
          (a.homeScore !== null ? 8 : 0);
        const sB =
          b.priorityScore +
          (b.isCatalogEnriched ? 10 : 0) +
          Math.min(18, b.streams.length * 3) +
          (b.homeScore !== null ? 8 : 0);
        if (sA !== sB) return sB - sA;
      }

      if (a.timing.timestamp && b.timing.timestamp) {
        if (a.status === 'ended' && b.status === 'ended') {
          return b.timing.timestamp - a.timing.timestamp;
        }
        return a.timing.timestamp - b.timing.timestamp;
      }
      return b.streams.length - a.streams.length;
    });
  }, [footballMatches, otherSportMatches, viewTab, searchQuery, sortMode]);

  const visibleMatchLimit = visibleRows * colsPerRow;
  const displayedMatches = useMemo(
    () => sortedAndFilteredMatches.slice(0, visibleMatchLimit),
    [sortedAndFilteredMatches, visibleMatchLimit]
  );
  const remainingMatchesCount = Math.max(0, sortedAndFilteredMatches.length - displayedMatches.length);

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.channels.filter((ch) => {
      if (blvGroupFilter !== 'ALL' && ch.shortGroup !== blvGroupFilter) return false;
      if (q) {
        return (
          ch.name.toLowerCase().includes(q) ||
          ch.shortGroup.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data.channels, blvGroupFilter, searchQuery]);

  // Automatically pick the first LIVE responding HLS stream on a match so playback succeeds on first click
  const probeFirstHealthyHls = useCallback(async (streams: LiveMatchStream[]): Promise<number> => {
    const hlsIndices = streams
      .map((s, idx) => ({ s, idx }))
      .filter(({ s }) => s.protocol === 'hls')
      .slice(0, 5);

    if (hlsIndices.length <= 1) {
      return hlsIndices[0]?.idx ?? 0;
    }

    for (const { s, idx } of hlsIndices) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2600);
        const res = await fetch(buildStreamPlaybackUrl(s, true), {
          signal: controller.signal,
          cache: 'no-store',
        });
        clearTimeout(timer);
        if (res.ok) {
          const text = await res.text();
          if (text.includes('#EXTM3U')) {
            return idx;
          }
        }
      } catch {
        // try next HLS backup link
      }
    }
    return hlsIndices[0]?.idx ?? 0;
  }, []);

  const openMatchPlayer = async (match: LiveFootballMatch) => {
    const matchTitle = match.awayTeam
      ? `${match.homeTeam} vs ${match.awayTeam}`
      : match.homeTeam;

    const initialHlsIdx = match.streams.findIndex((s) => s.protocol === 'hls');
    const startIdx = initialHlsIdx >= 0 ? initialHlsIdx : 0;

    setUseProxyMode(true);
    setPlayerEngine('hls-cinema');
    setCopiedUrl(false);

    setActivePlayback({
      kind: 'match',
      title: matchTitle,
      subtitle: `${match.leagueName}${match.timing.cardTime ? ` · ${match.timing.cardTime}` : ''}`,
      badgeText: match.status === 'live' ? 'LIVE' : 'SẮP DIỄN RA',
      isLive: match.status === 'live',
      match,
      streams: match.streams,
      activeStreamIdx: startIdx,
    });

    setTimeout(() => {
      playerSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);

    // Auto-select the healthiest live HLS stream if multiple links exist
    if (match.streams.filter((s) => s.protocol === 'hls').length > 1) {
      setProbingBestStream(true);
      const bestIdx = await probeFirstHealthyHls(match.streams);
      setProbingBestStream(false);
      setActivePlayback((prev) => {
        if (!prev || prev.match?.id !== match.id) return prev;
        if (prev.activeStreamIdx === bestIdx) return prev;
        return { ...prev, activeStreamIdx: bestIdx };
      });
    }
  };

  const openChannelPlayer = (channel: CommentatorChannel) => {
    const streamObj: LiveMatchStream = {
      id: channel.id,
      name: `${channel.name} [${channel.protocol.toUpperCase()}]`,
      blvName: channel.name,
      channelGroup: channel.shortGroup,
      quality: channel.protocol === 'hls' ? 'HD' : 'FLV',
      protocol: channel.protocol,
      url: channel.streamUrl,
      userAgent: channel.userAgent,
      needsProxy: channel.protocol === 'hls',
    };

    setUseProxyMode(channel.protocol === 'hls');
    setPlayerEngine('hls-cinema');
    setCopiedUrl(false);
    setActivePlayback({
      kind: 'channel',
      title: channel.name,
      subtitle: `Kênh BLV 24/7 · ${channel.shortGroup}`,
      badgeText: '24/7 LIVE',
      isLive: true,
      channel,
      streams: [streamObj],
      activeStreamIdx: 0,
    });

    setTimeout(() => {
      playerSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const switchToNextHlsStream = useCallback(() => {
    setActivePlayback((prev) => {
      if (!prev || prev.streams.length <= 1) return prev;
      for (let offset = 1; offset < prev.streams.length; offset++) {
        const candidateIdx = (prev.activeStreamIdx + offset) % prev.streams.length;
        if (prev.streams[candidateIdx].protocol === 'hls') {
          return { ...prev, activeStreamIdx: candidateIdx };
        }
      }
      return prev;
    });
  }, []);

  const currentStream = activePlayback
    ? activePlayback.streams[activePlayback.activeStreamIdx] || activePlayback.streams[0] || null
    : null;

  const playbackM3u8Url = useMemo(() => {
    if (!currentStream || currentStream.protocol !== 'hls') return '';
    return buildStreamPlaybackUrl(currentStream, useProxyMode);
  }, [currentStream, useProxyMode]);

  const handleCopyStreamLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <main className="lf-page">
      <div className="lf-container">
        {/* TOP HEADER BAR — clean match to reference screenshot */}
        <header className="lf-header">
          <div className="lf-title-group">
            <Link href="/" className="lf-back-btn" title="Quay lại trang chủ">
              <i className="fas fa-arrow-left" />
              <span>Trang chủ</span>
            </Link>
            <span className="lf-title-icon" aria-hidden="true">
              <i className="fas fa-futbol" />
            </span>
            <h1 className="lf-title">Bóng đá</h1>
            <span className="lf-live-count">LIVE {liveFootballCount}</span>
          </div>

          <div className="lf-sort-wrap">
            <span className="lf-sort-label">Sắp xếp:</span>
            <div className="lf-sort-toggle" role="group" aria-label="Sắp xếp trận đấu">
              <button
                type="button"
                onClick={() => setSortMode('priority')}
                className={`lf-sort-btn ${sortMode === 'priority' ? 'active' : ''}`}
              >
                <i className="fas fa-star" style={{ fontSize: '0.68rem' }} />
                Ưu tiên
              </button>
              <button
                type="button"
                onClick={() => setSortMode('time')}
                className={`lf-sort-btn ${sortMode === 'time' ? 'active' : ''}`}
              >
                <i className="far fa-clock" style={{ fontSize: '0.68rem' }} />
                Thời gian
              </button>
            </div>
          </div>
        </header>

        {/* METALLIC GOLD NOTICE BANNER (CENTERED) */}
        <div className="lf-gold-notice" role="note">
          <div className="lf-gold-notice__content">
            <div className="lf-gold-notice__head">
              <span className="lf-gold-notice__icon" aria-hidden="true">
                <i className="fas fa-shield-halved" />
              </span>
              <span className="lf-gold-notice__tag">
                <i className="fas fa-crown" style={{ fontSize: '0.6rem' }} />
                Khuyến cáo cộng đồng
              </span>
            </div>
            <p className="lf-gold-notice__text">
              Xem miễn phí các trận đấu để cổ vũ các đội tuyển yêu thích. Các hành vi cá cược là vi phạm pháp luật Việt Nam, không nên tham gia cá cược dưới tất cả các hình thức nào.
            </p>
          </div>
        </div>

        {/* FILTER TABS & SEARCH / REFRESH BAR */}
        <div className="lf-toolbar">
          <div className="lf-tabs">
            <button
              type="button"
              onClick={() => setViewTab('all')}
              className={`lf-tab ${viewTab === 'all' ? 'active' : ''}`}
            >
              Tất cả ({footballMatches.length})
            </button>
            <button
              type="button"
              onClick={() => setViewTab('live')}
              className={`lf-tab lf-tab--live ${viewTab === 'live' ? 'active' : ''}`}
            >
              <span className="lf-dot lf-dot--red" />
              Đang đá ({liveFootballCount})
            </button>
            <button
              type="button"
              onClick={() => setViewTab('upcoming')}
              className={`lf-tab ${viewTab === 'upcoming' ? 'active' : ''}`}
            >
              Sắp diễn ra ({upcomingFootballCount})
            </button>
            <button
              type="button"
              onClick={() => setViewTab('blv')}
              className={`lf-tab lf-tab--blv ${viewTab === 'blv' ? 'active' : ''}`}
            >
              <i className="fas fa-headset" style={{ fontSize: '0.72rem' }} />
              Kênh BLV 24/7 ({data.totalChannels})
            </button>
            {otherSportMatches.length > 0 && (
              <button
                type="button"
                onClick={() => setViewTab('other')}
                className={`lf-tab ${viewTab === 'other' ? 'active' : ''}`}
              >
                Môn khác ({otherSportMatches.length})
              </button>
            )}
          </div>

          <div className="lf-tools">
            <div className="lf-search">
              <i className="fas fa-search lf-search-icon" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm đội bóng, giải đấu, BLV..."
                className="lf-search-input"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Xóa tìm kiếm"
                  className="lf-search-clear"
                >
                  <i className="fas fa-times" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => void fetchLatest(true)}
              disabled={isRefreshing}
              className="lf-tool-btn"
              title="Cập nhật lịch & tỷ số mới nhất"
            >
              <i className={`fas fa-rotate ${isRefreshing ? 'fa-spin' : ''}`} />
              <span>Làm mới</span>
            </button>

            <a
              href="/api/live-football?format=m3u"
              target="_blank"
              rel="noopener noreferrer"
              className="lf-tool-btn"
              title="Mở danh sách M3U cho VLC / IPTV"
            >
              <i className="fas fa-list-ul" />
              <span>M3U</span>
            </a>
          </div>
        </div>

        {/* CINEMA LIVE PLAYER PANEL */}
        {activePlayback && (
          <section ref={playerSectionRef} className="lf-player">
            <div className="lf-player__head">
              <div className="lf-player__info">
                <span
                  className={`lf-badge ${
                    activePlayback.isLive ? 'lf-badge--live' : 'lf-badge--upcoming'
                  }`}
                >
                  {activePlayback.badgeText}
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="lf-player__title">
                    <span>{activePlayback.title}</span>
                    {activePlayback.match &&
                      activePlayback.match.homeScore !== null &&
                      activePlayback.match.awayScore !== null && (
                        <span className="lf-player__score">
                          {activePlayback.match.homeScore} - {activePlayback.match.awayScore}
                        </span>
                      )}
                  </div>
                  <div className="lf-player__sub">
                    {activePlayback.subtitle}
                    {currentStream ? ` · ${currentStream.name}` : ' · Đang chờ luồng phát'}
                    {probingBestStream ? ' · Đang tự chọn luồng mượt nhất...' : ''}
                  </div>
                </div>
              </div>

              <div className="lf-player__actions">
                {currentStream && currentStream.protocol === 'hls' && (
                  <button
                    type="button"
                    onClick={() => setUseProxyMode((v) => !v)}
                    className="lf-tool-btn"
                    style={
                      useProxyMode
                        ? { background: '#0e3242', color: '#38d9f5', borderColor: '#1f6a82' }
                        : undefined
                    }
                  >
                    {useProxyMode ? 'Proxy chống chặn' : 'Link trực tiếp'}
                  </button>
                )}

                {activePlayback.streams.filter((s) => s.protocol === 'hls').length > 1 && (
                  <button
                    type="button"
                    onClick={switchToNextHlsStream}
                    className="lf-tool-btn"
                    title="Đổi nhanh sang luồng BLV dự phòng khác"
                  >
                    <i className="fas fa-shuffle" />
                    <span>Đổi luồng</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setActivePlayback(null)}
                  className="lf-back-btn lf-back-btn--exit"
                  title="Thoát trình phát để quay lại danh sách trận đấu"
                >
                  <i className="fas fa-arrow-left" />
                  <span>Thoát trình phát</span>
                </button>

                <Link
                  href="/"
                  className="lf-back-btn"
                  title="Thoát trình phát và trở về trang chủ"
                >
                  <i className="fas fa-house" />
                  <span>Trang chủ</span>
                </Link>
              </div>
            </div>

            <div className="lf-player__stage">
              {currentStream && currentStream.protocol === 'hls' ? (
                <VideoPlayer
                  key={`${currentStream.id}-${useProxyMode ? 'proxy' : 'direct'}-${playerEngine}`}
                  m3u8Url={playbackM3u8Url}
                  engine={playerEngine}
                  movieTitle={activePlayback.title}
                  episodeName={currentStream.name}
                  stripHlsAds={false}
                  onRequestEngineChange={(next) => setPlayerEngine(next)}
                  onRequestSwitchSource={switchToNextHlsStream}
                />
              ) : currentStream && currentStream.protocol === 'flv' ? (
                <div className="lf-player__fallback">
                  <div className="lf-player__fallback-icon">
                    <i className="fas fa-tower-broadcast" />
                  </div>
                  <h3 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: 6 }}>
                    Luồng phát định dạng FLV ({currentStream.name})
                  </h3>
                  <p style={{ fontSize: '0.8rem', color: '#94a3b8', maxWidth: 440, marginBottom: 16 }}>
                    Trình duyệt web phát mượt nhất với luồng HLS (.m3u8). Bạn có thể chọn một luồng HLS bên dưới hoặc sao chép link FLV này mở bằng VLC.
                  </p>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                    <button
                      type="button"
                      onClick={() => void handleCopyStreamLink(currentStream.url)}
                      className="lf-sort-btn active"
                    >
                      <i className={`fas ${copiedUrl ? 'fa-check' : 'fa-copy'}`} />
                      {copiedUrl ? 'Đã sao chép link FLV' : 'Sao chép link FLV'}
                    </button>
                    {activePlayback.streams.some((s) => s.protocol === 'hls') && (
                      <button
                        type="button"
                        onClick={switchToNextHlsStream}
                        className="lf-tool-btn"
                      >
                        Chuyển sang luồng HLS
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="lf-player__fallback">
                  <div className="lf-player__fallback-icon">
                    <i className="far fa-clock" />
                  </div>
                  <h3 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: 6 }}>
                    Trận đấu thuộc lịch chính thức — Chờ lên sóng
                  </h3>
                  <p style={{ fontSize: '0.8rem', color: '#94a3b8', maxWidth: 460, marginBottom: 16 }}>
                    Hệ thống tự động bóc tách luồng phát trước giờ bóng lăn khoảng 15–30 phút. Trong lúc chờ, bạn có thể xem trực tiếp trên 81 kênh BLV 24/7.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setActivePlayback(null);
                      setViewTab('blv');
                    }}
                    className="lf-sort-btn active"
                  >
                    <i className="fas fa-headset" />
                    Mở Kênh BLV 24/7
                  </button>
                </div>
              )}
            </div>

            {activePlayback.streams.length > 0 && (
              <div className="lf-player__streams">
                <div className="lf-player__streams-top">
                  <span className="lf-player__streams-label">
                    Chọn luồng phát / BLV ({activePlayback.streams.length} link)
                  </span>
                  <div className="lf-engines">
                    {(['hls-cinema', 'exo', 'artplayer'] as PlayerEngine[]).map((eng) => (
                      <button
                        key={eng}
                        type="button"
                        onClick={() => setPlayerEngine(eng)}
                        className={`lf-engine-btn ${playerEngine === eng ? 'active' : ''}`}
                      >
                        {eng === 'hls-cinema' ? 'HLS' : eng === 'exo' ? 'Exo' : 'Art'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="lf-stream-list">
                  {activePlayback.streams.map((st, idx) => {
                    const isSelected = idx === activePlayback.activeStreamIdx;
                    return (
                      <button
                        key={`${st.id}-${idx}`}
                        type="button"
                        onClick={() => {
                          setCopiedUrl(false);
                          setActivePlayback((prev) =>
                            prev ? { ...prev, activeStreamIdx: idx } : null
                          );
                        }}
                        className={`lf-stream-btn ${isSelected ? 'active' : ''}`}
                      >
                        <i className="fas fa-microphone-lines" style={{ fontSize: '0.68rem' }} />
                        <span>{st.blvName}</span>
                        <span
                          className={`lf-stream-tag ${
                            st.protocol === 'flv' ? 'lf-stream-tag--flv' : ''
                          }`}
                        >
                          {st.quality || st.protocol}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        )}

        {/* VIEW 1: MATCH CATALOG 4-COLUMN GRID */}
        {viewTab !== 'blv' && (
          <section>
            {sortedAndFilteredMatches.length === 0 ? (
              <div className="lf-empty">
                <div className="lf-player__fallback-icon" style={{ margin: '0 auto 12px' }}>
                  <i className="fas fa-futbol" />
                </div>
                <h2 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: 6 }}>
                  Chưa có trận đấu nào khớp bộ lọc
                </h2>
                <p style={{ fontSize: '0.8rem', color: '#94a3b8', maxWidth: 440, margin: '0 auto 16px' }}>
                  Lịch thi đấu tự động cập nhật trước giờ bóng lăn. Bạn có thể chuyển sang xem 81 kênh BLV 24/7 hoặc làm mới lịch.
                </p>
                <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="lf-tool-btn"
                    >
                      Xóa từ khóa
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setViewTab('blv')}
                    className="lf-sort-btn active"
                  >
                    Mở Kênh BLV 24/7
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="lf-grid">
                  {displayedMatches.map((match) => {
                  const isLive = match.status === 'live';
                  const hasScore = match.homeScore !== null && match.awayScore !== null;
                  const hasStreams = match.streams.length > 0;
                  const isCurrentlyPlaying =
                    activePlayback?.kind === 'match' &&
                    activePlayback.match?.id === match.id;
                  const primaryBlv =
                    match.blvNames[0] || match.channelGroups[0] || 'Trực tiếp';

                  return (
                    <button
                      key={match.id}
                      type="button"
                      onClick={() => void openMatchPlayer(match)}
                      className={`lf-card ${isLive ? 'lf-card--live' : ''} ${
                        isCurrentlyPlaying ? 'lf-card--active' : ''
                      }`}
                    >
                      {/* TOP ROW: League Name left + LIVE / SẮP DIỄN RA right */}
                      <div className="lf-card__top">
                        <span className="lf-card__league">{match.leagueName}</span>
                        <div className="lf-card__status-wrap">
                          {isLive && match.matchClock && (
                            <span className="lf-card__clock">{match.matchClock}</span>
                          )}
                          <span
                            className={`lf-badge ${
                              isLive ? 'lf-badge--live' : 'lf-badge--upcoming'
                            }`}
                          >
                            {isLive
                              ? 'LIVE'
                              : match.status === 'ended'
                              ? 'KẾT THÚC'
                              : 'SẮP DIỄN RA'}
                          </span>
                        </div>
                      </div>

                      {/* CENTER MATCHUP: Home Crest+Name | Score/VS + Time | Away Crest+Name */}
                      <div className="lf-card__body">
                        <div className="lf-team">
                          <TeamCrest logo={match.homeLogo} name={match.homeTeam} />
                          <span className="lf-team__name" title={match.homeTeam}>
                            {match.homeTeam}
                          </span>
                        </div>

                        <div className="lf-center">
                          <div
                            className={`lf-score-box ${isLive ? 'lf-score-box--live' : ''}`}
                          >
                            {hasScore ? `${match.homeScore} - ${match.awayScore}` : 'VS'}
                          </div>
                          <span className="lf-time">
                            {match.timing.cardTime || 'Hôm nay'}
                          </span>
                        </div>

                        <div className="lf-team">
                          <TeamCrest
                            logo={match.awayLogo}
                            name={match.awayTeam || 'Đội khách'}
                          />
                          <span
                            className="lf-team__name"
                            title={match.awayTeam || 'Trực tiếp'}
                          >
                            {match.awayTeam || 'Trực tiếp'}
                          </span>
                        </div>
                      </div>

                      {/* BOTTOM FOOTER: Real extracted stream count or catalog schedule status */}
                      <div className="lf-card__foot">
                        <div className="lf-card__meta">
                          <span
                            className={`lf-dot ${
                              isLive
                                ? 'lf-dot--red'
                                : hasStreams
                                ? 'lf-dot--cyan'
                                : 'lf-dot--muted'
                            }`}
                          />
                          <span className="lf-card__meta-text">
                            {hasStreams
                              ? `${match.streams.length} luồng phát · ${primaryBlv}`
                              : 'Lịch chuẩn · Chờ lên sóng'}
                          </span>
                        </div>
                        <span className="lf-card__cta">
                          {hasStreams ? (
                            <>
                              Xem <i className="fas fa-play" style={{ fontSize: '0.56rem' }} />
                            </>
                          ) : (
                            'Lịch'
                          )}
                        </span>
                      </div>
                    </button>
                  );
                })}
                </div>

                {(remainingMatchesCount > 0 || visibleRows > 3) && (
                  <div className="lf-loadmore-wrap">
                    {remainingMatchesCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setVisibleRows((r) => r + 3)}
                        className="lf-loadmore-btn"
                      >
                        <i className="fas fa-chevron-down" />
                        <span>
                          Xem thêm (+3 hàng · còn {remainingMatchesCount} trận)
                        </span>
                      </button>
                    )}
                    {visibleRows > 3 && (
                      <button
                        type="button"
                        onClick={() => setVisibleRows(3)}
                        className="lf-loadmore-collapse"
                      >
                        <i className="fas fa-chevron-up" />
                        <span>Thu gọn (3 hàng)</span>
                      </button>
                    )}
                  </div>
                )}
              </>
            )}

            {/* 24/7 COMMENTATOR PACKS STRIP */}
            {viewTab === 'all' && (
              <div className="lf-blv-section">
                <div className="lf-blv-head">
                  <div className="lf-title-group">
                    <span
                      className="lf-title-icon"
                      style={{ background: '#0e3a48', borderColor: '#1b657b', color: '#38d9f5' }}
                    >
                      <i className="fas fa-headset" style={{ fontSize: '0.8rem' }} />
                    </span>
                    <h2 style={{ fontSize: '1.1rem', fontWeight: 800, margin: 0 }}>
                      Hệ thống Kênh BLV 24/7
                    </h2>
                    <span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
                      ({data.totalChannels} kênh)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewTab('blv')}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#38d9f5',
                      fontSize: '0.8rem',
                      fontWeight: 700,
                    }}
                  >
                    Xem toàn bộ {data.totalChannels} kênh <i className="fas fa-arrow-right" />
                  </button>
                </div>

                <div className="lf-blv-packs">
                  {data.commentatorGroups.map((grp) => (
                    <button
                      key={grp.key}
                      type="button"
                      onClick={() => {
                        setBlvGroupFilter(grp.key);
                        setViewTab('blv');
                      }}
                      className="lf-pack-card"
                    >
                      <img
                        src={grp.logo}
                        alt={grp.label}
                        referrerPolicy="no-referrer"
                        className="lf-pack-logo"
                      />
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {grp.label}
                        </div>
                        <div style={{ fontSize: '0.7rem', color: '#94a3b8', marginTop: 2 }}>
                          {grp.count} kênh · {grp.protocol.toUpperCase()}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* VIEW 2: ALL 24/7 COMMENTATOR CHANNELS */}
        {viewTab === 'blv' && (
          <section>
            <div className="lf-tabs" style={{ marginBottom: 18 }}>
              <button
                type="button"
                onClick={() => setBlvGroupFilter('ALL')}
                className={`lf-sort-btn ${blvGroupFilter === 'ALL' ? 'active' : ''}`}
                style={
                  blvGroupFilter !== 'ALL'
                    ? { background: '#141824', border: '1px solid rgba(255,255,255,0.08)' }
                    : undefined
                }
              >
                Tất cả ({data.totalChannels})
              </button>
              {data.commentatorGroups.map((grp) => (
                <button
                  key={grp.key}
                  type="button"
                  onClick={() => setBlvGroupFilter(grp.key)}
                  className={`lf-sort-btn ${blvGroupFilter === grp.key ? 'active' : ''}`}
                  style={
                    blvGroupFilter !== grp.key
                      ? { background: '#141824', border: '1px solid rgba(255,255,255,0.08)' }
                      : undefined
                  }
                >
                  {grp.label} ({grp.count})
                </button>
              ))}
            </div>

            <div className="lf-blv-grid">
              {filteredChannels.map((ch) => {
                const isSelected =
                  activePlayback?.kind === 'channel' &&
                  activePlayback.channel?.id === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => openChannelPlayer(ch)}
                    className={`lf-blv-card ${isSelected ? 'active' : ''}`}
                  >
                    <img
                      src={ch.poster}
                      alt={ch.shortGroup}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="lf-pack-logo"
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: '0.8rem',
                          fontWeight: 700,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {ch.name}
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          marginTop: 4,
                          fontSize: '0.68rem',
                          color: '#94a3b8',
                        }}
                      >
                        <span className="lf-dot lf-dot--red" />
                        <span
                          style={{
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {ch.shortGroup}
                        </span>
                        <span
                          className={`lf-stream-tag ${
                            ch.protocol === 'flv' ? 'lf-stream-tag--flv' : ''
                          }`}
                          style={{ marginLeft: 'auto' }}
                        >
                          {ch.protocol}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

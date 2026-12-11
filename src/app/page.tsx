import {
  getLatestMovies,
  getMoviesByType,
  getMoviesByGenre,
  getMoviesByCountry,
  getKnownAnimeCatalog,
  getMultiSourceExclusiveFeeds,
  getMovieAudioType,
  isAnimeMovie,
  normalizeMovieTitleKey,
  slimMovieCard,
} from '@/lib/api';
import { MovieItem } from '@/types/movie';
import { probeImageDimensions, upgradeHeroImageUrl } from '@/lib/imageProbe';
import NetflixHero from '@/components/NetflixHero';
import NetflixRow from '@/components/NetflixRow';
import TopRankRow from '@/components/TopRankRow';

export const revalidate = 180;

interface HomeSections {
  heroMovies: MovieItem[];
  topRankMovies: MovieItem[];
  latestUnique: MovieItem[];
  vip4kUnique: MovieItem[];
  auraflixUnique: MovieItem[];
  hieugaphimUnique: MovieItem[];
  vsmovNguoncUnique: MovieItem[];
  dubbedUnique: MovieItem[];
  subOnlyUnique: MovieItem[];
  actionUnique: MovieItem[];
  seriesUnique: MovieItem[];
  koreaUnique: MovieItem[];
  chinaAsiaUnique: MovieItem[];
  singleUnique: MovieItem[];
  usUkUnique: MovieItem[];
  romanceUnique: MovieItem[];
  historicalUnique: MovieItem[];
  japanUnique: MovieItem[];
  horrorUnique: MovieItem[];
  tvShowsUnique: MovieItem[];
  animeUnique: MovieItem[];
}

interface HomeCacheEntry {
  data: HomeSections;
  expiry: number;
  staleExpiry: number;
}

const HOME_FRESH_TTL = 5 * 60 * 1000;
const HOME_STALE_TTL = 30 * 60 * 1000;

async function buildHomeSections(): Promise<HomeSections> {
  // Fetch multi-source union catalogs (KKPhim + NguonC + VSMOV + PhimHay VIP + Film4K + PhimHD) in parallel
  const [
    animeCatalog,
    exclusiveFeeds,
    latestP1Res,
    latestP2Res,
    thuyetMinhRes,
    longTiengRes,
    vietsubRes,
    seriesRes,
    singleRes,
    tvShowsRes,
    actionRes,
    koreaRes,
    usUkRes,
    romanceRes,
    historicalRes,
    japanP1Res,
    japanP2Res,
    horrorRes,
  ] = await Promise.all([
    getKnownAnimeCatalog(),
    getMultiSourceExclusiveFeeds(),
    getLatestMovies(1),
    getLatestMovies(2),
    getMoviesByType('phim-thuyet-minh', 1),
    getMoviesByType('phim-long-tieng', 1),
    getMoviesByType('phim-vietsub', 1),
    getMoviesByType('phim-bo', 1),
    getMoviesByType('phim-le', 1),
    getMoviesByType('tv-shows', 1),
    getMoviesByGenre('hanh-dong', 1),
    getMoviesByCountry('han-quoc', 1),
    getMoviesByCountry('au-my', 1),
    getMoviesByGenre('tinh-cam', 1),
    getMoviesByGenre('co-trang', 1),
    getMoviesByCountry('nhat-ban', 1),
    getMoviesByCountry('nhat-ban', 2),
    getMoviesByGenre('kinh-di', 1),
  ]);

  const { animeSlugs, animeTitleKeys, animeMovies: rawAnimePool } = animeCatalog;
  const { vip4kPool, auraflixPool, hieugaphimPool, vsmovNguoncPool, chinaAsiaPool } = exclusiveFeeds;

  const latestPool = [
    ...(latestP1Res?.data?.items || []),
    ...(latestP2Res?.data?.items || []),
  ];
  const dubbedPool = [
    ...(thuyetMinhRes?.data?.items || []),
    ...(longTiengRes?.data?.items || []),
    ...hieugaphimPool,
    ...vip4kPool,
    ...vsmovNguoncPool,
  ].filter((m) => getMovieAudioType(m) === 'thuyet-minh');
  const subOnlyPool = [
    ...(vietsubRes?.data?.items || []),
    ...auraflixPool,
    ...vip4kPool,
    ...vsmovNguoncPool,
  ].filter((m) => getMovieAudioType(m) === 'vietsub');
  const seriesPool = seriesRes?.data?.items || [];
  const singlePool = singleRes?.data?.items || [];
  const actionPool = actionRes?.data?.items || [];
  const koreaPool = koreaRes?.data?.items || [];
  const usUkPool = usUkRes?.data?.items || [];
  const romancePool = romanceRes?.data?.items || [];
  const historicalPool = historicalRes?.data?.items || [];
  const japanLiveActionPool = [
    ...(japanP1Res?.data?.items || []),
    ...(japanP2Res?.data?.items || []),
  ];
  const horrorPool = horrorRes?.data?.items || [];
  const tvShowsPool = tvShowsRes?.data?.items || [];

  // Curate top-ranked blockbusters & chart-topping recent releases across ALL sources for Hero Billboard
  const blockbusterSources: MovieItem[][] = [
    vip4kPool,
    auraflixPool,
    hieugaphimPool,
    vsmovNguoncPool,
    actionPool,
    usUkPool,
    koreaPool,
    chinaAsiaPool,
    singlePool,
    latestPool,
    seriesPool,
    dubbedPool,
    historicalPool,
    horrorPool,
  ];
  const candidateMap = new Map<string, { movie: MovieItem; poolHits: number }>();
  for (const pool of blockbusterSources) {
    const seenInPool = new Set<string>();
    for (const item of pool) {
      if (!item || !item.slug) continue;
      const key = item.slug.toLowerCase().trim();
      if (!key || seenInPool.has(key)) continue;
      seenInPool.add(key);
      if (isAnimeMovie(item, animeSlugs, animeTitleKeys)) continue;

      const existing = candidateMap.get(key);
      if (existing) {
        existing.poolHits += 1;
        // Prefer richer metadata (rating, chieurap, higher sourceCount, longer content)
        const prev = existing.movie;
        existing.movie = {
          ...prev,
          chieurap: prev.chieurap || item.chieurap,
          rating: Math.max(prev.rating || 0, item.rating || 0) || undefined,
          voteCount: Math.max(prev.voteCount || 0, item.voteCount || 0) || undefined,
          sourceCount: Math.max(prev.sourceCount || 0, item.sourceCount || 0) || undefined,
          content: (prev.content?.length || 0) >= (item.content?.length || 0) ? prev.content : item.content,
          category: (prev.category?.length || 0) >= (item.category?.length || 0) ? prev.category : item.category,
          country: (prev.country?.length || 0) >= (item.country?.length || 0) ? prev.country : item.country,
        };
      } else {
        candidateMap.set(key, { movie: item, poolHits: 1 });
      }
    }
  }

  const BLOCKBUSTER_GENRES = new Set([
    'hanh-dong',
    'vien-tuong',
    'khoa-hoc',
    'phieu-luu',
    'hinh-su',
    'chien-tranh',
    'bi-an',
    'kinh-di',
    'chinh-kich',
    'vo-thuat',
  ]);

  const scoreBlockbuster = (movie: MovieItem, poolHits: number): number => {
    const q = (movie.quality || '').toUpperCase();
    const ep = (movie.episode_current || '').toLowerCase();
    // Exclude trailers / CAM / TS low-grade rips from Hero Billboard
    if (
      q.includes('CAM') ||
      q.includes('TS') ||
      q.includes('HDCAM') ||
      ep.includes('trailer') ||
      ep.includes('sắp chiếu')
    ) {
      return -100;
    }

    let score = 0;
    const year = Number(movie.year) || 0;
    if (year >= 2026) score += 38;
    else if (year === 2025) score += 30;
    else if (year === 2024) score += 16;
    else if (year >= 2022) score += 6;
    else if (year > 0) score -= 18;

    if (movie.chieurap) score += 34;

    const rating = Number(movie.rating) || 0;
    if (rating >= 8.0) score += 36;
    else if (rating >= 7.2) score += 26;
    else if (rating >= 6.5) score += 14;
    else if (rating > 0 && rating < 5.5) score -= 10;

    const votes = Number(movie.voteCount) || 0;
    if (votes >= 500) score += 18;
    else if (votes >= 100) score += 10;

    const srcCount = movie.sourceCount || movie.sources?.length || 1;
    if (srcCount >= 3) score += 28;
    else if (srcCount >= 2) score += 18;

    score += Math.min(42, Math.max(0, poolHits - 1) * 14);

    if (Array.isArray(movie.category)) {
      let genreBonus = 0;
      for (const cat of movie.category) {
        if (BLOCKBUSTER_GENRES.has((cat.slug || '').toLowerCase())) {
          genreBonus += 8;
        }
      }
      score += Math.min(24, genreBonus);
    }

    if (q.includes('4K') || q.includes('FHD') || q.includes('HD')) score += 10;
    const langLower = (movie.lang || '').toLowerCase();
    if (langLower.includes('thuyết minh') || langLower.includes('lồng tiếng')) score += 6;

    const thumb = (movie.thumb_url || '').trim();
    const poster = (movie.poster_url || '').trim();
    if (thumb && !thumb.includes('placehold.co')) {
      score += 8;
      if (poster && thumb !== poster) score += 8;
    } else {
      score -= 40;
    }

    if ((movie.content || '').trim().length > 40) score += 4;
    return score;
  };

  const resolveChartTag = (movie: MovieItem, poolHits: number): string => {
    if (movie.chieurap) return 'BOM TẤN CHIẾU RẠP';
    if ((movie.rating || 0) >= 7.8) return 'TOP ĐIỂM CAO BXH';
    if ((movie.sourceCount || movie.sources?.length || 1) >= 3 || poolHits >= 3) {
      return 'XU HƯỚNG HÀNG ĐẦU';
    }
    const slugs = (movie.category || []).map((c) => (c.slug || '').toLowerCase());
    if (slugs.some((s) => s === 'hanh-dong' || s === 'vien-tuong' || s === 'phieu-luu')) {
      return 'SIÊU PHẨM BOM TẤN';
    }
    return `TOP BXH ${movie.year && movie.year >= 2025 ? movie.year : 'MỚI'}`;
  };

  const blockbusterPool: MovieItem[] = Array.from(candidateMap.values())
    .map(({ movie, poolHits }) => ({
      movie,
      poolHits,
      score: scoreBlockbuster(movie, poolHits),
    }))
    .filter((entry) => entry.score > 10)
    .sort((a, b) => b.score - a.score)
    .map((entry, idx) => ({
      ...entry.movie,
      heroRank: idx + 1,
      chartTag: resolveChartTag(entry.movie, entry.poolHits),
    }));

  // Global cross-row deduplicator (tracks exact slugs and normalized titles)
  const usedSlugs = new Set<string>();
  const usedTitles = new Set<string>();

  const takeUnique = (
    pools: MovieItem[][],
    limit: number,
    mode: 'live-action' | 'anime' = 'live-action',
    keepShortContent = false
  ): MovieItem[] => {
    const selected: MovieItem[] = [];
    for (const pool of pools) {
      for (const movie of pool) {
        if (selected.length >= limit) break;
        if (!movie) continue;

        const slug = (movie.slug || '').toLowerCase().trim();
        if (!slug || usedSlugs.has(slug)) continue;

        const posterUrl = (movie.poster_url || '').trim();
        const thumbUrl = (movie.thumb_url || '').trim();
        const hasRealPoster = Boolean(posterUrl && !posterUrl.includes('placehold.co'));
        const hasRealThumb = Boolean(thumbUrl && !thumbUrl.includes('placehold.co'));
        if (!hasRealPoster && !hasRealThumb) continue;

        const nameKey = normalizeMovieTitleKey(movie.name);
        const originKey = normalizeMovieTitleKey(movie.origin_name);
        if ((nameKey && usedTitles.has(nameKey)) || (originKey && usedTitles.has(originKey))) {
          continue;
        }

        const isAnime = isAnimeMovie(movie, animeSlugs, animeTitleKeys);
        if (mode === 'live-action' && isAnime) continue;
        if (mode === 'anime' && !isAnime) continue;

        usedSlugs.add(slug);
        if (nameKey) usedTitles.add(nameKey);
        if (originKey) usedTitles.add(originKey);
        selected.push(slimMovieCard(movie, keepShortContent));
      }
      if (selected.length >= limit) break;
    }
    return selected;
  };

  // Probe real pixel dimensions on the top 40 blockbuster candidates in parallel
  // so Hero Billboard ONLY displays verified horizontal (landscape) & sharp high-res artwork.
  const topCandidatesForProbe = blockbusterPool.slice(0, 40);
  const probedCandidates = await Promise.all(
    topCandidatesForProbe.map(async (movie) => {
      const thumbCandidate = upgradeHeroImageUrl(movie.thumb_url || '');
      const posterCandidate = upgradeHeroImageUrl(movie.poster_url || '');

      let chosenUrl = '';
      let chosenDim: { width: number; height: number; ratio: number } | null = null;

      if (thumbCandidate) {
        const d = await probeImageDimensions(thumbCandidate);
        if (d && d.ratio >= 1.35 && d.width >= 760 && d.height >= 400) {
          chosenUrl = thumbCandidate;
          chosenDim = d;
        }
      }

      // Some sources swap poster_url and thumb_url — check posterCandidate if thumb wasn't crisp landscape
      if (
        (!chosenDim || chosenDim.width < 1000) &&
        posterCandidate &&
        posterCandidate !== thumbCandidate
      ) {
        const d2 = await probeImageDimensions(posterCandidate);
        if (
          d2 &&
          d2.ratio >= 1.35 &&
          d2.width >= 760 &&
          d2.height >= 400 &&
          (!chosenDim || d2.width > chosenDim.width)
        ) {
          chosenUrl = posterCandidate;
          chosenDim = d2;
        }
      }

      if (!chosenDim || !chosenUrl) return null;
      return {
        movie: {
          ...movie,
          thumb_url: chosenUrl,
        },
        width: chosenDim.width,
        height: chosenDim.height,
        ratio: chosenDim.ratio,
      };
    })
  );

  const validLandscapeHeroes = probedCandidates.filter(
    (entry): entry is NonNullable<typeof entry> => entry !== null
  );

  // Strictly prioritize razor-sharp HD/4K (>= 1000px wide, >= 540px tall) horizontal banners first;
  // only top up with sharp 760px+ landscape banners if fewer than 10 ultra-HD ones exist.
  const ultraSharpLandscape = validLandscapeHeroes
    .filter((e) => e.width >= 1000 && e.height >= 540)
    .map((e) => e.movie);
  const crispLandscape = validLandscapeHeroes
    .filter((e) => e.width < 1000 && e.width >= 760 && e.height >= 400)
    .map((e) => e.movie);

  const verifiedHeroPool =
    ultraSharpLandscape.length >= 8
      ? ultraSharpLandscape
      : [...ultraSharpLandscape, ...crispLandscape];

  const rawHeroMovies = takeUnique(
    verifiedHeroPool.length > 0 ? [verifiedHeroPool] : [blockbusterPool],
    15,
    'live-action',
    true
  ).map((m, idx) => ({
    ...m,
    heroRank: idx + 1,
    chartTag: m.chartTag || `TOP BXH ${m.year && m.year >= 2025 ? m.year : 'MỚI'}`,
  }));

  return {
    heroMovies: rawHeroMovies,
    topRankMovies: takeUnique([blockbusterPool, latestPool, vip4kPool, vsmovNguoncPool, koreaPool, actionPool, seriesPool], 10, 'live-action'),
    latestUnique: takeUnique([latestPool, vip4kPool, vsmovNguoncPool, seriesPool, singlePool], 20, 'live-action'),
    vip4kUnique: takeUnique([vip4kPool], 20, 'live-action'),
    auraflixUnique: takeUnique([auraflixPool], 20, 'live-action'),
    hieugaphimUnique: takeUnique([hieugaphimPool], 20, 'live-action'),
    vsmovNguoncUnique: takeUnique([vsmovNguoncPool], 20, 'live-action'),
    dubbedUnique: takeUnique([dubbedPool], 20, 'live-action'),
    subOnlyUnique: takeUnique([subOnlyPool], 20, 'live-action'),
    actionUnique: takeUnique([actionPool, singlePool], 20, 'live-action'),
    seriesUnique: takeUnique([seriesPool, vsmovNguoncPool], 20, 'live-action'),
    koreaUnique: takeUnique([koreaPool], 20, 'live-action'),
    chinaAsiaUnique: takeUnique([chinaAsiaPool], 20, 'live-action'),
    singleUnique: takeUnique([singlePool, vip4kPool], 20, 'live-action'),
    usUkUnique: takeUnique([usUkPool], 20, 'live-action'),
    romanceUnique: takeUnique([romancePool], 20, 'live-action'),
    historicalUnique: takeUnique([historicalPool], 20, 'live-action'),
    japanUnique: takeUnique([japanLiveActionPool], 20, 'live-action'),
    horrorUnique: takeUnique([horrorPool], 20, 'live-action'),
    tvShowsUnique: takeUnique([tvShowsPool], 20, 'live-action'),
    animeUnique: takeUnique([rawAnimePool], 20, 'anime'),
  };
}

async function getHomeSections(): Promise<HomeSections> {
  const g = globalThis as any;
  const cached: HomeCacheEntry | undefined = g.__nuiphimHomeCache;
  const now = Date.now();

  if (cached) {
    if (now < cached.expiry) {
      return cached.data;
    }
    if (now < cached.staleExpiry) {
      if (!g.__nuiphimHomeInflight) {
        g.__nuiphimHomeInflight = buildHomeSections()
          .then((data) => {
            if (data.heroMovies.length > 0 || data.latestUnique.length > 0) {
              const t = Date.now();
              g.__nuiphimHomeCache = {
                data,
                expiry: t + HOME_FRESH_TTL,
                staleExpiry: t + HOME_STALE_TTL,
              };
            }
            return data;
          })
          .finally(() => {
            g.__nuiphimHomeInflight = null;
          });
      }
      return cached.data;
    }
  }

  if (g.__nuiphimHomeInflight) {
    return g.__nuiphimHomeInflight;
  }

  const promise = buildHomeSections()
    .then((data) => {
      if (data.heroMovies.length > 0 || data.latestUnique.length > 0) {
        const t = Date.now();
        g.__nuiphimHomeCache = {
          data,
          expiry: t + HOME_FRESH_TTL,
          staleExpiry: t + HOME_STALE_TTL,
        };
      }
      return data;
    })
    .finally(() => {
      g.__nuiphimHomeInflight = null;
    });

  g.__nuiphimHomeInflight = promise;
  return promise;
}

export default async function HomePage() {
  const {
    heroMovies,
    topRankMovies,
    latestUnique,
    vip4kUnique,
    auraflixUnique,
    hieugaphimUnique,
    vsmovNguoncUnique,
    dubbedUnique,
    subOnlyUnique,
    actionUnique,
    seriesUnique,
    koreaUnique,
    chinaAsiaUnique,
    singleUnique,
    usUkUnique,
    romanceUnique,
    historicalUnique,
    japanUnique,
    horrorUnique,
    tvShowsUnique,
    animeUnique,
  } = await getHomeSections();

  return (
    <div id="home-view">
      {/* Billboard Hero Banner with multi-slide */}
      {heroMovies.length > 0 && <NetflixHero movies={heroMovies} />}

      {/* Main Rows Container */}
      <main className="rows-container" id="rows-container">
        {/* Top 10 phim hot nhất */}
        {topRankMovies.length > 0 && (
          <TopRankRow
            title="Top 10 phim hot nhất 🔥"
            movies={topRankMovies}
          />
        )}

        {/* Mới cập nhật (Tổng hợp đa nguồn) */}
        {latestUnique.length > 0 && (
          <NetflixRow
            title="Mới cập nhật"
            viewAllLink="/danh-sach/phim-moi-cap-nhat"
            movies={latestUnique}
          />
        )}

        {/* Tuyển Chọn 4K & PhimHay VIP · Film4K */}
        {vip4kUnique.length > 0 && (
          <NetflixRow
            title="Kho Phim 4K & PhimHay VIP Tuyển Chọn ✨"
            viewAllLink="/danh-sach/kho-film4k"
            movies={vip4kUnique}
          />
        )}

        {/* AuraFlix VIP · ViCDN FHD & AuraFlix CMS */}
        {auraflixUnique.length > 0 && (
          <NetflixRow
            title="Kho Phim AuraFlix VIP • ViCDN FHD ⚡"
            viewAllLink="/danh-sach/kho-auraflix"
            movies={auraflixUnique}
          />
        )}

        {/* HieuGaPhim · Thuyết Minh AI Studio */}
        {hieugaphimUnique.length > 0 && (
          <NetflixRow
            title="Kho HieuGaPhim • Thuyết Minh AI Studio 🎙️"
            viewAllLink="/danh-sach/kho-hieugaphim"
            movies={hieugaphimUnique}
          />
        )}

        {/* Phim Hot Đa Nguồn · VSMOV · NguonC · PhimHD */}
        {vsmovNguoncUnique.length > 0 && (
          <NetflixRow
            title="Phim Hot Đa Nguồn · VSMOV & NguonC 🎬"
            viewAllLink="/danh-sach/phim-moi-cap-nhat"
            movies={vsmovNguoncUnique}
          />
        )}

        {/* Phim Thuyết Minh & Lồng Tiếng */}
        {dubbedUnique.length > 0 && (
          <NetflixRow
            title="Phim Thuyết Minh & Lồng Tiếng 🎙️"
            viewAllLink="/danh-sach/phim-thuyet-minh"
            movies={dubbedUnique}
          />
        )}

        {/* Phim Phụ Đề Vietsub */}
        {subOnlyUnique.length > 0 && (
          <NetflixRow
            title="Phim Phụ Đề Vietsub Chọn Lọc 💬"
            viewAllLink="/danh-sach/phim-vietsub"
            movies={subOnlyUnique}
          />
        )}

        {/* Phim Chiếu Rạp & Hành Động Bom Tấn */}
        {actionUnique.length > 0 && (
          <NetflixRow
            title="Phim Chiếu Rạp & Hành Động Bom Tấn 🎬"
            viewAllLink="/the-loai/hanh-dong"
            movies={actionUnique}
          />
        )}

        {/* Phim Bộ đáng xem */}
        {seriesUnique.length > 0 && (
          <NetflixRow
            title="Phim Bộ đáng xem"
            viewAllLink="/danh-sach/phim-bo"
            movies={seriesUnique}
          />
        )}

        {/* Phim Hàn Quốc Đặc Sắc */}
        {koreaUnique.length > 0 && (
          <NetflixRow
            title="Phim Hàn Quốc Đặc Sắc 🇰🇷"
            viewAllLink="/quoc-gia/han-quoc"
            movies={koreaUnique}
          />
        )}

        {/* Phim Trung Quốc & Hoa Ngữ Đỉnh Cao */}
        {chinaAsiaUnique.length > 0 && (
          <NetflixRow
            title="Phim Trung Quốc & Hoa Ngữ Đỉnh Cao 🐉"
            viewAllLink="/quoc-gia/trung-quoc"
            movies={chinaAsiaUnique}
          />
        )}

        {/* Phim Lẻ tuyển chọn */}
        {singleUnique.length > 0 && (
          <NetflixRow
            title="Phim Lẻ tuyển chọn"
            viewAllLink="/danh-sach/phim-le"
            movies={singleUnique}
          />
        )}

        {/* Phim Âu Mỹ Đặc Sắc */}
        {usUkUnique.length > 0 && (
          <NetflixRow
            title="Phim Âu Mỹ Đặc Sắc 🇺🇸"
            viewAllLink="/quoc-gia/au-my"
            movies={usUkUnique}
          />
        )}

        {/* Phim Tình Cảm Lãng Mạn */}
        {romanceUnique.length > 0 && (
          <NetflixRow
            title="Phim Tình Cảm Lãng Mạn 💕"
            viewAllLink="/the-loai/tinh-cam"
            movies={romanceUnique}
          />
        )}

        {/* Phim Cổ Trang */}
        {historicalUnique.length > 0 && (
          <NetflixRow
            title="Phim Cổ Trang Kịch Tính ⚔️"
            viewAllLink="/the-loai/co-trang"
            movies={historicalUnique}
          />
        )}

        {/* Phim Nhật Bản Tuyển Chọn (Live-action only) */}
        {japanUnique.length > 0 && (
          <NetflixRow
            title="Phim Nhật Bản Tuyển Chọn 🇯🇵"
            viewAllLink="/quoc-gia/nhat-ban"
            movies={japanUnique}
          />
        )}

        {/* Phim Kinh Dị & Bí Ẩn */}
        {horrorUnique.length > 0 && (
          <NetflixRow
            title="Phim Kinh Dị & Bí Ẩn 👻"
            viewAllLink="/the-loai/kinh-di"
            movies={horrorUnique}
          />
        )}

        {/* TV Shows */}
        {tvShowsUnique.length > 0 && (
          <NetflixRow
            title="TV Shows & Truyền Hình Thực Tế"
            viewAllLink="/danh-sach/tv-shows"
            movies={tvShowsUnique}
          />
        )}

        {/* Anime & Hoạt Hình Chọn Lọc (Dedicated Animation Row) */}
        {animeUnique.length > 0 && (
          <NetflixRow
            title="Anime & Hoạt Hình Chọn Lọc ✨"
            viewAllLink="/danh-sach/hoat-hinh"
            movies={animeUnique}
          />
        )}
      </main>
    </div>
  );
}

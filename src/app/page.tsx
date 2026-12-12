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
import CinemaSpotlightSection from '@/components/CinemaSpotlightSection';

export const revalidate = 180;

interface HomeSections {
  heroMovies: MovieItem[];
  topRankMovies: MovieItem[];
  cinemaSpotlightMovies: MovieItem[];
  latestUnique: MovieItem[];
  singleUnique: MovieItem[];
  singleDubbedUnique: MovieItem[];
  seriesUnique: MovieItem[];
  blockbusterSpotlightMovies: MovieItem[];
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

function isSingleMovieItem(movie: MovieItem): boolean {
  const t = String(movie.type || '').toLowerCase();
  if (t === 'single' || t === 'movie') return true;
  if (t === 'series' || t === 'tvshows') return false;
  const ep = String(movie.episode_current || '').toLowerCase();
  if (/tập\s*\d+|tap\s*\d+|\d+\s*\/\s*\d+/i.test(ep)) return false;
  return ep.includes('full') || ep === 'hd' || ep === 'fhd' || ep === '';
}

function isSeriesMovieItem(movie: MovieItem): boolean {
  const t = String(movie.type || '').toLowerCase();
  if (t === 'series') return true;
  if (t === 'single' || t === 'movie' || t === 'tvshows') return false;
  const ep = String(movie.episode_current || '').toLowerCase();
  return /tập\s*\d+|tap\s*\d+|\d+\s*\/\s*\d+/i.test(ep);
}

function enhanceSpotlightBackdrop(movie: MovieItem): MovieItem {
  const upgradedThumb = upgradeHeroImageUrl(movie.thumb_url || '');
  return {
    ...movie,
    thumb_url: upgradedThumb || movie.thumb_url || movie.poster_url,
  };
}

async function buildHomeSections(): Promise<HomeSections> {
  // Fetch multi-source union catalogs (KKPhim + OPhim + NguonC + VSMOV + PhimHay VIP + Film4K + AuraFlix + HieuGaPhim) in parallel
  const [
    animeCatalog,
    exclusiveFeeds,
    theaterRes,
    latestP1Res,
    latestP2Res,
    singleP1Res,
    singleP2Res,
    singleDubRes,
    thuyetMinhRes,
    longTiengRes,
    seriesP1Res,
    seriesP2Res,
    actionRes,
    usUkRes,
    koreaRes,
    tvShowsRes,
  ] = await Promise.all([
    getKnownAnimeCatalog(),
    getMultiSourceExclusiveFeeds(),
    getMoviesByType('phim-chieu-rap', 1),
    getLatestMovies(1),
    getLatestMovies(2),
    getMoviesByType('phim-le', 1),
    getMoviesByType('phim-le', 2),
    getMoviesByType('phim-le-thuyet-minh', 1),
    getMoviesByType('phim-thuyet-minh', 1),
    getMoviesByType('phim-long-tieng', 1),
    getMoviesByType('phim-bo', 1),
    getMoviesByType('phim-bo', 2),
    getMoviesByGenre('hanh-dong', 1),
    getMoviesByCountry('au-my', 1),
    getMoviesByCountry('han-quoc', 1),
    getMoviesByType('tv-shows', 1),
  ]);

  const { animeSlugs, animeTitleKeys, animeMovies: rawAnimePool } = animeCatalog;
  const { vip4kPool, film4kPool, nguoncPool, auraflixPool, hieugaphimPool, vsmovNguoncPool, chinaAsiaPool } =
    exclusiveFeeds;

  // Interleave dedicated Film4K & NguonC pools ahead of general pools so neither gets starved out of the top 12-20 slots
  const interleavePools = (...lists: MovieItem[][]): MovieItem[] => {
    const out: MovieItem[] = [];
    const maxLen = lists.reduce((m, l) => Math.max(m, l.length), 0);
    for (let i = 0; i < maxLen; i++) {
      for (const l of lists) {
        if (i < l.length) out.push(l[i]);
      }
    }
    return out;
  };

  const theaterRawPool = theaterRes?.data?.items || [];
  const latestPool = interleavePools(
    latestP1Res?.data?.items || [],
    film4kPool,
    nguoncPool,
    latestP2Res?.data?.items || []
  );
  const singlePool = interleavePools(
    singleP1Res?.data?.items || [],
    film4kPool.filter(isSingleMovieItem),
    nguoncPool.filter(isSingleMovieItem),
    singleP2Res?.data?.items || []
  );
  const singleDubbedPool = interleavePools(
    singleDubRes?.data?.items || [],
    film4kPool.filter((m) => isSingleMovieItem(m) && getMovieAudioType(m) === 'thuyet-minh'),
    nguoncPool.filter((m) => isSingleMovieItem(m) && getMovieAudioType(m) === 'thuyet-minh'),
    thuyetMinhRes?.data?.items || [],
    longTiengRes?.data?.items || [],
    singlePool,
    hieugaphimPool,
    vip4kPool,
    vsmovNguoncPool
  ).filter((m) => isSingleMovieItem(m) && getMovieAudioType(m) === 'thuyet-minh');

  const seriesPool = interleavePools(
    seriesP1Res?.data?.items || [],
    nguoncPool.filter(isSeriesMovieItem),
    film4kPool.filter(isSeriesMovieItem),
    seriesP2Res?.data?.items || []
  );
  const actionPool = actionRes?.data?.items || [];
  const usUkPool = usUkRes?.data?.items || [];
  const koreaPool = koreaRes?.data?.items || [];
  const tvShowsPool = tvShowsRes?.data?.items || [];

  // Curate top-ranked blockbusters & chart-topping recent releases across ALL sources for Hero Billboard & Phim Bom Tấn
  const blockbusterSources: MovieItem[][] = [
    theaterRawPool,
    film4kPool,
    nguoncPool,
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
    singleDubbedPool,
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
        const prev = existing.movie;
        existing.movie = {
          ...prev,
          chieurap: prev.chieurap || item.chieurap,
          rating: Math.max(prev.rating || 0, item.rating || 0) || undefined,
          voteCount: Math.max(prev.voteCount || 0, item.voteCount || 0) || undefined,
          sourceCount: Math.max(prev.sourceCount || 0, item.sourceCount || 0) || undefined,
          time: (prev.time?.length || 0) >= (item.time?.length || 0) ? prev.time : item.time,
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

  // Curated Cinema / Theater pool (prioritizing verified theatrical releases + Film4K & NguonC single movies)
  const theaterCuratedPool: MovieItem[] = [
    ...interleavePools(
      theaterRawPool,
      film4kPool.filter((m) => isSingleMovieItem(m)),
      nguoncPool.filter((m) => isSingleMovieItem(m))
    ),
    ...blockbusterPool.filter((m) => m.chieurap),
    ...vip4kPool.filter((m) => isSingleMovieItem(m)),
    ...auraflixPool.filter((m) => isSingleMovieItem(m)),
    ...singlePool.filter((m) => m.chieurap),
  ].sort((a, b) => {
    const aHasDualArt = a.thumb_url && a.poster_url && a.thumb_url !== a.poster_url ? 1 : 0;
    const bHasDualArt = b.thumb_url && b.poster_url && b.thumb_url !== b.poster_url ? 1 : 0;
    if (bHasDualArt !== aHasDualArt) return bHasDualArt - aHasDualArt;
    const aChieu = a.chieurap ? 1 : 0;
    const bChieu = b.chieurap ? 1 : 0;
    if (bChieu !== aChieu) return bChieu - aChieu;
    return (Number(b.year) || 0) - (Number(a.year) || 0);
  });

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

  // 1. Top 10 phim hot nhất
  const topRankMovies = takeUnique(
    [blockbusterPool, latestPool, vip4kPool, auraflixPool, vsmovNguoncPool, koreaPool, actionPool],
    10,
    'live-action'
  );

  // 2. Phim Chiếu Rạp (Cinema Spotlight showcase — 12 movies with genres + upgraded HD backdrop)
  const cinemaSpotlightMovies = takeUnique(
    [theaterCuratedPool, singlePool],
    12,
    'live-action',
    true
  ).map(enhanceSpotlightBackdrop);

  // 7. Phim Bom Tấn (Reserve early so it receives crisp high-impact blockbuster titles with HD backdrops)
  const blockbusterSpotlightMovies = takeUnique(
    [
      verifiedHeroPool,
      blockbusterPool,
      actionPool,
      usUkPool,
      vip4kPool,
      auraflixPool,
    ],
    12,
    'live-action',
    true
  ).map(enhanceSpotlightBackdrop);

  // 3. Phim mới cập nhật
  const latestUnique = takeUnique(
    [latestPool, vip4kPool, auraflixPool, hieugaphimPool, vsmovNguoncPool],
    20,
    'live-action'
  );

  // 5. Phim lẻ thuyết minh (Reserve before generic Phim lẻ so dubbed single movies are rich & distinct)
  const singleDubbedUnique = takeUnique(
    [singleDubbedPool],
    20,
    'live-action'
  );

  // 4. Phim lẻ
  const singleUnique = takeUnique(
    [
      singlePool.filter(isSingleMovieItem),
      vip4kPool.filter(isSingleMovieItem),
      auraflixPool.filter(isSingleMovieItem),
      hieugaphimPool.filter(isSingleMovieItem),
      vsmovNguoncPool.filter(isSingleMovieItem),
      usUkPool.filter(isSingleMovieItem),
    ],
    20,
    'live-action'
  );

  // 6. Phim Bộ
  const seriesUnique = takeUnique(
    [
      seriesPool,
      koreaPool.filter(isSeriesMovieItem),
      chinaAsiaPool.filter(isSeriesMovieItem),
      vsmovNguoncPool.filter(isSeriesMovieItem),
    ],
    20,
    'live-action'
  );

  // 8. TV Shows & Truyền Hình Thực Tế
  const tvShowsUnique = takeUnique([tvShowsPool], 20, 'live-action');

  // 9. Phim hoạt hình
  const animeUnique = takeUnique([rawAnimePool], 20, 'anime');

  return {
    heroMovies: rawHeroMovies,
    topRankMovies,
    cinemaSpotlightMovies,
    latestUnique,
    singleUnique,
    singleDubbedUnique,
    seriesUnique,
    blockbusterSpotlightMovies,
    tvShowsUnique,
    animeUnique,
  };
}

async function getHomeSections(): Promise<HomeSections> {
  const g = globalThis as any;
  const cached: HomeCacheEntry | undefined = g.__nuiphimHomeCacheV3;
  const now = Date.now();

  if (cached) {
    if (now < cached.expiry) {
      return cached.data;
    }
    if (now < cached.staleExpiry) {
      if (!g.__nuiphimHomeInflightV3) {
        g.__nuiphimHomeInflightV3 = buildHomeSections()
          .then((data) => {
            if (data.heroMovies.length > 0 || data.latestUnique.length > 0) {
              const t = Date.now();
              g.__nuiphimHomeCacheV3 = {
                data,
                expiry: t + HOME_FRESH_TTL,
                staleExpiry: t + HOME_STALE_TTL,
              };
            }
            return data;
          })
          .finally(() => {
            g.__nuiphimHomeInflightV3 = null;
          });
      }
      return cached.data;
    }
  }

  if (g.__nuiphimHomeInflightV3) {
    return g.__nuiphimHomeInflightV3;
  }

  const promise = buildHomeSections()
    .then((data) => {
      if (data.heroMovies.length > 0 || data.latestUnique.length > 0) {
        const t = Date.now();
        g.__nuiphimHomeCacheV3 = {
          data,
          expiry: t + HOME_FRESH_TTL,
          staleExpiry: t + HOME_STALE_TTL,
        };
      }
      return data;
    })
    .finally(() => {
      g.__nuiphimHomeInflightV3 = null;
    });

  g.__nuiphimHomeInflightV3 = promise;
  return promise;
}

export default async function HomePage() {
  const {
    heroMovies,
    topRankMovies,
    cinemaSpotlightMovies,
    latestUnique,
    singleUnique,
    singleDubbedUnique,
    seriesUnique,
    blockbusterSpotlightMovies,
    tvShowsUnique,
    animeUnique,
  } = await getHomeSections();

  return (
    <div id="home-view">
      {/* Billboard Hero Banner with multi-slide */}
      {heroMovies.length > 0 && <NetflixHero movies={heroMovies} />}

      {/* Main Content Sections (Restructured & Reordered) */}
      <main className="rows-container" id="rows-container">
        {/* 1. Top 10 phim hot nhất */}
        {topRankMovies.length > 0 && (
          <TopRankRow
            title="Top 10 phim hot nhất 🔥"
            movies={topRankMovies}
          />
        )}

        {/* 2. Phim Chiếu Rạp (Spotlight Showcase) */}
        {cinemaSpotlightMovies.length > 0 && (
          <CinemaSpotlightSection
            id="section-phim-chieu-rap"
            title="Phim Chiếu Rạp"
            viewAllLink="/danh-sach/phim-chieu-rap"
            movies={cinemaSpotlightMovies}
          />
        )}

        {/* 3. Phim mới cập nhật */}
        {latestUnique.length > 0 && (
          <NetflixRow
            title="Phim mới cập nhật"
            viewAllLink="/danh-sach/phim-moi-cap-nhat"
            movies={latestUnique}
            enrichTarget={{ kind: 'danh-sach', slug: 'phim-moi-cap-nhat', page: 1, limit: 20 }}
          />
        )}

        {/* 4. Phim lẻ */}
        {singleUnique.length > 0 && (
          <NetflixRow
            title="Phim lẻ"
            viewAllLink="/danh-sach/phim-le"
            movies={singleUnique}
            enrichTarget={{ kind: 'danh-sach', slug: 'phim-le', page: 1, limit: 20 }}
          />
        )}

        {/* 5. Phim lẻ thuyết minh */}
        {singleDubbedUnique.length > 0 && (
          <NetflixRow
            title="Phim lẻ thuyết minh"
            viewAllLink="/danh-sach/phim-le-thuyet-minh"
            movies={singleDubbedUnique}
            enrichTarget={{ kind: 'danh-sach', slug: 'phim-le-thuyet-minh', page: 1, limit: 20 }}
          />
        )}

        {/* 6. Phim Bộ */}
        {seriesUnique.length > 0 && (
          <NetflixRow
            title="Phim Bộ"
            viewAllLink="/danh-sach/phim-bo"
            movies={seriesUnique}
            enrichTarget={{ kind: 'danh-sach', slug: 'phim-bo', page: 1, limit: 20 }}
          />
        )}

        {/* 7. Phim bom tấn (Spotlight Showcase) */}
        {blockbusterSpotlightMovies.length > 0 && (
          <CinemaSpotlightSection
            id="section-phim-bom-tan"
            title="Phim bom tấn"
            viewAllLink="/danh-sach/phim-bom-tan"
            movies={blockbusterSpotlightMovies}
          />
        )}

        {/* 8. TV Shows & Truyền Hình Thực Tế */}
        {tvShowsUnique.length > 0 && (
          <NetflixRow
            title="TV Shows & Truyền Hình Thực Tế"
            viewAllLink="/danh-sach/tv-shows"
            movies={tvShowsUnique}
            enrichTarget={{ kind: 'danh-sach', slug: 'tv-shows', page: 1, limit: 20 }}
          />
        )}

        {/* 9. Phim hoạt hình */}
        {animeUnique.length > 0 && (
          <NetflixRow
            title="Phim hoạt hình"
            viewAllLink="/danh-sach/hoat-hinh"
            movies={animeUnique}
            enrichTarget={{ kind: 'danh-sach', slug: 'hoat-hinh', page: 1, limit: 20 }}
          />
        )}
      </main>
    </div>
  );
}

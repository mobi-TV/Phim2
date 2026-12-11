import { NextRequest, NextResponse } from 'next/server';
import { fetchEpisodesFromSource, getMovieDetail, warmupPhimHd, SourceType, SOURCES } from '@/lib/api';

export const dynamic = 'force-dynamic';

/**
 * GET /api/source?slug=movie-slug&source=phimhd&... OR ?slug=movie-slug&preload=1
 * Fetches episodes from a specific source, or pre-warms getMovieDetail RAM cache on card hover/press.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const slug = (searchParams.get('slug') || '').trim();
  const preload = searchParams.get('preload') === '1';

  // Fast hover/pointer-down detail pre-warmer: fills globalThis detailCache & returns HLS CDN origin for instant TLS preconnect
  if (preload) {
    if (!slug || slug.length > 200 || !/^[a-zA-Z0-9_-]+$/.test(slug)) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }
    try {
      const detail = await getMovieDetail(slug);
      let m3u8Origin = '';
      const firstM3u8 = detail?.episodes?.[0]?.server_data?.[0]?.link_m3u8 || '';
      if (firstM3u8 && firstM3u8.startsWith('https://')) {
        try {
          m3u8Origin = new URL(firstM3u8).origin;
        } catch {}
      }
      return NextResponse.json({
        ok: Boolean(detail?.episodes?.length),
        source: detail?.source || null,
        m3u8Origin,
      });
    } catch {
      return NextResponse.json({ ok: false });
    }
  }

  const source = (searchParams.get('source') || '').trim() as SourceType;
  const warmup = searchParams.get('warmup') === '1' || searchParams.get('warmup') === 'true';

  if (!source || !SOURCES[source]) {
    return NextResponse.json(
      { ok: false, error: 'Missing or invalid source parameter' },
      { status: 400 }
    );
  }

  // Silent background wake-up for Render-hosted PhimHD (~10s cold start)
  if (source === 'phimhd' && warmup) {
    try {
      const warmed = await warmupPhimHd();
      return NextResponse.json({
        ok: warmed,
        warmed,
        source: 'phimhd',
        sourceName: SOURCES.phimhd.name,
      });
    } catch {
      return NextResponse.json({
        ok: false,
        warmed: false,
        source: 'phimhd',
        sourceName: SOURCES.phimhd.name,
      });
    }
  }

  if (!slug || slug.length > 200 || !/^[a-zA-Z0-9_-]+$/.test(slug)) {
    return NextResponse.json(
      { ok: false, error: 'Missing or invalid slug parameter' },
      { status: 400 }
    );
  }

  const title = (searchParams.get('title') || '').trim().slice(0, 200);
  const originName = (searchParams.get('originName') || '').trim().slice(0, 200);

  const yearRaw = Number.parseInt((searchParams.get('year') || '').trim(), 10);
  const year = Number.isInteger(yearRaw) && yearRaw >= 1900 && yearRaw <= 2100 ? yearRaw : undefined;

  const mediaTypeRaw = (searchParams.get('mediaType') || '').trim();
  const mediaType: 'movie' | 'series' | undefined =
    mediaTypeRaw === 'movie' || mediaTypeRaw === 'series' ? mediaTypeRaw : undefined;

  const episodeRaw = (searchParams.get('episode') || '')
    .trim()
    .slice(0, 32)
    .replace(/[^a-zA-Z0-9._\s-]/g, '')
    .trim();

  const videoIdRaw = (searchParams.get('videoId') || '')
    .trim()
    .replace(/^phimhd:\/\//i, '')
    .slice(0, 260);
  const videoId =
    videoIdRaw && /^[a-zA-Z0-9_.:/=-]+$/.test(videoIdRaw) ? videoIdRaw : undefined;

  const tmdbRaw = (searchParams.get('tmdbId') || '').trim();
  const tmdbId = /^\d{1,10}$/.test(tmdbRaw) ? tmdbRaw : undefined;

  const imdbRaw = (searchParams.get('imdbId') || '').trim().toLowerCase();
  const imdbId = /^tt\d{4,12}$/.test(imdbRaw) ? imdbRaw : undefined;

  try {
    const result = await fetchEpisodesFromSource(slug, source, {
      title: title || undefined,
      originName: originName || undefined,
      year,
      mediaType,
      episode: episodeRaw || undefined,
      videoId,
      tmdbId,
      imdbId,
    });
    return NextResponse.json({
      ok: result.ok,
      source,
      sourceName: SOURCES[source].name,
      episodes: result.episodes,
    });
  } catch {
    return NextResponse.json(
      { ok: false, source, sourceName: SOURCES[source].name, episodes: [], error: 'Source temporarily unavailable' },
      { status: 200 }
    );
  }
}

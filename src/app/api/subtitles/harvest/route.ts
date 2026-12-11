import { NextRequest, NextResponse } from 'next/server';
import { harvestSubtitlesForMovie, isSafePublicHttpUrl } from '@/lib/subtitles';

export const dynamic = 'force-dynamic';

/**
 * GET /api/subtitles/harvest?slug=...&title=...&originName=...&year=2024&type=movie&season=1&episode=1&imdbId=tt...&tmdbId=...&streamUrl=...
 * Harvests & scores Vietnamese/English subtitles in full parallel across Film4K, HieuGaPhim, OpenSubtitles REST/v3,
 * YTS-Subs, YIFYSubtitles, Subf2m, SubtitleCat, VNStream, Gestdown, and HLS embedded tracks.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const rawSlug = (searchParams.get('slug') || '').trim().slice(0, 200);
  const slug = rawSlug && /^[a-zA-Z0-9_-]+$/.test(rawSlug) ? rawSlug : undefined;
  const title = (searchParams.get('title') || '').trim().slice(0, 200) || undefined;
  const originName = (searchParams.get('originName') || '').trim().slice(0, 200) || undefined;

  if (!slug && !title && !originName) {
    return NextResponse.json(
      { ok: false, error: 'Missing slug, title, or originName parameter' },
      { status: 400 }
    );
  }

  const yearRaw = Number.parseInt((searchParams.get('year') || '').trim(), 10);
  const year = Number.isInteger(yearRaw) && yearRaw >= 1900 && yearRaw <= 2100 ? yearRaw : undefined;

  const typeParam = (searchParams.get('type') || '').trim().toLowerCase();
  const type: 'movie' | 'series' = typeParam === 'series' ? 'series' : 'movie';

  const seasonRaw = Number.parseInt((searchParams.get('season') || '').trim(), 10);
  const season = Number.isInteger(seasonRaw) && seasonRaw > 0 && seasonRaw <= 50 ? seasonRaw : null;

  const episodeRaw = Number.parseInt((searchParams.get('episode') || '').trim(), 10);
  const episode = Number.isInteger(episodeRaw) && episodeRaw > 0 && episodeRaw <= 2000 ? episodeRaw : null;
  const episodeName = (searchParams.get('episodeName') || '').trim().slice(0, 80) || undefined;

  const offsetRaw = Number.parseFloat((searchParams.get('offset') || '0').trim());
  const offsetSec = Number.isFinite(offsetRaw) && Math.abs(offsetRaw) <= 120 ? offsetRaw : 0;

  const rawImdb = (searchParams.get('imdbId') || '').trim();
  const imdbId = /^tt\d{4,12}$/i.test(rawImdb) ? rawImdb.toLowerCase() : undefined;

  const rawTmdb = (searchParams.get('tmdbId') || '').trim();
  const tmdbId = /^\d{1,10}$/.test(rawTmdb) ? rawTmdb : undefined;

  const rawStreamUrl = (searchParams.get('streamUrl') || '').trim().slice(0, 1200);
  const streamUrl =
    rawStreamUrl && isSafePublicHttpUrl(rawStreamUrl) && rawStreamUrl.toLowerCase().includes('.m3u8')
      ? rawStreamUrl
      : undefined;

  const modeParam = (searchParams.get('mode') || 'all').trim().toLowerCase();
  const mode: 'fast' | 'deep' | 'all' =
    modeParam === 'fast' || modeParam === 'deep' ? modeParam : 'all';

  try {
    const result = await harvestSubtitlesForMovie({
      slug,
      title,
      originName,
      year,
      type,
      season,
      episode,
      episodeName,
      offsetSec,
      imdbId,
      tmdbId,
      streamUrl,
      mode,
    });

    const viCount = result.candidates.filter((c) => c.verifiedVietnamese).length;
    const enCount = result.candidates.filter((c) => !c.verifiedVietnamese).length;
    const distinctSources = new Set(
      result.candidates.map((c) => String(c.source || '').replace(/\s*#\d+$/, '').trim())
    );

    return NextResponse.json({
      ok: result.candidates.length > 0,
      mode,
      imdbId: result.imdbId,
      season,
      episode,
      count: result.candidates.length,
      sourcesCount: distinctSources.size,
      viCount,
      enCount,
      candidates: result.candidates.map((c) => ({
        id: c.id,
        source: c.source,
        releaseName: c.releaseName,
        lang: c.lang,
        verifiedVietnamese: c.verifiedVietnamese,
        episodeVerified: Boolean(c.episodeVerified),
        durationSpanSec: c.durationSpanSec || 0,
        lastCueSec: c.lastCueSec || 0,
        cueCount: c.cueCount,
        matchScore: c.matchScore,
        sampleLine: c.sampleLine,
        cues: c.cues,
      })),
    });
  } catch (err) {
    console.error('Subtitle harvest API error:', err);
    return NextResponse.json(
      { ok: false, error: 'Failed to harvest subtitles', candidates: [] },
      { status: 500 }
    );
  }
}

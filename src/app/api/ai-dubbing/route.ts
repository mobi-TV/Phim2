import { NextRequest, NextResponse } from 'next/server';
import { fetchHieugaphimAiDubTrack } from '@/lib/hieugaphim';

export const dynamic = 'force-dynamic';

/**
 * GET /api/ai-dubbing?slug=...&episode=1&episodeName=...&originName=...&name=...&year=2026
 * Uses upgraded HieuGaPhim Studio AI resolver with daily pass cookie, multi-slug fuzzy resolution
 * (year/season stripping + Studio AI pool lookup), full/1 episode fallback, and multi-part audio support.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const rawSlug = (searchParams.get('slug') || '').trim().slice(0, 200);
  if (!rawSlug || !/^[a-zA-Z0-9_-]+$/.test(rawSlug)) {
    return NextResponse.json({ ok: false, available: false, error: 'Invalid slug' }, { status: 400 });
  }

  const rawEp = (searchParams.get('episode') || '1').trim().slice(0, 32);
  const episodeName = (searchParams.get('episodeName') || '').trim().slice(0, 80);
  const originName = (searchParams.get('originName') || '').trim().slice(0, 200);
  const name = (searchParams.get('name') || '').trim().slice(0, 200);
  const yearRaw = Number.parseInt((searchParams.get('year') || '').trim(), 10);
  const year = Number.isInteger(yearRaw) && yearRaw >= 1900 && yearRaw <= 2100 ? String(yearRaw) : '';
  const altSlugsRaw = (searchParams.get('altSlugs') || '').trim();
  const altSlugs = altSlugsRaw
    ? altSlugsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 5)
    : [];

  const result = await fetchHieugaphimAiDubTrack(rawSlug, rawEp, {
    altSlugs,
    episodeName,
    originName,
    name,
    year,
    proxyBase: '/api/ai-dubbing/audio',
    timeoutMs: 4500,
  });

  return NextResponse.json(result);
}

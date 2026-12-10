import { NextRequest, NextResponse } from 'next/server';
import {
  getPrivateVaultConfig,
  getPublicVaultSourcesMeta,
  fetchVaultList,
  fetchVaultSearch,
  fetchVaultMeta,
  fetchVaultDetail,
  fetchVaultActors,
} from '@/lib/privateVaultEngine';

const PRIVATE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

function parsePositiveInt(raw: string | null, fallback: number, max: number): number {
  const n = parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(max, n);
}

function sanitizeParam(raw: string | null, maxLen = 120): string {
  return String(raw ?? '').trim().slice(0, maxLen);
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const action = sanitizeParam(sp.get('action'), 24) || 'sources';

  if (action === 'sources') {
    return NextResponse.json(
      {
        ok: true,
        config: getPrivateVaultConfig(),
        sources: getPublicVaultSourcesMeta(),
      },
      { headers: PRIVATE_HEADERS }
    );
  }

  const sourceId = sanitizeParam(sp.get('sourceId'), 80);
  if (!sourceId || !/^[a-zA-Z0-9_-]+$/.test(sourceId)) {
    return NextResponse.json(
      { ok: false, error: 'Thiếu hoặc sai mã nguồn độc lập.' },
      { status: 400, headers: PRIVATE_HEADERS }
    );
  }

  if (action === 'meta') {
    const meta = await fetchVaultMeta(sourceId);
    return NextResponse.json(meta, { headers: PRIVATE_HEADERS });
  }

  if (action === 'list') {
    const page = parsePositiveInt(sp.get('page'), 1, 500);
    const limit = parsePositiveInt(sp.get('limit'), 24, 48);
    const category = sanitizeParam(sp.get('category'), 80);
    const year = sanitizeParam(sp.get('year'), 10);
    const country = sanitizeParam(sp.get('country'), 60);
    const type = sanitizeParam(sp.get('type'), 30);
    const status = sanitizeParam(sp.get('status'), 30);
    const code = sanitizeParam(sp.get('code'), 100);
    const res = await fetchVaultList({
      sourceId,
      page,
      limit,
      category: category || undefined,
      year: /^\d{4}$/.test(year) ? year : undefined,
      country: country || undefined,
      type: type || undefined,
      status: status || undefined,
      code: code || undefined,
    });
    return NextResponse.json(res, { headers: PRIVATE_HEADERS });
  }

  if (action === 'search') {
    const keyword = sanitizeParam(sp.get('keyword'), 100);
    if (!keyword) {
      return NextResponse.json(
        { ok: false, items: [], page: 1, totalPages: 1, error: 'Vui lòng nhập từ khóa.' },
        { status: 400, headers: PRIVATE_HEADERS }
      );
    }
    const page = parsePositiveInt(sp.get('page'), 1, 500);
    const limit = parsePositiveInt(sp.get('limit'), 24, 48);
    const res = await fetchVaultSearch({ sourceId, keyword, page, limit });
    return NextResponse.json(res, { headers: PRIVATE_HEADERS });
  }

  if (action === 'actors') {
    const page = parsePositiveInt(sp.get('page') || sp.get('pg'), 1, 500);
    const limit = parsePositiveInt(sp.get('limit'), 24, 48);
    const keyword = sanitizeParam(sp.get('keyword') || sp.get('wd'), 100);
    const ids = sanitizeParam(sp.get('ids'), 80);
    const res = await fetchVaultActors({
      sourceId,
      page,
      limit,
      keyword: keyword || undefined,
      ids: ids || undefined,
    });
    return NextResponse.json(res, { headers: PRIVATE_HEADERS });
  }

  if (action === 'detail') {
    const slug = sanitizeParam(sp.get('slug'), 180);
    if (!slug) {
      return NextResponse.json(
        { ok: false, detail: null, error: 'Thiếu định danh phim.' },
        { status: 400, headers: PRIVATE_HEADERS }
      );
    }
    const res = await fetchVaultDetail({ sourceId, slug });
    return NextResponse.json(res, { headers: PRIVATE_HEADERS });
  }

  return NextResponse.json(
    { ok: false, error: 'Hành động không được hỗ trợ.' },
    { status: 400, headers: PRIVATE_HEADERS }
  );
}

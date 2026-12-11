import { NextRequest, NextResponse } from 'next/server';

const ALLOWED_IMAGE_HOSTS = new Set([
  'vsmov.com',
  'www.vsmov.com',
  'img.nguonc.com',
  'phim.nguonc.com',
  'img.phimhay.lat',
  'api.phimhay.lat',
  'phimimg.com',
  'img.ophim.live',
  'image.tmdb.org',
  'www.themoviedb.org',
  'fiml4k.fun',
  'auraflix.vip',
  'node-img-akm-cache.onflixcdn.com',
  'cdn.upanhlaylink.com',
  'encrypted-tbn0.gstatic.com',
]);

function getRefererForHost(hostname: string): string {
  if (hostname.includes('vsmov.com')) return 'https://vsmov.com/';
  if (hostname.includes('nguonc.com')) return 'https://phim.nguonc.com/';
  if (hostname.includes('phimhay.lat')) return 'https://phimhay.lat/';
  if (hostname.includes('fiml4k.fun')) return 'https://fiml4k.fun/';
  if (hostname.includes('auraflix.vip') || hostname.includes('onflixcdn.com')) return 'https://auraflix.vip/';
  if (hostname.includes('ophim.live')) return 'https://ophim1.com/';
  return 'https://phimapi.com/';
}

export async function GET(req: NextRequest) {
  const rawUrl = req.nextUrl.searchParams.get('u')?.trim() || '';
  if (!rawUrl) {
    return new NextResponse('Missing url', { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return new NextResponse('Invalid url', { status: 400 });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return new NextResponse('Unsupported protocol', { status: 400 });
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_IMAGE_HOSTS.has(host)) {
    return new NextResponse('Host not allowed', { status: 403 });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const upstream = await fetch(parsed.toString(), {
      cache: 'no-store',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        Referer: getRefererForHost(host),
      },
      signal: controller.signal,
    });

    if (!upstream.ok) {
      return new NextResponse('Upstream error', { status: upstream.status });
    }

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (!contentType.startsWith('image/')) {
      return new NextResponse('Not an image', { status: 502 });
    }

    const body = await upstream.arrayBuffer();
    if (body.byteLength < 64) {
      return new NextResponse('Empty image', { status: 502 });
    }

    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new NextResponse('Image fetch failed', { status: 502 });
  } finally {
    clearTimeout(timeout);
  }
}

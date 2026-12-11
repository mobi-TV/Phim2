import { getImageUrl } from '@/lib/api';

export interface ImageDimensions {
  width: number;
  height: number;
  ratio: number;
}

const DIM_CACHE_TTL = 60 * 60 * 1000; // 1 hour

interface DimCacheEntry {
  dim: ImageDimensions | null;
  expiry: number;
}

const gProbe = globalThis as unknown as {
  __nuiphimImgDimCache?: Map<string, DimCacheEntry>;
};
if (!gProbe.__nuiphimImgDimCache) {
  gProbe.__nuiphimImgDimCache = new Map<string, DimCacheEntry>();
}
const dimCache = gProbe.__nuiphimImgDimCache;

/** Upgrade low-res TMDB backdrop paths to crisp HD w1280 when applicable */
export function upgradeHeroImageUrl(rawUrl: string): string {
  const resolved = getImageUrl(rawUrl);
  if (!resolved || resolved.includes('placehold.co')) return '';
  if (resolved.includes('image.tmdb.org/t/p/')) {
    return resolved.replace(/\/t\/p\/(w300|w400|w500|w780)\//i, '/t/p/w1280/');
  }
  return resolved;
}

/** Parse real pixel dimensions from the first few KB of PNG, WebP, or JPEG bytes */
function parseImageDimensionsFromBuffer(buf: Buffer): ImageDimensions | null {
  if (buf.length < 24) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width/height at offsets 16..23
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf.length >= 24
  ) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width > 0 && height > 0) {
      return { width, height, ratio: width / height };
    }
  }

  // WebP: RIFF....WEBP
  if (
    buf.length >= 30 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    const chunk = buf.subarray(12, 16).toString('ascii');
    if (chunk === 'VP8X' && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      if (width > 0 && height > 0) return { width, height, ratio: width / height };
    } else if (chunk === 'VP8 ' && buf.length >= 30) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      if (width > 0 && height > 0) return { width, height, ratio: width / height };
    } else if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      if (width > 0 && height > 0) return { width, height, ratio: width / height };
    }
  }

  // JPEG: FF D8 ... SOFn marker
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i += 1;
        continue;
      }
      while (i < buf.length && buf[i] === 0xff) i += 1;
      if (i >= buf.length) break;
      const marker = buf[i++];
      if (
        marker === 0xd8 ||
        marker === 0xd9 ||
        marker === 0x01 ||
        (marker >= 0xd0 && marker <= 0xd7)
      ) {
        continue;
      }
      if (i + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(i);
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && i + 7 <= buf.length) {
        const height = buf.readUInt16BE(i + 3);
        const width = buf.readUInt16BE(i + 5);
        if (width > 0 && height > 0) {
          return { width, height, ratio: width / height };
        }
      }
      if (segLen < 2) break;
      i += segLen;
    }
  }

  return null;
}

/**
 * Probe an image URL's true pixel dimensions by reading only the first <= 32KB
 * of the response stream and aborting immediately once the header is parsed.
 */
export async function probeImageDimensions(
  url: string,
  timeoutMs = 1800
): Promise<ImageDimensions | null> {
  if (!url || url.includes('placehold.co')) return null;

  let fetchTarget = url;
  if (url.startsWith('/api/img?')) {
    try {
      const qs = new URLSearchParams(url.slice('/api/img?'.length));
      const inner = qs.get('u');
      if (inner && /^https?:\/\//i.test(inner)) {
        fetchTarget = inner;
      } else {
        return null;
      }
    } catch {
      return null;
    }
  } else if (!/^https?:\/\//i.test(url)) {
    return null;
  }

  const now = Date.now();
  const cached = dimCache.get(fetchTarget);
  if (cached && now < cached.expiry) {
    return cached.dim;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let result: ImageDimensions | null = null;

  try {
    const res = await fetch(fetchTarget, {
      signal: ctrl.signal,
      headers: {
        Range: 'bytes=0-32767',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      },
      cache: 'no-store',
    });

    if (res.ok && res.body) {
      const reader = res.body.getReader();
      const chunks: Buffer[] = [];
      let total = 0;
      const MAX_BYTES = 36 * 1024;

      while (total < MAX_BYTES) {
        const { value, done } = await reader.read();
        if (done || !value) break;
        chunks.push(Buffer.from(value));
        total += value.length;
        const dim = parseImageDimensionsFromBuffer(Buffer.concat(chunks));
        if (dim) {
          result = dim;
          reader.cancel().catch(() => {});
          break;
        }
      }

      if (!result && chunks.length > 0) {
        reader.cancel().catch(() => {});
        result = parseImageDimensionsFromBuffer(Buffer.concat(chunks));
      }
    }
  } catch {
    result = null;
  } finally {
    clearTimeout(timer);
  }

  // Cap cache size cleanly
  if (dimCache.size > 600) {
    const firstKey = dimCache.keys().next().value;
    if (firstKey) dimCache.delete(firstKey);
  }
  dimCache.set(fetchTarget, { dim: result, expiry: now + (result ? DIM_CACHE_TTL : 5 * 60 * 1000) });
  return result;
}

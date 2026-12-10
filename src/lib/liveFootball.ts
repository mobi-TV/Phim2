/**
 * Live Football Aggregator & Catalog Enricher (Núi Phim - Live Bóng)
 *
 * Combines:
 *  1) Live M3U schedule feed (`https://thtt.pages.dev/tttt.m3u`) with full `#EXTVLCOPT` Referer/UA capture
 *  2) All 6 Commentator 24/7 Packs (81 channels: COLA TV, GÀ VÀNG 33, GÀ VÀNG 33 SV2, KHÁN ĐÀI TV, GÀ VÀNG 24h, XÔI CHÈ TV)
 *  3) Real-time ESPN Soccer Scorepanel + Scoreboard enrichment for authentic Vietnamese League Names,
 *     Home & Away Team Crests, Live Scores, Match Clocks, and Priority Ranking.
 */

export const COLA_TV_LOGO =
  'https://raw.githubusercontent.com/quanlehong539/VTC-Now/refs/heads/main/ColaTV_logo.png';
export const GAVANG_33_LOGO =
  'https://raw.githubusercontent.com/quanlehong539/VTC-Now/refs/heads/main/GaVang33_logo.png';
export const KHANDAI_TV_LOGO = 'https://khandai1.link/images/logo-220.webp';
export const GAVANG_24H_LOGO =
  'https://cdn.gavangtv2026c.com/2026/07/cropped-gavangtv-logo.webp';
export const XOICHE_TV_LOGO = 'https://xoiche2.live/images/logo-220.webp';
export const COLA_TV_UA =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

export interface CommentatorChannel {
  id: string;
  name: string;
  streamUrl: string;
  shortGroup: string;
  group: string;
  poster: string;
  userAgent: string;
  protocol: 'hls' | 'flv';
}

export interface LiveMatchStream {
  id: string;
  name: string;
  blvName: string;
  channelGroup: string;
  quality: string;
  protocol: 'hls' | 'flv';
  url: string;
  referer?: string;
  userAgent?: string;
  needsProxy: boolean;
}

export interface MatchTiming {
  timestamp: number | null;
  status: 'live' | 'upcoming' | 'undated' | 'ended';
  formattedTime: string; // e.g. "07:30 10/12"
  cardTime: string; // e.g. "10-12 - 07:30" (exact reference layout)
  diffMinutes: number;
  hour?: number;
  minute?: number;
  day?: number;
  month?: number;
  year?: number;
}

export interface LiveFootballMatch {
  id: string;
  matchKey: string;
  sportType: 'football' | 'volleyball' | 'basketball' | 'esports';
  leagueName: string;
  leagueSlug?: string;
  homeTeam: string;
  awayTeam: string;
  homeLogo: string;
  awayLogo: string;
  homeScore: string | null;
  awayScore: string | null;
  matchClock: string | null;
  status: 'live' | 'upcoming' | 'undated' | 'ended';
  timing: MatchTiming;
  priorityScore: number;
  channelGroups: string[];
  blvNames: string[];
  streams: LiveMatchStream[];
  rawName: string;
  isCatalogEnriched: boolean;
}

export interface LiveFootballPayload {
  ok: boolean;
  updatedAt: string;
  liveCount: number;
  upcomingCount: number;
  totalMatches: number;
  totalChannels: number;
  matches: LiveFootballMatch[];
  commentatorGroups: Array<{
    key: string;
    label: string;
    logo: string;
    count: number;
    protocol: 'hls' | 'flv';
  }>;
  channels: CommentatorChannel[];
}

function makeCommentatorList(
  raw: Array<{ id: string; name: string; streamUrl: string }>,
  shortGroup: string,
  group: string,
  poster: string
): CommentatorChannel[] {
  return raw.map((ch) => ({
    ...ch,
    shortGroup,
    group,
    poster,
    userAgent: COLA_TV_UA,
    protocol: ch.streamUrl.toLowerCase().includes('.flv') ? 'flv' : 'hls',
  }));
}

export const COLA_TV_STREAMS: CommentatorChannel[] = makeCommentatorList(
  [
    { id: 'cola_aqua', name: 'BLV Aqua', streamUrl: 'https://live05.msdht.app/live/18812304.m3u8' },
    { id: 'cola_bidao', name: 'BLV Bí Đao', streamUrl: 'https://live05.msdht.app/live/99121525.m3u8' },
    { id: 'cola_casting', name: 'BLV Casting', streamUrl: 'https://live05.msdht.app/live/84753337.m3u8' },
    { id: 'cola_coca', name: 'BLV Coca', streamUrl: 'https://live05.msdht.app/live/24561735.m3u8' },
    { id: 'cola_cozy', name: 'BLV Cozy', streamUrl: 'https://live05.msdht.app/live/87379114.m3u8' },
    { id: 'cola_c2', name: 'BLV C2', streamUrl: 'https://live05.msdht.app/live/08552895.m3u8' },
    { id: 'cola_drthanh', name: 'BLV Dr Thanh', streamUrl: 'https://live05.msdht.app/live/79665343.m3u8' },
    { id: 'cola_fanta', name: 'BLV Fanta', streamUrl: 'https://live05.msdht.app/live/71426314.m3u8' },
    { id: 'cola_gialang', name: 'BLV Già Làng', streamUrl: 'https://live05.msdht.app/live/14830711.m3u8' },
    { id: 'cola_hovan', name: 'BLV Hổ Vằn', streamUrl: 'https://live05.msdht.app/live/07428422.m3u8' },
    { id: 'cola_khongdo', name: 'BLV Không Độ', streamUrl: 'https://live05.msdht.app/live/41943555.m3u8' },
    { id: 'cola_lavie', name: 'BLV Lavie', streamUrl: 'https://live05.msdht.app/live/75748097.m3u8' },
    { id: 'cola_monster', name: 'BLV Monster', streamUrl: 'https://live05.msdht.app/live/75915087.m3u8' },
    { id: 'cola_mountaindew', name: 'BLV Mountain Dew', streamUrl: 'https://live05.msdht.app/live/87547578.m3u8' },
    { id: 'cola_olong', name: 'BLV Ôlong', streamUrl: 'https://live05.msdht.app/live/97312754.m3u8' },
    { id: 'cola_pepsi', name: 'BLV Pepsi', streamUrl: 'https://live05.msdht.app/live/43612277.m3u8' },
    { id: 'cola_pocari', name: 'BLV Pocari', streamUrl: 'https://live05.msdht.app/live/19919577.m3u8' },
    { id: 'cola_redbull', name: 'BLV Redbull', streamUrl: 'https://live05.msdht.app/live/68848594.m3u8' },
    { id: 'cola_revive', name: 'BLV Revive', streamUrl: 'https://live05.msdht.app/live/33982309.m3u8' },
    { id: 'cola_rockstar', name: 'BLV Rockstar', streamUrl: 'https://live05.msdht.app/live/82054853.m3u8' },
    { id: 'cola_rongdo', name: 'BLV Rồng Đỏ', streamUrl: 'https://live05.msdht.app/live/88508431.m3u8' },
    { id: 'cola_samurai', name: 'BLV Samurai', streamUrl: 'https://live05.msdht.app/live/07808742.m3u8' },
    { id: 'cola_soda', name: 'BLV Soda', streamUrl: 'https://live05.msdht.app/live/02456966.m3u8' },
    { id: 'cola_sprite', name: 'BLV Sprite', streamUrl: 'https://live05.msdht.app/live/03698521.m3u8' },
  ],
  'COLA TV',
  'COLA TV',
  COLA_TV_LOGO
);

export const GAVANG_33_STREAMS: CommentatorChannel[] = makeCommentatorList(
  [
    { id: 'gavang33_sieubeu', name: 'BLV Gà Siêu Bệu', streamUrl: 'https://live2.zktsva.app/live/289650.m3u8' },
    { id: 'gavang33_sieukieu', name: 'BLV Gà Siêu Kiêu', streamUrl: 'https://live2.zktsva.app/live/741294.m3u8' },
    { id: 'gavang33_sieungo', name: 'BLV Gà Siêu Ngố', streamUrl: 'https://live2.zktsva.app/live/301238.m3u8' },
    { id: 'gavang33_sieunhi', name: 'BLV Gà Siêu Nhí', streamUrl: 'https://live2.zktsva.app/live/301263.m3u8' },
    { id: 'gavang33_sieupeo', name: 'BLV Gà Siêu Péo', streamUrl: 'https://live2.zktsva.app/live/303098.m3u8' },
    { id: 'gavang33_sieuquy', name: 'BLV Gà Siêu Quỷ', streamUrl: 'https://live2.zktsva.app/live/304565.m3u8' },
    { id: 'gavang33_sieuto', name: 'BLV Gà Siêu Tồ', streamUrl: 'https://live2.zktsva.app/live/796315.m3u8' },
    { id: 'gavang33_sieutoc', name: 'BLV Gà Siêu Tốc', streamUrl: 'https://live2.zktsva.app/live/307240.m3u8' },
    { id: 'gavang33_sieugay', name: 'BLV Gà Siêu Gáy', streamUrl: 'https://live2.zktsva.app/live/294335.m3u8' },
    { id: 'gavang33_sieuson', name: 'BLV Gà Siêu Son', streamUrl: 'https://live2.zktsva.app/live/306290.m3u8' },
  ],
  'GÀ VÀNG 33',
  'GÀ VÀNG 33',
  GAVANG_33_LOGO
);

export const GAVANG_33_SV2_STREAMS: CommentatorChannel[] = makeCommentatorList(
  [
    { id: 'gavang33_sv2_olong', name: 'BLV Gà Ô Long', streamUrl: 'https://live2.zktsva.app/live/432017.flv' },
    { id: 'gavang33_sv2_sieubeu', name: 'BLV Gà Siêu Bệu', streamUrl: 'https://live2.zktsva.app/live/289650.flv' },
    { id: 'gavang33_sv2_sieukieu', name: 'BLV Gà Siêu Kiêu', streamUrl: 'https://live2.zktsva.app/live/741294.flv' },
    { id: 'gavang33_sv2_sieungo', name: 'BLV Gà Siêu Ngố', streamUrl: 'https://live2.zktsva.app/live/301238.flv' },
    { id: 'gavang33_sv2_sieunhi', name: 'BLV Gà Siêu Nhí', streamUrl: 'https://live2.zktsva.app/live/301263.flv' },
    { id: 'gavang33_sv2_sieupeo', name: 'BLV Gà Siêu Péo', streamUrl: 'https://live2.zktsva.app/live/303098.flv' },
    { id: 'gavang33_sv2_sieuquy', name: 'BLV Gà Siêu Quỷ', streamUrl: 'https://live2.zktsva.app/live/304565.flv' },
    { id: 'gavang33_sv2_sieuto', name: 'BLV Gà Siêu Tồ', streamUrl: 'https://live2.zktsva.app/live/796315.flv' },
    { id: 'gavang33_sv2_sieutoc', name: 'BLV Gà Siêu Tốc', streamUrl: 'https://live2.zktsva.app/live/307240.flv' },
    { id: 'gavang33_sv2_sieugay', name: 'BLV Gà Siêu Gáy', streamUrl: 'https://live2.zktsva.app/live/294335.flv' },
    { id: 'gavang33_sv2_sieuson', name: 'BLV Gà Siêu Son', streamUrl: 'https://live2.zktsva.app/live/306290.flv' },
  ],
  'GÀ VÀNG 33 SV2',
  'GÀ VÀNG 33 SV2',
  GAVANG_33_LOGO
);

export const KHANDAI_TV_STREAMS: CommentatorChannel[] = makeCommentatorList(
  [
    { id: 'khandai_chimnho', name: 'BLV Chim Nhỏ', streamUrl: 'https://luong.phaohoa.live/live/phaohoa5/index.m3u8' },
    { id: 'khandai_enzo', name: 'BLV Enzo', streamUrl: 'https://luong.phaohoa.live/live/phaohoa2/index.m3u8' },
    { id: 'khandai_famy', name: 'BLV Famy', streamUrl: 'https://luong.phaohoa.live/live/phaohoa6/index.m3u8' },
    { id: 'khandai_nguoikien', name: 'BLV Người Kiến', streamUrl: 'https://luong.phaohoa.live/live/phaohoa1/index.m3u8' },
    { id: 'khandai_kaka', name: 'BLV KaKa', streamUrl: 'https://luong.phaohoa.live/live/phaohoa7/index.m3u8' },
    { id: 'khandai_phaothu', name: 'BLV Pháo Thủ', streamUrl: 'https://luong.phaohoa.live/live/phaohoa4/index.m3u8' },
    { id: 'khandai_tay', name: 'BLV Tày', streamUrl: 'https://luong.phaohoa.live/live/phaohoa8/index.m3u8' },
    { id: 'khandai_tieumay', name: 'BLV Tiểu Mây', streamUrl: 'https://luong.phaohoa.live/live/phaohoa9/index.m3u8' },
    { id: 'khandai_vanminh', name: 'BLV Văn Minh', streamUrl: 'https://luong.phaohoa.live/live/phaohoa3/index.m3u8' },
    { id: 'khandai_leesin', name: 'BLV Lee Sin', streamUrl: 'https://luong.phaohoa.live/live/phaohoa10/index.m3u8' },
  ],
  'KHÁN ĐÀI TV',
  'KHÁN ĐÀI TV',
  KHANDAI_TV_LOGO
);

export const GAVANG_24H_STREAMS: CommentatorChannel[] = makeCommentatorList(
  [
    { id: 'gavang24h_suplo', name: 'BLV SÚP LƠ', streamUrl: 'https://playback.livetl004.com/live/6a9a5525864ea536c2577392.flv' },
    { id: 'gavang24h_cris', name: 'BLV CRIS', streamUrl: 'https://playback.livetl004.com/live/69aa9525f5ec459ae275b43f.flv' },
    { id: 'gavang24h_giangadan', name: 'BLV GIÀNG A DÂN', streamUrl: 'https://playback.livetl004.com/live/69f42e961f739deff81510c0.flv' },
    { id: 'gavang24h_saitama', name: 'BLV SAITAMA', streamUrl: 'https://playback.livetl004.com/live/69f42e961f739deff81510c0.flv' },
    { id: 'gavang24h_sieuquay', name: 'BLV SIÊU QUẬY', streamUrl: 'https://playback.livetl002.com/live/6a2a59b347bbddd62a8dc4e4.flv' },
    { id: 'gavang24h_cotunghiem', name: 'BLV CỐ TƯ NGHIÊM', streamUrl: 'https://playback.livetl004.com/live/69a1aaa7230584579e2d5ce1.flv' },
    { id: 'gavang24h_kayti', name: 'BLV KAYTI', streamUrl: 'https://playback.livetl004.com/live/69b8e6f43bcf2231c35d5144.flv' },
    { id: 'gavang24h_camap', name: 'BLV CÁ MẬP', streamUrl: 'https://playback.livetl006.com/live/6a0c7c4b1ae4d6db02433c48.flv' },
    { id: 'gavang24h_lubo', name: 'BLV LỮ BỐ', streamUrl: 'https://playback.livetl006.com/live/6a9776215126529dede9bf51.flv' },
    { id: 'gavang24h_thichduthu', name: 'BLV THÍCH ĐỦ THỨ', streamUrl: 'https://playback.livetl002.com/live/6a704ad865997681f18c2160.flv' },
    { id: 'gavang24h_khanghi', name: 'BLV KHANG HI', streamUrl: 'https://playback.livetl006.com/live/6a7c0d8f65997681f18cacc4.flv' },
    { id: 'gavang24h_rio', name: 'BLV RIO', streamUrl: 'https://playback.livetl004.com/live/6a01a2511e8555d7a3685f5c.flv' },
    { id: 'gavang24h_mannui', name: 'BLV MÁN NÚI', streamUrl: 'https://playback.livetl002.com/live/69cf6331585c5992182f4160.flv' },
    { id: 'gavang24h_along', name: 'BLV A LONG', streamUrl: 'https://playback.livetl004.com/live/69ef10b47146e04fbe6d4363.flv' },
    { id: 'gavang24h_meomeo', name: 'BLV MEOMEO', streamUrl: 'https://playback.livetl004.com/live/69be75e0a0a45974afb67776.flv' },
    { id: 'gavang24h_doandu', name: 'BLV ĐOÀN DỰ', streamUrl: 'https://playback.livetl006.com/live/6a5df755b89dded67b39b8bc.flv' },
    { id: 'gavang24h_nguoikien', name: 'BLV NGƯỜI KIẾN', streamUrl: 'https://playback.livetl004.com/live/6a439a7fb89dded67b208b87.flv' },
    { id: 'gavang24h_titan', name: 'BLV Titan', streamUrl: 'https://playback.livetl006.com/live/69d37c3a4da3e15776b6db56.flv' },
  ],
  'GÀ VÀNG 24h',
  'GÀ VÀNG 24h',
  GAVANG_24H_LOGO
);

export const XOICHE_TV_STREAMS: CommentatorChannel[] = makeCommentatorList(
  [
    { id: 'xoiche_xoixeo', name: 'BLV Xôi Xéo', streamUrl: 'https://live.khoga.space/live/livehub1/index.m3u8' },
    { id: 'xoiche_xoiga', name: 'BLV Xôi Gà', streamUrl: 'https://live.khoga.space/live/livehub2/index.m3u8' },
    { id: 'xoiche_xoixoai', name: 'BLV Xôi Xoài', streamUrl: 'https://live.khoga.space/live/livehub3/index.m3u8' },
    { id: 'xoiche_garung', name: 'BLV Gà Rừng', streamUrl: 'https://live.khoga.space/live/livehub4/index.m3u8' },
    { id: 'xoiche_khoche', name: 'BLV Khô Chè', streamUrl: 'https://live.khoga.space/live/livehub5/index.m3u8' },
    { id: 'xoiche_gatre', name: 'BLV Gà Tre', streamUrl: 'https://live.khoga.space/live/livehub6/index.m3u8' },
    { id: 'xoiche_tammao', name: 'BLV Tam Mao', streamUrl: 'https://live.khoga.space/live/livehub8/index.m3u8' },
    { id: 'xoiche_khocay', name: 'BLV Khô Cay', streamUrl: 'https://live.khoga.space/live/livehub9/index.m3u8' },
    { id: 'xoiche_tay', name: 'BLV Tày', streamUrl: 'https://live.khoga.space/live/livehub10/index.m3u8' },
  ],
  'XÔI CHÈ TV',
  'XÔI CHÈ TV',
  XOICHE_TV_LOGO
);

export const ALL_COMMENTATOR_STREAMS: CommentatorChannel[] = [
  ...COLA_TV_STREAMS,
  ...GAVANG_33_STREAMS,
  ...GAVANG_33_SV2_STREAMS,
  ...KHANDAI_TV_STREAMS,
  ...GAVANG_24H_STREAMS,
  ...XOICHE_TV_STREAMS,
];

const STATIC_ALLOWED_STREAM_HOSTS = new Set<string>([
  'live05.msdht.app',
  'live2.zktsva.app',
  'luong.phaohoa.live',
  'playback.livetl002.com',
  'playback.livetl004.com',
  'playback.livetl006.com',
  'live.khoga.space',
]);

// Dynamic host allowlist updated whenever the live M3U feed is parsed (prevents open SSRF)
const dynamicAllowedStreamHosts = new Set<string>(STATIC_ALLOWED_STREAM_HOSTS);

export function registerAllowedStreamHost(rawUrl: string): void {
  try {
    const u = new URL(rawUrl);
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      dynamicAllowedStreamHosts.add(u.hostname.toLowerCase());
    }
  } catch {
    // ignore invalid URL
  }
}

export function isAllowedLiveStreamHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (dynamicAllowedStreamHosts.has(lower)) return true;
  // Also permit subdomains of registered stream CDNs (e.g. edge1.edgemaxcdn.org -> edgemaxcdn.org)
  for (const allowed of dynamicAllowedStreamHosts) {
    const parts = allowed.split('.');
    if (parts.length >= 2) {
      const root = parts.slice(-2).join('.');
      if (root.length >= 5 && (lower === root || lower.endsWith(`.${root}`))) {
        return true;
      }
    }
  }
  return false;
}

export function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
      return false;
    }
    // Block IPv4 loopback, RFC1918 private ranges, link-local / cloud metadata 169.254.x.x
    const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
      const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
      if (a === 10 || a === 127 || a === 0) return false;
      if (a === 169 && b === 254) return false;
      if (a === 172 && b >= 16 && b <= 31) return false;
      if (a === 192 && b === 168) return false;
      if (a === 100 && b >= 64 && b <= 127) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function getVietnamNow(): Date {
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  return new Date(utc + 7 * 3600000);
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function parseMatchKickoffTime(rawTitle: string): MatchTiming {
  if (!rawTitle) {
    return { timestamp: null, status: 'undated', formattedTime: '', cardTime: '', diffMinutes: 0 };
  }
  const vnNow = getVietnamNow();
  const currentYear = vnNow.getFullYear();
  const currentMonth = vnNow.getMonth() + 1;
  const currentDay = vnNow.getDate();

  let hour: number | null = null;
  let minute: number | null = null;
  let day: number | null = null;
  let month: number | null = null;
  let year = currentYear;

  const isExplicitLive =
    rawTitle.includes('🟢') ||
    /(?:^|\s|\[)(?:live|trực tiếp|đang đá|hiệp 1|hiệp 2)(?:\s|\]|$)/i.test(rawTitle);

  const p1 = rawTitle.match(
    /(?:^|[^\d])(\d{1,2})[h:](\d{2})\s*[-/|\s]\s*(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?/i
  );
  const p2 = rawTitle.match(
    /(?:^|[^\d])(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\s*[-/|\s]\s*(\d{1,2})[h:](\d{2})/i
  );
  const p3 = rawTitle.match(/(?:^|[^\d])(\d{1,2})[h:](\d{2})(?![h:\d])/i);

  if (p1) {
    hour = parseInt(p1[1], 10);
    minute = parseInt(p1[2], 10);
    day = parseInt(p1[3], 10);
    month = parseInt(p1[4], 10);
    if (p1[5]) year = parseInt(p1[5], 10);
  } else if (p2) {
    day = parseInt(p2[1], 10);
    month = parseInt(p2[2], 10);
    if (p2[3]) year = parseInt(p2[3], 10);
    hour = parseInt(p2[4], 10);
    minute = parseInt(p2[5], 10);
  } else if (p3) {
    hour = parseInt(p3[1], 10);
    minute = parseInt(p3[2], 10);
    day = currentDay;
    month = currentMonth;
  }

  if (hour !== null && minute !== null && day !== null && month !== null) {
    const matchVnDate = new Date(year, month - 1, day, hour, minute, 0);
    const diffMinutes = (vnNow.getTime() - matchVnDate.getTime()) / (60 * 1000);
    const formattedTime = `${pad2(hour)}:${pad2(minute)} ${pad2(day)}/${pad2(month)}`;
    const cardTime = `${pad2(day)}-${pad2(month)} - ${pad2(hour)}:${pad2(minute)}`;

    let status: MatchTiming['status'] = 'upcoming';
    if (isExplicitLive || (diffMinutes >= -15 && diffMinutes <= 135)) {
      status = 'live';
    } else if (diffMinutes > 135) {
      status = 'ended';
    }

    return {
      timestamp: matchVnDate.getTime(),
      status,
      formattedTime,
      cardTime,
      diffMinutes,
      hour,
      minute,
      day,
      month,
      year,
    };
  }

  return {
    timestamp: null,
    status: isExplicitLive ? 'live' : 'undated',
    formattedTime: isExplicitLive ? 'LIVE' : '',
    cardTime: isExplicitLive ? 'ĐANG DIỄN RA' : '',
    diffMinutes: 0,
  };
}

// =========================================================================
// VIETNAMESE LEAGUE NAME MAPPER & PRIORITY TIERS
// =========================================================================
const LEAGUE_VI_MAP: Record<string, { name: string; priority: number }> = {
  'uefa.champions': { name: 'Cúp C1 Châu Âu', priority: 100 },
  'uefa.europa': { name: 'Cúp C2 Châu Âu', priority: 94 },
  'uefa.europa.conf': { name: 'Cúp C3 Châu Âu', priority: 86 },
  'eng.1': { name: 'Ngoại Hạng Anh', priority: 98 },
  'esp.1': { name: 'VĐQG Tây Ban Nha', priority: 95 },
  'ita.1': { name: 'VĐQG Ý (Serie A)', priority: 93 },
  'ger.1': { name: 'VĐQG Đức (Bundesliga)', priority: 92 },
  'fra.1': { name: 'VĐQG Pháp (Ligue 1)', priority: 89 },
  'eng.2': { name: 'Hạng Nhất Anh', priority: 78 },
  'esp.2': { name: 'Hạng 2 Tây Ban Nha', priority: 70 },
  'ita.2': { name: 'Hạng 2 Ý (Serie B)', priority: 70 },
  'ger.2': { name: 'Hạng 2 Đức', priority: 70 },
  'fra.2': { name: 'Hạng 2 Pháp', priority: 68 },
  'eng.fa': { name: 'Cúp FA Anh', priority: 88 },
  'eng.league_cup': { name: 'Cúp Liên Đoàn Anh', priority: 84 },
  'esp.copa_del_rey': { name: 'Cúp Nhà Vua TBN', priority: 85 },
  'ned.1': { name: 'VĐQG Hà Lan', priority: 80 },
  'por.1': { name: 'VĐQG Bồ Đào Nha', priority: 80 },
  'tur.1': { name: 'VĐQG Thổ Nhĩ Kỳ', priority: 76 },
  'sau.1': { name: 'VĐQG Ả Rập Xê Út', priority: 82 },
  'usa.1': { name: 'Nhà Nghề Mỹ (MLS)', priority: 79 },
  'usa.usl.1': { name: 'Hạng Nhất USA', priority: 62 },
  'mex.1': { name: 'VĐQG Mexico', priority: 74 },
  'mex.w.1': { name: 'VĐQG Nữ Mexico', priority: 66 },
  'bra.1': { name: 'VĐQG Brazil', priority: 81 },
  'arg.1': { name: 'VĐQG Argentina', priority: 80 },
  'col.1': { name: 'VĐQG Colombia', priority: 72 },
  'hon.1': { name: 'VĐQG Honduras', priority: 64 },
  'crc.1': { name: 'VĐQG Costa Rica', priority: 65 },
  'afc.champions': { name: 'Cúp C1 Châu Á', priority: 88 },
  'afc.cup': { name: 'Cúp C2 Châu Á (AFC)', priority: 85 },
  'asean.championship': { name: 'Cúp Đông Nam Á', priority: 90 },
  'vnm.1': { name: 'V-League Việt Nam', priority: 92 },
  'idn.1': { name: 'VĐQG Indonesia', priority: 72 },
  'tha.1': { name: 'VĐQG Thái Lan', priority: 74 },
  'jpn.1': { name: 'VĐQG Nhật Bản (J1)', priority: 78 },
  'kor.1': { name: 'VĐQG Hàn Quốc (K1)', priority: 78 },
  'aus.1': { name: 'VĐQG Úc (A-League)', priority: 72 },
  'fifa.friendly': { name: 'Giao Hữu Quốc Tế', priority: 75 },
  'fifa.world': { name: 'World Cup', priority: 100 },
  'fifa.intercontinental_cup': { name: 'Cúp Liên Lục Địa FIFA', priority: 90 },
  'esp.w.1': { name: 'VĐQG Nữ Tây Ban Nha', priority: 68 },
  'eng.w.1': { name: 'VĐQG Nữ Anh', priority: 72 },
  'uefa.wchampions': { name: 'Cúp C1 Nữ Châu Âu', priority: 76 },
};

function translateLeagueName(slug: string | undefined, rawName: string | undefined): { name: string; priority: number } {
  const cleanSlug = (slug || '').toLowerCase();
  if (cleanSlug && LEAGUE_VI_MAP[cleanSlug]) {
    return LEAGUE_VI_MAP[cleanSlug];
  }
  const n = (rawName || '').trim();
  const lower = n.toLowerCase();
  if (!n) return { name: 'Bóng Đá Trực Tiếp', priority: 50 };
  if (lower.includes('champions league') && lower.includes('uefa')) return { name: 'Cúp C1 Châu Âu', priority: 100 };
  if (lower.includes('europa league')) return { name: 'Cúp C2 Châu Âu', priority: 94 };
  if (lower.includes('conference league')) return { name: 'Cúp C3 Châu Âu', priority: 86 };
  if (lower.includes('premier league') && lower.includes('english')) return { name: 'Ngoại Hạng Anh', priority: 98 };
  if (lower.includes('laliga') || lower.includes('la liga')) return { name: 'VĐQG Tây Ban Nha', priority: 95 };
  if (lower.includes('serie a')) return { name: 'VĐQG Ý (Serie A)', priority: 93 };
  if (lower.includes('bundesliga')) return { name: 'VĐQG Đức (Bundesliga)', priority: 92 };
  if (lower.includes('ligue 1')) return { name: 'VĐQG Pháp (Ligue 1)', priority: 89 };
  if (lower.includes('friendly') || lower.includes('international')) return { name: 'Giao Hữu Quốc Tế', priority: 75 };
  if (lower.includes('colombia')) return { name: 'VĐQG Colombia', priority: 72 };
  if (lower.includes('honduras')) return { name: 'VĐQG Honduras', priority: 64 };
  if (lower.includes('costa rica')) return { name: 'VĐQG Costa Rica', priority: 65 };
  if (lower.includes('femenil') && lower.includes('mex')) return { name: 'VĐQG Nữ Mexico', priority: 66 };
  if (lower.includes('afc champions')) return { name: 'Cúp C2 Châu Á (AFC)', priority: 85 };
  return { name: n, priority: 58 };
}

// =========================================================================
// TEAM NAME NORMALIZATION & FUZZY MATCHING
// =========================================================================
function normalizeTeamString(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\b(fc|cf|sc|ac|afc|fk|clb|cd|ca|ud|sd|rc|club|atletico|atl|deportivo|dep|sporting|united|utd|city|real|nu|women|femenil|w)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getTeamTokens(name: string): string[] {
  const norm = normalizeTeamString(name);
  if (!norm) {
    const fallback = name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .trim();
    return fallback ? fallback.split(/\s+/) : [];
  }
  return norm.split(' ').filter((t) => t.length >= 2);
}

function teamSimilarity(a: string, b: string): number {
  const na = normalizeTeamString(a);
  const nb = normalizeTeamString(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1.0;
  if (na.includes(nb) || nb.includes(na)) {
    const ratio = Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
    return ratio >= 0.45 ? 0.88 : 0.6;
  }

  const ta = getTeamTokens(a);
  const tb = getTeamTokens(b);
  if (ta.length === 0 || tb.length === 0) return 0;

  let hits = 0;
  for (const wA of ta) {
    if (
      tb.some(
        (wB) =>
          wA === wB ||
          (wA.length >= 4 && wB.startsWith(wA)) ||
          (wB.length >= 4 && wA.startsWith(wB))
      )
    ) {
      hits += 1;
    }
  }
  if (hits === 0) return 0;
  return (2 * hits) / (ta.length + tb.length);
}

function areMatchesSameFixture(
  homeA: string,
  awayA: string,
  homeB: string,
  awayB: string
): boolean {
  const direct = (teamSimilarity(homeA, homeB) + teamSimilarity(awayA, awayB)) / 2;
  if (direct >= 0.72 && teamSimilarity(homeA, homeB) >= 0.55 && teamSimilarity(awayA, awayB) >= 0.55) {
    return true;
  }
  const swapped = (teamSimilarity(homeA, awayB) + teamSimilarity(awayA, homeB)) / 2;
  if (swapped >= 0.78 && teamSimilarity(homeA, awayB) >= 0.65 && teamSimilarity(awayA, homeB) >= 0.65) {
    return true;
  }
  return false;
}

function splitMatchTeams(cleanMatchName: string): { homeTeam: string; awayTeam: string } {
  const vsParts = cleanMatchName.split(/\s+vs\.?\s+|\s+v\s+|\s+-\s+/i);
  if (vsParts.length >= 2) {
    return {
      homeTeam: vsParts[0].trim(),
      awayTeam: vsParts.slice(1).join(' ').trim(),
    };
  }
  return { homeTeam: cleanMatchName.trim(), awayTeam: '' };
}

function detectSportType(rawName: string): LiveFootballMatch['sportType'] {
  const lower = rawName.toLowerCase();
  if (rawName.includes('🏐') || /bóng chuyền|volleyball/.test(lower)) return 'volleyball';
  if (rawName.includes('🏀') || /\bnba\b|bóng rổ|basketball/.test(lower)) return 'basketball';
  if (
    rawName.includes('🎮') ||
    rawName.includes('🏸') ||
    rawName.includes('🎾') ||
    /\bbwf\b|badminton|court\s*\d|\batp\b|\bwta\b|tennis|\bufc\b|esports|cầu lông/.test(lower)
  ) {
    return 'esports';
  }
  return 'football';
}

// =========================================================================
// ESPN LIVE SOCCER CATALOG FETCHER (LEAGUES + CRESTS + LIVE SCORES)
// =========================================================================
interface CatalogFixture {
  leagueName: string;
  leagueSlug: string;
  leaguePriority: number;
  homeTeam: string;
  homeShort: string;
  awayTeam: string;
  awayShort: string;
  homeLogo: string;
  awayLogo: string;
  homeScore: string | null;
  awayScore: string | null;
  status: 'live' | 'upcoming' | 'ended';
  matchClock: string | null;
  kickoffMs: number | null;
}

interface CatalogCacheEntry {
  fetchedAt: number;
  fixtures: CatalogFixture[];
}

let espnCatalogCache: CatalogCacheEntry | null = null;
const ESPN_CATALOG_TTL_MS = 90 * 1000;

function formatEspnDate(d: Date): string {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 4500): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchEspnLiveCatalog(): Promise<CatalogFixture[]> {
  if (espnCatalogCache && Date.now() - espnCatalogCache.fetchedAt < ESPN_CATALOG_TTL_MS) {
    return espnCatalogCache.fixtures;
  }

  const vnNow = getVietnamNow();
  const prevDay = new Date(vnNow.getTime() - 24 * 3600 * 1000);
  const nextDay = new Date(vnNow.getTime() + 24 * 3600 * 1000);
  const todayStr = formatEspnDate(vnNow);
  const prevStr = formatEspnDate(prevDay);
  const nextStr = formatEspnDate(nextDay);

  const [spToday, spPrev, spNext, allToday, allPrev] = await Promise.all([
    fetchJsonWithTimeout(`https://site.web.api.espn.com/apis/site/v2/sports/soccer/scorepanel?dates=${todayStr}&limit=200`),
    fetchJsonWithTimeout(`https://site.web.api.espn.com/apis/site/v2/sports/soccer/scorepanel?dates=${prevStr}&limit=200`),
    fetchJsonWithTimeout(`https://site.web.api.espn.com/apis/site/v2/sports/soccer/scorepanel?dates=${nextStr}&limit=200`),
    fetchJsonWithTimeout(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${todayStr}`),
    fetchJsonWithTimeout(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${prevStr}`),
  ]);

  const fixturesByEventId = new Map<string, CatalogFixture>();
  const leagueIdInfo = new Map<string, { slug: string; name: string }>();

  const ingestEvent = (
    ev: any,
    leagueSlug?: string,
    leagueRawName?: string
  ) => {
    if (!ev || !ev.id) return;
    const comp = ev.competitions?.[0];
    const competitors: any[] = comp?.competitors || [];
    const home = competitors.find((c) => c.homeAway === 'home') || competitors[0];
    const away = competitors.find((c) => c.homeAway === 'away') || competitors[1];
    if (!home?.team || !away?.team) return;

    const uidParts = String(ev.uid || '').split('~');
    const lid = uidParts.find((p) => p.startsWith('l:'))?.slice(2);
    if (lid && leagueSlug && leagueRawName) {
      leagueIdInfo.set(lid, { slug: leagueSlug, name: leagueRawName });
    }
    const resolvedLeague = lid ? leagueIdInfo.get(lid) : undefined;
    const translated = translateLeagueName(
      leagueSlug || resolvedLeague?.slug,
      leagueRawName || resolvedLeague?.name
    );

    const state = String(ev.status?.type?.state || comp?.status?.type?.state || '').toLowerCase();
    const status: CatalogFixture['status'] =
      state === 'in' ? 'live' : state === 'post' ? 'ended' : 'upcoming';

    const clockRaw =
      ev.status?.type?.shortDetail ||
      ev.status?.displayClock ||
      comp?.status?.displayClock ||
      null;

    const homeScore =
      status === 'live' || status === 'ended'
        ? typeof home.score === 'string' || typeof home.score === 'number'
          ? String(home.score)
          : null
        : null;
    const awayScore =
      status === 'live' || status === 'ended'
        ? typeof away.score === 'string' || typeof away.score === 'number'
          ? String(away.score)
          : null
        : null;

    const existing = fixturesByEventId.get(String(ev.id));
    if (existing && existing.leagueSlug && !leagueSlug) {
      return;
    }

    fixturesByEventId.set(String(ev.id), {
      leagueName: translated.name,
      leagueSlug: leagueSlug || resolvedLeague?.slug || '',
      leaguePriority: translated.priority,
      homeTeam: String(home.team.displayName || home.team.name || ''),
      homeShort: String(home.team.shortDisplayName || home.team.displayName || ''),
      awayTeam: String(away.team.displayName || away.team.name || ''),
      awayShort: String(away.team.shortDisplayName || away.team.displayName || ''),
      homeLogo: String(home.team.logo || ''),
      awayLogo: String(away.team.logo || ''),
      homeScore,
      awayScore,
      status,
      matchClock: status === 'live' && clockRaw ? String(clockRaw) : null,
      kickoffMs: ev.date ? Date.parse(ev.date) : null,
    });
  };

  for (const sp of [spToday, spPrev, spNext]) {
    const scores: any[] = sp?.scores || [];
    for (const block of scores) {
      const lg = block?.leagues?.[0];
      const slug = lg?.slug ? String(lg.slug) : '';
      const rawName = lg?.name ? String(lg.name) : '';
      if (lg?.id && rawName) {
        leagueIdInfo.set(String(lg.id), { slug, name: rawName });
      }
      for (const ev of block?.events || []) {
        ingestEvent(ev, slug, rawName);
      }
    }
  }

  for (const board of [allToday, allPrev]) {
    for (const ev of board?.events || []) {
      ingestEvent(ev);
    }
  }

  const fixtures = Array.from(fixturesByEventId.values());
  espnCatalogCache = { fetchedAt: Date.now(), fixtures };
  return fixtures;
}

// =========================================================================
// M3U LIVE SCHEDULE PARSER (WITH FULL #EXTVLCOPT REFERER/UA CAPTURE)
// =========================================================================
const M3U_SOURCES = ['https://thtt.pages.dev/tttt.m3u'];

const TV_IGNORE_KEYWORDS = [
  'vtv',
  'htv',
  'vtvcab',
  'sctv',
  'thvl',
  'antv',
  'qpvn',
  'vtc',
  'radio',
  'vov',
  'voh',
  'trong nước',
  'địa phương',
  'thiết yếu',
  'phim truyện',
  'hài',
  'ca nhạc',
  'giải trí',
  'truyền hình',
  'thời sự',
];

function inferLeagueFromMatchNames(home: string, away: string, channelGroup: string, sportType: LiveFootballMatch['sportType']): { name: string; priority: number } {
  if (sportType === 'volleyball') return { name: 'Bóng Chuyền Trực Tiếp', priority: 42 };
  if (sportType === 'basketball') return { name: 'Bóng Rổ Trực Tiếp', priority: 44 };
  if (sportType === 'esports') return { name: 'Thể Thao Trực Tiếp', priority: 40 };

  const joined = `${home} ${away}`.toLowerCase();
  if (/\bu17\b|\bu19\b|\bu20\b|\bu21\b|\bu23\b/.test(joined)) {
    return { name: 'Giải Trẻ Quốc Tế', priority: 54 };
  }
  if (joined.includes('nữ') || joined.includes('women') || joined.includes('(w)') || joined.includes('phụ nữ')) {
    return { name: 'Bóng Đá Nữ', priority: 56 };
  }
  if (
    /cong an ha noi|ha noi fc|the cong|nam dinh|hai phong|hagl|thanh hoa|binh duong|slna/.test(
      joined.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    )
  ) {
    return { name: 'Cúp CLB Đông Nam Á / V-League', priority: 88 };
  }
  if (/lion city|persib|johor|buriram|bangkok|bangk|muangthong|port fc|selangor/.test(joined)) {
    return { name: 'Cúp Châu Á & Đông Nam Á', priority: 74 };
  }
  if (/freiburg|panathinaikos|betis|como|arsenal|real madrid|liverpool|barcelona|bayern|inter|milan|chelsea|man city|man utd|psg|dortmund|juventus|napoli/.test(joined)) {
    return { name: 'Cúp Châu Âu', priority: 92 };
  }
  if (/nacional|once caldas|millonarios|america de cali|santa fe|medellin|junior|tolima|bucaramanga/.test(joined)) {
    return { name: 'VĐQG Colombia', priority: 74 };
  }
  if (/guadalajara|chivas|monterrey|tigres|america|cruz azul|pumas|toluca|leon/.test(joined)) {
    return { name: 'VĐQG Mexico', priority: 70 };
  }
  if (/al-faisaly|al khaleej|al hilal|al nassr|al ittihad|al ahli/.test(joined)) {
    return { name: 'Bóng Đá Trung Đông', priority: 66 };
  }
  return { name: channelGroup || 'Bóng Đá Trực Tiếp', priority: 52 };
}

function matchNeedsProxy(streamUrl: string, referer?: string): boolean {
  if (referer) return true;
  if (streamUrl.toLowerCase().includes('.flv')) return false;
  // Most third-party live M3U8 CDNs enforce Referer or omit CORS headers
  return true;
}

export function sortFootballMatchesChronologically(
  matches: LiveFootballMatch[],
  mode: 'priority' | 'time' = 'priority'
): LiveFootballMatch[] {
  const statusWeight: Record<LiveFootballMatch['status'], number> = {
    live: 1,
    upcoming: 2,
    undated: 3,
    ended: 4,
  };

  return [...matches].sort((a, b) => {
    const wA = statusWeight[a.status] || 3;
    const wB = statusWeight[b.status] || 3;
    if (wA !== wB) return wA - wB;

    const hasStA = a.streams.length > 0 ? 1 : 0;
    const hasStB = b.streams.length > 0 ? 1 : 0;
    if (hasStA !== hasStB) return hasStB - hasStA;

    if (mode === 'priority') {
      const scoreA =
        a.priorityScore +
        (a.isCatalogEnriched ? 10 : 0) +
        Math.min(18, a.streams.length * 3) +
        (a.homeScore !== null ? 8 : 0);
      const scoreB =
        b.priorityScore +
        (b.isCatalogEnriched ? 10 : 0) +
        Math.min(18, b.streams.length * 3) +
        (b.homeScore !== null ? 8 : 0);
      if (scoreA !== scoreB) return scoreB - scoreA;
    }

    if (a.status === 'live' && b.status === 'live') {
      if (a.timing.timestamp && b.timing.timestamp) {
        return a.timing.timestamp - b.timing.timestamp;
      }
      return b.streams.length - a.streams.length;
    }

    if (a.status === 'upcoming' && b.status === 'upcoming') {
      if (a.timing.timestamp && b.timing.timestamp) {
        return a.timing.timestamp - b.timing.timestamp;
      }
    }

    if (a.status === 'ended' && b.status === 'ended') {
      if (a.timing.timestamp && b.timing.timestamp) {
        return b.timing.timestamp - a.timing.timestamp;
      }
    }

    return b.streams.length - a.streams.length;
  });
}

export function generateFootballM3uPlaylist(
  matches: LiveFootballMatch[],
  channels: CommentatorChannel[],
  options: { group?: string } = {}
): string {
  const lines = [
    '#EXTM3U name="NÚI PHIM - Trực Tiếp Bóng Đá & Kênh BLV 24/7"',
    `# Lịch Phát Sóng Cập Nhật Theo Giờ Việt Nam (GMT+7) - ${new Date().toISOString()}`,
    '# Tự Động Phân Loại: Đang Diễn Ra (LIVE) -> Sắp Khởi Tranh (Sắp Diễn Ra) -> Kênh BLV 24/7',
  ];
  const groupFilter = (options.group || 'all').toLowerCase();

  if (groupFilter === 'all' || groupFilter === 'matches') {
    for (const m of matches) {
      for (let i = 0; i < m.streams.length; i++) {
        const st = m.streams[i];
        if (!st.url.startsWith('http')) continue;
        const matchTitle = m.awayTeam ? `${m.homeTeam} vs ${m.awayTeam}` : m.homeTeam;
        const prefix = m.status === 'live' ? '🔴 [LIVE]' : m.timing.formattedTime ? `⏳ [${m.timing.formattedTime}]` : '⚽';
        const label = `${prefix} ${matchTitle} (${st.name})`;
        const logo = m.homeLogo || COLA_TV_LOGO;
        lines.push(`#EXTINF:-1 group-title="${m.leagueName}" tvg-logo="${logo}", ${label}`);
        if (st.referer) lines.push(`#EXTVLCOPT:http-referrer=${st.referer}`);
        if (st.userAgent) lines.push(`#EXTVLCOPT:http-user-agent=${st.userAgent}`);
        lines.push(st.url);
      }
    }
  }

  for (const ch of channels) {
    if (groupFilter !== 'all' && groupFilter !== 'matches' && !ch.shortGroup.toLowerCase().includes(groupFilter)) {
      continue;
    }
    if (groupFilter === 'matches') continue;
    lines.push(`#EXTINF:-1 group-title="${ch.group}" tvg-logo="${ch.poster}", [${ch.shortGroup}] ${ch.name}`);
    lines.push(`#EXTVLCOPT:http-user-agent=${ch.userAgent}`);
    lines.push(ch.streamUrl);
  }

  return lines.join('\n');
}

interface PayloadCache {
  fetchedAt: number;
  payload: LiveFootballPayload;
}

let liveFootballPayloadCache: PayloadCache | null = null;
const LIVE_FOOTBALL_TTL_MS = 60 * 1000;

export async function getLiveFootballData(forceRefresh = false): Promise<LiveFootballPayload> {
  if (
    !forceRefresh &&
    liveFootballPayloadCache &&
    Date.now() - liveFootballPayloadCache.fetchedAt < LIVE_FOOTBALL_TTL_MS
  ) {
    return liveFootballPayloadCache.payload;
  }

  // Fetch live M3U feed + ESPN live catalog concurrently
  const [m3uTexts, espnFixtures] = await Promise.all([
    Promise.all(
      M3U_SOURCES.map(async (url) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5500);
        try {
          const res = await fetch(url, {
            cache: 'no-store',
            signal: controller.signal,
            headers: { 'User-Agent': 'Mozilla/5.0' },
          });
          return res.ok ? await res.text() : '';
        } catch {
          return '';
        } finally {
          clearTimeout(timer);
        }
      })
    ),
    fetchEspnLiveCatalog(),
  ]);

  const parsedMatches: LiveFootballMatch[] = [];

  for (const rawText of m3uTexts) {
    if (!rawText) continue;
    const lines = rawText.split(/\r?\n/);

    interface PendingMeta {
      rawName: string;
      cleanMatchName: string;
      homeTeam: string;
      awayTeam: string;
      logo: string;
      group: string;
      timing: MatchTiming;
      sportType: LiveFootballMatch['sportType'];
      referer?: string;
      userAgent?: string;
    }

    let currentMeta: PendingMeta | null = null;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      if (line.startsWith('#EXTINF:')) {
        const nameMatch = line.match(/,(.+)$/);
        const logoMatch = line.match(/tvg-logo="([^"]+)"/i);
        const groupMatch = line.match(/group-title="([^"]+)"/i);

        if (!nameMatch) {
          currentMeta = null;
          continue;
        }

        const rawName = nameMatch[1].replace(/\uFFFD/g, '').trim();
        const rawNameLower = rawName.toLowerCase();
        const groupStr = (groupMatch ? groupMatch[1] : '').trim();
        const groupLower = groupStr.toLowerCase();

        if (rawNameLower.startsWith('updated') || groupLower.startsWith('updated')) {
          currentMeta = null;
          continue;
        }

        const isTvChannel = TV_IGNORE_KEYWORDS.some(
          (k) => rawNameLower.includes(k) || groupLower.includes(k)
        );
        const timing = parseMatchKickoffTime(rawName);
        const isSportsMatch =
          rawNameLower.includes(' vs ') ||
          rawName.includes('⚽') ||
          rawName.includes('🏀') ||
          rawName.includes('🏐') ||
          rawName.includes('🎮') ||
          timing.status !== 'undated';

        if (!isSportsMatch || isTvChannel) {
          currentMeta = null;
          continue;
        }

        let cleanMatchName = rawName
          .replace(/^([^\w\d\u00C0-\u1EF9]+)?(\d{1,2}[h:]\d{2}\s+\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\s+)?([^\w\d\u00C0-\u1EF9]+)?/i, '')
          .split(/\[|\(|\s-\s|\|/)[0]
          .trim();
        if (!cleanMatchName) cleanMatchName = rawName;

        const { homeTeam, awayTeam } = splitMatchTeams(cleanMatchName);
        currentMeta = {
          rawName,
          cleanMatchName,
          homeTeam,
          awayTeam,
          logo: logoMatch && isSafePublicHttpUrl(logoMatch[1]) ? logoMatch[1] : '',
          group: groupStr || 'Bóng Đá Trực Tiếp',
          timing,
          sportType: detectSportType(rawName),
        };
      } else if (line.startsWith('#EXTVLCOPT:') && currentMeta) {
        const refMatch = line.match(/^#EXTVLCOPT:http-referrer=(.+)$/i);
        if (refMatch && isSafePublicHttpUrl(refMatch[1].trim())) {
          currentMeta.referer = refMatch[1].trim();
        }
        const uaMatch = line.match(/^#EXTVLCOPT:http-user-agent=(.+)$/i);
        if (uaMatch) {
          currentMeta.userAgent = uaMatch[1].trim().replace(/[\r\n]/g, '').slice(0, 220);
        }
      } else if (line.startsWith('#')) {
        // Other directive
        continue;
      } else if (currentMeta) {
        // Stream URL line
        const streamUrl = line;
        // Skip RTMP (unplayable natively in web browsers)
        if (!streamUrl.startsWith('http://') && !streamUrl.startsWith('https://')) {
          currentMeta = null;
          continue;
        }
        if (!isSafePublicHttpUrl(streamUrl)) {
          currentMeta = null;
          continue;
        }

        registerAllowedStreamHost(streamUrl);

        const protocol: 'hls' | 'flv' = streamUrl.toLowerCase().includes('.flv') ? 'flv' : 'hls';
        const qualityMatch = currentMeta.rawName.match(/\[(FHD|HD|SD|4K|1080p|720p)\]/i);
        const quality = qualityMatch ? qualityMatch[1].toUpperCase() : protocol === 'hls' ? 'HD' : 'FLV';

        const blvMatch = currentMeta.rawName.match(/\(([^)]+)\)/);
        const blvRaw = blvMatch ? blvMatch[1].trim() : '';
        const blvClean = blvRaw.replace(/^blv\s+/i, '').trim();
        const blvDisplay = blvClean ? `BLV ${blvClean}` : currentMeta.group;

        let referer = currentMeta.referer;
        if (!referer) {
          if (streamUrl.includes('gavang')) referer = 'https://gavang.tv/';
          else if (streamUrl.includes('socolive') || streamUrl.includes('vebo')) referer = 'https://socolive.pro/';
        }

        const streamObj: LiveMatchStream = {
          id: `st_${Buffer.from(streamUrl).toString('base64url').slice(0, 14)}`,
          name: `${blvDisplay}${quality ? ` [${quality}]` : ''}`,
          blvName: blvDisplay,
          channelGroup: currentMeta.group,
          quality,
          protocol,
          url: streamUrl,
          referer,
          userAgent: currentMeta.userAgent || COLA_TV_UA,
          needsProxy: matchNeedsProxy(streamUrl, referer),
        };

        // Deduplicate against already-parsed matches using fuzzy team matching + compatible kickoff time
        let existing = parsedMatches.find((m) => {
          if (m.sportType !== currentMeta!.sportType) return false;
          if (!m.awayTeam || !currentMeta!.awayTeam) {
            return normalizeTeamString(m.homeTeam) === normalizeTeamString(currentMeta!.homeTeam);
          }
          const sameTeams = areMatchesSameFixture(
            m.homeTeam,
            m.awayTeam,
            currentMeta!.homeTeam,
            currentMeta!.awayTeam
          );
          if (!sameTeams) return false;
          if (m.timing.timestamp && currentMeta!.timing.timestamp) {
            const diffHours = Math.abs(m.timing.timestamp - currentMeta!.timing.timestamp) / 3600000;
            if (diffHours > 6) return false;
          }
          return true;
        });

        if (!existing) {
          const inferred = inferLeagueFromMatchNames(
            currentMeta.homeTeam,
            currentMeta.awayTeam,
            currentMeta.group,
            currentMeta.sportType
          );
          const normKey = `${normalizeTeamString(currentMeta.homeTeam)}_${normalizeTeamString(currentMeta.awayTeam)}`
            .replace(/\s+/g, '_')
            .slice(0, 48);

          existing = {
            id: `match_${normKey || parsedMatches.length}_${currentMeta.timing.day || 0}${currentMeta.timing.hour || 0}`,
            matchKey: normKey || currentMeta.cleanMatchName,
            sportType: currentMeta.sportType,
            leagueName: inferred.name,
            homeTeam: currentMeta.homeTeam,
            awayTeam: currentMeta.awayTeam,
            homeLogo: currentMeta.logo,
            awayLogo: '',
            homeScore: null,
            awayScore: null,
            matchClock: null,
            status: currentMeta.timing.status,
            timing: currentMeta.timing,
            priorityScore: inferred.priority,
            channelGroups: [currentMeta.group],
            blvNames: blvClean ? [blvDisplay] : [],
            streams: [],
            rawName: currentMeta.rawName,
            isCatalogEnriched: false,
          };
          parsedMatches.push(existing);
        } else {
          // Promote status to live if any channel marks it live
          if (currentMeta.timing.status === 'live' && existing.status !== 'live') {
            existing.status = 'live';
            existing.timing = currentMeta.timing;
          }
          if (!existing.homeLogo && currentMeta.logo) {
            existing.homeLogo = currentMeta.logo;
          }
          if (!existing.channelGroups.includes(currentMeta.group)) {
            existing.channelGroups.push(currentMeta.group);
          }
          if (blvClean && !existing.blvNames.includes(blvDisplay)) {
            existing.blvNames.push(blvDisplay);
          }
          // Prefer cleaner/longer club names if current entry has fuller names
          if (currentMeta.homeTeam.length > existing.homeTeam.length && currentMeta.homeTeam.length <= 28) {
            existing.homeTeam = currentMeta.homeTeam;
          }
          if (currentMeta.awayTeam.length > existing.awayTeam.length && currentMeta.awayTeam.length <= 28) {
            existing.awayTeam = currentMeta.awayTeam;
          }
        }

        // Avoid duplicate stream URLs on the same match
        if (!existing.streams.some((s) => s.url === streamObj.url)) {
          existing.streams.push(streamObj);
        }

        currentMeta = null;
      }
    }
  }

  // Track which ESPN catalog fixtures already matched an extracted M3U match
  const matchedCatalogKeys = new Set<string>();

  // Enrich each football match with real ESPN League Name, Home & Away Crests, Live Score & Clock
  for (const m of parsedMatches) {
    // Sort match streams so playable HLS FHD/HD streams appear first, FLV backups after
    m.streams.sort((a, b) => {
      if (a.protocol !== b.protocol) return a.protocol === 'hls' ? -1 : 1;
      if (a.quality === 'FHD' && b.quality !== 'FHD') return -1;
      if (b.quality === 'FHD' && a.quality !== 'FHD') return 1;
      return 0;
    });

    if (m.sportType !== 'football' || !m.awayTeam) continue;

    const matchedEspn = espnFixtures.find(
      (f) =>
        areMatchesSameFixture(m.homeTeam, m.awayTeam, f.homeTeam, f.awayTeam) ||
        areMatchesSameFixture(m.homeTeam, m.awayTeam, f.homeShort, f.awayShort)
    );

    if (matchedEspn) {
      matchedCatalogKeys.add(`${matchedEspn.homeTeam}__${matchedEspn.awayTeam}`);
      m.isCatalogEnriched = true;
      if (matchedEspn.leagueName && matchedEspn.leagueName !== 'Bóng Đá Trực Tiếp') {
        m.leagueName = matchedEspn.leagueName;
      }
      m.leagueSlug = matchedEspn.leagueSlug;
      m.priorityScore = Math.max(m.priorityScore, matchedEspn.leaguePriority);

      // Keep team orientation aligned with ESPN home/away so logos & scores always match the right sides!
      const directScore =
        teamSimilarity(m.homeTeam, matchedEspn.homeTeam) +
        teamSimilarity(m.awayTeam, matchedEspn.awayTeam);
      const swappedScore =
        teamSimilarity(m.homeTeam, matchedEspn.awayTeam) +
        teamSimilarity(m.awayTeam, matchedEspn.homeTeam);

      if (swappedScore > directScore) {
        if (matchedEspn.awayLogo) m.homeLogo = matchedEspn.awayLogo;
        if (matchedEspn.homeLogo) m.awayLogo = matchedEspn.homeLogo;
        if (matchedEspn.awayScore !== null && matchedEspn.homeScore !== null) {
          m.homeScore = matchedEspn.awayScore;
          m.awayScore = matchedEspn.homeScore;
        }
      } else {
        if (matchedEspn.homeLogo) m.homeLogo = matchedEspn.homeLogo;
        if (matchedEspn.awayLogo) m.awayLogo = matchedEspn.awayLogo;
        if (matchedEspn.homeScore !== null && matchedEspn.awayScore !== null) {
          m.homeScore = matchedEspn.homeScore;
          m.awayScore = matchedEspn.awayScore;
        }
      }

      if (matchedEspn.status === 'live') {
        m.status = 'live';
        m.matchClock = matchedEspn.matchClock;
      } else if (matchedEspn.status === 'ended' && m.timing.diffMinutes > 95) {
        m.status = 'ended';
      }
    }
  }

  // Catalog-first addition: surface major official 3rd-party scheduled fixtures (with crisp home+away crests)
  // whose M3U links haven't gone live yet (typically appear 30m before kickoff)
  const vnNowMs = getVietnamNow().getTime();
  for (const f of espnFixtures) {
    const key = `${f.homeTeam}__${f.awayTeam}`;
    if (matchedCatalogKeys.has(key)) continue;
    if (f.status === 'ended') continue;
    if (!f.homeLogo || !f.awayLogo) continue;
    if (f.leaguePriority < 72 && f.status !== 'live') continue;

    let timing: MatchTiming = {
      timestamp: null,
      status: f.status === 'live' ? 'live' : 'upcoming',
      formattedTime: f.status === 'live' ? 'LIVE' : '',
      cardTime: f.status === 'live' ? 'ĐANG DIỄN RA' : 'Hôm nay',
      diffMinutes: 0,
    };

    if (f.kickoffMs) {
      const vnKickoff = new Date(f.kickoffMs + 7 * 3600000);
      const day = vnKickoff.getUTCDate();
      const month = vnKickoff.getUTCMonth() + 1;
      const year = vnKickoff.getUTCFullYear();
      const hour = vnKickoff.getUTCHours();
      const minute = vnKickoff.getUTCMinutes();
      const matchVnLocalMs = new Date(year, month - 1, day, hour, minute, 0).getTime();
      const diffMinutes = (vnNowMs - matchVnLocalMs) / 60000;
      // Only include upcoming fixtures within next 36 hours
      if (f.status === 'upcoming' && diffMinutes < -36 * 60) continue;
      timing = {
        timestamp: matchVnLocalMs,
        status: f.status === 'live' ? 'live' : 'upcoming',
        formattedTime: `${pad2(hour)}:${pad2(minute)} ${pad2(day)}/${pad2(month)}`,
        cardTime: `${pad2(day)}-${pad2(month)} - ${pad2(hour)}:${pad2(minute)}`,
        diffMinutes,
        hour,
        minute,
        day,
        month,
        year,
      };
    }

    const normKey = `${normalizeTeamString(f.homeTeam)}_${normalizeTeamString(f.awayTeam)}`
      .replace(/\s+/g, '_')
      .slice(0, 48);

    parsedMatches.push({
      id: `cat_${normKey}_${timing.day || 0}${timing.hour || 0}`,
      matchKey: normKey,
      sportType: 'football',
      leagueName: f.leagueName,
      leagueSlug: f.leagueSlug,
      homeTeam: f.homeShort || f.homeTeam,
      awayTeam: f.awayShort || f.awayTeam,
      homeLogo: f.homeLogo,
      awayLogo: f.awayLogo,
      homeScore: f.homeScore,
      awayScore: f.awayScore,
      matchClock: f.matchClock,
      status: f.status === 'live' ? 'live' : 'upcoming',
      timing,
      priorityScore: Math.max(45, f.leaguePriority - 12), // slightly below matches that already have extracted links
      channelGroups: ['Lịch thi đấu chuẩn'],
      blvNames: [],
      streams: [],
      rawName: `${f.homeTeam} vs ${f.awayTeam}`,
      isCatalogEnriched: true,
    });
  }

  // Guarantee 100% globally unique match IDs (prevents duplicate React keys when same teams appear on close/ambiguous timestamps)
  const usedMatchIds = new Set<string>();
  for (const m of parsedMatches) {
    const baseId = m.id;
    let uniqueId = baseId;
    let suffix = 2;
    while (usedMatchIds.has(uniqueId)) {
      uniqueId = `${baseId}_${suffix}`;
      suffix += 1;
    }
    m.id = uniqueId;
    usedMatchIds.add(uniqueId);
  }

  // Filter out ended matches older than 4 hours so the schedule stays crisp and current
  const activeMatches = parsedMatches.filter((m) => {
    if (m.status === 'ended' && m.timing.diffMinutes > 240) return false;
    return m.streams.length > 0 || m.isCatalogEnriched;
  });

  const sortedMatches = sortFootballMatchesChronologically(activeMatches, 'priority');

  const commentatorGroups = [
    { key: 'COLA TV', label: 'COLA TV', logo: COLA_TV_LOGO, count: COLA_TV_STREAMS.length, protocol: 'hls' as const },
    { key: 'GÀ VÀNG 33', label: 'GÀ VÀNG 33', logo: GAVANG_33_LOGO, count: GAVANG_33_STREAMS.length, protocol: 'hls' as const },
    { key: 'KHÁN ĐÀI TV', label: 'KHÁN ĐÀI TV', logo: KHANDAI_TV_LOGO, count: KHANDAI_TV_STREAMS.length, protocol: 'hls' as const },
    { key: 'XÔI CHÈ TV', label: 'XÔI CHÈ TV', logo: XOICHE_TV_LOGO, count: XOICHE_TV_STREAMS.length, protocol: 'hls' as const },
    { key: 'GÀ VÀNG 33 SV2', label: 'GÀ VÀNG 33 SV2', logo: GAVANG_33_LOGO, count: GAVANG_33_SV2_STREAMS.length, protocol: 'flv' as const },
    { key: 'GÀ VÀNG 24h', label: 'GÀ VÀNG 24h', logo: GAVANG_24H_LOGO, count: GAVANG_24H_STREAMS.length, protocol: 'flv' as const },
  ];

  const footballOnly = sortedMatches.filter((m) => m.sportType === 'football');
  const liveCount = footballOnly.filter((m) => m.status === 'live').length;
  const upcomingCount = footballOnly.filter((m) => m.status === 'upcoming').length;

  const payload: LiveFootballPayload = {
    ok: true,
    updatedAt: new Date().toISOString(),
    liveCount,
    upcomingCount,
    totalMatches: sortedMatches.length,
    totalChannels: ALL_COMMENTATOR_STREAMS.length,
    matches: sortedMatches,
    commentatorGroups,
    channels: ALL_COMMENTATOR_STREAMS,
  };

  liveFootballPayloadCache = { fetchedAt: Date.now(), payload };
  return payload;
}

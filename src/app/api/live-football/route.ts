import { NextRequest, NextResponse } from 'next/server';
import {
  getLiveFootballData,
  generateFootballM3uPlaylist,
} from '@/lib/liveFootball';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const forceRefresh = searchParams.get('refresh') === '1';
    const format = (searchParams.get('format') || 'json').toLowerCase();
    const group = searchParams.get('group') || 'all';

    const data = await getLiveFootballData(forceRefresh);

    if (format === 'm3u') {
      const playlist = generateFootballM3uPlaylist(data.matches, data.channels, { group });
      return new NextResponse(playlist, {
        status: 200,
        headers: {
          'Content-Type': 'audio/x-mpegurl; charset=utf-8',
          'Content-Disposition': 'inline; filename="nuiphim-live-bong.m3u"',
          'Cache-Control': 'no-store',
        },
      });
    }

    return NextResponse.json(data, {
      status: 200,
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    });
  } catch (error) {
    console.error('[api/live-football] error:', error);
    return NextResponse.json(
      {
        ok: false,
        error: 'Không thể tải danh sách trận đấu trực tiếp lúc này.',
        liveCount: 0,
        upcomingCount: 0,
        totalMatches: 0,
        totalChannels: 0,
        matches: [],
        commentatorGroups: [],
        channels: [],
      },
      { status: 500 }
    );
  }
}

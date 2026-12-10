import React from 'react';
import type { Metadata } from 'next';
import { getLiveFootballData } from '@/lib/liveFootball';
import LiveFootballClient from '@/components/LiveFootballClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Live Bóng - Trực Tiếp Bóng Đá & Kênh BLV 24/7 | Núi Phim',
  description:
    'Xem trực tiếp bóng đá hôm nay, lịch thi đấu cập nhật theo giờ Việt Nam cùng hệ thống kênh BLV 24/7 mượt mà.',
};

export default async function LiveFootballPage() {
  const initialData = await getLiveFootballData(false);
  return <LiveFootballClient initialData={initialData} />;
}

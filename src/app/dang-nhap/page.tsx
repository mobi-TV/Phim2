import React from 'react';
import type { Metadata } from 'next';
import { getLatestMovies, getImageUrl } from '@/lib/api';
import AuthScreen from '@/components/AuthScreen';

export const metadata: Metadata = {
  title: 'Đăng nhập tài khoản | NÚI PHIM',
  description: 'Đăng nhập Núi Phim bằng Google hoặc Email để đồng bộ tủ phim yêu thích.',
};

export default async function LoginPage() {
  const latest = await getLatestMovies(1);
  const posters = (latest?.data?.items || [])
    .slice(0, 20)
    .map((m) => getImageUrl(m.poster_url || m.thumb_url));

  return <AuthScreen posters={posters} />;
}

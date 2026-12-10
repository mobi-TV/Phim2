import type { Metadata } from 'next';
import PrivateVaultClient from '@/components/PrivateVaultClient';

export const metadata: Metadata = {
  title: 'Kho Phim Riêng Tư',
  description: 'Khu vực quản lý các nguồn phim độc lập dành cho cá nhân.',
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default function PrivateVaultPage() {
  return <PrivateVaultClient />;
}

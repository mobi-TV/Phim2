'use client';

import React, { useState, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ChevronLeft,
  ChevronRight,
  Home,
  SlidersHorizontal,
  LayoutGrid,
  Popcorn,
  Layers,
  History,
  Send,
} from 'lucide-react';

interface RailItem {
  id: string;
  label: string;
  href?: string;
  match?: (pathname: string) => boolean;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  variant?: 'default' | 'telegram';
  onClick?: () => void;
}

export default function SideToolbar() {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const prefetchedRef = useRef<Set<string>>(new Set());
  const [isCollapsed, setIsCollapsed] = useState(false);

  const items: RailItem[] = [
    {
      id: 'home',
      label: 'Trang chủ',
      href: '/',
      match: (p) => p === '/',
      icon: Home,
    },
    {
      id: 'latest',
      label: 'Phim mới & Lọc',
      href: '/danh-sach/phim-moi-cap-nhat',
      match: (p) => p.startsWith('/danh-sach/phim-moi-cap-nhat') || p.startsWith('/the-loai') || p.startsWith('/quoc-gia'),
      icon: SlidersHorizontal,
    },
    {
      id: 'series',
      label: 'Phim Bộ',
      href: '/danh-sach/phim-bo',
      match: (p) => p === '/danh-sach/phim-bo',
      icon: LayoutGrid,
    },
    {
      id: 'single',
      label: 'Phim Lẻ',
      href: '/danh-sach/phim-le',
      match: (p) => p === '/danh-sach/phim-le',
      icon: Popcorn,
    },
    {
      id: 'anime',
      label: 'Hoạt Hình & Series',
      href: '/danh-sach/hoat-hinh',
      match: (p) => p === '/danh-sach/hoat-hinh' || p === '/danh-sach/tv-shows',
      icon: Layers,
    },
    {
      id: 'history',
      label: 'Tủ phim & Lịch sử',
      href: '/danh-sach-cua-toi',
      match: (p) => p === '/danh-sach-cua-toi',
      icon: History,
    },
    {
      id: 'assistant',
      label: 'Góp ý & Trợ lý AI',
      variant: 'telegram',
      icon: Send,
      onClick: () => window.dispatchEvent(new CustomEvent('open-feedback')),
    },
  ];

  return (
    <aside
      className={`fp-rail ${isCollapsed ? 'fp-rail--collapsed' : ''}`}
      aria-label="Thanh công cụ nhanh bên phải"
    >
      {/* Collapse / Expand Toggle Button */}
      <button
        type="button"
        className="fp-rail__toggle"
        aria-label={isCollapsed ? 'Mở thanh công cụ' : 'Thu gọn thanh công cụ'}
        title={isCollapsed ? 'Mở thanh công cụ' : 'Thu gọn thanh công cụ'}
        onClick={() => setIsCollapsed((v) => !v)}
      >
        {isCollapsed ? <ChevronLeft size={18} strokeWidth={2.4} /> : <ChevronRight size={18} strokeWidth={2.4} />}
      </button>

      {/* Navigation Icon Stack */}
      {!isCollapsed && (
        <nav className="fp-rail__items">
          {items.map((item) => {
            const Icon = item.icon;
            const isActive = item.match ? item.match(pathname) : false;

            if (item.href) {
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  prefetch={false}
                  onMouseEnter={() => {
                    if (item.href && !prefetchedRef.current.has(item.href)) {
                      prefetchedRef.current.add(item.href);
                      router.prefetch(item.href);
                    }
                  }}
                  className={`fp-rail__item ${isActive ? 'active' : ''}`}
                  aria-label={item.label}
                  data-tooltip={item.label}
                >
                  {isActive && <span className="fp-rail__indicator" aria-hidden="true" />}
                  <Icon size={20} strokeWidth={1.9} />
                </Link>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                className={`fp-rail__item ${item.variant === 'telegram' ? 'fp-rail__item--accent' : ''}`}
                aria-label={item.label}
                data-tooltip={item.label}
              >
                <Icon size={20} strokeWidth={2} />
              </button>
            );
          })}
        </nav>
      )}
    </aside>
  );
}

'use client';

import React, { useEffect, useState, useRef } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

export default function NavigationProgress() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [progress, setProgress] = useState(0);
  const [visible, setVisible] = useState(false);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const doneRef = useRef<NodeJS.Timeout | null>(null);

  // Complete progress bar whenever URL finishes updating
  useEffect(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (visible) {
      setProgress(100);
      doneRef.current = setTimeout(() => {
        setVisible(false);
        setProgress(0);
      }, 180);
    }
    return () => {
      if (doneRef.current) clearTimeout(doneRef.current);
    };
  }, [pathname, searchParams]);

  // Immediately start progress bar on any internal anchor click (0ms visual feedback)
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
      }
      const target = (e.target as HTMLElement | null)?.closest('a');
      if (!target) return;
      const href = target.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('http') || target.target === '_blank') {
        return;
      }

      const currentUrl = window.location.pathname + window.location.search;
      if (href === currentUrl) return;

      if (timerRef.current) clearInterval(timerRef.current);
      if (doneRef.current) clearTimeout(doneRef.current);

      setVisible(true);
      setProgress(22);
      timerRef.current = setInterval(() => {
        setProgress((prev) => (prev < 88 ? prev + (92 - prev) * 0.18 : prev));
      }, 120);
    };

    document.addEventListener('click', handleClick, true);
    return () => {
      document.removeEventListener('click', handleClick, true);
      if (timerRef.current) clearInterval(timerRef.current);
      if (doneRef.current) clearTimeout(doneRef.current);
    };
  }, []);

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        height: '3px',
        zIndex: 9999,
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          height: '100%',
          width: `${progress}%`,
          background: 'linear-gradient(90deg, #8b5cf6 0%, #c084fc 55%, #f472b6 100%)',
          boxShadow: '0 0 12px rgba(139, 92, 246, 0.85)',
          transition: progress === 100 ? 'width 140ms ease-out, opacity 160ms ease' : 'width 120ms linear',
        }}
      />
    </div>
  );
}

import { useEffect, useState } from 'react';

export type LayoutKind = 'mobile' | 'tablet' | 'desktop';

function compute(): LayoutKind {
  const w = window.innerWidth;
  const h = window.innerHeight;
  // Phones in landscape are still phones.
  if (w < 768 || (h < 500 && w < 1000)) return 'mobile';
  if (w < 1280) return 'tablet';
  return 'desktop';
}

export function useLayout(): LayoutKind {
  const [k, setK] = useState<LayoutKind>(compute);
  useEffect(() => {
    const on = () => setK(compute());
    window.addEventListener('resize', on);
    window.addEventListener('orientationchange', on);
    return () => {
      window.removeEventListener('resize', on);
      window.removeEventListener('orientationchange', on);
    };
  }, []);
  return k;
}

export function useOnline(): boolean {
  const [on, setOn] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => setOn(true);
    const down = () => setOn(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return on;
}

import type { Line } from '../../network/types';

/** Readable text colour on a line colour. */
export function textOn(hex: string): string {
  const h = hex.replace('#', '');
  if (h.length !== 6) return '#fff';
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return L > 0.62 ? '#14161a' : '#ffffff';
}

export function LineBadge({ line, size = 'md' }: { line: Pick<Line, 'number' | 'color'>; size?: 'sm' | 'md' | 'lg' }) {
  const cls = size === 'lg' ? 'h-8 min-w-[2.5rem] text-[15px] px-2 rounded-xl' : size === 'sm' ? 'h-5 min-w-[1.6rem] text-[11px] px-1 rounded-md' : 'h-6 min-w-[2rem] text-[12px] px-1.5 rounded-lg';
  return (
    <span className={`inline-flex shrink-0 items-center justify-center font-extrabold leading-none ${cls}`} style={{ background: line.color, color: textOn(line.color) }}>
      {line.number || '·'}
    </span>
  );
}

// SVG / CSS data marks: progress ring, bar, segmented bar.
import type { CSSProperties, ReactNode } from 'react';
import { cx } from './primitives';

interface RingProps {
  /** 0..1 (values above 1 are drawn as a full ring) */
  value: number;
  size?: string;
  stroke?: number;
  children?: ReactNode;
  label: string;
  className?: string;
  /** start angle in degrees, 0 = 12 o'clock */
  startAngle?: number;
}

/** Animated progress arc with round caps. Drawn in a 100×100 viewBox. */
export function Ring({ value, size = '7rem', stroke = 8, children, label, className, startAngle = 0 }: RingProps) {
  const r = 50 - stroke / 2 - 1;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <div className={cx('ring', className)} style={{ position: 'relative', width: size, height: size, flex: 'none' }} role="img" aria-label={label}>
      <svg viewBox="0 0 100 100" width="100%" height="100%" style={{ transform: `rotate(${startAngle - 90}deg)`, overflow: 'visible' }} aria-hidden="true">
        <circle className="ring-track" cx="50" cy="50" r={r} fill="none" strokeWidth={stroke} />
        <circle className="ring-arc" cx="50" cy="50" r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v)} style={{ opacity: v > 0 ? 1 : 0 }} />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>{children}</div>
    </div>
  );
}

export function Bar({ value, label, style }: { value: number; label: string; style?: CSSProperties }) {
  const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <div className="bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} style={style}>
      <i style={{ width: `${v * 100}%` }} />
    </div>
  );
}

/** Read-only segmented progress (goals). */
export function Segs({ done, total, label }: { done: number; total: number; label: string }) {
  const n = Math.max(1, Math.min(total, 40));
  const filled = total > 40 ? Math.round((done / total) * 40) : done;
  return (
    <div className="segs" role="img" aria-label={label}>
      {Array.from({ length: n }, (_, i) => <i key={i} className={i < filled ? 'on' : undefined} />)}
    </div>
  );
}

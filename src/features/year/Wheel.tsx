// Life Wheel: an eight-spoke SVG radar that follows the ratings live.
import { Target } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { WheelStats } from '../../domain/stats';
import { LIFE_AREAS } from '../../domain/types';
import { Card } from '../../ui/primitives';
import { joinNames } from './prompt';

const W = 360;
const H = 324;
const CX = W / 2;
const CY = H / 2;
const R = 106;
const LABEL_R = R + 27;
const RINGS = [2, 4, 6, 8, 10];
const N = LIFE_AREAS.length;

/** Spoke i starts at 12 o'clock and runs clockwise: angle = -90° + i·45°. */
function point(i: number, value: number): [number, number] {
  const a = ((-90 + (i * 360) / N) * Math.PI) / 180;
  const r = (Math.max(0, Math.min(10, value)) / 10) * R;
  return [CX + r * Math.cos(a), CY + r * Math.sin(a)];
}

const f = (n: number) => Number(n.toFixed(2));
const poly = (values: number[]) => values.map((v, i) => point(i, v).map(f).join(',')).join(' ');

function motionOff(): boolean {
  if (typeof document === 'undefined') return true;
  const root = document.documentElement.classList;
  if (root.contains('reduce-motion')) return true;
  if (root.contains('full-motion')) return false;
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Interpolates towards the target values over ~250ms with requestAnimationFrame. */
function useAnimatedValues(target: number[]): number[] {
  const [shown, setShown] = useState(target);
  const shownRef = useRef(target);
  const key = target.join(',');
  useEffect(() => {
    const from = shownRef.current;
    const to = key.split(',').map(Number);
    if (from.join(',') === key) return;
    if (motionOff() || typeof requestAnimationFrame !== 'function') {
      shownRef.current = to;
      setShown(to);
      return;
    }
    let raf = 0;
    let start: number | null = null;
    const step = (now: number) => {
      if (start === null) start = now;
      const t = Math.min(1, (now - start) / 250);
      const e = 1 - Math.pow(1 - t, 3);
      const cur = to.map((v, i) => (from[i] ?? 0) + (v - (from[i] ?? 0)) * e);
      shownRef.current = cur;
      setShown(cur);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [key]);
  return shown;
}

export function WheelCard({ stats, index }: { stats: WheelStats; index?: number }) {
  const target = LIFE_AREAS.map((a) => stats.values[a] ?? 0);
  const shown = useAnimatedValues(target);
  const empty = stats.rated === 0;
  const summary = `Life wheel. ${LIFE_AREAS.map((a) => `${a} ${stats.values[a] ?? 'not rated'}`).join(', ')}.${stats.mean !== null ? ` Average ${stats.mean.toFixed(1)}.` : ''}`;
  const lowest = stats.lowest;
  const level = stats.rated === N && lowest.length === N;

  return (
    <Card
      icon={<Target />}
      title="Life wheel"
      meta={stats.mean !== null ? <span data-testid="wheel-avg">avg {stats.mean.toFixed(1)}</span> : undefined}
      className="year-wheel"
      index={index}
    >
      <div className="wheel-stage">
        <svg className="wheel-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} data-testid="wheel" preserveAspectRatio="xMidYMid meet">
          <g className="wheel-guides" aria-hidden="true">
            {RINGS.map((ring) => (
              <polygon key={ring} points={poly(LIFE_AREAS.map(() => ring))} />
            ))}
            {LIFE_AREAS.map((a, i) => {
              const [x, y] = point(i, 10);
              return <line key={a} x1={CX} y1={CY} x2={f(x)} y2={f(y)} />;
            })}
          </g>
          {!empty && (
            <g aria-hidden="true">
              <polygon className="wheel-area" points={poly(shown)} />
              {LIFE_AREAS.map((a, i) => {
                if (stats.values[a] === null) return null;
                const [x, y] = point(i, shown[i]);
                return <circle key={a} className="wheel-dot" cx={f(x)} cy={f(y)} r={3.6} />;
              })}
            </g>
          )}
          <g className="wheel-labels" aria-hidden="true">
            {LIFE_AREAS.map((a, i) => {
              const ang = ((-90 + (i * 360) / N) * Math.PI) / 180;
              const cos = Math.cos(ang);
              const sin = Math.sin(ang);
              const anchor = Math.abs(cos) < 0.3 ? 'middle' : cos > 0 ? 'start' : 'end';
              return (
                <text key={a} x={f(CX + LABEL_R * cos)} y={f(CY + (LABEL_R + (Math.abs(cos) < 0.3 ? 4 : 0)) * sin)} textAnchor={anchor} dominantBaseline="central" className={stats.values[a] === null ? 'unrated' : undefined}>
                  {a}
                </text>
              );
            })}
          </g>
        </svg>
      </div>
      <p className="wheel-foot" data-testid="wheel-lowest">
        {empty ? (
          'Rate a few areas to see your wheel.'
        ) : level ? (
          <>All eight areas are <b>level.</b> Start with any.</>
        ) : (
          <>Lowest right now: <b>{joinNames(lowest)}.</b> {lowest.length === 1 ? 'Start there.' : lowest.length === 2 ? 'Start with either.' : 'Start with any of them.'}</>
        )}
      </p>
    </Card>
  );
}

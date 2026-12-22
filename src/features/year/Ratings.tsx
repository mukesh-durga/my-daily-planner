// "Rate each area, 1 to 10": ten selectable segments per life area.
import { Activity } from 'lucide-react';
import { useRef, type KeyboardEvent } from 'react';
import * as actions from '../../data/actions';
import { LIFE_AREAS, type LifeArea } from '../../domain/types';
import { Card, cx } from '../../ui/primitives';

const STEPS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function RatingRow({ year, area, value }: { year: number; area: LifeArea; value: number | null }) {
  const group = useRef<HTMLDivElement>(null);
  const set = (next: number | null) => {
    if (next !== value) actions.setRating(year, area, next);
    // roving focus follows the value (segment 1 when cleared)
    group.current?.querySelector<HTMLElement>(`[data-n="${next ?? 1}"]`)?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    let next: number | null | undefined;
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = Math.min(10, (value ?? 0) + 1);
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        next = value === null ? undefined : Math.max(1, value - 1);
        break;
      case 'Home':
        next = 1;
        break;
      case 'End':
        next = 10;
        break;
      case 'Delete':
      case 'Backspace':
        next = null;
        break;
      default:
        return;
    }
    e.preventDefault();
    if (next !== undefined) set(next);
  };
  const tabStop = value ?? 1;
  return (
    <div className="rate-row">
      <div className="rate-top">
        <span className="rate-name" id={`rate-${year}-${area}`}>{area}</span>
        <span className={cx('rate-value display', value === null && 'none')} aria-hidden="true">{value ?? '–'}</span>
      </div>
      <div
        ref={group}
        className="rate-segs"
        role="radiogroup"
        aria-label={`${area}, ${value === null ? 'not rated' : `${value} of 10`}`}
        data-testid={`rating-${area}`}
        data-value={value ?? ''}
        onKeyDown={onKey}
      >
        {STEPS.map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={`${area} ${n} of 10`}
            tabIndex={n === tabStop ? 0 : -1}
            data-n={n}
            data-testid={`rating-${area}-${n}`}
            className={cx('rate-seg', value !== null && n <= value && 'on')}
            onClick={() => set(value === n ? null : n)}
          />
        ))}
      </div>
    </div>
  );
}

export function RatingsCard({ year, values, index }: { year: number; values: Record<LifeArea, number | null>; index?: number }) {
  return (
    <Card icon={<Activity />} title="Rate each area, 1 to 10" meta="tap a bar" className="year-ratings" index={index}>
      <div className="rate-grid">
        {LIFE_AREAS.map((area) => (
          <RatingRow key={area} year={year} area={area} value={values[area]} />
        ))}
      </div>
    </Card>
  );
}

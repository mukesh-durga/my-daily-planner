// Pointer-driven vertical reordering with a keyboard alternative on the grip
// (Arrow Up / Arrow Down). The list reorders live while dragging and commits on release.
import { GripVertical } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from './primitives';

interface SortableProps<T> {
  items: T[];
  getId: (item: T) => string;
  onReorder: (ids: string[]) => void;
  render: (item: T, grip: ReactNode, index: number) => ReactNode;
  className?: string;
  rowClassName?: (item: T) => string | undefined;
  /** accessible name of one row, used by the grip */
  itemLabel: (item: T) => string;
}

export function Sortable<T>({ items, getId, onReorder, render, className, rowClassName, itemLabel }: SortableProps<T>) {
  const [order, setOrder] = useState<string[] | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const orderRef = useRef<string[] | null>(null);
  orderRef.current = order;

  useEffect(() => {
    if (!dragId) setOrder(null);
  }, [items, dragId]);

  const byId = new Map(items.map((it) => [getId(it), it]));
  const ids = (order ?? items.map(getId)).filter((id) => byId.has(id));

  const start = (id: string, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragId(id);
    setOrder(items.map(getId));
  };

  const move = (e: React.PointerEvent) => {
    if (!dragId || !wrap.current || !orderRef.current) return;
    const rows = [...wrap.current.querySelectorAll<HTMLElement>(':scope > [data-sort-id]')];
    const cur = orderRef.current;
    const from = cur.indexOf(dragId);
    let to = from;
    rows.forEach((row, i) => {
      const r = row.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      if (i < from && e.clientY < mid) to = Math.min(to, i);
      if (i > from && e.clientY > mid) to = Math.max(to, i);
    });
    if (to !== from) {
      const next = [...cur];
      next.splice(from, 1);
      next.splice(to, 0, dragId);
      setOrder(next);
    }
  };

  const end = () => {
    if (!dragId) return;
    const final = orderRef.current;
    setDragId(null);
    if (final && final.join() !== items.map(getId).join()) onReorder(final);
  };

  const nudge = (id: string, dir: -1 | 1) => {
    const cur = items.map(getId);
    const i = cur.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= cur.length) return;
    [cur[i], cur[j]] = [cur[j], cur[i]];
    onReorder(cur);
    requestAnimationFrame(() => wrap.current?.querySelector<HTMLElement>(`[data-sort-id="${id}"] .grip`)?.focus());
  };

  return (
    <div ref={wrap} className={className}>
      {ids.map((id, index) => {
        const item = byId.get(id)!;
        const grip = (
          <button
            type="button"
            className="grip"
            aria-label={`Reorder ${itemLabel(item)}. Use arrow keys.`}
            onPointerDown={(e) => start(id, e)}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') { e.preventDefault(); nudge(id, -1); }
              if (e.key === 'ArrowDown') { e.preventDefault(); nudge(id, 1); }
            }}
          >
            <GripVertical aria-hidden="true" />
          </button>
        );
        return (
          <div key={id} data-sort-id={id} className={cx('row', rowClassName?.(item), dragId === id && 'dragging')}>
            {render(item, grip, index)}
          </div>
        );
      })}
    </div>
  );
}

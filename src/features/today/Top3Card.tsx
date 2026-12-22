// Card 3 — Top 3: three priorities for the day, standalone or linked to a real task.
import { Link2, MoreHorizontal, Pencil, Plus, Target, Trash2, Unlink } from 'lucide-react';
import { useMemo, useState } from 'react';
import { addPriority, MAX_PRIORITIES, removePriority, renamePriority, reorderPriorities, togglePriority } from '../../data/actions';
import { getStore } from '../../data/actions';
import { openEditor, useDb } from '../../data/hooks';
import { occurrencesOn } from '../../domain/recurrence';
import { prioritiesOn, resolvePriority, type ResolvedPriority } from '../../domain/stats';
import { openMenu, promptDialog, type MenuItem } from '../../ui/overlays';
import { Card, Check, IconButton, Strike } from '../../ui/primitives';
import { Sortable } from '../../ui/Sortable';
import type { DayProps } from './TodayView';

export function Top3Card({ date }: DayProps) {
  const db = useDb();
  const [text, setText] = useState('');
  const items = useMemo(() => prioritiesOn(db, date).map((p) => resolvePriority(db, p)), [db, date]);
  const done = items.filter((i) => i.done).length;
  const free = MAX_PRIORITIES - items.length;

  /** tasks that can be linked: today's plan + open list items, not already pinned */
  const linkable = (): MenuItem[] => {
    const taken = new Set(items.filter((i) => i.priority.taskId).map((i) => `${i.priority.taskId}@${i.priority.occ ?? 'once'}`));
    const out: MenuItem[] = [];
    const plan = occurrencesOn(db, date).filter((o) => !taken.has(o.key));
    if (plan.length) out.push({ heading: 'From the plan' });
    for (const o of plan.slice(0, 8)) out.push({ label: o.title, onSelect: () => addPriority(date, { taskId: o.taskId, occ: o.occ, title: o.title }) });
    const list = Object.values(db.tasks).filter((t) => !t.date && !db.completions[`${t.id}@once`] && !taken.has(`${t.id}@once`)).sort((a, b) => a.order - b.order);
    if (list.length) out.push({ heading: 'From The List' });
    for (const t of list.slice(0, 8)) out.push({ label: t.title, onSelect: () => addPriority(date, { taskId: t.id, occ: 'once', title: t.title }) });
    if (!out.length) out.push({ label: 'Nothing to link yet', onSelect: () => {}, disabled: true });
    return out;
  };

  const rename = async (r: ResolvedPriority) => {
    const v = await promptDialog({ title: 'Edit priority', label: r.linked ? 'Name (also renames the linked task)' : 'Name', initial: r.title, confirmLabel: 'Save' });
    if (v && v.trim()) renamePriority(r.priority.id, v);
  };

  const menu = (r: ResolvedPriority): MenuItem[] => [
    { label: 'Rename', icon: <Pencil />, onSelect: () => void rename(r) },
    ...(r.linked
      ? [
          { label: 'Open linked task', icon: <Link2 />, onSelect: () => openEditor({ kind: 'occurrence', occ: { taskId: r.linked!.taskId, occ: r.linked!.occ } }) },
          { label: 'Unlink (keep as its own priority)', icon: <Unlink />, onSelect: () => getStore().tx((t) => t.patch('priorities', r.priority.id, { taskId: null, occ: null, title: r.title, done: r.done, doneAt: r.done ? t.nowIso : null })) },
        ]
      : []),
    { sep: true },
    { label: 'Remove', icon: <Trash2 />, danger: true, onSelect: () => removePriority(r.priority.id) },
  ];

  const add = () => {
    if (!text.trim()) return;
    if (addPriority(date, { title: text })) setText('');
  };

  return (
    <Card className="c-top3 top3" index={2} icon={<Target />} title="Top 3" meta={<span data-testid="top3-count">{done}/{Math.max(items.length, MAX_PRIORITIES)}</span>}>
      <div className="card-body">
        <Sortable
          items={items}
          getId={(r) => r.priority.id}
          itemLabel={(r) => r.title}
          onReorder={reorderPriorities}
          rowClassName={(r) => (r.done ? 'done' : undefined)}
          render={(r, grip) => (
            <>
              {grip}
              <Check checked={r.done} label={`${r.done ? 'Reopen' : 'Complete'} priority: ${r.title}`} onChange={() => togglePriority(r.priority.id)} />
              <span className="row-title" data-testid="top3-item" data-done={r.done} data-linked={!!r.linked} onDoubleClick={() => void rename(r)}>
                <Strike done={r.done}>{r.title}</Strike>
              </span>
              <span className="row-actions">
                <IconButton label="Priority options" plain sm tip={false} onClick={(e) => openMenu(e, menu(r))}><MoreHorizontal /></IconButton>
              </span>
            </>
          )}
        />
        {free > 0 && (
          <div className="add-inline">
            <span className="slot" aria-hidden="true"><Plus /></span>
            <input
              data-testid="top3-input"
              aria-label="Add a priority"
              placeholder={items.length ? 'Add another priority' : 'What matters most today?'}
              value={text}
              maxLength={300}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && add()}
              onBlur={add}
            />
            <IconButton label="Link an existing task" plain sm data-testid="top3-link" onClick={(e) => openMenu(e, linkable())}><Link2 /></IconButton>
          </div>
        )}
      </div>
    </Card>
  );
}

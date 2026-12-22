// "[year] goals": goals with ordered steps and derived progress.
import { ArrowLeft, ArrowRight, Flag, MoreHorizontal, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import * as actions from '../../data/actions';
import { useDb } from '../../data/hooks';
import { goalProgress } from '../../domain/stats';
import { LIFE_AREAS, type Goal, type GoalStep, type LifeArea } from '../../domain/types';
import { Segs } from '../../ui/charts';
import { Modal, openMenu } from '../../ui/overlays';
import { Button, Card, Check, IconButton, InlineEdit, cx } from '../../ui/primitives';
import { Sortable } from '../../ui/Sortable';
import { goalsForYear, stepsForGoal } from './prompt';

type Editing = { mode: 'new' } | { mode: 'edit'; goal: Goal };

function GoalModal({ year, editing, onClose }: { year: number; editing: Editing; onClose: () => void }) {
  const goal = editing.mode === 'edit' ? editing.goal : null;
  const [title, setTitle] = useState(goal?.title ?? '');
  const [description, setDescription] = useState(goal?.description ?? '');
  const [area, setArea] = useState<LifeArea | ''>(goal?.area ?? '');
  const [steps, setSteps] = useState('');
  const [tried, setTried] = useState(false);
  const missing = !title.trim();

  const save = () => {
    if (missing) {
      setTried(true);
      return;
    }
    if (goal) {
      actions.updateGoal(goal.id, { title: title.trim(), description: description.trim(), area: area || null });
    } else {
      actions.addGoal(year, { title: title.trim(), description: description.trim(), area: area || null, steps: steps.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) });
    }
    onClose();
  };

  return (
    <Modal
      title={goal ? 'Edit goal' : `New goal for ${year}`}
      onClose={onClose}
      onSubmit={save}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} data-testid="goal-save">{goal ? 'Save' : 'Add goal'}</Button>
        </>
      }
    >
      <label className="field">
        <span>Goal</span>
        <input className="input" value={title} maxLength={300} placeholder="Run a 5K" onChange={(e) => setTitle(e.target.value)} aria-invalid={tried && missing} data-autofocus="" data-testid="goal-title-input" />
        {tried && missing && <span className="error-text" role="alert" style={{ textTransform: 'none', letterSpacing: 0, fontFamily: 'var(--font-body)' }}>Give the goal a name.</span>}
      </label>
      <label className="field">
        <span>Why it matters (optional)</span>
        <textarea className="textarea" rows={3} value={description} maxLength={5000} placeholder="A sentence or two is plenty." onChange={(e) => setDescription(e.target.value)} data-testid="goal-description-input" />
      </label>
      <label className="field">
        <span>Life area</span>
        <select className="select" value={area} onChange={(e) => setArea(e.target.value as LifeArea | '')} data-testid="goal-area-input">
          <option value="">None</option>
          {LIFE_AREAS.map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
      </label>
      {!goal && (
        <label className="field">
          <span>Steps, one per line (optional)</span>
          <textarea className="textarea" rows={4} value={steps} placeholder={'Build a consistent running habit\nRun a 5K under 30 minutes'} onChange={(e) => setSteps(e.target.value)} data-testid="goal-steps-input" />
        </label>
      )}
    </Modal>
  );
}

function StepAdder({ goalId, goalTitle }: { goalId: string; goalTitle: string }) {
  const [text, setText] = useState('');
  const add = () => {
    if (!text.trim()) return;
    actions.addStep(goalId, text);
    setText('');
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      add();
    } else if (e.key === 'Escape' && text) {
      e.stopPropagation();
      setText('');
    }
  };
  return (
    <div className="goal-add-step">
      <Plus aria-hidden="true" />
      <input value={text} maxLength={300} placeholder="Add a step" aria-label={`Add a step to ${goalTitle}`} data-testid="goal-step-input" onChange={(e) => setText(e.target.value)} onKeyDown={onKey} onBlur={add} />
    </div>
  );
}

interface GoalColumnProps {
  goal: Goal;
  position: number;
  ids: string[];
  onEdit: (goal: Goal) => void;
}

function GoalColumn({ goal, position, ids, onEdit }: GoalColumnProps) {
  const db = useDb();
  const steps = stepsForGoal(db, goal.id);
  const progress = goalProgress(db, goal.id);

  const move = (dir: -1 | 1) => {
    const j = position + dir;
    if (j < 0 || j >= ids.length) return;
    const next = [...ids];
    [next[position], next[j]] = [next[j], next[position]];
    actions.reorderGoals(next);
  };

  return (
    <article className={cx('goal', progress.complete && 'complete')} data-testid="goal" data-goal-title={goal.title} aria-label={`${goal.title}, ${progress.done} of ${progress.total} done`}>
      <header className="goal-head">
        <h3 className="goal-title" onDoubleClick={() => onEdit(goal)}>{goal.title}</h3>
        {progress.complete && <span className="goal-done">done</span>}
        <span className="goal-count" data-testid="goal-progress">{progress.done} / {progress.total}</span>
        <IconButton
          label={`Options for ${goal.title}`}
          plain
          sm
          tip={false}
          className="goal-menu"
          aria-haspopup="menu"
          onClick={(e) =>
            openMenu(e, [
              { label: 'Edit', icon: <Pencil />, onSelect: () => onEdit(goal) },
              { label: 'Move earlier', icon: <ArrowLeft />, onSelect: () => move(-1), disabled: position === 0 },
              { label: 'Move later', icon: <ArrowRight />, onSelect: () => move(1), disabled: position === ids.length - 1 },
              { sep: true },
              { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => actions.deleteGoal(goal.id) },
            ])
          }
        >
          <MoreHorizontal />
        </IconButton>
      </header>
      <Segs done={progress.done} total={progress.total} label={`${progress.done} of ${progress.total} ${steps.length ? 'steps' : 'goal'} done`} />
      {(goal.area || goal.description) && (
        <p className="goal-about">
          {goal.area && <span className="goal-area">{goal.area}</span>}
          {goal.description && <span className="goal-desc">{goal.description}</span>}
        </p>
      )}
      {steps.length > 0 ? (
        <Sortable<GoalStep>
          items={steps}
          getId={(s) => s.id}
          onReorder={actions.reorderSteps}
          itemLabel={(s) => s.title}
          className="goal-steps"
          rowClassName={(s) => (s.done ? 'done' : undefined)}
          render={(s, grip) => (
            <div className="goal-step" data-testid="goal-step" data-done={s.done ? 'true' : 'false'}>
              <Check square checked={s.done} onChange={(v) => actions.updateStep(s.id, { done: v })} label={`${s.title}, ${s.done ? 'done' : 'not done'}`} />
              <InlineEdit value={s.title} onCommit={(v) => actions.updateStep(s.id, { title: v })} label={`Rename step ${s.title}`} className="goal-step-title" />
              <span className="goal-step-actions">
                {steps.length > 1 && grip}
                <button type="button" className="goal-step-del" aria-label={`Delete step ${s.title}`} onClick={() => actions.deleteStep(s.id)}>
                  <X aria-hidden="true" />
                </button>
              </span>
            </div>
          )}
        />
      ) : (
        <div className={cx('goal-steps', goal.done && 'done')}>
          <div className="goal-step solo" data-testid="goal-mark-done">
            <Check square checked={goal.done} onChange={(v) => actions.updateGoal(goal.id, { done: v })} label={`Mark ${goal.title} done`} />
            <button type="button" className="goal-solo-label" tabIndex={-1} aria-hidden="true" onClick={() => actions.updateGoal(goal.id, { done: !goal.done })}>
              {goal.done ? 'Goal done' : 'Mark goal done'}
            </button>
          </div>
        </div>
      )}
      <StepAdder goalId={goal.id} goalTitle={goal.title} />
    </article>
  );
}

export function GoalsCard({ year, index }: { year: number; index?: number }) {
  const db = useDb();
  const [editing, setEditing] = useState<Editing | null>(null);
  const goals = goalsForYear(db, year);
  const ids = goals.map((g) => g.id);

  return (
    <Card
      icon={<Flag />}
      title={`${year} goals`}
      meta={
        <Button sm onClick={() => setEditing({ mode: 'new' })} data-testid="goal-add">
          <Plus aria-hidden="true" />
          Add goal
        </Button>
      }
      className="year-goals"
      index={index}
    >
      {goals.length ? (
        <div className="goal-grid">
          {goals.map((g, i) => (
            <GoalColumn key={g.id} goal={g} position={i} ids={ids} onEdit={(goal) => setEditing({ mode: 'edit', goal })} />
          ))}
        </div>
      ) : (
        <div className="goal-empty">
          <Flag aria-hidden="true" />
          <b>No goals for {year} yet</b>
          <span>Pick one to three things that would make {year} a good year, then break each into small steps you can tick off.</span>
          <Button sm variant="primary" onClick={() => setEditing({ mode: 'new' })}>
            <Plus aria-hidden="true" />
            Add your first goal
          </Button>
        </div>
      )}
      {editing && <GoalModal year={year} editing={editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

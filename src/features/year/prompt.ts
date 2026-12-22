// Pure generator for the "Plan [year] with Claude" text. Nothing is sent anywhere:
// the user copies this and pastes it into a chat themselves.
import { goalProgress, wheelStats } from '../../domain/stats';
import { LIFE_AREAS, type Db, type Goal, type GoalStep } from '../../domain/types';

export function goalsForYear(db: Db, year: number): Goal[] {
  return Object.values(db.goals)
    .filter((g) => g.year === year)
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));
}

export function stepsForGoal(db: Db, goalId: string): GoalStep[] {
  return Object.values(db.goalSteps)
    .filter((s) => s.goalId === goalId)
    .sort((a, b) => a.order - b.order);
}

/** "Fun", "Fun and Body", "Fun, Body and Work" */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

const indent = (text: string, pad: string) =>
  text
    .split(/\r?\n/)
    .map((l) => pad + l)
    .join('\n');

export function buildPlanningPrompt(db: Db, year: number, name: string): string {
  const plan = db.yearPlans[String(year)];
  const word = plan?.word.trim() ?? '';
  const line = plan?.line.trim() ?? '';
  const reflection = plan?.reflection.trim() ?? '';
  const wheel = wheelStats(db, year);
  const goals = goalsForYear(db, year);
  const who = name.trim();
  const out: string[] = [];

  out.push(`I'm planning my ${year}${who ? ` (my name is ${who})` : ''}. Below is what I have written down so far in my planner. Please help me turn it into a plan I will actually follow.`);
  out.push('');

  out.push(`MY WORD FOR ${year}`);
  out.push(word ? word.toUpperCase() : '(not chosen yet)');
  out.push(`What it means to me: ${line || '(not written yet)'}`);
  out.push('');

  out.push('REFLECTION');
  out.push(reflection || '(nothing written yet)');
  out.push('');

  out.push('LIFE WHEEL (each area rated 1 to 10)');
  const width = Math.max(...LIFE_AREAS.map((a) => a.length)) + 1;
  for (const area of LIFE_AREAS) {
    const v = wheel.values[area];
    out.push(`- ${`${area}:`.padEnd(width)} ${v === null ? 'not rated' : `${v}/10`}`);
  }
  if (wheel.mean === null) {
    out.push('Average: not available (nothing rated yet)');
  } else {
    out.push(`Average of the ${wheel.rated} rated area${wheel.rated === 1 ? '' : 's'}: ${wheel.mean.toFixed(1)}`);
    const low = wheel.values[wheel.lowest[0]];
    out.push(`Lowest area${wheel.lowest.length === 1 ? '' : 's'}: ${joinNames(wheel.lowest)} (${low}/10)`);
  }
  out.push('');

  out.push(`GOALS FOR ${year}`);
  if (!goals.length) {
    out.push('(no goals written yet)');
  } else {
    goals.forEach((g, i) => {
      const p = goalProgress(db, g.id);
      const steps = stepsForGoal(db, g.id);
      const pct = Math.round(p.fraction * 100);
      out.push(`${i + 1}. ${g.title}`);
      out.push(`   Life area: ${g.area ?? 'none'}`);
      if (g.description.trim()) {
        out.push('   Description:');
        out.push(indent(g.description.trim(), '     '));
      }
      if (steps.length) {
        out.push(`   Progress: ${p.done} of ${p.total} step${p.total === 1 ? '' : 's'} done (${pct}%)${p.complete ? ', complete' : ''}`);
        out.push('   Steps:');
        for (const s of steps) out.push(`     [${s.done ? 'x' : ' '}] ${s.title}`);
      } else {
        out.push(`   Progress: ${p.complete ? 'done' : 'not done yet'} (no steps written)`);
      }
    });
  }
  out.push('');

  out.push('HOW I WOULD LIKE YOU TO HELP');
  out.push('1. Interview me first. Ask ONE question at a time and wait for my answer before asking the next one. Do not send a list of questions.');
  out.push('2. Start with whatever is missing or unclear above, then my lowest-rated areas, then what could get in the way of each goal.');
  out.push('3. Keep going until you understand what matters most to me this year and what my weeks really look like. Around 6 to 10 questions is usually enough.');
  out.push(`4. Then propose practical next steps: a small number of concrete actions for the next 7 days and the next 30 days, tied to my goals${word ? ` and to my word, ${word.toUpperCase()}` : ''}. Say what I should drop or postpone as well.`);
  out.push('5. Keep everything short and specific enough that I can type it straight into my planner as goals, steps and tasks.');
  out.push('');
  out.push('Begin with your first question.');

  return out.join('\n');
}

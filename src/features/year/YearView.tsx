// Year: word + ratings on the left, Life Wheel on the right, then the heatmap and goals.
// Planning year and history year are two independent, persisted selections.
import { Copy, Sparkle } from 'lucide-react';
import { useState } from 'react';
import * as actions from '../../data/actions';
import { useDb, useNow, useSettings } from '../../data/hooks';
import { parts } from '../../domain/dates';
import { suggestedPlanningYear, wheelStats } from '../../domain/stats';
import { Button, Card } from '../../ui/primitives';
import { EditableText, MAX_YEAR, MIN_YEAR, YearNav } from './controls';
import { GoalsCard } from './Goals';
import { HeatmapCard } from './Heatmap';
import { PlanModal } from './PlanModal';
import { RatingsCard } from './Ratings';
import { WheelCard } from './Wheel';

const clampYear = (y: number) => Math.max(MIN_YEAR, Math.min(MAX_YEAR, Math.round(y)));

/** The giant word shrinks once it is too long for one line. */
function wordStyle(draft: string) {
  const len = draft.trim().length;
  return { ['--word-scale' as string]: len <= 13 ? 1 : Math.max(0.34, 13 / len) };
}

export function YearView() {
  const db = useDb();
  const now = useNow();
  const settings = useSettings();
  const [planOpen, setPlanOpen] = useState(false);

  const planDefault = clampYear(suggestedPlanningYear(now.date));
  const historyDefault = clampYear(parts(now.date).y);
  const planYear = clampYear(settings.planningYear ?? planDefault);
  const historyYear = clampYear(settings.historyYear ?? historyDefault);

  const plan = db.yearPlans[String(planYear)];
  const wheel = wheelStats(db, planYear);

  return (
    <div className="year">
      <div className="year-top">
        <Card
          icon={<Sparkle />}
          title={`My word for ${planYear}`}
          meta={<YearNav year={planYear} fallback={planDefault} onChange={(y) => actions.updateSettings({ planningYear: y })} what="planning year" testId="plan-year" />}
          className="warm year-word"
          index={0}
        >
          <EditableText
            key={`word-${planYear}`}
            value={plan?.word ?? ''}
            onCommit={(word) => actions.setYearPlan(planYear, { word })}
            label={`My word for ${planYear}`}
            placeholder="YOUR WORD"
            maxLength={40}
            className="year-word-input"
            testId="year-word"
            styleFor={wordStyle}
          />
          <EditableText
            key={`line-${planYear}`}
            value={plan?.line ?? ''}
            onCommit={(line) => actions.setYearPlan(planYear, { line })}
            label={`One line about what ${planYear}'s word means`}
            placeholder="One line about what it means"
            maxLength={300}
            className="year-line-input"
            testId="year-line"
          />
          <hr className="hr year-word-rule" />
          <div className="year-plan">
            <Button variant="primary" onClick={() => setPlanOpen(true)} data-testid="plan-claude" aria-haspopup="dialog">
              <Copy aria-hidden="true" />
              Plan {planYear} with Claude
            </Button>
            <span className="year-plan-help">Copies your word, wheel and goals. Paste it into Claude and it will ask you the rest.</span>
          </div>
        </Card>
        <RatingsCard year={planYear} values={wheel.values} index={1} />
        <WheelCard stats={wheel} index={2} />
      </div>
      <HeatmapCard year={historyYear} fallbackYear={historyDefault} onYear={(y) => actions.updateSettings({ historyYear: y })} index={3} />
      <GoalsCard year={planYear} index={4} />
      {planOpen && <PlanModal year={planYear} onClose={() => setPlanOpen(false)} />}
    </div>
  );
}

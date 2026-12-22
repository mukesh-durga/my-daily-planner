// The dashboard: fourteen cards, one grid, one shared store.
import { useNow, useView } from '../../data/hooks';
import { CaptureCard } from './CaptureCard';
import { DayCard } from './DayCard';
import { HabitsCard } from './HabitsCard';
import { EnergyCard, JournalCard, ListCard, MoodCard, StreaksCard } from './LowerCards';
import { PlanCard } from './PlanCard';
import { Top3Card } from './Top3Card';
import { MoveCard, ReadingCard, SleepCard, WaterCard } from './Trackers';

export interface DayProps {
  /** the date this dashboard is showing */
  date: string;
  isToday: boolean;
}

export function TodayView() {
  const now = useNow();
  const view = useView();
  const date = view.day && view.day !== now.date ? view.day : now.date;
  const p: DayProps = { date, isToday: date === now.date };
  return (
    <div className="today-grid" data-testid="today" data-date={date}>
      <DayCard {...p} />
      <CaptureCard />
      <Top3Card {...p} />
      <PlanCard {...p} />
      <WaterCard {...p} />
      <SleepCard {...p} />
      <MoveCard {...p} />
      <HabitsCard {...p} />
      <ReadingCard {...p} />
      <ListCard {...p} />
      <StreaksCard />
      <JournalCard {...p} />
      <div className="c-checkin">
        <MoodCard {...p} />
        <EnergyCard {...p} />
      </div>
    </div>
  );
}

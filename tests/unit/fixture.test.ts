// The sample day must reproduce the reference statistics from records alone.
import { describe, expect, it } from 'vitest';
import ref from '../../reference-state.json' with { type: 'json' };
import { checkBackup, recordsToDb } from '../../src/domain/backup';
import { daysToNewYear, zoned } from '../../src/domain/dates';
import { occurrencesOn } from '../../src/domain/recurrence';
import { activeHabits, dayScore, habitStreak, nextUp, prioritiesOn, resolvePriority, sleepMean, sleepWeek, wheelStats, yearHeatmap, counterDays } from '../../src/domain/stats';
import { buildFixtureBackup, buildFixtureRecords, FIXTURE_CLOCK, FIXTURE_TZ, TODAY } from '../fixture';

const db = recordsToDb(buildFixtureRecords());
const now = zoned(new Date(FIXTURE_CLOCK), FIXTURE_TZ);

describe('reference fixture', () => {
  it('is a valid backup', () => {
    const check = checkBackup(JSON.parse(JSON.stringify(buildFixtureBackup())));
    expect(check.ok, check.ok ? '' : check.error).toBe(true);
  });
  it('clock is Tue Dec 15 2026, 1:27pm in New York', () => {
    expect(now).toMatchObject({ date: TODAY, time: '13:27' });
  });
  it('plan shows 3 of 6', () => {
    const occs = occurrencesOn(db, TODAY);
    expect(occs.map((o) => o.title)).toEqual(['Morning pages', 'Deep work', 'Team call', 'Lunch with Sam', 'Pick up the dry cleaning', 'Walk']);
    expect(occs.filter((o) => o.done)).toHaveLength(ref.expected.planDone);
    expect(occs).toHaveLength(ref.expected.planTotal);
  });
  it('top 3 shows 1/3 and habits 1/4 with streaks 1, 5, 4, 5', () => {
    const pri = prioritiesOn(db, TODAY).map((p) => resolvePriority(db, p));
    expect(pri.filter((p) => p.done)).toHaveLength(1);
    expect(pri).toHaveLength(3);
    const habits = activeHabits(db);
    expect(habits.filter((h) => db.habitLogs[`${h.id}@${TODAY}`])).toHaveLength(1);
    expect(habits.map((h) => habitStreak(db, h, TODAY))).toEqual(ref.habits.map((h) => h.streak));
  });
  it('progress ring is 54%', () => {
    const s = dayScore(db, TODAY);
    expect(s.parts.map((p) => [p.value, p.total])).toEqual([[3, 6], [1, 3], [1, 4], [5, 8], [7.5, 8], [20, 30], [10, 20]]);
    expect(s.percent).toBe(ref.expected.progressPercent);
  });
  it('seven-night sleep average is 7.8 h', () => {
    expect(sleepMean(sleepWeek(db, TODAY))!.toFixed(1)).toBe(String(ref.expected.sevenNightMean));
  });
  it('next up is the dry cleaning at 4:30 pm', () => {
    expect(nextUp(db, TODAY, now.minutes)).toMatchObject({ taskId: ref.expected.nextId, time: '16:30' });
  });
  it('17 days to January 1', () => {
    expect(daysToNewYear(TODAY)).toBe(ref.expected.daysUntilJanuary);
  });
  it('wheel mean 6.6 with Fun lowest', () => {
    const w = wheelStats(db, 2027);
    expect(w.mean!.toFixed(1)).toBe(String(ref.expected.wheelMean));
    expect(w.lowest).toEqual([ref.expected.lowest]);
  });
  it('37 logged days in 2026, none in 2027', () => {
    expect(yearHeatmap(db, 2026, TODAY, 1).logged).toBe(ref.expected.loggedDays);
    expect(yearHeatmap(db, 2027, TODAY, 1).logged).toBe(0);
  });
  it('quit counters count calendar days', () => {
    expect(counterDays('2026-11-29', TODAY)).toBe(16);
    expect(counterDays('2026-11-03', TODAY)).toBe(42);
  });
});

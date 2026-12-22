import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BLOCK_MIN, effectiveDuration, findOccurrence, nextRuleDate, occKey, occurrencesInRange, occurrencesOn,
  repeatLabel, ruleMatches, shortRepeat,
} from '../../src/domain/recurrence';
import { dateRange, emptyDb, putCompletion, putException, putTask, rule } from './helpers';

const matching = (start: string, r: ReturnType<typeof rule>, from: string, to: string) =>
  dateRange(from, to).filter((d) => ruleMatches(start, r, d));

describe('ruleMatches', () => {
  it('daily, every day', () => {
    expect(matching('2026-12-15', rule('daily'), '2026-12-13', '2026-12-18')).toEqual(['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
  });
  it('daily, every 3 days, across the year end', () => {
    expect(matching('2026-12-26', rule('daily', { interval: 3 }), '2026-12-24', '2027-01-05')).toEqual(['2026-12-26', '2026-12-29', '2027-01-01', '2027-01-04']);
  });
  it('weekly with byDay (Mon Wed Fri)', () => {
    expect(matching('2026-12-16', rule('weekly', { byDay: [1, 3, 5] }), '2026-12-14', '2026-12-27')).toEqual(['2026-12-16', '2026-12-18', '2026-12-21', '2026-12-23', '2026-12-25']);
  });
  it('weekly every 2 weeks skips the odd weeks', () => {
    expect(matching('2026-12-14', rule('weekly', { interval: 2, byDay: [1, 3] }), '2026-12-14', '2027-01-03')).toEqual(['2026-12-14', '2026-12-16', '2026-12-28', '2026-12-30']);
  });
  it('weekly every 2 weeks counts whole weeks even when the series starts mid-week', () => {
    // starts Wed Dec 16; Mon Dec 21 is the following (off) week, Mon Dec 28 is two weeks on
    const r = rule('weekly', { interval: 2, byDay: [1, 3] });
    expect(ruleMatches('2026-12-16', r, '2026-12-21')).toBe(false);
    expect(ruleMatches('2026-12-16', r, '2026-12-23')).toBe(false);
    expect(ruleMatches('2026-12-16', r, '2026-12-28')).toBe(true);
    expect(ruleMatches('2026-12-16', r, '2026-12-30')).toBe(true);
  });
  it('weekly without byDay repeats on the start weekday', () => {
    expect(matching('2026-12-15', rule('weekly'), '2026-12-15', '2026-12-31')).toEqual(['2026-12-15', '2026-12-22', '2026-12-29']);
    expect(matching('2026-12-15', rule('weekly', { byDay: [] }), '2026-12-15', '2026-12-23')).toEqual(['2026-12-15', '2026-12-22']);
  });
  it('monthly on the 31st clamps to the last day of shorter months', () => {
    const r = rule('monthly');
    expect(matching('2026-01-31', r, '2026-02-01', '2026-04-30')).toEqual(['2026-02-28', '2026-03-31', '2026-04-30']);
    expect(ruleMatches('2026-01-31', r, '2028-02-29')).toBe(true);
    expect(ruleMatches('2026-01-31', r, '2028-02-28')).toBe(false);
  });
  it('monthly every 2 months', () => {
    const r = rule('monthly', { interval: 2 });
    expect(ruleMatches('2026-11-15', r, '2026-12-15')).toBe(false);
    expect(ruleMatches('2026-11-15', r, '2027-01-15')).toBe(true);
    expect(ruleMatches('2026-11-15', r, '2027-01-16')).toBe(false);
  });
  it('yearly on Feb 29 falls on Feb 28 in common years', () => {
    const r = rule('yearly');
    expect(ruleMatches('2028-02-29', r, '2028-02-29')).toBe(true);
    expect(ruleMatches('2028-02-29', r, '2029-02-28')).toBe(true);
    expect(ruleMatches('2028-02-29', r, '2029-03-01')).toBe(false);
    expect(ruleMatches('2028-02-29', r, '2032-02-29')).toBe(true);
    expect(ruleMatches('2028-02-29', r, '2032-02-28')).toBe(false);
    expect(matching('2028-02-29', r, '2028-03-01', '2031-12-31')).toEqual(['2029-02-28', '2030-02-28', '2031-02-28']);
  });
  it('yearly on an ordinary date', () => {
    expect(ruleMatches('2027-01-20', rule('yearly'), '2028-01-20')).toBe(true);
    expect(ruleMatches('2027-01-20', rule('yearly'), '2028-01-21')).toBe(false);
    expect(ruleMatches('2027-01-20', rule('yearly', { interval: 2 }), '2028-01-20')).toBe(false);
    expect(ruleMatches('2027-01-20', rule('yearly', { interval: 2 }), '2029-01-20')).toBe(true);
  });
  it('`until` is inclusive', () => {
    const r = rule('daily', { until: '2026-12-15' });
    expect(ruleMatches('2026-12-10', r, '2026-12-15')).toBe(true);
    expect(ruleMatches('2026-12-10', r, '2026-12-16')).toBe(false);
  });
  it('never matches before the start date', () => {
    expect(ruleMatches('2026-12-15', rule('daily'), '2026-12-14')).toBe(false);
    expect(ruleMatches('2026-12-16', rule('weekly', { byDay: [1, 3, 5] }), '2026-12-14')).toBe(false);
    expect(ruleMatches('2026-12-15', rule('monthly'), '2026-11-15')).toBe(false);
    expect(ruleMatches('2028-02-29', rule('yearly'), '2027-02-28')).toBe(false);
  });
  it('nextRuleDate finds the first date on or after `from`', () => {
    expect(nextRuleDate('2026-12-16', rule('weekly', { byDay: [1, 3, 5] }), '2026-12-19')).toBe('2026-12-21');
    expect(nextRuleDate('2026-12-16', rule('weekly', { byDay: [1, 3, 5] }), '2026-12-01')).toBe('2026-12-16');
    expect(nextRuleDate('2026-12-10', rule('daily', { until: '2026-12-15' }), '2026-12-16')).toBeNull();
  });
});

describe('occurrencesInRange', () => {
  it('generates only the requested range', () => {
    const db = emptyDb();
    putTask(db, 'walk', { date: '2026-01-01', time: '18:00', rrule: rule('daily') });
    const occs = occurrencesInRange(db, '2026-12-14', '2026-12-20');
    expect(occs.map((o) => o.date)).toEqual(dateRange('2026-12-14', '2026-12-20'));
    expect(occs.every((o) => o.recurring && o.occ === o.date && o.key === `walk@${o.date}`)).toBe(true);
    expect(occurrencesInRange(db, '2025-12-01', '2025-12-31')).toEqual([]);
  });
  it('does not list unscheduled list items or single tasks outside the range', () => {
    const db = emptyDb();
    putTask(db, 'list-item');
    putTask(db, 'in', { date: '2026-12-15' });
    putTask(db, 'before', { date: '2026-12-13' });
    putTask(db, 'after', { date: '2026-12-21' });
    expect(occurrencesInRange(db, '2026-12-14', '2026-12-20').map((o) => o.taskId)).toEqual(['in']);
  });
  it('sorts by date, then time with untimed items first', () => {
    const db = emptyDb();
    putTask(db, 'late', { date: '2026-12-15', time: '18:00' });
    putTask(db, 'allday', { date: '2026-12-15' });
    putTask(db, 'early', { date: '2026-12-15', time: '07:30' });
    putTask(db, 'tomorrow-allday', { date: '2026-12-16' });
    putTask(db, 'yesterday', { date: '2026-12-14', time: '23:00' });
    expect(occurrencesInRange(db, '2026-12-14', '2026-12-16').map((o) => o.taskId)).toEqual(['yesterday', 'allday', 'early', 'late', 'tomorrow-allday']);
  });
  it('single tasks use the "once" key and completion', () => {
    const db = emptyDb();
    putTask(db, 'dentist', { date: '2026-12-15', time: '16:00' });
    let [o] = occurrencesOn(db, '2026-12-15');
    expect(o).toMatchObject({ key: 'dentist@once', occ: 'once', recurring: false, moved: false, done: false, doneAt: null });
    putCompletion(db, 'dentist', 'once', '2026-12-15');
    [o] = occurrencesOn(db, '2026-12-15');
    expect(o.done).toBe(true);
    expect(o.doneAt).not.toBeNull();
  });
  it('a cancelled exception removes exactly one occurrence', () => {
    const db = emptyDb();
    putTask(db, 'gym', { date: '2026-12-16', time: '07:00', rrule: rule('weekly', { byDay: [1, 3, 5] }) });
    putException(db, 'gym', '2026-12-18', { cancelled: true });
    expect(occurrencesInRange(db, '2026-12-14', '2026-12-27').map((o) => o.date)).toEqual(['2026-12-16', '2026-12-21', '2026-12-23', '2026-12-25']);
  });
  it('a moved exception appears on its new date and disappears from the original date', () => {
    const db = emptyDb();
    putTask(db, 'walk', { date: '2026-12-01', time: '18:00', durationMin: 30, rrule: rule('daily') });
    putException(db, 'walk', '2026-12-10', { date: '2026-12-20', time: '09:00' });
    // original date is empty
    expect(occurrencesOn(db, '2026-12-10')).toEqual([]);
    // the new date has the moved occurrence AND that day's own occurrence, although Dec 10 is outside the range
    const on20 = occurrencesOn(db, '2026-12-20');
    expect(on20.map((o) => [o.occ, o.time, o.moved])).toEqual([['2026-12-10', '09:00', true], ['2026-12-20', '18:00', false]]);
    expect(on20[0]).toMatchObject({ key: 'walk@2026-12-10', date: '2026-12-20', durationMin: 30, recurring: true });
    // total number of occurrences is unchanged
    expect(occurrencesInRange(db, '2026-12-01', '2026-12-31')).toHaveLength(31);
  });
  it('a time-only exception keeps the date and overrides the time, duration and title', () => {
    const db = emptyDb();
    putTask(db, 'walk', { title: 'Walk', date: '2026-12-01', time: '18:00', durationMin: 30, rrule: rule('daily') });
    putException(db, 'walk', '2026-12-15', { time: '19:15', durationMin: 45, title: 'Long walk' });
    expect(occurrencesOn(db, '2026-12-15')[0]).toMatchObject({ occ: '2026-12-15', date: '2026-12-15', time: '19:15', durationMin: 45, title: 'Long walk', moved: true });
    expect(occurrencesOn(db, '2026-12-16')[0]).toMatchObject({ time: '18:00', durationMin: 30, title: 'Walk', moved: false });
  });
  it('an exception can make one occurrence untimed (time: null)', () => {
    const db = emptyDb();
    putTask(db, 'walk', { date: '2026-12-01', time: '18:00', rrule: rule('daily') });
    putException(db, 'walk', '2026-12-15', { time: null });
    expect(occurrencesOn(db, '2026-12-15')[0].time).toBeNull();
  });
  it('an exception moved to a date after `until` still shows; one whose original date is past `until` does not', () => {
    const db = emptyDb();
    putTask(db, 'walk', { date: '2026-12-01', time: '18:00', rrule: rule('daily', { until: '2026-12-10' }) });
    putException(db, 'walk', '2026-12-10', { date: '2026-12-12' });
    putException(db, 'walk', '2026-12-11', { date: '2026-12-13' });
    expect(occurrencesInRange(db, '2026-12-09', '2026-12-20').map((o) => [o.occ, o.date])).toEqual([['2026-12-09', '2026-12-09'], ['2026-12-10', '2026-12-12']]);
  });
  it('completions are per occurrence', () => {
    const db = emptyDb();
    putTask(db, 'walk', { date: '2026-12-01', time: '18:00', rrule: rule('daily') });
    putCompletion(db, 'walk', '2026-12-14', '2026-12-14');
    expect(occurrencesInRange(db, '2026-12-13', '2026-12-15').map((o) => o.done)).toEqual([false, true, false]);
  });
  it('a moved occurrence keeps its completion under the ORIGINAL date key', () => {
    const db = emptyDb();
    putTask(db, 'walk', { date: '2026-12-01', time: '18:00', rrule: rule('daily') });
    putException(db, 'walk', '2026-12-10', { date: '2026-12-20', time: '09:00' });
    putCompletion(db, 'walk', '2026-12-10', '2026-12-20');
    const on20 = occurrencesOn(db, '2026-12-20');
    expect(on20.map((o) => [o.key, o.done])).toEqual([['walk@2026-12-10', true], ['walk@2026-12-20', false]]);
  });
  it('cross-year range Dec 28 – Jan 3', () => {
    const db = emptyDb();
    putTask(db, 'walk', { date: '2026-12-15', time: '18:00', rrule: rule('daily') });
    putTask(db, 'gym', { date: '2026-12-16', time: '07:00', rrule: rule('weekly', { byDay: [1, 3, 5] }) });
    putTask(db, 'nye', { date: '2026-12-31', time: '22:00' });
    const occs = occurrencesInRange(db, '2026-12-28', '2027-01-03');
    expect(occs.filter((o) => o.taskId === 'walk').map((o) => o.date)).toEqual(dateRange('2026-12-28', '2027-01-03'));
    expect(occs.filter((o) => o.taskId === 'gym').map((o) => o.date)).toEqual(['2026-12-28', '2026-12-30', '2027-01-01']);
    expect(occs.filter((o) => o.taskId === 'nye').map((o) => o.date)).toEqual(['2026-12-31']);
    expect(occs.map((o) => o.date)).toEqual([...occs.map((o) => o.date)].sort());
  });
  it('a series that has not started or has ended yields nothing', () => {
    const db = emptyDb();
    putTask(db, 'future', { date: '2027-02-01', rrule: rule('daily') });
    putTask(db, 'ended', { date: '2026-11-01', rrule: rule('daily', { until: '2026-11-30' }) });
    expect(occurrencesInRange(db, '2026-12-14', '2026-12-20')).toEqual([]);
    expect(occurrencesOn(db, '2026-11-30').map((o) => o.taskId)).toEqual(['ended']);
  });
  it('overlapping events on the same day are all listed', () => {
    const db = emptyDb();
    putTask(db, 'a', { date: '2026-12-15', time: '09:00', durationMin: 120 });
    putTask(db, 'b', { date: '2026-12-15', time: '09:30', durationMin: 30 });
    putTask(db, 'c', { date: '2026-12-15', time: '09:00', durationMin: 15, createdAt: '2026-12-02T00:00:00.000Z' });
    expect(occurrencesOn(db, '2026-12-15').map((o) => o.taskId)).toEqual(['a', 'c', 'b']);
  });
  it('an event crossing midnight belongs to its start date only', () => {
    const db = emptyDb();
    putTask(db, 'party', { date: '2026-12-31', time: '23:00', durationMin: 180 });
    expect(occurrencesOn(db, '2026-12-31').map((o) => o.taskId)).toEqual(['party']);
    expect(occurrencesOn(db, '2027-01-01')).toEqual([]);
  });
});

describe('recurrence across DST changes (wall times never move)', () => {
  it('a daily 02:30 series still lists 02:30 on the spring-forward day and afterwards', () => {
    const db = emptyDb();
    putTask(db, 'meds', { date: '2026-03-06', time: '02:30', rrule: rule('daily') });
    const occs = occurrencesInRange(db, '2026-03-06', '2026-03-10');
    expect(occs.map((o) => o.date)).toEqual(dateRange('2026-03-06', '2026-03-10'));
    expect(occs.map((o) => o.time)).toEqual(['02:30', '02:30', '02:30', '02:30', '02:30']);
  });
  it('a 01:30 item exists exactly once on the fall-back day', () => {
    const db = emptyDb();
    putTask(db, 'night', { date: '2026-10-30', time: '01:30', rrule: rule('daily') });
    const on = occurrencesOn(db, '2026-11-01');
    expect(on).toHaveLength(1);
    expect(on[0].time).toBe('01:30');
    expect(occurrencesInRange(db, '2026-10-31', '2026-11-02').map((o) => o.time)).toEqual(['01:30', '01:30', '01:30']);
  });
  it('a weekly series keeps its weekday through both DST changes', () => {
    const db = emptyDb();
    putTask(db, 'sun', { date: '2026-03-01', time: '02:15', rrule: rule('weekly') });
    expect(occurrencesInRange(db, '2026-03-01', '2026-03-22').map((o) => o.date)).toEqual(['2026-03-01', '2026-03-08', '2026-03-15', '2026-03-22']);
    expect(occurrencesInRange(db, '2026-10-25', '2026-11-08').map((o) => o.date)).toEqual(['2026-10-25', '2026-11-01', '2026-11-08']);
  });
});

describe('findOccurrence', () => {
  it('resolves a single task with its completion', () => {
    const db = emptyDb();
    putTask(db, 'dentist', { date: '2026-12-15', time: '16:00' });
    expect(findOccurrence(db, 'dentist', 'once')).toMatchObject({ key: 'dentist@once', date: '2026-12-15', time: '16:00', done: false });
    putCompletion(db, 'dentist', 'once', '2026-12-15');
    expect(findOccurrence(db, 'dentist', 'once')?.done).toBe(true);
  });
  it('resolves an unscheduled list item (empty date)', () => {
    const db = emptyDb();
    putTask(db, 'flowers');
    expect(findOccurrence(db, 'flowers', 'once')).toMatchObject({ occ: 'once', date: '', time: null });
  });
  it('resolves a series occurrence, following a moved exception', () => {
    const db = emptyDb();
    putTask(db, 'walk', { date: '2026-12-01', time: '18:00', rrule: rule('daily') });
    expect(findOccurrence(db, 'walk', '2026-12-15')).toMatchObject({ key: 'walk@2026-12-15', date: '2026-12-15', time: '18:00', moved: false });
    putException(db, 'walk', '2026-12-15', { date: '2026-12-17', time: '08:00' });
    expect(findOccurrence(db, 'walk', '2026-12-15')).toMatchObject({ occ: '2026-12-15', date: '2026-12-17', time: '08:00', moved: true });
  });
  it('returns null for a missing task or a cancelled occurrence', () => {
    const db = emptyDb();
    putTask(db, 'walk', { date: '2026-12-01', rrule: rule('daily') });
    putException(db, 'walk', '2026-12-15', { cancelled: true });
    expect(findOccurrence(db, 'nope', 'once')).toBeNull();
    expect(findOccurrence(db, 'walk', '2026-12-15')).toBeNull();
    expect(findOccurrence(db, 'walk', '2026-12-16')).not.toBeNull();
  });
});

describe('labels and durations', () => {
  it('occKey', () => {
    expect(occKey('t1', 'once')).toBe('t1@once');
    expect(occKey('t1', '2026-12-15')).toBe('t1@2026-12-15');
  });
  it('effectiveDuration defaults to a 60 minute block', () => {
    expect(DEFAULT_BLOCK_MIN).toBe(60);
    expect(effectiveDuration({ time: '16:30', durationMin: null })).toBe(60);
    expect(effectiveDuration({ time: '09:00', durationMin: 120 })).toBe(120);
    expect(effectiveDuration({ time: '11:00', durationMin: 45 })).toBe(45);
  });
  it('repeatLabel', () => {
    expect(repeatLabel(rule('daily'))).toBe('repeats daily');
    expect(repeatLabel(rule('daily', { interval: 3 }))).toBe('every 3 days');
    expect(repeatLabel(rule('weekly', { byDay: [1, 3, 5] }))).toBe('repeats Mon Wed Fri');
    expect(repeatLabel(rule('weekly', { byDay: [5, 1, 3] }))).toBe('repeats Mon Wed Fri');
    expect(repeatLabel(rule('weekly', { byDay: [1, 2, 3, 4, 5] }))).toBe('repeats weekdays');
    expect(repeatLabel(rule('weekly', { byDay: [0, 6] }))).toBe('repeats weekends');
    expect(repeatLabel(rule('weekly', { byDay: [0, 1, 2, 3, 4, 5, 6] }))).toBe('repeats every day');
    expect(repeatLabel(rule('weekly'), '2026-12-15')).toBe('repeats Tue');
    expect(repeatLabel(rule('weekly', { interval: 2, byDay: [1] }))).toBe('every 2 weeks · Mon');
    expect(repeatLabel(rule('monthly'))).toBe('repeats monthly');
    expect(repeatLabel(rule('yearly'))).toBe('repeats yearly');
  });
  it('shortRepeat', () => {
    expect(shortRepeat(rule('daily'))).toBe('repeats');
    expect(shortRepeat(rule('weekly', { byDay: [1, 3, 5] }))).toBe('Mon Wed Fri');
    expect(shortRepeat(rule('weekly', { byDay: [1, 2, 3, 4, 5] }))).toBe('weekdays');
    expect(shortRepeat(rule('weekly', { byDay: [6, 0] }))).toBe('weekends');
    expect(shortRepeat(rule('monthly'))).toBe('monthly');
    expect(shortRepeat(rule('yearly'))).toBe('yearly');
  });
});

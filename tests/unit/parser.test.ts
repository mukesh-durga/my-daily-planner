import { describe, expect, it } from 'vitest';
import { describeParsed, parseDraft, parseLine, type ParseContext } from '../../src/domain/parser';

// Fixture clock: Tue 2026-12-15 13:27 America/New_York
const ctx: ParseContext = { today: '2026-12-15', nowMinutes: 13 * 60 + 27, mode: 'capture', weekStart: 1 };
const p = (s: string, c: Partial<ParseContext> = {}) => parseLine(s, { ...ctx, ...c });

describe('parser — BUILD.md acceptance table', () => {
  it('dentist tue 4pm → Tue Dec 15 2026 16:00, Dentist', () => {
    const r = p('dentist tue 4pm');
    expect(r).toMatchObject({ title: 'Dentist', date: '2026-12-15', time: '16:00', rrule: null });
    expect(r.issues).toEqual([]);
  });
  it('gym every mon wed fri 7am → one weekly series starting Wed Dec 16 07:00', () => {
    const r = p('gym every mon wed fri 7am');
    expect(r).toMatchObject({ title: 'Gym', date: '2026-12-16', time: '07:00' });
    expect(r.rrule).toMatchObject({ freq: 'weekly', byDay: [1, 3, 5] });
    expect(r.issues).toEqual([]);
  });
  it('buy flowers → one undated list item', () => {
    expect(p('buy flowers')).toMatchObject({ title: 'Buy flowers', date: null, time: null, rrule: null, issues: [] });
  });
  it('call Mom sat 10am → Sat Dec 19 10:00, case preserved', () => {
    expect(p('call Mom sat 10am')).toMatchObject({ title: 'Call Mom', date: '2026-12-19', time: '10:00' });
  });
  it('walk every day 6pm → daily 18:00 starting Dec 15', () => {
    const r = p('walk every day 6pm');
    expect(r).toMatchObject({ title: 'Walk', date: '2026-12-15', time: '18:00' });
    expect(r.rrule).toMatchObject({ freq: 'daily', interval: 1 });
  });
  it('team call thu 11am for 45 min → Thu Dec 17 11:00–11:45', () => {
    expect(p('team call thu 11am for 45 min')).toMatchObject({ title: 'Team call', date: '2026-12-17', time: '11:00', durationMin: 45 });
  });
  it('date night sat 7:30pm → Sat Dec 19 19:30', () => {
    expect(p('date night sat 7:30pm')).toMatchObject({ title: 'Date night', date: '2026-12-19', time: '19:30' });
  });
  it("mom's birthday jan 20 → all day Jan 20 2027", () => {
    expect(p("mom's birthday jan 20")).toMatchObject({ title: "Mom's birthday", date: '2027-01-20', time: null, rrule: null });
  });
  it('tomorrow 25:75 → keeps the original line and raises a correction issue', () => {
    const r = p('tomorrow 25:75');
    expect(r.raw).toBe('tomorrow 25:75');
    expect(r.title).toBe('Tomorrow 25:75');
    expect(r.date).toBeNull();
    expect(r.issues.map((i) => i.code)).toContain('invalid-time');
  });
});

describe('parser — more inputs', () => {
  it('submit assignment tomorrow 11:59pm', () => {
    expect(p('submit assignment tomorrow 11:59pm')).toMatchObject({ title: 'Submit assignment', date: '2026-12-16', time: '23:59' });
  });
  it('study distributed systems for 2 hours tomorrow at 5pm', () => {
    expect(p('study distributed systems for 2 hours tomorrow at 5pm')).toMatchObject({
      title: 'Study distributed systems', date: '2026-12-16', time: '17:00', durationMin: 120,
    });
  });
  it('gym every weekday at 7am', () => {
    const r = p('gym every weekday at 7am');
    expect(r).toMatchObject({ title: 'Gym', date: '2026-12-16', time: '07:00' });
    expect(r.rrule?.byDay).toEqual([1, 2, 3, 4, 5]);
  });
  it('read 20 pages every night at 10pm — 20 is not a time', () => {
    const r = p('read 20 pages every night at 10pm');
    expect(r).toMatchObject({ title: 'Read 20 pages', date: '2026-12-15', time: '22:00' });
    expect(r.rrule?.freq).toBe('daily');
  });
  it('meeting next Monday at noon', () => {
    expect(p('meeting next Monday at noon')).toMatchObject({ title: 'Meeting', date: '2026-12-21', time: '12:00' });
  });
  it('buy groceries this Saturday → all day', () => {
    expect(p('buy groceries this Saturday')).toMatchObject({ title: 'Buy groceries', date: '2026-12-19', time: null });
  });
  it('“Call May” is a name, not a month', () => {
    expect(p('Call May')).toMatchObject({ title: 'Call May', date: null, time: null });
  });
  it('“Read 20 pages” stays a list item', () => {
    expect(p('Read 20 pages')).toMatchObject({ title: 'Read 20 pages', date: null, time: null, durationMin: null });
  });
  it('“Move for 30 minutes” without a date keeps its whole title', () => {
    expect(p('Move for 30 minutes')).toMatchObject({ title: 'Move for 30 minutes', date: null, durationMin: null });
  });
  it('“buy sun cream” does not become Sunday', () => {
    expect(p('buy sun cream')).toMatchObject({ title: 'Buy sun cream', date: null });
  });
  it('weekends and weekly and monthly and yearly', () => {
    expect(p('long run weekends 8am').rrule).toMatchObject({ freq: 'weekly', byDay: [6, 0] });
    expect(p('review every week fri 4pm').rrule).toMatchObject({ freq: 'weekly', byDay: [5] });
    expect(p('pay rent every month').rrule).toMatchObject({ freq: 'monthly' });
    const y = p('anniversary every year jun 3');
    expect(y.rrule).toMatchObject({ freq: 'yearly' });
    expect(y.date).toBe('2027-06-03');
  });
  it('every monday and thursday', () => {
    const r = p('standup every monday and thursday 9:15am');
    expect(r.rrule?.byDay).toEqual([1, 4]);
    expect(r).toMatchObject({ title: 'Standup', date: '2026-12-17', time: '09:15' });
  });
  it('absolute dates with year, ISO and numeric', () => {
    expect(p('conference march 3 2027').date).toBe('2027-03-03');
    expect(p('launch 2027-02-28 9am')).toMatchObject({ date: '2027-02-28', time: '09:00', title: 'Launch' });
    expect(p('party 12/31 9pm')).toMatchObject({ date: '2026-12-31', time: '21:00', title: 'Party' });
    expect(p('taxes 15 apr').date).toBe('2027-04-15');
  });
  it('Feb 29 resolves to the next leap year; Feb 30 is rejected', () => {
    expect(p('leap party feb 29').date).toBe('2028-02-29');
    const bad = p('thing feb 30');
    expect(bad.issues.map((i) => i.code)).toContain('invalid-date');
    expect(bad.raw).toBe('thing feb 30');
  });
  it('24-hour and spaced am/pm times', () => {
    expect(p('standup tomorrow 14:30')).toMatchObject({ time: '14:30', date: '2026-12-16' });
    expect(p('coffee tomorrow 10 am')).toMatchObject({ time: '10:00', title: 'Coffee' });
    expect(p('sleep tomorrow at midnight')).toMatchObject({ time: '00:00' });
  });
  it('time ranges set a duration', () => {
    expect(p('workshop fri 3-4:30pm')).toMatchObject({ title: 'Workshop', date: '2026-12-18', time: '15:00', durationMin: 90 });
    expect(p('review tomorrow from 2pm to 3pm')).toMatchObject({ title: 'Review', time: '14:00', durationMin: 60 });
  });
  it('durations: 1.5h, 1h30m, 90 min', () => {
    expect(p('deep work tomorrow 9am for 1.5h').durationMin).toBe(90);
    expect(p('deep work tomorrow 9am for 1h30m').durationMin).toBe(90);
    expect(p('deep work tomorrow 9am 90 min')).toMatchObject({ durationMin: 90, title: 'Deep work' });
  });
  it('a bare weekday today rolls a week forward once the time has passed', () => {
    expect(p('standup tue 9am').date).toBe('2026-12-22');
    expect(p('standup tue 4pm').date).toBe('2026-12-15');
    expect(p('errands tue').date).toBe('2026-12-15');
  });
  it('a time alone: future → today, past → asks', () => {
    expect(p('call bank 4pm')).toMatchObject({ date: '2026-12-15', time: '16:00', issues: [] });
    const past = p('call bank 9am');
    expect(past.issues[0].code).toBe('past-time');
    expect(past.issues[0].choices?.map((c) => c.patch.date)).toEqual(['2026-12-15', '2026-12-16']);
  });
  it('“at 5” asks morning or evening', () => {
    const r = p('dinner tomorrow at 5');
    expect(r.issues[0].code).toBe('ambiguous-time');
    expect(r.issues[0].choices?.map((c) => c.patch.time)).toEqual(['05:00', '17:00']);
    expect(r.title).toBe('Dinner');
  });
  it('conflicting dates ask inline', () => {
    const r = p('trip tomorrow jan 5');
    expect(r.issues[0].code).toBe('conflict');
  });
  it('daily series whose time already passed starts tomorrow', () => {
    expect(p('stretch every day 7am').date).toBe('2026-12-16');
  });
  it('Today field: defaults to the displayed date, never asks about past times', () => {
    const c = { mode: 'today' as const, baseDate: '2026-12-15' };
    expect(p('lunch with Sam 1pm', c)).toMatchObject({ title: 'Lunch with Sam', date: '2026-12-15', time: '13:00', issues: [] });
    expect(p('water the plants', c)).toMatchObject({ date: '2026-12-15', time: null });
    expect(p('review notes 8am', { mode: 'today', baseDate: '2026-12-18' })).toMatchObject({ date: '2026-12-18' });
    expect(p('dentist jan 4 3pm', c).date).toBe('2027-01-04');
  });
  it('Week field: bare weekdays use the visible week; explicit dates win', () => {
    const c = { mode: 'week' as const, weekStartDate: '2026-12-28' };
    expect(p('dentist tue 4pm', c).date).toBe('2026-12-29');
    expect(p('dentist sun 4pm', c).date).toBe('2027-01-03');
    expect(p('dentist jan 20 4pm', c).date).toBe('2027-01-20');
    expect(p('pilates every mon wed 8am', { mode: 'week', weekStartDate: '2026-12-14' })).toMatchObject({ date: '2026-12-16', time: '08:00' });
  });
  it('parseDraft handles several lines and skips blanks', () => {
    const r = parseDraft('dentist tue 4pm\n\ngym every mon wed fri 7am\nbuy flowers\n', ctx);
    expect(r.map((x) => x.title)).toEqual(['Dentist', 'Gym', 'Buy flowers']);
  });
  it('describes destinations', () => {
    expect(describeParsed(p('buy flowers'), ctx.today)).toBe('The List');
    expect(describeParsed(p('dentist tue 4pm'), ctx.today)).toBe('Today · 4pm');
    expect(describeParsed(p("mom's birthday jan 20"), ctx.today)).toBe('Wed Jan 20, 2027 · all day');
    expect(describeParsed(p('team call thu 11am for 45 min'), ctx.today)).toBe('Thu Dec 17 · 11am–11:45am');
  });
});

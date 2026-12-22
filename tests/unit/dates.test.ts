import { describe, expect, it } from 'vitest';
import {
  addDays, addMonths, daysInMonth, daysInYear, daysToNewYear, diffDays, fmtClock, fmtDateLong, fmtDayShort, fmtDuration,
  fmtHourLabel, fmtMonthDay, fmtTime, fmtWeekRange, fromDayNum, greetingFor, isLeap, isValidDate, isValidTime,
  isValidTimeZone, minToTime, monthElapsed, parts, startOfWeek, timeToMin, toDayNum, weekDates, weekday, ymd, zoned,
} from '../../src/domain/dates';

const NY = 'America/New_York';
const at = (iso: string, tz = NY) => zoned(new Date(iso), tz);

describe('dates — civil day arithmetic', () => {
  it('ymd pads and parts splits', () => {
    expect(ymd(2026, 3, 8)).toBe('2026-03-08');
    expect(parts('2026-12-15')).toEqual({ y: 2026, m: 12, d: 15 });
  });
  it('addDays crosses month and year ends in both directions', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-15', 17)).toBe('2027-01-01');
    expect(addDays('2026-12-15', 0)).toBe('2026-12-15');
  });
  it('addDays handles Feb 29 only in leap years', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2100-02-28', 1)).toBe('2100-03-01');
    expect(addDays('2000-02-28', 1)).toBe('2000-02-29');
  });
  it('diffDays is signed and consistent with addDays across years', () => {
    expect(diffDays('2027-01-01', '2026-12-31')).toBe(1);
    expect(diffDays('2026-12-31', '2027-01-01')).toBe(-1);
    expect(diffDays('2027-01-01', '2026-01-01')).toBe(365);
    expect(diffDays('2029-01-01', '2028-01-01')).toBe(366);
    expect(diffDays('2026-12-15', '2026-12-15')).toBe(0);
  });
  it('day numbers round trip and are not shifted by DST days', () => {
    for (const d of ['1970-01-01', '2026-03-08', '2026-03-09', '2026-11-01', '2026-11-02', '2028-02-29']) {
      expect(fromDayNum(toDayNum(d))).toBe(d);
    }
    expect(toDayNum('1970-01-01')).toBe(0);
    expect(diffDays('2026-03-09', '2026-03-08')).toBe(1);
    expect(diffDays('2026-11-02', '2026-11-01')).toBe(1);
  });
  it('leap years: 2024, 2028 and 2000 are leap; 2026 and 2100 are not', () => {
    expect([2024, 2028, 2000].map(isLeap)).toEqual([true, true, true]);
    expect([2026, 2100, 2027].map(isLeap)).toEqual([false, false, false]);
    expect(daysInYear(2026)).toBe(365);
    expect(daysInYear(2028)).toBe(366);
  });
  it('daysInMonth', () => {
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2100, 2)).toBe(28);
    expect(daysInMonth(2026, 12)).toBe(31);
    expect(daysInMonth(2026, 4)).toBe(30);
  });
  it('weekday: 2026-12-15 is a Tuesday', () => {
    expect(weekday('2026-12-15')).toBe(2);
    expect(weekday('2026-01-01')).toBe(4); // Thursday
    expect(weekday('2027-01-01')).toBe(5); // Friday
    expect(weekday('2028-02-29')).toBe(2); // Tuesday
    expect(weekday('1970-01-01')).toBe(4);
    expect(weekday('1969-12-31')).toBe(3); // before the epoch stays in 0..6
  });
});

describe('dates — weeks and months', () => {
  it('startOfWeek for Monday and Sunday starts', () => {
    expect(startOfWeek('2026-12-15', 1)).toBe('2026-12-14');
    expect(startOfWeek('2026-12-15', 0)).toBe('2026-12-13');
    expect(startOfWeek('2026-12-14', 1)).toBe('2026-12-14');
    expect(startOfWeek('2026-12-13', 1)).toBe('2026-12-07'); // a Sunday belongs to the week that began on Monday
    expect(startOfWeek('2026-12-13', 0)).toBe('2026-12-13');
  });
  it('weekDates returns seven consecutive dates', () => {
    expect(weekDates('2026-12-15', 1)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
  });
  it('a week spanning Dec 28 2026 – Jan 3 2027', () => {
    const expected = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'];
    expect(weekDates('2026-12-31', 1)).toEqual(expected);
    expect(weekDates('2027-01-01', 1)).toEqual(expected);
    expect(weekDates('2027-01-03', 1)).toEqual(expected);
    // Sunday start puts Jan 3 in the next week
    expect(weekDates('2026-12-31', 0)[0]).toBe('2026-12-27');
    expect(weekDates('2026-12-31', 0)[6]).toBe('2027-01-02');
    expect(weekDates('2027-01-03', 0)[0]).toBe('2027-01-03');
  });
  it('addMonths clamps to the last day of shorter months', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-03-31', 1)).toBe('2026-04-30');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
    expect(addMonths('2026-12-15', 12)).toBe('2027-12-15');
    expect(addMonths('2028-02-29', 12)).toBe('2029-02-28');
  });
});

describe('dates — wall times', () => {
  it('timeToMin / minToTime', () => {
    expect(timeToMin('00:00')).toBe(0);
    expect(timeToMin('13:27')).toBe(807);
    expect(timeToMin('23:59')).toBe(1439);
    expect(minToTime(807)).toBe('13:27');
    expect(minToTime(0)).toBe('00:00');
  });
  it('minToTime wraps past midnight in both directions', () => {
    expect(minToTime(1440 + 30)).toBe('00:30');
    expect(minToTime(-30)).toBe('23:30');
    expect(minToTime(1440)).toBe('00:00');
  });
});

describe('dates — validation', () => {
  it('isValidDate accepts real civil dates', () => {
    expect(isValidDate('2026-12-15')).toBe(true);
    expect(isValidDate('2028-02-29')).toBe(true);
    expect(isValidDate('2000-02-29')).toBe(true);
    expect(isValidDate('1970-01-01')).toBe(true);
  });
  it('isValidDate rejects impossible or malformed values', () => {
    for (const bad of ['2026-02-29', '2100-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '2026-12-00', '2026-1-5', '26-12-15',
      '2026/12/15', '2026-12-15T00:00', '', ' 2026-12-15', '1899-12-31', '2201-01-01', null, undefined, 20261215, {}]) {
      expect(isValidDate(bad), String(bad)).toBe(false);
    }
  });
  it('isValidTime accepts HH:MM and rejects the rest', () => {
    for (const ok of ['00:00', '07:30', '13:27', '23:59']) expect(isValidTime(ok), ok).toBe(true);
    for (const bad of ['24:00', '25:75', '7:30', '07:60', '0730', '07:30:00', '', '12pm', null, 730]) {
      expect(isValidTime(bad), String(bad)).toBe(false);
    }
  });
  it('isValidTimeZone', () => {
    expect(isValidTimeZone('America/New_York')).toBe(true);
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(isValidTimeZone('not a zone')).toBe(false);
  });
});

describe('dates — formatting', () => {
  it('fmtTime drops :00 and uses am/pm', () => {
    expect(fmtTime('07:30')).toBe('7:30am');
    expect(fmtTime('09:00')).toBe('9am');
    expect(fmtTime('16:30')).toBe('4:30pm');
    expect(fmtTime('00:00')).toBe('12am');
    expect(fmtTime('12:00')).toBe('12pm');
    expect(fmtTime('12:05')).toBe('12:05pm');
    expect(fmtTime('23:59')).toBe('11:59pm');
  });
  it('fmtTime in 24h mode returns the wall time unchanged', () => {
    expect(fmtTime('07:30', false)).toBe('07:30');
    expect(fmtTime('16:30', false)).toBe('16:30');
  });
  it('fmtClock always shows minutes', () => {
    expect(fmtClock('13:27')).toBe('1:27pm');
    expect(fmtClock('09:00')).toBe('9:00am');
    expect(fmtClock('00:05')).toBe('12:05am');
    expect(fmtClock('13:27', false)).toBe('13:27');
  });
  it('fmtHourLabel', () => {
    expect(fmtHourLabel(0)).toBe('12am');
    expect(fmtHourLabel(7)).toBe('7am');
    expect(fmtHourLabel(12)).toBe('12pm');
    expect(fmtHourLabel(19)).toBe('7pm');
    expect(fmtHourLabel(7, false)).toBe('07:00');
  });
  it('fmtDuration', () => {
    expect(fmtDuration(30)).toBe('30 min');
    expect(fmtDuration(45)).toBe('45 min');
    expect(fmtDuration(60)).toBe('1h');
    expect(fmtDuration(90)).toBe('1h 30m');
    expect(fmtDuration(120)).toBe('2h');
  });
  it('fmtWeekRange within a month and across months / years', () => {
    expect(fmtWeekRange(weekDates('2026-12-15', 1))).toBe('DEC 14 – 20');
    expect(fmtWeekRange(weekDates('2026-12-31', 1))).toBe('DEC 28 – JAN 3');
    expect(fmtWeekRange(weekDates('2026-03-01', 1))).toBe('FEB 23 – MAR 1');
  });
  it('fmtDateLong in all three formats', () => {
    expect(fmtDateLong('2026-12-15')).toBe('Tue, Dec 15, 2026');
    expect(fmtDateLong('2026-12-15', 'mdy')).toBe('Tue, Dec 15, 2026');
    expect(fmtDateLong('2026-12-15', 'dmy')).toBe('Tue, 15 Dec 2026');
    expect(fmtDateLong('2026-12-15', 'ymd')).toBe('Tue 2026-12-15');
    expect(fmtDateLong('2027-01-01', 'mdy')).toBe('Fri, Jan 1, 2027');
  });
  it('short day labels', () => {
    expect(fmtDayShort('2026-12-15')).toBe('Tue Dec 15');
    expect(fmtMonthDay('2027-01-03')).toBe('Jan 3');
  });
});

describe('dates — dashboard helpers', () => {
  it('greetingFor boundaries', () => {
    expect(greetingFor(0)).toBe('Good night');
    expect(greetingFor(4 * 60 + 59)).toBe('Good night');
    expect(greetingFor(5 * 60)).toBe('Good morning');
    expect(greetingFor(11 * 60 + 59)).toBe('Good morning');
    expect(greetingFor(12 * 60)).toBe('Good afternoon');
    expect(greetingFor(13 * 60 + 27)).toBe('Good afternoon');
    expect(greetingFor(16 * 60 + 59)).toBe('Good afternoon');
    expect(greetingFor(17 * 60)).toBe('Good evening');
    expect(greetingFor(23 * 60 + 59)).toBe('Good evening');
  });
  it('monthElapsed is a 0..1 fraction of the month', () => {
    expect(monthElapsed('2026-12-01', 0)).toBe(0);
    expect(monthElapsed('2026-12-15', 807)).toBeCloseTo((14 + 807 / 1440) / 31, 10);
    expect(monthElapsed('2026-02-15', 0)).toBeCloseTo(0.5, 10);
    expect(monthElapsed('2026-12-31', 1439)).toBeGreaterThan(0.999);
    expect(monthElapsed('2026-12-31', 1439)).toBeLessThanOrEqual(1);
    expect(monthElapsed('2026-12-31', 5000)).toBe(1);
  });
  it('daysToNewYear', () => {
    expect(daysToNewYear('2026-12-15')).toBe(17);
    expect(daysToNewYear('2026-12-31')).toBe(1);
    expect(daysToNewYear('2027-01-01')).toBe(365);
    expect(daysToNewYear('2028-01-01')).toBe(366);
    expect(daysToNewYear('2028-12-31')).toBe(1);
  });
});

describe('dates — zoned() projects an instant into an IANA zone', () => {
  it('fixture clock: 18:27Z is 13:27 on Tue Dec 15 in New York', () => {
    expect(at('2026-12-15T18:27:00Z')).toEqual({ date: '2026-12-15', time: '13:27', minutes: 807, seconds: 0 });
  });
  it('local midnight rollover (05:00Z in winter)', () => {
    expect(at('2026-12-16T04:59:59Z')).toEqual({ date: '2026-12-15', time: '23:59', minutes: 1439, seconds: 59 });
    expect(at('2026-12-16T05:00:00Z')).toEqual({ date: '2026-12-16', time: '00:00', minutes: 0, seconds: 0 });
  });
  it('spring forward on 2026-03-08: 01:59 is followed by 03:00', () => {
    expect(at('2026-03-08T06:59:00Z')).toMatchObject({ date: '2026-03-08', time: '01:59', minutes: 119 });
    expect(at('2026-03-08T07:00:00Z')).toMatchObject({ date: '2026-03-08', time: '03:00', minutes: 180 });
    // the day after is back to a normal 24h day at the new offset
    expect(at('2026-03-09T04:00:00Z')).toMatchObject({ date: '2026-03-09', time: '00:00' });
  });
  it('fall back on 2026-11-01: 01:30 happens twice', () => {
    expect(at('2026-11-01T05:30:00Z')).toMatchObject({ date: '2026-11-01', time: '01:30', minutes: 90 });
    expect(at('2026-11-01T06:30:00Z')).toMatchObject({ date: '2026-11-01', time: '01:30', minutes: 90 });
    expect(at('2026-11-01T07:30:00Z')).toMatchObject({ date: '2026-11-01', time: '02:30' });
  });
  it('a zone ahead of UTC (Asia/Kolkata, +05:30)', () => {
    expect(at('2026-12-15T18:27:00Z', 'Asia/Kolkata')).toMatchObject({ date: '2026-12-15', time: '23:57', minutes: 1437 });
    expect(at('2026-12-15T18:30:00Z', 'Asia/Kolkata')).toMatchObject({ date: '2026-12-16', time: '00:00', minutes: 0 });
  });
  it('year rollover happens at local midnight, not UTC midnight', () => {
    expect(at('2026-12-31T18:00:00Z', 'Asia/Kolkata')).toMatchObject({ date: '2026-12-31', time: '23:30' });
    expect(at('2026-12-31T18:30:00Z', 'Asia/Kolkata')).toMatchObject({ date: '2027-01-01', time: '00:00' });
    expect(at('2027-01-01T04:59:00Z')).toMatchObject({ date: '2026-12-31', time: '23:59' });
    expect(at('2027-01-01T05:00:00Z')).toMatchObject({ date: '2027-01-01', time: '00:00' });
  });
  it('the same instant is two different civil dates in two zones', () => {
    const instant = '2026-12-16T02:00:00Z';
    expect(at(instant).date).toBe('2026-12-15');
    expect(at(instant, 'Asia/Kolkata').date).toBe('2026-12-16');
    expect(at(instant, 'UTC')).toMatchObject({ date: '2026-12-16', time: '02:00' });
  });
});

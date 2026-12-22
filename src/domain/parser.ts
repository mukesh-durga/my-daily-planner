// Deterministic English capture parser. No network, no AI.
// One line in → one ParsedItem out. Nothing is ever discarded: a line that can't
// be read cleanly keeps its raw text and carries `issues` for the review UI.
import { addDays, daysInMonth, minToTime, parts, startOfWeek, timeToMin, weekday, ymd, MONTHS_SHORT, DAYS_SHORT, fmtTime } from './dates';
import { nextRuleDate, repeatLabel } from './recurrence';
import type { CivilDate, Recurrence, WallTime } from './types';

export type ParseContext = {
  today: CivilDate;
  nowMinutes: number;
  /** capture = Clear your head, today = Today's plan field, week = Week field */
  mode: 'capture' | 'today' | 'week';
  /** date shown on the Today dashboard (mode 'today') */
  baseDate?: CivilDate;
  /** first day of the visible week (mode 'week') */
  weekStartDate?: CivilDate;
  weekStart?: number;
};

export interface ParseChoice {
  label: string;
  patch: Partial<Pick<ParsedItem, 'date' | 'time' | 'durationMin' | 'rrule'>>;
}

export interface ParseIssue {
  code: 'invalid-time' | 'invalid-date' | 'ambiguous-time' | 'past-time' | 'conflict' | 'empty-title';
  message: string;
  choices?: ParseChoice[];
}

export interface ParsedItem {
  raw: string;
  title: string;
  date: CivilDate | null;
  time: WallTime | null;
  durationMin: number | null;
  rrule: Recurrence | null;
  issues: ParseIssue[];
}

const WD: Record<string, number> = {
  sun: 0, sunday: 0, sundays: 0,
  mon: 1, monday: 1, mondays: 1,
  tue: 2, tues: 2, tuesday: 2, tuesdays: 2,
  wed: 3, weds: 3, wednesday: 3, wednesdays: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, thursdays: 4,
  fri: 5, friday: 5, fridays: 5,
  sat: 6, saturday: 6, saturdays: 6,
};
/** Abbreviations that are also ordinary English words — only dates when anchored. */
const WEAK_WD = new Set(['sun', 'sat', 'wed', 'mon', 'fri', 'thu', 'tue']);

const MONTH: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

interface Tok {
  text: string;
  lower: string;
  used: boolean;
}

const TIME_RE = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|a|p)?$/;

interface TimeHit {
  minutes: number | null;
  invalid?: boolean;
  ambiguous?: boolean;
  hour?: number;
  minute?: number;
}

/** Parses a single clock token. `explicit` = follows "at"/"@" so bare numbers are allowed. */
function readTime(s: string, explicit: boolean): TimeHit | null {
  if (s === 'noon' || s === 'midday') return { minutes: 12 * 60 };
  if (s === 'midnight') return { minutes: 0 };
  const m = TIME_RE.exec(s);
  if (!m) return null;
  const h = +m[1];
  const hasColon = m[2] !== undefined;
  const min = hasColon ? +m[2] : 0;
  const ap = m[3] ? m[3][0] : null;
  if (!ap && !hasColon && !explicit) return null;
  if (ap) {
    if (h < 1 || h > 12 || min > 59) return { minutes: null, invalid: true };
    return { minutes: ((h % 12) + (ap === 'p' ? 12 : 0)) * 60 + min };
  }
  if (hasColon) {
    if (h > 23 || min > 59) return { minutes: null, invalid: true };
    // "7:30" with no am/pm after an hour ≤ 12 is taken literally (24h clock)
    return { minutes: h * 60 + min };
  }
  // bare number after "at"
  if (h > 23) return { minutes: null, invalid: true };
  if (h >= 1 && h <= 12) return { minutes: null, ambiguous: true, hour: h, minute: 0 };
  return { minutes: h * 60 };
}

const DUR_UNIT = /^(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)$/;
const DUR_JOINED = /^(\d+(?:\.\d+)?)(m|min|mins|minutes?|h|hr|hrs|hours?)$/;
const DUR_HM = /^(\d+)h(\d+)m?$/;

function unitMinutes(n: number, unit: string): number {
  return unit.startsWith('h') ? Math.round(n * 60) : Math.round(n);
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

function tokenize(line: string): Tok[] {
  return line
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((text) => ({ text, lower: text.toLowerCase().replace(/[,;]+$/, ''), used: false }));
}

export function parseLine(rawLine: string, ctx: ParseContext): ParsedItem {
  const raw = rawLine.trim();
  const toks = tokenize(raw);
  const issues: ParseIssue[] = [];
  const weekStart = ctx.weekStart ?? 1;

  let dates: CivilDate[] = [];
  let bareWeekday: number | null = null; // weekday named without next/this
  let weekdayMode: 'bare' | 'next' | 'this' = 'bare';
  const times: number[] = [];
  let endTime: number | null = null;
  let ambiguousTime: TimeHit | null = null;
  let invalidTime: string | null = null;
  let invalidDate: string | null = null;
  let duration: number | null = null;
  let durationToks: Tok[] = [];
  let rrule: Recurrence | null = null;
  let monthDayNoYear: { m: number; d: number } | null = null;
  let relative = false;

  const take = (...ts: Tok[]) => ts.forEach((t) => (t.used = true));
  const at = (i: number) => (i >= 0 && i < toks.length ? toks[i] : undefined);
  const isTimeish = (t?: Tok) => !!t && !t.used && (readTime(t.lower, false) !== null || t.lower === 'at' || t.lower === '@');
  const isDateWord = (t?: Tok) => !!t && (t.lower in WD || ['every', 'next', 'this', 'on', 'today', 'tomorrow', 'tonight', 'at', '@', 'and', '&'].includes(t.lower));

  // ---- recurrence ----
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.used) continue;
    const n1 = at(i + 1);
    const n2 = at(i + 2);
    if (['daily', 'everyday', 'nightly'].includes(t.lower)) {
      rrule = { freq: 'daily', interval: 1 };
      take(t);
    } else if (t.lower === 'weekdays' && !rrule) {
      rrule = { freq: 'weekly', interval: 1, byDay: [1, 2, 3, 4, 5] };
      take(t);
    } else if (t.lower === 'weekends' && !rrule) {
      rrule = { freq: 'weekly', interval: 1, byDay: [6, 0] };
      take(t);
    } else if (['weekly', 'monthly', 'yearly', 'annually'].includes(t.lower)) {
      rrule = { freq: t.lower === 'weekly' ? 'weekly' : t.lower === 'monthly' ? 'monthly' : 'yearly', interval: 1 };
      take(t);
    } else if ((t.lower === 'every' || t.lower === 'each') && n1) {
      const w = n1.lower;
      if (['day', 'night', 'morning', 'evening', 'afternoon'].includes(w)) {
        rrule = { freq: 'daily', interval: 1 };
        take(t, n1);
      } else if (w === 'weekday' || w === 'weekdays') {
        rrule = { freq: 'weekly', interval: 1, byDay: [1, 2, 3, 4, 5] };
        take(t, n1);
      } else if (w === 'weekend' || w === 'weekends') {
        rrule = { freq: 'weekly', interval: 1, byDay: [6, 0] };
        take(t, n1);
      } else if (w === 'week' || w === 'month' || w === 'year') {
        rrule = { freq: w === 'week' ? 'weekly' : w === 'month' ? 'monthly' : 'yearly', interval: 1 };
        take(t, n1);
      } else if (w === 'other' && n2 && ['day', 'week', 'month'].includes(n2.lower)) {
        rrule = { freq: n2.lower === 'day' ? 'daily' : n2.lower === 'week' ? 'weekly' : 'monthly', interval: 2 };
        take(t, n1, n2);
      } else if (/^\d+$/.test(w) && n2 && /^(days|weeks|months|years)$/.test(n2.lower)) {
        const f = n2.lower.startsWith('day') ? 'daily' : n2.lower.startsWith('week') ? 'weekly' : n2.lower.startsWith('month') ? 'monthly' : 'yearly';
        rrule = { freq: f, interval: Math.max(1, +w) };
        take(t, n1, n2);
      } else if (w in WD) {
        const days: number[] = [];
        take(t);
        let j = i + 1;
        while (j < toks.length) {
          const c = toks[j];
          if (c.lower in WD) {
            if (!days.includes(WD[c.lower])) days.push(WD[c.lower]);
            take(c);
            j++;
          } else if ((c.lower === 'and' || c.lower === '&') && at(j + 1) && at(j + 1)!.lower in WD) {
            take(c);
            j++;
          } else break;
        }
        rrule = { freq: 'weekly', interval: 1, byDay: days };
      }
    }
  }

  // ---- duration ----
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.used) continue;
    const prev = at(i - 1);
    const hasFor = !!prev && !prev.used && prev.lower === 'for';
    const n1 = at(i + 1);
    let hit: number | null = null;
    let consumed: Tok[] = [];
    const hm = DUR_HM.exec(t.lower);
    const joined = DUR_JOINED.exec(t.lower);
    if (hm) {
      hit = +hm[1] * 60 + +hm[2];
      consumed = [t];
    } else if (joined && (hasFor || !/^(\d+)(m|h)$/.test(t.lower) || true)) {
      hit = unitMinutes(+joined[1], joined[2]);
      consumed = [t];
    } else if (/^\d+(\.\d+)?$/.test(t.lower) && n1 && !n1.used && DUR_UNIT.test(n1.lower)) {
      hit = unitMinutes(+t.lower, n1.lower);
      consumed = [t, n1];
      // "1 hour 30 min"
      const n2 = at(i + 2);
      const n3 = at(i + 3);
      if (n1.lower.startsWith('h') && n2 && n3 && /^\d+$/.test(n2.lower) && /^(m|min|mins|minutes?)$/.test(n3.lower)) {
        hit += +n2.lower;
        consumed.push(n2, n3);
      }
    } else if ((t.lower === 'an' || t.lower === 'a') && hasFor && n1 && /^(hour|hr)$/.test(n1.lower)) {
      hit = 60;
      consumed = [t, n1];
    } else if (t.lower === 'half' && hasFor && n1 && n1.lower === 'an' && at(i + 2)?.lower === 'hour') {
      hit = 30;
      consumed = [t, n1, at(i + 2)!];
    }
    if (hit !== null && hit > 0 && duration === null) {
      duration = Math.min(hit, 24 * 60);
      durationToks = hasFor ? [prev!, ...consumed] : consumed;
      // Only strip now when introduced by "for"; a bare "30 min" is confirmed later
      // (it is part of the title unless the line is scheduled).
      if (!hasFor) durationToks = consumed;
      (durationToks as Tok[] & { hasFor?: boolean }).hasFor = hasFor;
    }
  }

  // ---- times (and ranges) ----
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.used || durationToks.includes(t)) continue;
    const prev = at(i - 1);
    const explicit = !!prev && !prev.used && (prev.lower === 'at' || prev.lower === '@' || prev.lower === 'from');
    // range in one token: 3-4pm, 3pm-4:30pm, 15:00-16:00
    const range = /^(\d{1,2}(?::\d{2})?(?:am|pm)?)[-–—](\d{1,2}(?::\d{2})?(?:am|pm)?)$/.exec(t.lower);
    if (range) {
      const b = readTime(range[2], true);
      let a = readTime(range[1], true);
      if (a && b && b.minutes !== null) {
        if (a.ambiguous && a.hour !== undefined) {
          // inherit am/pm from the end: 3-4pm → 3pm
          const pm = b.minutes >= 12 * 60;
          let am = (a.hour % 12) * 60 + (pm ? 12 * 60 : 0);
          if (am >= b.minutes) am -= 12 * 60;
          a = { minutes: Math.max(0, am) };
        }
        if (a.minutes !== null) {
          times.push(a.minutes);
          endTime = b.minutes;
          take(t);
          if (explicit) take(prev!);
          continue;
        }
      }
    }
    if (/^\d{1,2}:\d{2}/.test(t.lower) || /^\d{1,2}(am|pm|a|p)$/.test(t.lower) || ['noon', 'midday', 'midnight'].includes(t.lower) || explicit) {
      // "10 am" split across two tokens
      const n1 = at(i + 1);
      let text = t.lower;
      let extra: Tok | null = null;
      if (n1 && !n1.used && /^(am|pm|a\.m\.|p\.m\.)$/.test(n1.lower) && /^\d{1,2}(:\d{2})?$/.test(t.lower)) {
        text = t.lower + n1.lower;
        extra = n1;
      }
      const hit = readTime(text, explicit);
      if (!hit) continue;
      if (hit.invalid) {
        invalidTime = t.text;
        continue;
      }
      if (hit.ambiguous) {
        ambiguousTime = hit;
        take(t);
        if (explicit && prev!.lower !== 'from') take(prev!);
        continue;
      }
      // "to 5pm" / "until 5pm" / "- 5pm" closes a range
      const isEnd = !!prev && (prev.lower === 'to' || prev.lower === 'until' || prev.lower === 'till' || prev.lower === '-' || prev.lower === '–') && times.length === 1 && endTime === null;
      if (isEnd) {
        endTime = hit.minutes!;
        take(prev!);
      } else {
        times.push(hit.minutes!);
        if (explicit) take(prev!);
      }
      take(t);
      if (extra) take(extra);
    } else if (/^\d{1,2}$/.test(t.lower)) {
      const n1 = at(i + 1);
      if (n1 && !n1.used && /^(am|pm|a\.m\.|p\.m\.)$/.test(n1.lower)) {
        const hit = readTime(t.lower + n1.lower, false);
        if (hit?.invalid) invalidTime = `${t.text} ${n1.text}`;
        else if (hit && hit.minutes !== null) {
          times.push(hit.minutes);
          take(t, n1);
        }
      }
    }
  }
  // "tomorrow 25:75" style: a colon token that is not a valid clock
  if (!invalidTime) {
    for (const t of toks) {
      if (!t.used && /^\d{1,2}:\d{2}(am|pm)?$/.test(t.lower) && readTime(t.lower, false)?.invalid) invalidTime = t.text;
      else if (!t.used && /^\d{1,2}(am|pm)$/.test(t.lower) && readTime(t.lower, false)?.invalid) invalidTime = t.text;
    }
  }

  // ---- dates ----
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.used || durationToks.includes(t)) continue;
    const prev = at(i - 1);
    const n1 = at(i + 1);
    const n2 = at(i + 2);
    const dropOn = () => {
      if (prev && !prev.used && prev.lower === 'on') take(prev);
    };
    if (t.lower === 'today' || t.lower === 'tonight' || t.lower === 'tod') {
      dates.push(ctx.today);
      relative = true;
      take(t);
      continue;
    }
    if (t.lower === 'tomorrow' || t.lower === 'tmrw' || t.lower === 'tmr' || t.lower === 'tomo') {
      dates.push(addDays(ctx.today, 1));
      relative = true;
      take(t);
      continue;
    }
    // weekday
    if (t.lower in WD) {
      const mod = prev && !prev.used && (prev.lower === 'next' || prev.lower === 'this') ? prev.lower : null;
      const full = t.lower.length > 4;
      const anchored =
        full || !!mod || i === toks.length - 1 || i === 0 && toks.length <= 2 ||
        (prev && (prev.used || prev.lower === 'on')) || (n1 && (n1.used || isTimeish(n1) || isDateWord(n1))) || isTimeish(prev);
      if (WEAK_WD.has(t.lower) && !anchored) continue;
      // If a recurrence already owns weekdays ("every mon wed"), a stray weekday is ignored.
      bareWeekday = WD[t.lower];
      weekdayMode = (mod as 'next' | 'this' | null) ?? 'bare';
      take(t);
      if (mod) take(prev!);
      dropOn();
      continue;
    }
    // "next week" / "next month"
    if (t.lower === 'next' && n1 && n1.lower === 'week') {
      dates.push(addDays(ctx.today, 7));
      relative = true;
      take(t, n1);
      continue;
    }
    // month name + day [+ year]  |  day + month name
    if (t.lower in MONTH) {
      const dm = n1 && !n1.used ? /^(\d{1,2})(st|nd|rd|th)?$/.exec(n1.lower) : null;
      const pm = prev && !prev.used ? /^(\d{1,2})(st|nd|rd|th)?$/.exec(prev.lower) : null;
      let day: number | null = null;
      const consumed: Tok[] = [t];
      let yearTok: Tok | undefined;
      if (dm) {
        day = +dm[1];
        consumed.push(n1!);
        yearTok = n2;
      } else if (pm) {
        day = +pm[1];
        consumed.push(prev!);
        yearTok = n1;
      }
      if (day === null) continue; // "Call May" — a name, not a date
      const m = MONTH[t.lower];
      let year: number | null = null;
      if (yearTok && !yearTok.used && /^(19|20|21)\d{2}$/.test(yearTok.lower)) {
        year = +yearTok.lower;
        consumed.push(yearTok);
      }
      const maxDay = year ? daysInMonth(year, m) : m === 2 ? 29 : daysInMonth(2024, m);
      if (day < 1 || day > maxDay) {
        invalidDate = consumed.map((c) => c.text).join(' ');
        continue;
      }
      take(...consumed);
      if (year) dates.push(ymd(year, m, day));
      else {
        monthDayNoYear = { m, d: day };
        dates.push(nextMonthDay(m, day, ctx.today));
      }
      const before = at(toks.indexOf(consumed.includes(prev!) ? prev! : t) - 1);
      if (before && !before.used && before.lower === 'on') take(before);
      continue;
    }
    // ISO 2026-12-25
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t.lower);
    if (iso) {
      const [y, m, d] = [+iso[1], +iso[2], +iso[3]];
      if (m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m)) {
        dates.push(ymd(y, m, d));
        take(t);
        dropOn();
      } else invalidDate = t.text;
      continue;
    }
    // US numeric 12/25 or 12/25/2026
    const us = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(t.lower);
    if (us) {
      const m = +us[1];
      const d = +us[2];
      const y = us[3] ? (us[3].length === 2 ? 2000 + +us[3] : +us[3]) : null;
      if (m >= 1 && m <= 12 && d >= 1 && d <= (y ? daysInMonth(y, m) : m === 2 ? 29 : daysInMonth(2024, m))) {
        if (y) dates.push(ymd(y, m, d));
        else {
          monthDayNoYear = { m, d };
          dates.push(nextMonthDay(m, d, ctx.today));
        }
        take(t);
        dropOn();
      } else invalidDate = t.text;
      continue;
    }
  }
  dates = [...new Set(dates)];

  // ---- resolve time ----
  let timeMin: number | null = times.length ? times[0] : null;
  const distinctTimes = [...new Set(times)];
  if (endTime !== null && timeMin !== null) {
    let span = endTime - timeMin;
    if (span <= 0) span += 24 * 60;
    if (duration === null) duration = span;
  }

  // ---- duration belongs to the title unless the item is scheduled or "for" introduced it ----
  const scheduledSomehow = dates.length > 0 || bareWeekday !== null || timeMin !== null || !!rrule || !!ambiguousTime;
  const durHasFor = (durationToks as Tok[] & { hasFor?: boolean }).hasFor;
  if (duration !== null && durationToks.length) {
    if (scheduledSomehow && (durHasFor || timeMin !== null || endTime !== null)) take(...durationToks);
    else if (endTime === null) duration = null;
  }

  // ---- resolve date ----
  let date: CivilDate | null = null;
  const timePassedToday = timeMin !== null && timeMin <= ctx.nowMinutes;

  const resolveWeekday = (wd: number): CivilDate => {
    if (weekdayMode === 'next') {
      // the named day in the week after the current one
      const nextWeek = addDays(startOfWeek(ctx.today, weekStart), 7);
      return addDays(nextWeek, (wd - weekStart + 7) % 7);
    }
    if (ctx.mode === 'week' && ctx.weekStartDate && weekdayMode === 'bare') {
      return addDays(ctx.weekStartDate, (wd - weekday(ctx.weekStartDate) + 7) % 7);
    }
    let ahead = (wd - weekday(ctx.today) + 7) % 7;
    if (ahead === 0 && timePassedToday) ahead = 7;
    return addDays(ctx.today, ahead);
  };

  if (bareWeekday !== null && !(rrule && rrule.freq === 'weekly' && rrule.byDay?.length)) {
    dates.push(resolveWeekday(bareWeekday));
    dates = [...new Set(dates)];
  }

  if (dates.length > 1) {
    issues.push({
      code: 'conflict',
      message: 'Two different dates found. Pick one.',
      choices: dates.map((d) => ({ label: fmtShort(d), patch: { date: d } })),
    });
    date = dates[0];
  } else if (dates.length === 1) {
    date = dates[0];
  }

  if (distinctTimes.length > 1 && endTime === null) {
    issues.push({
      code: 'conflict',
      message: 'Two different times found. Pick one.',
      choices: distinctTimes.map((m) => ({ label: fmtTime(minToTime(m)), patch: { time: minToTime(m) } })),
    });
  }

  if (ambiguousTime && ambiguousTime.hour !== undefined) {
    const h = ambiguousTime.hour % 12;
    issues.push({
      code: 'ambiguous-time',
      message: `“at ${ambiguousTime.hour}” — morning or evening?`,
      choices: [
        { label: fmtTime(minToTime(h * 60)), patch: { time: minToTime(h * 60) } },
        { label: fmtTime(minToTime((h + 12) * 60)), patch: { time: minToTime((h + 12) * 60) } },
      ],
    });
    // sensible provisional guess: 7–11 → am, otherwise pm
    timeMin = ambiguousTime.hour >= 7 && ambiguousTime.hour <= 11 ? h * 60 : (h + 12) * 60;
  }

  // ---- recurrence start ----
  if (rrule) {
    if (rrule.freq === 'weekly' && !rrule.byDay?.length && bareWeekday !== null) rrule.byDay = [bareWeekday];
    let from = date ?? (ctx.mode === 'today' && ctx.baseDate ? ctx.baseDate : ctx.today);
    if (!date && from === ctx.today && timePassedToday && ctx.mode !== 'today') from = addDays(ctx.today, 1);
    if (rrule.freq === 'weekly' && rrule.byDay?.length) {
      date = nextRuleDate(from, rrule, from) ?? from;
    } else if (rrule.freq === 'yearly' && monthDayNoYear) {
      date = dates[0] ?? from;
    } else {
      date = from;
    }
  } else if (date === null && timeMin !== null && !ambiguousTime) {
    // a time alone
    if (ctx.mode === 'today' && ctx.baseDate) date = ctx.baseDate;
    else if (ctx.mode === 'week' && ctx.weekStartDate && !(ctx.today >= ctx.weekStartDate && ctx.today <= addDays(ctx.weekStartDate, 6))) {
      date = ctx.weekStartDate;
    } else if (timePassedToday) {
      date = ctx.today;
      issues.push({
        code: 'past-time',
        message: `${fmtTime(minToTime(timeMin))} has already passed today.`,
        choices: [
          { label: 'Keep today', patch: { date: ctx.today } },
          { label: 'Tomorrow', patch: { date: addDays(ctx.today, 1) } },
        ],
      });
    } else date = ctx.today;
  } else if (date === null && ambiguousTime) {
    date = ctx.mode === 'today' && ctx.baseDate ? ctx.baseDate : ctx.today;
  } else if (date === null && ctx.mode === 'today' && ctx.baseDate && !invalidTime && !invalidDate) {
    // Today's field: plain text lands on the displayed day as an untimed item
    date = ctx.baseDate;
  }
  void relative;

  if (invalidTime) {
    issues.push({ code: 'invalid-time', message: `“${invalidTime}” isn’t a time I can read. Fix it or keep the line as a list item.` });
  }
  if (invalidDate) {
    issues.push({ code: 'invalid-date', message: `“${invalidDate}” isn’t a real date. Fix it or keep the line as a list item.` });
  }

  // ---- title ----
  const FILLER_EDGE = new Set(['at', 'on', '@', 'for', 'from', 'to', 'every', 'each', 'and', '-', '–', 'by', 'until']);
  const kept = toks.filter((t) => !t.used);
  const hadExtraction = kept.length !== toks.length;
  if (hadExtraction) {
    // drop connective words stranded next to removed tokens
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t.used || !['at', 'on', '@', 'from'].includes(t.lower)) continue;
      const next = toks[i + 1];
      if (!next || next.used) t.used = true;
    }
  }
  const words = toks.filter((t) => !t.used).map((t) => t.text);
  if (hadExtraction) {
    while (words.length && FILLER_EDGE.has(words[words.length - 1].toLowerCase())) words.pop();
    while (words.length > 1 && ['at', 'on', '@'].includes(words[0].toLowerCase())) words.shift();
  }
  let title = capitalize(words.join(' ').replace(/[,;]+$/, '').trim());
  if (invalidTime || invalidDate) title = capitalize(raw);
  if (!title) {
    title = capitalize(raw);
    if (!raw) issues.push({ code: 'empty-title', message: 'Nothing to add.' });
  }

  return {
    raw,
    title,
    date: invalidTime || invalidDate ? null : date,
    time: invalidTime || invalidDate || timeMin === null ? null : minToTime(timeMin),
    durationMin: invalidTime || invalidDate ? null : duration,
    rrule: invalidTime || invalidDate ? null : rrule,
    issues,
  };
}

function nextMonthDay(m: number, d: number, today: CivilDate): CivilDate {
  const { y } = parts(today);
  for (let yy = y; yy < y + 9; yy++) {
    if (d > daysInMonth(yy, m)) continue; // Feb 29 in a common year
    const cand = ymd(yy, m, d);
    if (cand >= today) return cand;
  }
  return ymd(y + 1, m, Math.min(d, daysInMonth(y + 1, m)));
}

function fmtShort(date: CivilDate): string {
  const { m, d } = parts(date);
  return `${DAYS_SHORT[weekday(date)]} ${MONTHS_SHORT[m - 1]} ${d}`;
}

/** Parse a multi-line draft: one thought per line, blank lines skipped. */
export function parseDraft(text: string, ctx: ParseContext): ParsedItem[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => parseLine(l, ctx));
}

/** Where an item will land, in words. */
export function describeParsed(p: Pick<ParsedItem, 'date' | 'time' | 'durationMin' | 'rrule'>, today: CivilDate, hour12 = true): string {
  if (!p.date) return 'The List';
  const bits: string[] = [];
  if (p.rrule) {
    bits.push(capitalize(repeatLabel(p.rrule, p.date).replace('repeats ', '')));
    bits.push(`from ${fmtShort(p.date)}`);
  } else if (p.date === today) bits.push('Today');
  else if (p.date === addDays(today, 1)) bits.push('Tomorrow');
  else {
    const { y } = parts(p.date);
    bits.push(y === parts(today).y ? fmtShort(p.date) : `${fmtShort(p.date)}, ${y}`);
  }
  if (p.time) {
    let t = fmtTime(p.time, hour12);
    if (p.durationMin) t += `–${fmtTime(minToTime(timeToMin(p.time) + p.durationMin), hour12)}`;
    bits.push(t);
  } else bits.push('all day');
  return bits.join(' · ');
}

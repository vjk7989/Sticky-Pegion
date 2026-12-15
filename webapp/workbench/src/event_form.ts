// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// The event dialog's model: recurrence rules (ADR-038 subset), the form state, its validation and the edit diff.

import type {Calendar, CalendarEvent, EventPatch} from './types';
import {runeLength, zonedParts, zonedTime} from './tz';

export type FormInput = {
    tz: string;
    calendars: Calendar[]; // only those the user may edit
    initial: {start: number; end: number; allDay?: boolean; calendarId?: string} | {event: CalendarEvent; occStart: number};
};

const DAY_MS = 86400000;
const MAX_TITLE = 200;
const MAX_LOCATION = 200;
const MAX_DESCRIPTION = 4000;
const MAX_INTERVAL = 99;
const MAX_COUNT = 730;
const MAX_RRULE_LENGTH = 256;
const MAX_PARTICIPANTS = 50;
const MAX_DURATION_MS = 366 * DAY_MS;
const BYDAY = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

// ---- recurrence rules (ADR-038 subset) ----

export type Freq = 'DAILY' | 'WEEKLY' | 'MONTHLY';
export type RepeatRule = {freq: Freq; interval: number; weekdays: number[]; ends: 'never' | 'until' | 'count'; count: number};

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const formatUntil = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, ''); // YYYYMMDDTHHMMSSZ

// The canonical rule: FREQ, INTERVAL (omitted when 1), BYDAY (weekly, Monday first), then COUNT or UNTIL.
export function buildRrule(r: RepeatRule, untilMs?: number): string {
    const parts = [`FREQ=${r.freq}`];
    if (r.interval !== 1) {
        parts.push(`INTERVAL=${r.interval}`);
    }
    if (r.freq === 'WEEKLY' && r.weekdays.length > 0) {
        parts.push(`BYDAY=${[...r.weekdays].sort((a, b) => a - b).map((d) => BYDAY[d]).join(',')}`);
    }
    if (r.ends === 'count') {
        parts.push(`COUNT=${r.count}`);
    } else if (r.ends === 'until' && untilMs !== undefined) {
        parts.push(`UNTIL=${formatUntil(untilMs)}`);
    }
    return parts.join(';');
}

const intIn = (s: string | undefined, def: number, lo: number, hi: number) => {
    if (s === undefined) {
        return def;
    }
    const n = Number(s);
    return (/^\d{1,6}$/).test(s) && n >= lo && n <= hi ? n : NaN; // up to 6 digits, as the server reads them
};

// Returns undefined for a rule outside the supported subset.
export function parseRrule(rrule: string): {rule: RepeatRule; untilMs?: number} | undefined {
    if (rrule.length > MAX_RRULE_LENGTH) {
        return undefined; // the server rejects longer rules (any valid rule is ASCII, so characters equal bytes)
    }
    const kv: Record<string, string> = {};
    for (const part of rrule.split(';')) {
        const [k, v, ...rest] = part.split('=');
        if (!k || !v || rest.length > 0 || Object.hasOwn(kv, k) || !['FREQ', 'INTERVAL', 'BYDAY', 'COUNT', 'UNTIL'].includes(k)) {
            return undefined;
        }
        kv[k] = v;
    }
    const freq = kv.FREQ;
    if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY') {
        return undefined;
    }
    const interval = intIn(kv.INTERVAL, 1, 1, MAX_INTERVAL);
    const count = intIn(kv.COUNT, 1, 1, MAX_COUNT);
    if (Number.isNaN(interval) || Number.isNaN(count) || (kv.COUNT !== undefined && kv.UNTIL !== undefined)) {
        return undefined;
    }
    let weekdays: number[] = [];
    if (kv.BYDAY !== undefined) {
        const days = kv.BYDAY.split(',').map((d) => BYDAY.indexOf(d));
        if (freq !== 'WEEKLY' || days.includes(-1) || new Set(days).size !== days.length) {
            return undefined;
        }
        weekdays = days.sort((a, b) => a - b);
    }
    let untilMs: number | undefined;
    if (kv.UNTIL !== undefined) {
        const m = (/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/).exec(kv.UNTIL);
        if (!m) {
            return undefined;
        }
        untilMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
        if (formatUntil(untilMs) !== kv.UNTIL) {
            return undefined;
        }
    }
    let ends: RepeatRule['ends'] = 'never';
    if (kv.COUNT !== undefined) {
        ends = 'count';
    } else if (untilMs !== undefined) {
        ends = 'until';
    }
    return {rule: {freq, interval, weekdays, ends, count}, untilMs};
}

// ---- form model ----

export type Participant = {id: string; label: string};

export type Form = {
    title: string;
    calendarId: string;
    allDay: boolean;
    startDate: string;
    startTime: string;
    endDate: string;
    endTime: string;
    repeat: 'none' | Freq;
    interval: number;
    weekdays: number[];
    ends: 'never' | 'until' | 'count';
    untilDate: string;
    count: number;
    location: string;
    description: string;
    participants: Participant[];
};

const dateStr = (y: number, m: number, d: number) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
const timeStr = (h: number, mi: number) => `${pad(h)}:${pad(mi)}`;
const utcDateStr = (ms: number) => {
    const t = new Date(ms);
    return dateStr(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
};

export function parseDate(s: string): {y: number; m: number; d: number} | undefined {
    const m = (/^(\d{4})-(\d{2})-(\d{2})$/).exec(s);
    if (!m) {
        return undefined;
    }
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const t = new Date(Date.UTC(y, mo - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? {y, m: mo, d} : undefined;
}

function parseTime(s: string): {h: number; mi: number} | undefined {
    const m = (/^(\d{2}):(\d{2})$/).exec(s);
    return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? {h: Number(m[1]), mi: Number(m[2])} : undefined;
}

export const weekdayOf = (date: string) => {
    const p = parseDate(date);
    return p ? (new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay() + 6) % 7 : 0;
};

// The instants of the form's range, or an error. All-day: UTC midnights, end exclusive (the UI end date is inclusive).
export function readRange(f: Form, tz: string): {start: number; end: number} | string {
    const s = parseDate(f.startDate);
    const e = parseDate(f.endDate);
    if (!s || !e) {
        return 'Enter a valid start and end date.';
    }
    if (f.allDay) {
        const start = Date.UTC(s.y, s.m - 1, s.d);
        const end = Date.UTC(e.y, e.m - 1, e.d) + DAY_MS;
        return end > start ? {start, end} : 'The end date must not be before the start date.';
    }
    const st = parseTime(f.startTime);
    const et = parseTime(f.endTime);
    if (!st || !et) {
        return 'Enter a valid start and end time.';
    }
    const start = zonedTime(s.y, s.m, s.d, st.h, st.mi, tz);
    const end = zonedTime(e.y, e.m, e.d, et.h, et.mi, tz);
    return end > start ? {start, end} : 'The end must be after the start.';
}

// The last second of the date, in the event's zone (UTC for all-day).
const untilInstant = (date: string, allDay: boolean, tz: string): number | undefined => {
    const p = parseDate(date);
    if (!p) {
        return undefined;
    }
    return allDay ? Date.UTC(p.y, p.m - 1, p.d, 23, 59, 59) : zonedTime(p.y, p.m, p.d, 23, 59, tz) + (59 * 1000);
};

export type Model = {
    form: Form;
    unsupported?: string; // an existing rule this dialog cannot edit; it is shown as text and never sent
    untilOrig?: {date: string; ms: number}; // an existing UNTIL, kept exactly while its date is untouched
};

export function makeModel(props: FormInput): Model {
    const {tz, calendars, initial} = props;
    let startMs: number;
    let endMs: number;
    let allDay: boolean;
    let rrule = '';
    let base: Partial<Form>;
    if ('event' in initial) {
        const e = initial.event;
        ({start_at: startMs, end_at: endMs, all_day: allDay, rrule} = e);
        base = {title: e.title, calendarId: e.calendar_id, location: e.location, description: e.description, participants: e.participant_ids.map((id) => ({id, label: id}))};
    } else {
        startMs = initial.start;
        endMs = initial.end;
        allDay = Boolean(initial.allDay);
        base = {calendarId: initial.calendarId ?? calendars[0]?.id ?? ''};
    }

    let startDate: string;
    let endDate: string;
    let startTime = '09:00';
    let endTime = '10:00';
    if (allDay && 'event' in initial) {
        // Stored all-day events are floating UTC dates with an exclusive end.
        startDate = utcDateStr(startMs);
        endDate = utcDateStr(Math.max(startMs, endMs - DAY_MS));
    } else {
        const s = zonedParts(startMs, tz);
        const e = zonedParts(allDay ? Math.max(startMs, endMs - 1) : endMs, tz);
        startDate = dateStr(s.y, s.m, s.d);
        endDate = dateStr(e.y, e.m, e.d);
        if (!allDay) {
            startTime = timeStr(s.h, s.mi);
            endTime = timeStr(e.h, e.mi);
        }
    }

    const form: Form = {
        title: '',
        calendarId: '',
        location: '',
        description: '',
        participants: [],
        allDay,
        startDate,
        startTime,
        endDate,
        endTime,
        repeat: 'none',
        interval: 1,
        weekdays: [weekdayOf(startDate)],
        ends: 'never',
        untilDate: endDate,
        count: 1,
        ...base,
    };
    let unsupported: string | undefined;
    let untilOrig: Model['untilOrig'];
    if (rrule !== '') {
        const parsed = parseRrule(rrule);
        if (parsed) {
            const {rule, untilMs} = parsed;
            Object.assign(form, {repeat: rule.freq, interval: rule.interval, ends: rule.ends, count: rule.count});
            if (rule.weekdays.length > 0) {
                form.weekdays = rule.weekdays;
            }
            if (untilMs !== undefined) {
                let date = utcDateStr(untilMs);
                if (!allDay) {
                    const z = zonedParts(untilMs, tz);
                    date = dateStr(z.y, z.m, z.d);
                }
                form.untilDate = date;
                untilOrig = {date, ms: untilMs};
            }
        } else {
            unsupported = rrule;
        }
    }
    return {form, unsupported, untilOrig};
}

export function builtRrule(f: Form, tz: string, untilOrig?: Model['untilOrig']): string {
    if (f.repeat === 'none') {
        return '';
    }
    const untilMs = untilOrig && untilOrig.date === f.untilDate ? untilOrig.ms : untilInstant(f.untilDate, f.allDay, tz);
    return buildRrule({freq: f.repeat, interval: f.interval, weekdays: f.weekdays, ends: f.ends, count: f.count}, untilMs);
}

// Only the repeat controls that matter for the chosen repeat, so hidden ones never count as a change.
const repeatKey = (f: Form) => {
    if (f.repeat === 'none') {
        return 'none';
    }
    return JSON.stringify([f.repeat, f.interval, f.repeat === 'WEEKLY' ? [...f.weekdays].sort() : [], f.ends, f.ends === 'until' ? f.untilDate : '', f.ends === 'count' ? f.count : 0]);
};

export type Errors = Partial<Record<'title' | 'calendar' | 'time' | 'repeat' | 'location' | 'description' | 'participants', string>>;

export function validate(f: Form, tz: string, hasCalendar: boolean, ruleKept: boolean): Errors {
    const errors: Errors = {};
    const title = f.title.trim();
    if (title === '') {
        errors.title = 'Title is required.';
    } else if (runeLength(title) > MAX_TITLE) {
        errors.title = `Title must be at most ${MAX_TITLE} characters.`;
    }
    if (!hasCalendar) {
        errors.calendar = 'There is no calendar you can add events to.';
    }
    const range = readRange(f, tz);
    if (typeof range === 'string') {
        errors.time = range;
    } else if (range.end - range.start > MAX_DURATION_MS) {
        errors.time = 'Events can be at most 366 days long.';
    }
    if (f.participants.length > MAX_PARTICIPANTS) {
        errors.participants = `At most ${MAX_PARTICIPANTS} participants.`;
    }
    if (runeLength(f.location) > MAX_LOCATION) {
        errors.location = `Location must be at most ${MAX_LOCATION} characters.`;
    }
    if (runeLength(f.description) > MAX_DESCRIPTION) {
        errors.description = `Description must be at most ${MAX_DESCRIPTION} characters.`;
    }
    if (f.repeat !== 'none' && !ruleKept) {
        if (!Number.isInteger(f.interval) || f.interval < 1 || f.interval > MAX_INTERVAL) {
            errors.repeat = `Repeat interval must be 1 to ${MAX_INTERVAL}.`;
        } else if (f.repeat === 'WEEKLY' && f.weekdays.length === 0) {
            errors.repeat = 'Pick at least one weekday.';
        } else if (f.ends === 'count' && (!Number.isInteger(f.count) || f.count < 1 || f.count > MAX_COUNT)) {
            errors.repeat = `The number of repeats must be 1 to ${MAX_COUNT}.`;
        } else if (f.ends === 'until') {
            const until = parseDate(f.untilDate);
            const start = parseDate(f.startDate);
            if (!until) {
                errors.repeat = 'Enter a valid end date for the repeat.';
            } else if (start && Date.UTC(until.y, until.m - 1, until.d) < Date.UTC(start.y, start.m - 1, start.d)) {
                errors.repeat = 'The repeat must end on or after the start date.';
            }
        }
    }
    return errors;
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

// Only the fields the user changed, so a save never overwrites what someone else edited meanwhile. Time fields are
// compared with what the form showed at the start, so an event with seconds is not "changed" by merely opening it.
export function diff(f: Form, initial: Form, event: CalendarEvent, tz: string, model: Model): EventPatch {
    const patch: EventPatch = {};
    if (f.title.trim() !== event.title) {
        patch.title = f.title.trim();
    }
    if (f.description !== event.description) {
        patch.description = f.description;
    }
    if (f.location !== event.location) {
        patch.location = f.location;
    }
    const timeChanged = f.allDay !== initial.allDay || f.startDate !== initial.startDate || f.endDate !== initial.endDate || (!f.allDay && (f.startTime !== initial.startTime || f.endTime !== initial.endTime));
    if (timeChanged) {
        const range = readRange(f, tz);
        if (typeof range !== 'string') {
            patch.start_at = range.start;
            patch.end_at = range.end;
        }
        if (f.allDay !== initial.allDay) {
            patch.all_day = f.allDay;
        }
    }
    if (model.unsupported === undefined && repeatKey(f) !== repeatKey(initial)) {
        patch.rrule = builtRrule(f, tz, model.untilOrig);
    }
    if (!sameSet(f.participants.map((p) => p.id), event.participant_ids)) {
        patch.participant_ids = f.participants.map((p) => p.id);
    }
    return patch;
}

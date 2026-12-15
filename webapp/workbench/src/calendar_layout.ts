// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Pure layout helpers for the calendar views (ADR-037, ADR-040). All-day events are floating dates (UTC midnights,
// exclusive end) and are matched to days by civil date, never shifted by zone.

import type {CalendarEvent, Occurrence} from './types';
import {addCivilDays, weekStart, zonedParts, zonedTime} from './tz';

const DAY_MS = 86400000;
const MINUTE_MS = 60000;
const MIN_VISUAL_MS = 15 * MINUTE_MS;

export type Cell = {y: number; m: number; d: number; startMs: number; inMonth: boolean};

// One timed event's slice of one day. start and end are clipped to the day; clippedStart and clippedEnd say whether
// the event actually begins before or ends after it.
export type Segment = {eventId: string; occStart: number; dayIndex: number; start: number; end: number; clippedStart: boolean; clippedEnd: boolean};

// An all-day event, or a timed one of 24h or more, spanning days startDayIndex..endDayIndex (inclusive).
export type AllDayItem = {eventId: string; occStart: number; startDayIndex: number; endDayIndex: number};

export type Placed<T> = T & {col: number; cols: number};

export type Chip = {eventId: string; occStart: number; allDay: boolean; start: number; end: number};

export type CellChips = {chips: Chip[]; more: number};

type EventsById = Record<string, CalendarEvent>;

const cmp = (a: string, b: string) => {
    if (a === b) {
        return 0;
    }
    return a < b ? -1 : 1;
};

const eventOf = (eventsById: EventsById, id: string): CalendarEvent | undefined => (Object.hasOwn(eventsById, id) ? eventsById[id] : undefined);

export function dayBounds(y: number, m: number, d: number, tz: string): {start: number; end: number} {
    const next = addCivilDays(y, m, d, 1);
    return {start: zonedTime(y, m, d, 0, 0, tz), end: zonedTime(next.y, next.m, next.d, 0, 0, tz)};
}

// The seven day-start instants of the zoned week containing dateMs, Monday first.
export function weekDays(dateMs: number, tz: string): number[] {
    const p = zonedParts(weekStart(dateMs, tz), tz);
    return Array.from({length: 7}, (_, i) => {
        const c = addCivilDays(p.y, p.m, p.d, i);
        return zonedTime(c.y, c.m, c.d, 0, 0, tz);
    });
}

// 42 cells starting on the Monday on or before the 1st of month m (1-12).
export function monthGrid(y: number, m: number, tz: string): Cell[] {
    const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
    return Array.from({length: 42}, (_, i) => {
        const c = addCivilDays(y, m, 1, i - lead);
        return {...c, startMs: zonedTime(c.y, c.m, c.d, 0, 0, tz), inMonth: c.y === y && c.m === m};
    });
}

type CivilDay = {key: number; start: number; end: number}; // key: the date as a UTC midnight

function civilDays(days: number[], tz: string): CivilDay[] {
    return days.map((ms) => {
        const p = zonedParts(ms, tz);
        return {key: Date.UTC(p.y, p.m - 1, p.d), ...dayBounds(p.y, p.m, p.d, tz)};
    });
}

const allDayEnd = (occ: Occurrence) => (occ.end_at > occ.start_at ? occ.end_at : occ.start_at + DAY_MS);
const allDayOverlaps = (occ: Occurrence, day: CivilDay) => day.key < allDayEnd(occ) && day.key + DAY_MS > occ.start_at;
const timedOverlaps = (occ: Occurrence, day: CivilDay) => occ.start_at < day.end && (occ.end_at > day.start || (occ.end_at === occ.start_at && occ.start_at >= day.start));

// Splits occurrences over the given days: short timed events into per-day segments, everything else into the all-day row.
export function daySegments(occurrences: Occurrence[], eventsById: EventsById, days: number[], tz: string): {segments: Segment[]; allDay: AllDayItem[]} {
    const cds = civilDays(days, tz);
    const segments: Segment[] = [];
    const allDay: AllDayItem[] = [];
    for (const occ of occurrences) {
        const event = eventOf(eventsById, occ.event_id);
        if (!event) {
            continue;
        }
        const isAllDay = event.all_day || occ.end_at - occ.start_at >= DAY_MS;
        const hit = event.all_day ? allDayOverlaps : timedOverlaps;
        const idx = cds.flatMap((cd, i) => (hit(occ, cd) ? [i] : []));
        if (idx.length === 0) {
            continue;
        }
        if (isAllDay) {
            allDay.push({eventId: occ.event_id, occStart: occ.start_at, startDayIndex: idx[0], endDayIndex: idx[idx.length - 1]});
            continue;
        }
        for (const i of idx) {
            segments.push({
                eventId: occ.event_id,
                occStart: occ.start_at,
                dayIndex: i,
                start: Math.max(occ.start_at, cds[i].start),
                end: Math.min(occ.end_at, cds[i].end),
                clippedStart: occ.start_at < cds[i].start,
                clippedEnd: occ.end_at > cds[i].end,
            });
        }
    }
    return {segments, allDay};
}

// Greedy column assignment inside clusters of transitively overlapping segments (ADR-040). Segments shorter than
// 15 minutes count as 15 minutes for overlap, matching their minimum height.
export function layoutColumns<T extends {eventId: string; start: number; end: number}>(segments: T[]): Array<Placed<T>> {
    const endOf = (s: T) => Math.max(s.end, s.start + MIN_VISUAL_MS);
    const sorted = [...segments].sort((a, b) => a.start - b.start || endOf(b) - endOf(a) || cmp(a.eventId, b.eventId));
    const out: Array<Placed<T>> = [];
    let cluster: Array<Placed<T>> = [];
    let lastEnds: number[] = [];
    let clusterEnd = -Infinity;
    const close = () => {
        cluster.forEach((p) => {
            p.cols = lastEnds.length;
        });
        out.push(...cluster);
        cluster = [];
        lastEnds = [];
    };
    for (const s of sorted) {
        if (s.start >= clusterEnd) {
            close();
        }
        let col = lastEnds.findIndex((e) => e <= s.start);
        if (col < 0) {
            col = lastEnds.length;
            lastEnds.push(0);
        }
        lastEnds[col] = endOf(s);
        clusterEnd = cluster.length === 0 ? endOf(s) : Math.max(clusterEnd, endOf(s));
        cluster.push({...s, col, cols: 0});
    }
    close();
    return out;
}

const noNegativeZero = (n: number) => (n === 0 ? 0 : n);

// Zone offset from UTC (ms, a whole number of minutes) in effect at the instant ms.
function offsetAt(ms: number, tz: string): number {
    const p = zonedParts(ms, tz);
    return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - (Math.floor(ms / MINUTE_MS) * MINUTE_MS);
}

// Rounds ms to the nearest step (half up). With tz the rounding is on the zone's wall clock, so zones with 30- or
// 45-minute offsets snap to local quarter hours; step must then be a whole number of minutes. It is done in the
// offset in effect at ms, so the repeated hour of a fall-back day keeps its own offset; if the result lands across
// a transition, the offset at the result is used when that wall time exists, and otherwise (a spring-forward gap)
// the result is the instant after the gap.
export function snap(ms: number, stepMs: number, tz?: string): number {
    if (!tz) {
        return noNegativeZero(Math.round(ms / stepMs) * stepMs);
    }
    const stepMin = stepMs / MINUTE_MS;
    if (!Number.isInteger(stepMin) || stepMin <= 0) {
        throw new RangeError('step must be a positive whole number of minutes');
    }
    const off = offsetAt(ms, tz);
    const wall = Math.round((ms + off) / stepMs) * stepMs;
    let result = wall - off;
    const off2 = offsetAt(result, tz);
    if (off2 !== off) {
        const other = wall - off2;
        if (offsetAt(other, tz) === off2) {
            result = other;
        }
    }
    return noNegativeZero(result);
}

// Per cell: all-day chips first, then by start; at most max, with the rest counted in more.
export function monthChips(occurrences: Occurrence[], eventsById: EventsById, cells: Cell[], tz: string, max = 3): CellChips[] {
    const cds = civilDays(cells.map((c) => c.startMs), tz);
    return cds.map((cd) => {
        const all: Chip[] = [];
        for (const occ of occurrences) {
            const event = eventOf(eventsById, occ.event_id);
            if (event && (event.all_day ? allDayOverlaps(occ, cd) : timedOverlaps(occ, cd))) {
                all.push({eventId: occ.event_id, occStart: occ.start_at, allDay: event.all_day, start: occ.start_at, end: occ.end_at});
            }
        }
        all.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start || cmp(a.eventId, b.eventId));
        return {chips: all.slice(0, max), more: Math.max(0, all.length - max)};
    });
}

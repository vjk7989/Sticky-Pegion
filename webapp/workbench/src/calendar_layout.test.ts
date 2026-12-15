// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {dayBounds, daySegments, layoutColumns, monthChips, monthGrid, snap, weekDays} from './calendar_layout';
import type {CalendarEvent, Occurrence} from './types';

const MIN = 60000;
const HOUR = 3600000;
const NY = 'America/New_York';
const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);

const ev = (id: string, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c', team_id: 't', title: id, description: '', location: '', start_at: 0, end_at: 0, all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});
const byId = (...events: CalendarEvent[]) => Object.fromEntries(events.map((e) => [e.id, e]));
const occOf = (e: CalendarEvent, start = e.start_at, end = e.end_at): Occurrence => ({event_id: e.id, start_at: start, end_at: end});

describe('dayBounds', () => {
    test('a normal day is 24 hours', () => {
        const b = dayBounds(2027, 6, 1, NY);
        expect(b).toEqual({start: utc(2027, 6, 1, 4), end: utc(2027, 6, 2, 4)});
    });

    test('New York spring-forward day has 23 hours and fall-back day has 25', () => {
        const spring = dayBounds(2027, 3, 14, NY);
        expect(spring.end - spring.start).toBe(23 * HOUR);
        const fall = dayBounds(2027, 11, 7, NY);
        expect(fall.end - fall.start).toBe(25 * HOUR);
    });

    test('the end is the start of the next civil day, across month and year ends', () => {
        expect(dayBounds(2026, 12, 31, 'UTC').end).toBe(utc(2027, 1, 1));
        expect(dayBounds(2027, 2, 28, 'UTC').end).toBe(utc(2027, 3, 1));
    });
});

describe('weekDays', () => {
    test('seven day starts, Monday first', () => {
        const days = weekDays(utc(2027, 2, 3, 15), 'UTC'); // a Wednesday
        expect(days).toHaveLength(7);
        expect(days[0]).toBe(utc(2027, 2, 1));
        expect(days[6]).toBe(utc(2027, 2, 7));
    });

    test('a Sunday belongs to the week that started the Monday before', () => {
        expect(weekDays(utc(2027, 2, 7, 12), 'UTC')[0]).toBe(utc(2027, 2, 1));
        expect(weekDays(utc(2027, 2, 8, 0), 'UTC')[0]).toBe(utc(2027, 2, 8));
    });

    test('uses the zone: the week of an instant that is still Sunday in New York', () => {
        // 2027-02-08 03:00Z is Sunday 22:00 in New York.
        const days = weekDays(utc(2027, 2, 8, 3), NY);
        expect(days[0]).toBe(utc(2027, 2, 1, 5));
        expect(days[6]).toBe(utc(2027, 2, 7, 5));
    });

    test('a week ending on the spring-forward Sunday still has seven zoned day starts', () => {
        const days = weekDays(utc(2027, 3, 12, 12), NY); // Mar 8 .. Mar 14
        expect(days).toHaveLength(7);
        expect(days[0]).toBe(utc(2027, 3, 8, 5));
        expect(days[6]).toBe(utc(2027, 3, 14, 5));
        const next = weekDays(utc(2027, 3, 16, 12), NY);
        expect(next[0] - days[6]).toBe(23 * HOUR);
    });
});

describe('monthGrid', () => {
    test('February 2027 starts on a Monday, so the first cell is the 1st', () => {
        const g = monthGrid(2027, 2, 'UTC');
        expect(g).toHaveLength(42);
        expect(g[0]).toMatchObject({y: 2027, m: 2, d: 1, inMonth: true, startMs: utc(2027, 2, 1)});
        expect(g.filter((c) => c.inMonth)).toHaveLength(28);
        expect(g[28]).toMatchObject({m: 3, d: 1, inMonth: false});
        expect(g[41]).toMatchObject({m: 3, d: 14});
    });

    test('a month starting on Sunday leads with six days of the previous month and needs six rows', () => {
        const g = monthGrid(2027, 8, 'UTC'); // Aug 1 2027 is a Sunday
        expect(g[0]).toMatchObject({m: 7, d: 26, inMonth: false});
        expect(g[6]).toMatchObject({m: 8, d: 1, inMonth: true});
        expect(g.filter((c) => c.inMonth)).toHaveLength(31);
        expect(g[36]).toMatchObject({m: 8, d: 31, inMonth: true}); // row six
    });

    test('January crosses the year boundary backwards and December forwards', () => {
        expect(monthGrid(2027, 1, 'UTC')[0]).toMatchObject({y: 2026, m: 12, d: 28, inMonth: false});
        expect(monthGrid(2026, 12, 'UTC')[41]).toMatchObject({y: 2027, m: 1});
    });

    test('cells are zoned day starts', () => {
        const g = monthGrid(2027, 3, NY);
        const mar14 = g.find((c) => c.m === 3 && c.d === 14)!;
        const mar15 = g.find((c) => c.m === 3 && c.d === 15)!;
        expect(mar15.startMs - mar14.startMs).toBe(23 * HOUR);
    });

    test('leap day is in the grid', () => {
        expect(monthGrid(2028, 2, 'UTC').filter((c) => c.inMonth)).toHaveLength(29);
    });
});

describe('daySegments', () => {
    const days = weekDays(utc(2027, 2, 3), 'UTC');

    test('a short timed event is one unclipped segment', () => {
        const e = ev('a', {start_at: utc(2027, 2, 2, 9), end_at: utc(2027, 2, 2, 10)});
        const r = daySegments([occOf(e)], byId(e), days, 'UTC');
        expect(r.allDay).toEqual([]);
        expect(r.segments).toEqual([{eventId: 'a', occStart: e.start_at, dayIndex: 1, start: e.start_at, end: e.end_at, clippedStart: false, clippedEnd: false}]);
    });

    test('an event over midnight splits into two clipped segments', () => {
        const e = ev('a', {start_at: utc(2027, 2, 2, 22), end_at: utc(2027, 2, 3, 2)});
        const {segments} = daySegments([occOf(e)], byId(e), days, 'UTC');
        expect(segments).toHaveLength(2);
        expect(segments[0]).toMatchObject({dayIndex: 1, start: e.start_at, end: utc(2027, 2, 3), clippedStart: false, clippedEnd: true});
        expect(segments[1]).toMatchObject({dayIndex: 2, start: utc(2027, 2, 3), end: e.end_at, clippedStart: true, clippedEnd: false});
    });

    test('an event ending exactly at midnight has no segment on the next day', () => {
        const e = ev('a', {start_at: utc(2027, 2, 2, 22), end_at: utc(2027, 2, 3)});
        expect(daySegments([occOf(e)], byId(e), days, 'UTC').segments.map((s) => s.dayIndex)).toEqual([1]);
    });

    test('events outside the shown days, and unknown event ids, are skipped', () => {
        const e = ev('a', {start_at: utc(2027, 3, 2, 9), end_at: utc(2027, 3, 2, 10)});
        const r = daySegments([occOf(e), {event_id: 'ghost', start_at: utc(2027, 2, 2, 9), end_at: utc(2027, 2, 2, 10)}], byId(e), days, 'UTC');
        expect(r).toEqual({segments: [], allDay: []});
    });

    test('an event id like __proto__ that is not an own key is skipped', () => {
        const r = daySegments([{event_id: '__proto__', start_at: utc(2027, 2, 2, 9), end_at: utc(2027, 2, 2, 10)}], byId(), days, 'UTC');
        expect(r.segments).toEqual([]);
    });

    test('a zero-length event at the start of a day gets a segment', () => {
        const e = ev('a', {start_at: utc(2027, 2, 2), end_at: utc(2027, 2, 2)});
        expect(daySegments([occOf(e)], byId(e), days, 'UTC').segments).toHaveLength(1);
    });

    test('a timed event of exactly 24h goes to the all-day row', () => {
        const e = ev('a', {start_at: utc(2027, 2, 2, 12), end_at: utc(2027, 2, 3, 12)});
        const r = daySegments([occOf(e)], byId(e), days, 'UTC');
        expect(r.segments).toEqual([]);
        expect(r.allDay).toEqual([{eventId: 'a', occStart: e.start_at, startDayIndex: 1, endDayIndex: 2}]);
    });

    test('a timed event of 23h59m stays in the grid', () => {
        const e = ev('a', {start_at: utc(2027, 2, 2, 12), end_at: utc(2027, 2, 3, 11, 59)});
        expect(daySegments([occOf(e)], byId(e), days, 'UTC').allDay).toEqual([]);
    });

    test('a multi-day timed event is clamped to the shown days', () => {
        const e = ev('a', {start_at: utc(2027, 1, 28, 12), end_at: utc(2027, 2, 3, 12)});
        const r = daySegments([occOf(e)], byId(e), days, 'UTC');
        expect(r.allDay).toEqual([{eventId: 'a', occStart: e.start_at, startDayIndex: 0, endDayIndex: 2}]);
    });

    test('an occurrence uses its own start and end, not the series event', () => {
        const e = ev('a', {start_at: utc(2027, 1, 1, 9), end_at: utc(2027, 1, 1, 10), rrule: 'FREQ=DAILY'});
        const o = occOf(e, utc(2027, 2, 4, 9), utc(2027, 2, 4, 10));
        const {segments} = daySegments([o], byId(e), days, 'UTC');
        expect(segments).toMatchObject([{dayIndex: 3, occStart: o.start_at}]);
    });

    test('segments clip to a 23-hour day (New York spring forward)', () => {
        const d = weekDays(utc(2027, 3, 14, 12), NY); // Mon Mar 8 .. Sun Mar 14
        const sunday = dayBounds(2027, 3, 14, NY);
        const e = ev('a', {start_at: sunday.start - (30 * MIN), end_at: sunday.end + (29 * MIN)}); // 23h59m
        const {segments} = daySegments([occOf(e)], byId(e), d, NY);
        expect(segments.map((s) => [s.dayIndex, s.end - s.start])).toEqual([[5, 30 * MIN], [6, 23 * HOUR]]);
        expect(segments[1]).toMatchObject({start: sunday.start, end: sunday.end, clippedStart: true, clippedEnd: true});
    });

    test('segments clip to a 25-hour day (New York fall back)', () => {
        const d = weekDays(utc(2027, 11, 7, 12), NY);
        const sunday = dayBounds(2027, 11, 7, NY);
        expect(sunday.end - sunday.start).toBe(25 * HOUR);
        const inner = ev('b', {start_at: sunday.start + (22 * HOUR), end_at: sunday.end + (30 * MIN)});
        const r = daySegments([occOf(inner)], byId(inner), d, NY);
        expect(r.segments).toHaveLength(1);
        expect(r.segments[0]).toMatchObject({dayIndex: 6, start: inner.start_at, end: sunday.end, clippedEnd: true});
        expect(r.segments[0].end - r.segments[0].start).toBe(3 * HOUR);
    });

    test('an all-day event is placed by UTC date and not shifted by the zone', () => {
        const e = ev('a', {all_day: true, start_at: utc(2027, 2, 2), end_at: utc(2027, 2, 4)}); // Feb 2-3
        for (const tz of [NY, 'Asia/Kathmandu', 'Pacific/Kiritimati', 'UTC']) {
            const d = weekDays(utc(2027, 2, 3, 12), tz);
            expect(daySegments([occOf(e)], byId(e), d, tz).allDay).toEqual([{eventId: 'a', occStart: e.start_at, startDayIndex: 1, endDayIndex: 2}]);
        }
    });

    test('a single all-day event covers one day (exclusive end)', () => {
        const e = ev('a', {all_day: true, start_at: utc(2027, 2, 2), end_at: utc(2027, 2, 3)});
        expect(daySegments([occOf(e)], byId(e), days, 'UTC').allDay).toMatchObject([{startDayIndex: 1, endDayIndex: 1}]);
    });

    test('an all-day event across a month boundary is clamped to the shown days', () => {
        const d = weekDays(utc(2027, 3, 1), 'UTC'); // Mar 1-7
        const e = ev('a', {all_day: true, start_at: utc(2027, 2, 27), end_at: utc(2027, 3, 3)}); // through Mar 2
        expect(daySegments([occOf(e)], byId(e), d, 'UTC').allDay).toEqual([{eventId: 'a', occStart: e.start_at, startDayIndex: 0, endDayIndex: 1}]);
        const gone = ev('g', {all_day: true, start_at: utc(2027, 2, 27), end_at: utc(2027, 3, 1)});
        expect(daySegments([occOf(gone)], byId(gone), d, 'UTC').allDay).toEqual([]);
    });
});

describe('layoutColumns', () => {
    const seg = (eventId: string, startMin: number, endMin: number) => ({eventId, start: startMin * MIN, end: endMin * MIN});
    const cols = (placed: ReturnType<typeof layoutColumns>) => Object.fromEntries(placed.map((p) => [p.eventId, [p.col, p.cols]]));

    test('an empty input gives an empty output', () => {
        expect(layoutColumns([])).toEqual([]);
    });

    test('segments that do not overlap each get one column', () => {
        expect(cols(layoutColumns([seg('a', 0, 60), seg('b', 60, 120), seg('c', 200, 260)]))).toEqual({a: [0, 1], b: [0, 1], c: [0, 1]});
    });

    test('A overlaps B, B overlaps C, A does not overlap C: two columns, C reuses column 0', () => {
        const r = layoutColumns([seg('a', 0, 60), seg('b', 30, 120), seg('c', 90, 150)]);
        expect(cols(r)).toEqual({a: [0, 2], b: [1, 2], c: [0, 2]});
    });

    test('identical starts: the longer first, then by id', () => {
        const r = layoutColumns([seg('c', 0, 30), seg('b', 0, 60), seg('a', 0, 60)]);
        expect(r.map((p) => p.eventId)).toEqual(['a', 'b', 'c']);
        expect(cols(r)).toEqual({a: [0, 3], b: [1, 3], c: [2, 3]});
    });

    test('a 5-minute event counts as 15 minutes for overlap', () => {
        // b starts 10 minutes after a: with a real 5-minute end they would not overlap.
        expect(cols(layoutColumns([seg('a', 0, 5), seg('b', 10, 40)]))).toEqual({a: [0, 2], b: [1, 2]});
        expect(cols(layoutColumns([seg('a', 0, 5), seg('b', 15, 40)]))).toEqual({a: [0, 1], b: [0, 1]});
    });

    test('a zero-length segment is given the minimum height', () => {
        expect(cols(layoutColumns([seg('a', 0, 0), seg('b', 14, 60)]))).toEqual({a: [0, 2], b: [1, 2]});
    });

    test('separate clusters get their own column counts', () => {
        const r = layoutColumns([seg('a', 0, 60), seg('b', 0, 60), seg('c', 120, 180)]);
        expect(cols(r)).toEqual({a: [0, 2], b: [1, 2], c: [0, 1]});
    });

    test('a long segment keeps a cluster together while later ones reuse freed columns', () => {
        const r = layoutColumns([seg('long', 0, 300), seg('a', 10, 60), seg('b', 70, 120), seg('c', 130, 200)]);
        expect(cols(r)).toEqual({long: [0, 2], a: [1, 2], b: [1, 2], c: [1, 2]});
    });

    test('keeps extra fields and does not mutate the input', () => {
        const input = [{...seg('a', 0, 60), dayIndex: 3}, {...seg('b', 30, 90), dayIndex: 3}];
        const copy = JSON.parse(JSON.stringify(input));
        const r = layoutColumns(input);
        expect(r[0].dayIndex).toBe(3);
        expect(input).toEqual(copy);
    });
});

describe('snap', () => {
    test('without a zone it rounds epoch time to the step', () => {
        expect(snap(utc(2027, 1, 1, 10, 7), 15 * MIN)).toBe(utc(2027, 1, 1, 10, 0));
        expect(snap(utc(2027, 1, 1, 10, 8), 15 * MIN)).toBe(utc(2027, 1, 1, 10, 15));
    });

    test('with a zone it rounds on the wall clock', () => {
        expect(snap(utc(2027, 1, 1, 15, 7), 15 * MIN, NY)).toBe(utc(2027, 1, 1, 15, 0));
        expect(snap(utc(2027, 1, 1, 15, 8), 15 * MIN, NY)).toBe(utc(2027, 1, 1, 15, 15));
    });

    test('Asia/Kathmandu (+05:45) snaps to local quarter hours', () => {
        // 00:00Z is 05:45 local; 00:07Z is 05:52 -> 05:45; 00:08Z is 05:53 -> 06:00 local = 00:15Z.
        expect(snap(utc(2027, 1, 1, 0, 7), 15 * MIN, 'Asia/Kathmandu')).toBe(utc(2027, 1, 1, 0, 0));
        expect(snap(utc(2027, 1, 1, 0, 8), 15 * MIN, 'Asia/Kathmandu')).toBe(utc(2027, 1, 1, 0, 15));
    });

    test('Asia/Kathmandu with an hourly step snaps to the local hour, not the UTC hour', () => {
        // 00:10Z is 05:55 local -> 06:00 local = 00:15Z. UTC-hour snapping would give 00:00Z.
        expect(snap(utc(2027, 1, 1, 0, 10), HOUR, 'Asia/Kathmandu')).toBe(utc(2027, 1, 1, 0, 15));
        expect(snap(utc(2027, 1, 1, 0, 10), HOUR)).toBe(utc(2027, 1, 1, 0, 0));
    });

    test('rounding up past midnight lands on the next local day', () => {
        const justBefore = utc(2027, 1, 2, 4, 55); // 23:55 in New York on Jan 1
        expect(snap(justBefore, 15 * MIN, NY)).toBe(utc(2027, 1, 2, 5, 0));
    });

    test('seconds count toward the rounding', () => {
        expect(snap(utc(2027, 1, 1, 10, 7) + 31000, 15 * MIN, 'UTC')).toBe(utc(2027, 1, 1, 10, 15));
    });

    test('an exact step is unchanged', () => {
        expect(snap(utc(2027, 1, 1, 10, 30), 15 * MIN, 'Asia/Kathmandu')).toBe(utc(2027, 1, 1, 10, 30));
    });
});

describe('monthChips', () => {
    const cells = monthGrid(2027, 2, 'UTC');
    const dayIdx = (d: number) => cells.findIndex((c) => c.m === 2 && c.d === d);

    test('every cell gets an entry; empty cells have no chips', () => {
        const r = monthChips([], {}, cells, 'UTC');
        expect(r).toHaveLength(42);
        expect(r.every((c) => c.chips.length === 0 && c.more === 0)).toBe(true);
    });

    test('chips are sorted all-day first, then by start', () => {
        const a = ev('a', {start_at: utc(2027, 2, 10, 15), end_at: utc(2027, 2, 10, 16)});
        const b = ev('b', {start_at: utc(2027, 2, 10, 9), end_at: utc(2027, 2, 10, 10)});
        const c = ev('c', {all_day: true, start_at: utc(2027, 2, 10), end_at: utc(2027, 2, 11)});
        const r = monthChips([occOf(a), occOf(b), occOf(c)], byId(a, b, c), cells, 'UTC');
        expect(r[dayIdx(10)].chips.map((x) => x.eventId)).toEqual(['c', 'b', 'a']);
        expect(r[dayIdx(10)].more).toBe(0);
    });

    test('at most three chips, with the rest counted in more', () => {
        const events = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ev(id, {start_at: utc(2027, 2, 10, 8 + i), end_at: utc(2027, 2, 10, 9 + i)}));
        const r = monthChips(events.map((e) => occOf(e)), byId(...events), cells, 'UTC');
        expect(r[dayIdx(10)].chips.map((x) => x.eventId)).toEqual(['a', 'b', 'c']);
        expect(r[dayIdx(10)].more).toBe(2);
        expect(r[dayIdx(11)]).toEqual({chips: [], more: 0});
    });

    test('max is configurable', () => {
        const events = ['a', 'b'].map((id, i) => ev(id, {start_at: utc(2027, 2, 10, 8 + i), end_at: utc(2027, 2, 10, 9 + i)}));
        const r = monthChips(events.map((e) => occOf(e)), byId(...events), cells, 'UTC', 1);
        expect(r[dayIdx(10)]).toMatchObject({more: 1});
        expect(r[dayIdx(10)].chips).toHaveLength(1);
    });

    test('a multi-day event shows on each day it touches; an all-day end is exclusive', () => {
        const timed = ev('t', {start_at: utc(2027, 2, 10, 22), end_at: utc(2027, 2, 12, 2)});
        const allDay = ev('d', {all_day: true, start_at: utc(2027, 2, 20), end_at: utc(2027, 2, 22)});
        const r = monthChips([occOf(timed), occOf(allDay)], byId(timed, allDay), cells, 'UTC');
        expect([10, 11, 12, 13].map((d) => r[dayIdx(d)].chips.length)).toEqual([1, 1, 1, 0]);
        expect([19, 20, 21, 22].map((d) => r[dayIdx(d)].chips.length)).toEqual([0, 1, 1, 0]);
    });

    test('an all-day event is not shifted by the zone', () => {
        const tz = 'Pacific/Kiritimati'; // +14
        const grid = monthGrid(2027, 2, tz);
        const e = ev('d', {all_day: true, start_at: utc(2027, 2, 10), end_at: utc(2027, 2, 11)});
        const r = monthChips([occOf(e)], byId(e), grid, tz);
        const hits = grid.flatMap((c, i) => (r[i].chips.length ? [`${c.m}-${c.d}`] : []));
        expect(hits).toEqual(['2-10']);
    });

    test('a timed event lands on the zoned day, and unknown events are skipped', () => {
        const grid = monthGrid(2027, 2, NY);
        const e = ev('a', {start_at: utc(2027, 2, 11, 3), end_at: utc(2027, 2, 11, 4)}); // Feb 10 22:00 in New York
        const r = monthChips([occOf(e), {event_id: 'ghost', start_at: e.start_at, end_at: e.end_at}], byId(e), grid, NY);
        const hits = grid.flatMap((c, i) => (r[i].chips.length ? [`${c.m}-${c.d}`] : []));
        expect(hits).toEqual(['2-10']);
    });

    test('a chip carries the occurrence start, so recurring instances stay distinct', () => {
        const e = ev('a', {start_at: utc(2027, 1, 1, 9), end_at: utc(2027, 1, 1, 10), rrule: 'FREQ=DAILY'});
        const o = occOf(e, utc(2027, 2, 10, 9), utc(2027, 2, 10, 10));
        const r = monthChips([o], byId(e), cells, 'UTC');
        expect(r[dayIdx(10)].chips).toEqual([{eventId: 'a', occStart: o.start_at, allDay: false, start: o.start_at, end: o.end_at}]);
    });
});

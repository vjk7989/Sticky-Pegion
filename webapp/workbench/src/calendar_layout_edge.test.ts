// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for the calendar layout helpers (H6.10, ADR-037, ADR-040).

import {dayBounds, daySegments, layoutColumns, monthChips, monthGrid, snap, weekDays} from './calendar_layout';
import type {CalendarEvent, Occurrence} from './types';
import {zonedParts} from './tz';

const MIN = 60000;
const HOUR = 3600000;
const DAY = 86400000;
const NY = 'America/New_York';
const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);

const ev = (id: string, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c', team_id: 't', title: id, description: '', location: '', start_at: 0, end_at: 0, all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});
const byId = (...events: CalendarEvent[]) => Object.fromEntries(events.map((e) => [e.id, e]));
const occ = (id: string, start: number, end: number): Occurrence => ({event_id: id, start_at: start, end_at: end});
const seg = (eventId: string, start: number, end: number) => ({eventId, start, end});

// Deterministic PRNG (mulberry32) so shuffles and random inputs are reproducible.
function rng(seed: number) {
    let a = seed;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
function shuffle<T>(arr: T[], rand: () => number): T[] {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

const effEnd = (s: {start: number; end: number}) => Math.max(s.end, s.start + (15 * MIN));

// Maximum number of segments visually overlapping at one instant (half-open, effective end).
function maxDepth(segs: Array<{start: number; end: number}>): number {
    const pts: Array<[number, number]> = [];
    segs.forEach((s) => {
        pts.push([s.start, 1], [effEnd(s), -1]);
    });
    pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]); // ends before starts at the same instant
    let cur = 0;
    let best = 0;
    pts.forEach(([, d]) => {
        cur += d;
        best = Math.max(best, cur);
    });
    return best;
}

describe('layoutColumns edge cases', () => {
    test('20 events that all overlap get 20 distinct columns', () => {
        const segs = Array.from({length: 20}, (_, i) => seg(`e${String(i).padStart(2, '0')}`, i * MIN, HOUR * 5));
        const out = layoutColumns(segs);
        expect(out).toHaveLength(20);
        expect(new Set(out.map((p) => p.col)).size).toBe(20);
        expect(out.every((p) => p.cols === 20)).toBe(true);
        expect(Math.max(...out.map((p) => p.col))).toBe(19);
    });

    test('a long chain A-B-C-... where A does not overlap C uses only 2 columns (max overlap depth)', () => {
        const segs = Array.from({length: 12}, (_, i) => seg(`c${String(i).padStart(2, '0')}`, i * 30 * MIN, (i * 30 * MIN) + HOUR));
        const out = layoutColumns(segs);
        expect(maxDepth(segs)).toBe(2);
        expect(out.every((p) => p.cols === 2)).toBe(true); // one cluster
        expect(out.map((p) => p.col)).toEqual([0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]);
    });

    test('random inputs: columns per cluster equal max overlap depth, and no overlapping pair shares a column', () => {
        const rand = rng(42);
        for (let round = 0; round < 50; round++) {
            const segs = Array.from({length: 30}, (_, i) => {
                const start = Math.floor(rand() * 96) * 15 * MIN;
                const len = Math.floor(rand() * 12) * 10 * MIN; // includes zero-length and sub-15-minute
                return seg(`r${i}`, start, start + len);
            });
            const out = layoutColumns(segs);
            expect(out).toHaveLength(30);

            // Rebuild clusters from output order: a new cluster starts when cols changes or a start passes the running end.
            const clusters: Array<typeof out> = [];
            let end = -Infinity;
            out.forEach((p) => {
                if (p.start >= end) {
                    clusters.push([]);
                    end = -Infinity;
                }
                clusters[clusters.length - 1].push(p);
                end = Math.max(end, effEnd(p));
            });
            clusters.forEach((c) => {
                const cols = c[0].cols;
                expect(c.every((p) => p.cols === cols)).toBe(true);
                expect(cols).toBe(maxDepth(c));
                expect(c.every((p) => p.col >= 0 && p.col < cols)).toBe(true);
            });
            for (let i = 0; i < out.length; i++) {
                for (let j = i + 1; j < out.length; j++) {
                    const a = out[i];
                    const b = out[j];
                    if (a.start < effEnd(b) && b.start < effEnd(a)) {
                        expect(a.col).not.toBe(b.col);
                    }
                }
            }
        }
    });

    test('events that only touch (end == start) are separate clusters with one column each', () => {
        const out = layoutColumns([seg('a', 0, HOUR), seg('b', HOUR, 2 * HOUR), seg('c', 2 * HOUR, 3 * HOUR)]);
        expect(out.map((p) => [p.eventId, p.col, p.cols])).toEqual([['a', 0, 1], ['b', 0, 1], ['c', 0, 1]]);
    });

    test('two 5-minute events 10 minutes apart overlap visually and get 2 columns', () => {
        const out = layoutColumns([seg('a', 0, 5 * MIN), seg('b', 10 * MIN, 15 * MIN)]);
        expect(out.map((p) => [p.eventId, p.col, p.cols])).toEqual([['a', 0, 2], ['b', 1, 2]]);
    });

    test('two 5-minute events exactly 15 minutes apart do not overlap', () => {
        const out = layoutColumns([seg('a', 0, 5 * MIN), seg('b', 15 * MIN, 20 * MIN)]);
        expect(out.map((p) => [p.col, p.cols])).toEqual([[0, 1], [0, 1]]);
    });

    test('a zero-length event occupies 15 minutes for overlap', () => {
        const out = layoutColumns([seg('z', HOUR, HOUR), seg('a', HOUR + (14 * MIN), HOUR + (20 * MIN))]);
        expect(out.map((p) => [p.eventId, p.col, p.cols])).toEqual([['z', 0, 2], ['a', 1, 2]]);
        const apart = layoutColumns([seg('z', HOUR, HOUR), seg('a', HOUR + (15 * MIN), HOUR + (20 * MIN))]);
        expect(apart.map((p) => p.cols)).toEqual([1, 1]);
    });

    test('identical start and end with different ids are ordered by id', () => {
        const out = layoutColumns([seg('c', 0, HOUR), seg('a', 0, HOUR), seg('b', 0, HOUR)]);
        expect(out.map((p) => [p.eventId, p.col])).toEqual([['a', 0], ['b', 1], ['c', 2]]);
    });

    test('ids compare by code unit, not locale (uppercase before lowercase)', () => {
        const out = layoutColumns([seg('b', 0, HOUR), seg('B', 0, HOUR), seg('a', 0, HOUR)]);
        expect(out.map((p) => p.eventId)).toEqual(['B', 'a', 'b']);
    });

    test('input order does not change the output (shuffled permutations)', () => {
        const base = [
            seg('a', 0, HOUR), seg('b', 0, 2 * HOUR), seg('c', 30 * MIN, 90 * MIN), seg('d', HOUR, HOUR),
            seg('e', HOUR, 3 * HOUR), seg('f', 2 * HOUR, (2 * HOUR) + (5 * MIN)), seg('g', 5 * HOUR, 6 * HOUR),
            seg('h', 5 * HOUR, 6 * HOUR), seg('i', (5 * HOUR) + (30 * MIN), 7 * HOUR),
        ];
        const expected = layoutColumns(base);
        const rand = rng(7);
        for (let k = 0; k < 40; k++) {
            expect(layoutColumns(shuffle(base, rand))).toEqual(expected);
        }
    });

    test('2000 segments are laid out in under 200 ms', () => {
        const rand = rng(1);
        const segs = Array.from({length: 2000}, (_, i) => {
            const start = Math.floor(rand() * 7 * 96) * 15 * MIN;
            return seg(`p${i}`, start, start + ((1 + Math.floor(rand() * 8)) * 15 * MIN));
        });
        layoutColumns(segs.slice(0, 50)); // warm up
        const t0 = performance.now();
        const out = layoutColumns(segs);
        const elapsed = performance.now() - t0;
        expect(out).toHaveLength(2000);
        expect(elapsed).toBeLessThan(200);
    });

    test('2000 segments that all overlap are laid out in under 200 ms', () => {
        const segs = Array.from({length: 2000}, (_, i) => seg(`q${i}`, i, DAY));
        const t0 = performance.now();
        const out = layoutColumns(segs);
        expect(performance.now() - t0).toBeLessThan(200);
        expect(out[0].cols).toBe(2000);
    });
});

describe('daySegments edge cases', () => {
    const week = weekDays(utc(2027, 2, 3, 12), 'UTC'); // Mon 2027-02-01 .. Sun 2027-02-07

    test('a timed event of exactly 24h goes to the all-day row; 23h59m is split into two segments', () => {
        const e = ev('e');
        const r24 = daySegments([occ('e', utc(2027, 2, 3, 10), utc(2027, 2, 4, 10))], byId(e), week, 'UTC');
        expect(r24.segments).toEqual([]);
        expect(r24.allDay).toEqual([{eventId: 'e', occStart: utc(2027, 2, 3, 10), startDayIndex: 2, endDayIndex: 3}]);

        const r23 = daySegments([occ('e', utc(2027, 2, 3, 10), utc(2027, 2, 4, 9, 59))], byId(e), week, 'UTC');
        expect(r23.allDay).toEqual([]);
        expect(r23.segments.map((s) => [s.dayIndex, s.start, s.end, s.clippedStart, s.clippedEnd])).toEqual([
            [2, utc(2027, 2, 3, 10), utc(2027, 2, 4), false, true],
            [3, utc(2027, 2, 4), utc(2027, 2, 4, 9, 59), true, false],
        ]);
    });

    test('25-hour DST day: a 24.5h event from local 00:00 fits in the one day but goes to the all-day row', () => {
        // 2027-11-07 is the New York fall-back day (25 hours). Local midnight = 04:00Z.
        const days = weekDays(utc(2027, 11, 7, 12), NY); // Mon Nov 1 .. Sun Nov 7
        const start = utc(2027, 11, 7, 4);
        const end = start + (24.5 * HOUR); // 23:30 EST on Nov 7, still the same civil day
        const b = dayBounds(2027, 11, 7, NY);
        expect(end).toBeLessThan(b.end);
        const r = daySegments([occ('e', start, end)], byId(ev('e')), days, NY);
        expect(r.segments).toEqual([]);
        expect(r.allDay).toEqual([{eventId: 'e', occStart: start, startDayIndex: 6, endDayIndex: 6}]);
    });

    test('a timed event from before the visible week to after it is clamped to the first and last day', () => {
        const r = daySegments([occ('e', utc(2027, 1, 20), utc(2027, 2, 20))], byId(ev('e')), week, 'UTC');
        expect(r.segments).toEqual([]);
        expect(r.allDay).toEqual([{eventId: 'e', occStart: utc(2027, 1, 20), startDayIndex: 0, endDayIndex: 6}]);
    });

    test('an all-day event from before the visible week to after it is clamped to 0..6', () => {
        const e = ev('a', {all_day: true});
        const r = daySegments([occ('a', utc(2027, 1, 25), utc(2027, 2, 10))], byId(e), week, NY);
        expect(r.allDay).toEqual([{eventId: 'a', occStart: utc(2027, 1, 25), startDayIndex: 0, endDayIndex: 6}]);
    });

    test('an all-day event with end == start + 1 day covers exactly one cell, in any zone', () => {
        const e = ev('a', {all_day: true});
        for (const tz of ['UTC', NY, 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
            const days = weekDays(utc(2027, 2, 3, 12), tz);
            const r = daySegments([occ('a', utc(2027, 2, 3), utc(2027, 2, 4))], byId(e), days, tz);
            expect(r.allDay).toEqual([{eventId: 'a', occStart: utc(2027, 2, 3), startDayIndex: 2, endDayIndex: 2}]);
        }
    });

    test('an all-day event with end <= start is treated as one day', () => {
        const e = ev('a', {all_day: true});
        const r = daySegments([occ('a', utc(2027, 2, 3), utc(2027, 2, 3)), occ('a', utc(2027, 2, 5), utc(2027, 2, 1))], byId(e), week, 'UTC');
        expect(r.allDay.map((a) => [a.startDayIndex, a.endDayIndex])).toEqual([[2, 2], [4, 4]]);
    });

    test('an all-day event whose start is not a UTC midnight (bad data) does not throw', () => {
        const e = ev('a', {all_day: true});
        const run = () => daySegments([occ('a', utc(2027, 2, 3, 12), utc(2027, 2, 4, 12))], byId(e), week, 'UTC');
        expect(run).not.toThrow();

        // The 24h span touches two civil dates, so it covers two cells.
        expect(run().allDay).toEqual([{eventId: 'a', occStart: utc(2027, 2, 3, 12), startDayIndex: 2, endDayIndex: 3}]);
        expect(run().segments).toEqual([]);
    });

    test('an occurrence with an unknown event id is skipped; known ones still show', () => {
        const r = daySegments([occ('ghost', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10)), occ('e', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], byId(ev('e')), week, 'UTC');
        expect(r.segments.map((s) => s.eventId)).toEqual(['e']);
        expect(r.allDay).toEqual([]);
    });

    test('empty occurrences and empty days give empty output', () => {
        expect(daySegments([], byId(ev('e')), week, 'UTC')).toEqual({segments: [], allDay: []});
        expect(daySegments([occ('e', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], byId(ev('e')), [], 'UTC')).toEqual({segments: [], allDay: []});
    });

    test('Pacific/Kiritimati (+14): a timed event lands on the local day', () => {
        const tz = 'Pacific/Kiritimati';
        const days = weekDays(utc(2027, 2, 3, 0), tz); // Wed Feb 3 14:00 local
        expect(days[0]).toBe(utc(2027, 1, 31, 10)); // local Mon Feb 1 00:00
        // 2027-02-02 10:30Z = Wed Feb 3 00:30 local.
        const r = daySegments([occ('e', utc(2027, 2, 2, 10, 30), utc(2027, 2, 2, 11, 30))], byId(ev('e')), days, tz);
        expect(r.segments.map((s) => [s.dayIndex, s.clippedStart, s.clippedEnd])).toEqual([[2, false, false]]);

        // 2027-02-02 09:30..10:30Z crosses local midnight Tue->Wed.
        const x = daySegments([occ('e', utc(2027, 2, 2, 9, 30), utc(2027, 2, 2, 10, 30))], byId(ev('e')), days, tz);
        expect(x.segments.map((s) => [s.dayIndex, s.start, s.end])).toEqual([
            [1, utc(2027, 2, 2, 9, 30), utc(2027, 2, 2, 10)],
            [2, utc(2027, 2, 2, 10), utc(2027, 2, 2, 10, 30)],
        ]);
    });

    test('Pacific/Pago_Pago (-11): a timed event lands on the local day', () => {
        const tz = 'Pacific/Pago_Pago';
        const days = weekDays(utc(2027, 2, 3, 12), tz); // Wed Feb 3 01:00 local
        expect(days[0]).toBe(utc(2027, 2, 1, 11));

        // 2027-02-04 10:00Z = Wed Feb 3 23:00 local.
        const r = daySegments([occ('e', utc(2027, 2, 4, 10), utc(2027, 2, 4, 10, 45))], byId(ev('e')), days, tz);
        expect(r.segments.map((s) => [s.dayIndex, s.clippedEnd])).toEqual([[2, false]]);
    });

    test('a cross-midnight event at the end of the visible range yields only the visible part', () => {
        const r = daySegments([occ('e', utc(2027, 2, 7, 23), utc(2027, 2, 8, 1))], byId(ev('e')), week, 'UTC');
        expect(r.allDay).toEqual([]);
        expect(r.segments).toEqual([{eventId: 'e', occStart: utc(2027, 2, 7, 23), dayIndex: 6, start: utc(2027, 2, 7, 23), end: utc(2027, 2, 8), clippedStart: false, clippedEnd: true}]);
    });

    test('a cross-midnight event at the start of the visible range yields only the visible part', () => {
        const r = daySegments([occ('e', utc(2027, 1, 31, 23), utc(2027, 2, 1, 1))], byId(ev('e')), week, 'UTC');
        expect(r.segments.map((s) => [s.dayIndex, s.start, s.end, s.clippedStart, s.clippedEnd])).toEqual([[0, utc(2027, 2, 1), utc(2027, 2, 1, 1), true, false]]);
    });

    test('a zero-length event exactly at the end of the visible range is not shown', () => {
        const r = daySegments([occ('e', utc(2027, 2, 8), utc(2027, 2, 8))], byId(ev('e')), week, 'UTC');
        expect(r).toEqual({segments: [], allDay: []});
    });
});

describe('monthGrid edge cases', () => {
    const civilKey = (c: {y: number; m: number; d: number}) => Date.UTC(c.y, c.m - 1, c.d);

    test('months whose 1st is a Monday start with the 1st, in the month', () => {
        const mondays: Array<[number, number]> = [];
        for (const y of [2027, 2028]) {
            for (let m = 1; m <= 12; m++) {
                if (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() === 1) {
                    mondays.push([y, m]);
                }
            }
        }
        expect(mondays).toEqual(expect.arrayContaining([[2027, 2], [2027, 3], [2027, 11], [2028, 5]]));
        mondays.forEach(([y, m]) => {
            const g = monthGrid(y, m, NY);
            expect(g[0]).toMatchObject({y, m, d: 1, inMonth: true});
        });
    });

    test('every month of 2027 and 2028: 42 consecutive civil days from a Monday, no duplicates, zoned starts', () => {
        for (const tz of [NY, 'Europe/London', 'Pacific/Kiritimati']) {
            for (const y of [2027, 2028]) {
                for (let m = 1; m <= 12; m++) {
                    const g = monthGrid(y, m, tz);
                    expect(g).toHaveLength(42);
                    expect(new Date(civilKey(g[0])).getUTCDay()).toBe(1);
                    expect(new Set(g.map(civilKey)).size).toBe(42);
                    expect(new Set(g.map((c) => c.startMs)).size).toBe(42);
                    g.forEach((c, i) => {
                        if (i > 0) {
                            expect(civilKey(c) - civilKey(g[i - 1])).toBe(DAY);
                        }
                        const b = dayBounds(c.y, c.m, c.d, tz);
                        expect(c.startMs).toBe(b.start);
                        if (i < 41) {
                            expect(b.end).toBe(g[i + 1].startMs);
                        }
                        expect(c.inMonth).toBe(c.y === y && c.m === m);
                    });
                    expect(g.filter((c) => c.inMonth)).toHaveLength(new Date(Date.UTC(y, m, 0)).getUTCDate());
                }
            }
        }
    });
});

describe('weekDays edge cases', () => {
    test('a week with a mid-week spring-forward (Asia/Jerusalem, Fri 2027-03-26) has one 23h gap', () => {
        const tz = 'Asia/Jerusalem';
        const days = weekDays(utc(2027, 3, 24, 12), tz);
        days.forEach((ms) => {
            expect(zonedParts(ms, tz)).toMatchObject({h: 0, mi: 0});
        });
        const gaps = days.slice(1).map((d, i) => (d - days[i]) / HOUR);
        expect(gaps).toEqual([24, 24, 24, 24, 23, 24]);
    });

    test('a week with a mid-week fall-back at midnight (Africa/Cairo, end of Thu 2027-10-28) has one 25h gap', () => {
        const tz = 'Africa/Cairo';
        const days = weekDays(utc(2027, 10, 27, 12), tz);
        days.forEach((ms) => {
            expect(zonedParts(ms, tz)).toMatchObject({h: 0, mi: 0});
        });
        const gaps = days.slice(1).map((d, i) => (d - days[i]) / HOUR);
        expect(gaps).toEqual([24, 24, 24, 25, 24, 24]);
    });

    test('New York: the gap from the spring-forward Sunday to the next Monday is 23h', () => {
        const days = weekDays(utc(2027, 3, 12, 12), NY);
        const next = weekDays(utc(2027, 3, 16, 12), NY);
        expect(next[0] - days[6]).toBe(23 * HOUR);
        days.concat(next).forEach((ms) => {
            expect(zonedParts(ms, NY)).toMatchObject({h: 0, mi: 0});
        });
    });
});

describe('snap edge cases', () => {
    const STEP = 15 * MIN;

    test('a half-way value rounds up, without and with a zone', () => {
        expect(snap(7.5 * MIN, STEP)).toBe(STEP);
        expect(snap(utc(2027, 2, 3, 10, 7) + 30000, STEP, 'UTC')).toBe(utc(2027, 2, 3, 10, 15));
        expect(snap(utc(2027, 6, 3, 10, 7) + 30000, STEP, NY)).toBe(utc(2027, 6, 3, 10, 15));
    });

    test('a value exactly on a step is unchanged', () => {
        expect(snap(utc(2027, 2, 3, 10, 45), STEP)).toBe(utc(2027, 2, 3, 10, 45));
        expect(snap(utc(2027, 2, 3, 10, 45), STEP, NY)).toBe(utc(2027, 2, 3, 10, 45));
        expect(snap(0, STEP, 'UTC')).toBe(0);
    });

    test('negative ms rounds half up (toward +infinity)', () => {
        expect(snap(-22.5 * MIN, STEP)).toBe(-STEP);
        expect(snap(-8 * MIN, STEP)).toBe(-STEP);
        expect(snap(-22.5 * MIN, STEP, 'UTC')).toBe(-STEP);
        expect(snap(-8 * MIN, STEP, 'UTC')).toBe(-STEP);
        expect(snap(-7.5 * MIN, STEP, 'UTC')).toBe(0);

        // Never -0, with or without a zone.
        expect(Object.is(snap(-7.5 * MIN, STEP), 0)).toBe(true);
        expect(Object.is(snap(-7.5 * MIN, STEP, 'UTC'), 0)).toBe(true);
    });

    test('with a zone, rounding up past midnight lands on the next local day (month and year end)', () => {
        expect(snap(utc(2027, 12, 31, 23, 53), STEP, 'UTC')).toBe(utc(2028, 1, 1));

        // 2027-01-31 23:55 EST = 2027-02-01 04:55Z.
        expect(snap(utc(2027, 2, 1, 4, 55), STEP, NY)).toBe(utc(2027, 2, 1, 5));
    });

    test('with a zone in the spring-forward gap: 01:55 EST snaps to 03:00 EDT (07:00Z, 5 real minutes later)', () => {
        const r = snap(utc(2027, 3, 14, 6, 55), STEP, NY);
        expect(r).toBe(utc(2027, 3, 14, 7));
        expect(zonedParts(r, NY)).toMatchObject({h: 3, mi: 0});
    });

    test('with a zone in the fall-back repeated hour, the second 01:52 (EST) snaps to the nearby 01:45 EST', () => {
        // 06:52Z = 01:52 EST (second pass). The nearest wall-clock quarter is 01:45 EST = 06:45Z.
        expect(snap(utc(2027, 11, 7, 6, 52), STEP, NY)).toBe(utc(2027, 11, 7, 6, 45));
    });

    test('with a zone in the fall-back repeated hour, the first 01:52 (EDT) snaps to 01:45 EDT', () => {
        expect(snap(utc(2027, 11, 7, 5, 52), STEP, NY)).toBe(utc(2027, 11, 7, 5, 45));
    });

    test('a step that is not a positive whole number of minutes with a zone throws a RangeError', () => {
        const ms = utc(2027, 2, 3, 0, 1);
        expect(() => snap(ms, 90000, 'UTC')).toThrow(RangeError);
        expect(() => snap(ms, 30000, 'UTC')).toThrow(RangeError);
        expect(() => snap(ms, 0, 'UTC')).toThrow(RangeError);
        expect(() => snap(ms, -STEP, 'UTC')).toThrow(RangeError);
        expect(() => snap(ms, NaN, 'UTC')).toThrow(RangeError);

        // Without a zone any positive step works, as before.
        expect(snap(ms, 90000)).toBe(Math.round(ms / 90000) * 90000);
    });
});

describe('monthChips edge cases', () => {
    const cells = monthGrid(2027, 2, 'UTC'); // starts Mon Feb 1
    const at = (d: number) => cells.findIndex((c) => c.m === 2 && c.d === d);

    test('exactly 3 events give more 0; 4 give more 1', () => {
        const events = ['a', 'b', 'c', 'd'].map((id) => ev(id));
        const occs = events.map((e, i) => occ(e.id, utc(2027, 2, 3, 9 + i), utc(2027, 2, 3, 10 + i)));
        const three = monthChips(occs.slice(0, 3), byId(...events), cells, 'UTC');
        expect(three[at(3)].chips).toHaveLength(3);
        expect(three[at(3)].more).toBe(0);
        const four = monthChips(occs, byId(...events), cells, 'UTC');
        expect(four[at(3)].chips.map((c) => c.eventId)).toEqual(['a', 'b', 'c']);
        expect(four[at(3)].more).toBe(1);
        expect(four).toHaveLength(42);
    });

    test('sorting: all-day first, then by start, then by id', () => {
        const events = [ev('t2'), ev('t1'), ev('tz'), ev('A2', {all_day: true}), ev('A1', {all_day: true})];
        const occs = [
            occ('t2', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10)),
            occ('t1', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10)),
            occ('tz', utc(2027, 2, 3, 8), utc(2027, 2, 3, 8, 30)),
            occ('A2', utc(2027, 2, 3), utc(2027, 2, 4)),
            occ('A1', utc(2027, 2, 2), utc(2027, 2, 4)),
        ];
        const r = monthChips(occs, byId(...events), cells, 'UTC', 10);
        expect(r[at(3)].chips.map((c) => c.eventId)).toEqual(['A1', 'A2', 'tz', 't1', 't2']);
        expect(r[at(3)].chips.map((c) => c.allDay)).toEqual([true, true, false, false, false]);
    });

    test('recurring occurrences of one event on different days both show, each with its own start', () => {
        const e = ev('r');
        const r = monthChips([occ('r', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10)), occ('r', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10))], byId(e), cells, 'UTC');
        expect(r[at(3)].chips.map((c) => c.occStart)).toEqual([utc(2027, 2, 3, 9)]);
        expect(r[at(10)].chips.map((c) => c.occStart)).toEqual([utc(2027, 2, 10, 9)]);
        expect(r.filter((c) => c.chips.length > 0)).toHaveLength(2);
    });

    test('two occurrences of one event on the same day give two chips', () => {
        const r = monthChips([occ('r', utc(2027, 2, 3, 14), utc(2027, 2, 3, 15)), occ('r', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], byId(ev('r')), cells, 'UTC');
        expect(r[at(3)].chips.map((c) => c.start)).toEqual([utc(2027, 2, 3, 9), utc(2027, 2, 3, 14)]);
    });

    test('a multi-day timed event ending exactly at midnight is not shown on the next day', () => {
        const r = monthChips([occ('m', utc(2027, 2, 3, 20), utc(2027, 2, 5))], byId(ev('m')), cells, 'UTC');
        expect(r[at(3)].chips).toHaveLength(1);
        expect(r[at(4)].chips).toHaveLength(1);
        expect(r[at(5)].chips).toHaveLength(0);
    });

    test('a multi-day event ending one minute after midnight is shown on the next day', () => {
        const r = monthChips([occ('m', utc(2027, 2, 3, 20), utc(2027, 2, 5, 0, 1))], byId(ev('m')), cells, 'UTC');
        expect([at(3), at(4), at(5), at(6)].map((i) => r[i].chips.length)).toEqual([1, 1, 1, 0]);
    });

    test('max 0 counts everything in more', () => {
        const r = monthChips([occ('e', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], byId(ev('e')), cells, 'UTC', 0);
        expect(r[at(3)]).toEqual({chips: [], more: 1});
    });

    test('no cells give no entries', () => {
        expect(monthChips([occ('e', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], byId(ev('e')), [], 'UTC')).toEqual([]);
    });
});

describe('prototype-key event ids', () => {
    const ids = ['__proto__', 'constructor', 'hasOwnProperty'];
    const week = weekDays(utc(2027, 2, 3, 12), 'UTC');

    test('Object.fromEntries makes them own keys (test precondition)', () => {
        const m = byId(...ids.map((id) => ev(id)));
        ids.forEach((id) => expect(Object.hasOwn(m, id)).toBe(true));
    });

    test('daySegments places events with these ids and does not throw', () => {
        const m = byId(...ids.map((id) => ev(id)));
        const occs = ids.map((id, i) => occ(id, utc(2027, 2, 3, 9 + i), utc(2027, 2, 3, 10 + i)));
        const r = daySegments(occs, m, week, 'UTC');
        expect(r.segments.map((s) => s.eventId)).toEqual(ids);
    });

    test('daySegments skips these ids when they are not own keys of a plain object', () => {
        const occs = ids.map((id) => occ(id, utc(2027, 2, 3, 9), utc(2027, 2, 3, 10)));
        expect(daySegments(occs, {}, week, 'UTC')).toEqual({segments: [], allDay: []});
        expect(daySegments(occs, byId(ev('other')), week, 'UTC')).toEqual({segments: [], allDay: []});
    });

    test('an all-day event with id __proto__ goes to the all-day row', () => {
        const m = byId(ev('__proto__', {all_day: true}));
        const r = daySegments([occ('__proto__', utc(2027, 2, 3), utc(2027, 2, 4))], m, week, 'UTC');
        expect(r.allDay).toEqual([{eventId: '__proto__', occStart: utc(2027, 2, 3), startDayIndex: 2, endDayIndex: 2}]);
    });

    test('layoutColumns orders these ids by code unit and does not throw', () => {
        const out = layoutColumns(ids.map((id) => seg(id, 0, HOUR)));
        expect(out.map((p) => [p.eventId, p.col, p.cols])).toEqual([['__proto__', 0, 3], ['constructor', 1, 3], ['hasOwnProperty', 2, 3]]);
    });

    test('monthChips shows these ids and skips them when absent', () => {
        const cells = monthGrid(2027, 2, 'UTC');
        const occs = ids.map((id, i) => occ(id, utc(2027, 2, 3, 9 + i), utc(2027, 2, 3, 10 + i)));
        const r = monthChips(occs, byId(...ids.map((id) => ev(id))), cells, 'UTC');
        expect(r[2].chips.map((c) => c.eventId)).toEqual(ids);
        expect(monthChips(occs, {}, cells, 'UTC').every((c) => c.chips.length === 0 && c.more === 0)).toBe(true);
    });
});

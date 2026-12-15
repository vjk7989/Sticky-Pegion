// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {addCivilDays, runeLength, startOfZonedDay, userTimezone, weekStart, zonedParts, zonedTime} from './tz';

const MIN = 60000;
const HOUR = 60 * MIN;
const NY = 'America/New_York';
const BROWSER = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

type Parts = ReturnType<typeof zonedParts>;

// Offset of tz from UTC at the instant ms, in ms.
const offset = (ms: number, tz: string) => {
    const p = zonedParts(ms, tz);
    return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - ms;
};
const back = (p: Parts, tz: string) => zonedTime(p.y, p.m, p.d, p.h, p.mi, tz);

const hostState = (timezone: unknown) => ({
    entities: {users: {currentUserId: 'u1', profiles: {u1: {timezone}}}},
}) as Parameters<typeof userTimezone>[0];

describe('zonedTime(zonedParts(ms)) round-trips every 37 minutes across 2027', () => {
    const start = Date.UTC(2027, 0, 1);
    const end = Date.UTC(2028, 0, 1);

    // [zone, has DST overlap in 2027]
    const zones: Array<[string, boolean]> = [
        [NY, true],
        ['Europe/London', true],
        ['Australia/Lord_Howe', false], // overlap is 30 min, a 37-min step may miss it
        ['Asia/Kathmandu', false],
        ['Pacific/Chatham', true],
        ['America/St_Johns', true],
        ['UTC', false],
    ];

    test.each(zones)('%s', (tz, expectSkips) => {
        let checked = 0;
        let skipped = 0;
        for (let ms = start; ms < end; ms += 37 * MIN) {
            const p = zonedParts(ms, tz);
            const got = back(p, tz);
            if (got === ms) {
                checked++;
                continue;
            }

            // The only allowed miss: ms is the later of two instants with the same wall time.
            // zonedTime then returns the earlier one, which differs by the offset change.
            expect(got).toBeLessThan(ms);
            expect(zonedParts(got, tz)).toEqual(p);
            expect(ms - got).toBe(offset(got, tz) - offset(ms, tz));
            skipped++;
        }
        expect(checked + skipped).toBe(Math.ceil((end - start) / (37 * MIN)));
        if (expectSkips) {
            expect(skipped).toBeGreaterThan(0);
        }
        if (tz === 'UTC' || tz === 'Asia/Kathmandu') {
            expect(skipped).toBe(0);
        }
        expect(skipped).toBeLessThan(5);
    }, 60000);

    test('Kathmandu +05:45 and Chatham +12:45/+13:45 offsets are minute-exact', () => {
        expect(offset(Date.UTC(2027, 5, 1), 'Asia/Kathmandu')).toBe((5 * HOUR) + (45 * MIN));
        expect(offset(Date.UTC(2027, 5, 1), 'Pacific/Chatham')).toBe((12 * HOUR) + (45 * MIN));
        expect(offset(Date.UTC(2027, 0, 1), 'Pacific/Chatham')).toBe((13 * HOUR) + (45 * MIN));
        expect(offset(Date.UTC(2027, 0, 1), 'America/St_Johns')).toBe(-((3 * HOUR) + (30 * MIN)));
    });
});

describe('DST gaps and overlaps', () => {
    test('every New York gap minute 2027-03-14 02:00-02:59 lands at or after 03:00 EDT', () => {
        const threeEdt = Date.UTC(2027, 2, 14, 7, 0);
        for (let mi = 0; mi < 60; mi++) {
            const t = zonedTime(2027, 3, 14, 2, mi, NY);
            expect(t).toBeGreaterThanOrEqual(threeEdt);
            expect(offset(t, NY)).toBe(-4 * HOUR);
            const p = zonedParts(t, NY);
            expect(p).toMatchObject({y: 2027, m: 3, d: 14, h: 3});
        }
    });

    test('gap minutes stay monotonic among themselves', () => {
        let prev = -Infinity;
        for (let mi = 0; mi < 60; mi++) {
            const t = zonedTime(2027, 3, 14, 2, mi, NY);
            expect(t).toBeGreaterThan(prev);
            prev = t;
        }
    });

    // ADR-037 "compatible" gap rule (as Temporal and java.time): a gap wall time moves
    // forward by the gap length, so 02:59 -> 03:59 EDT lands after 03:00 EDT. That single
    // inversion at the gap end is allowed; everything else stays monotonic.
    test('gap day 01:00-03:59 follows the compatible rule: gap minutes shift by the gap length', () => {
        const gap = HOUR;

        // Each gap minute 02:mm is 03:mm EDT: the wall time read as EST plus the gap length.
        for (let mi = 0; mi < 60; mi++) {
            const t = zonedTime(2027, 3, 14, 2, mi, NY);
            expect(t).toBe(Date.UTC(2027, 2, 14, 7, mi));
            expect(t).toBe(Date.UTC(2027, 2, 14, 2, mi) + (5 * HOUR));
            expect(t - zonedTime(2027, 3, 14, 1, mi, NY)).toBe(gap);
            expect(zonedParts(t, NY)).toMatchObject({d: 14, h: 3, mi});
        }

        const inversions: Array<{at: string; by: number}> = [];
        let prev = -Infinity;
        let prevLabel = '';
        for (let h = 1; h <= 3; h++) {
            for (let mi = 0; mi < 60; mi++) {
                const t = zonedTime(2027, 3, 14, h, mi, NY);
                const label = `${h}:${String(mi).padStart(2, '0')}`;
                if (h !== 2) {
                    // Outside the gap: one wall minute is one real minute, strictly increasing.
                    if (prevLabel && !prevLabel.startsWith('2:')) {
                        expect(t - prev).toBe(MIN);
                    }
                }
                if (t < prev) {
                    inversions.push({at: `${prevLabel} -> ${label}`, by: prev - t});
                }
                prev = t;
                prevLabel = label;
            }
        }

        // The only inversion is at the end of the gap, and at most the gap length.
        expect(inversions).toHaveLength(1);
        expect(inversions[0].at).toBe('2:59 -> 3:00');
        expect(inversions[0].by).toBeGreaterThan(0);
        expect(inversions[0].by).toBeLessThanOrEqual(gap);
    });

    test('New York overlap 2027-11-07 01:00-01:59 takes the earlier (EDT) instant', () => {
        for (let mi = 0; mi < 60; mi++) {
            const t = zonedTime(2027, 11, 7, 1, mi, NY);
            expect(t).toBe(Date.UTC(2027, 10, 7, 5, mi));
            expect(offset(t, NY)).toBe(-4 * HOUR);

            // The later instant has the same wall time.
            expect(zonedParts(t + HOUR, NY)).toMatchObject({h: 1, mi});
        }
    });

    test('Europe/London 01:30 on its 2027-03-28 gap day is 02:30 BST', () => {
        const t = zonedTime(2027, 3, 28, 1, 30, 'Europe/London');
        expect(t).toBe(Date.UTC(2027, 2, 28, 1, 30));
        expect(zonedParts(t, 'Europe/London')).toMatchObject({d: 28, h: 2, mi: 30});
    });

    test('Europe/London 01:30 on its 2027-10-31 overlap day is BST', () => {
        expect(zonedTime(2027, 10, 31, 1, 30, 'Europe/London')).toBe(Date.UTC(2027, 9, 31, 0, 30));
    });
});

describe('zones with large historical changes', () => {
    test('Pacific/Apia skipped 2011-12-30: 12:00 that day moves forward to 2011-12-31 12:00 +14', () => {
        const t = zonedTime(2011, 12, 30, 12, 0, 'Pacific/Apia');
        expect(t).toBe(Date.UTC(2011, 11, 30, 22, 0));
        expect(zonedParts(t, 'Pacific/Apia')).toMatchObject({y: 2011, m: 12, d: 31, h: 12, mi: 0});
    });

    test('Pacific/Apia startOfZonedDay just after the skip is 2011-12-31 00:00 +14', () => {
        const t = startOfZonedDay(Date.UTC(2011, 11, 31, 0, 0), 'Pacific/Apia');
        expect(t).toBe(Date.UTC(2011, 11, 30, 10, 0));
        expect(zonedParts(t, 'Pacific/Apia')).toMatchObject({d: 31, h: 0});
    });

    test('Asia/Kolkata in 1945 uses the historical offset and round-trips', () => {
        const ms = Date.UTC(1945, 5, 1, 12, 0);
        const p = zonedParts(ms, 'Asia/Kolkata');
        expect(back(p, 'Asia/Kolkata')).toBe(ms);

        // ICU tzdata has +06:30 war time for 1945; accept +05:30 if the runtime lacks it.
        expect([(5 * HOUR) + (30 * MIN), (6 * HOUR) + (30 * MIN)]).toContain(offset(ms, 'Asia/Kolkata'));
    });

    test('far future 2199 in New York keeps DST rules and round-trips', () => {
        const summer = zonedTime(2199, 7, 1, 12, 0, NY);
        const winter = zonedTime(2199, 1, 1, 12, 0, NY);
        expect(summer).toBe(Date.UTC(2199, 6, 1, 16, 0));
        expect(winter).toBe(Date.UTC(2199, 0, 1, 17, 0));
        expect(zonedParts(summer, NY)).toMatchObject({y: 2199, m: 7, d: 1, h: 12, mi: 0});
    });
});

describe('startOfZonedDay when midnight does not exist', () => {
    // Rows: zone, y, m, d, expected first instant (UTC).
    test.each([
        ['America/Santiago', 2027, 9, 5, Date.UTC(2027, 8, 5, 4, 0)],
        ['America/Havana', 2027, 3, 14, Date.UTC(2027, 2, 14, 5, 0)],
    ])('%s %i-%i-%i starts at 01:00, inside the day', (tz, y, m, d, first) => {
        for (const probe of [first, first + (11 * HOUR), first + (22 * HOUR) + (59 * MIN)]) {
            const t = startOfZonedDay(probe, tz);
            expect(t).toBe(first);
            const p = zonedParts(t, tz);
            expect(p).toMatchObject({y, m, d, h: 1, mi: 0});

            // Never the previous day.
            expect(zonedParts(t - MIN, tz).d).not.toBe(d);
        }
    });

    test('Havana 2027-11-07 00:00 happens twice; the day starts at the earlier one', () => {
        const t = startOfZonedDay(Date.UTC(2027, 10, 7, 18, 0), 'America/Havana');
        expect(t).toBe(Date.UTC(2027, 10, 7, 4, 0));
        expect(zonedParts(t - MIN, 'America/Havana').d).toBe(6);
    });
});

describe('weekStart', () => {
    test('DST change on a Friday inside the week (Asia/Jerusalem 2027-03-26)', () => {
        const sunday = Date.UTC(2027, 2, 28, 9, 0); // Sun 12:00 IDT
        const ws = weekStart(sunday, 'Asia/Jerusalem');
        expect(offset(ws, 'Asia/Jerusalem')).not.toBe(offset(sunday, 'Asia/Jerusalem'));
        expect(ws).toBe(Date.UTC(2027, 2, 21, 22, 0)); // Mon 2027-03-22 00:00 IST (+02)
        expect(zonedParts(ws, 'Asia/Jerusalem')).toMatchObject({y: 2027, m: 3, d: 22, h: 0, mi: 0, weekday: 0});
    });

    test('New York fall-back Sunday belongs to the week of Monday 2027-11-01 00:00 EDT', () => {
        expect(weekStart(Date.UTC(2027, 10, 8, 1, 0), NY)).toBe(Date.UTC(2027, 10, 1, 4, 0));
    });

    test('Santiago week containing the midnight-gap Sunday starts Monday 2027-08-30 00:00 -04', () => {
        expect(weekStart(Date.UTC(2027, 8, 5, 15, 0), 'America/Santiago')).toBe(Date.UTC(2027, 7, 30, 4, 0));
    });

    test.each([NY, 'Asia/Kathmandu', 'Pacific/Chatham', 'UTC'])('Monday 00:00 exactly is its own week start in %s', (tz) => {
        const monday = zonedTime(2027, 3, 15, 0, 0, tz);
        expect(zonedParts(monday, tz).weekday).toBe(0);
        expect(weekStart(monday, tz)).toBe(monday);

        // One minute earlier is the previous week.
        expect(weekStart(monday - MIN, tz)).toBe(zonedTime(2027, 3, 8, 0, 0, tz));
    });
});

describe('addCivilDays', () => {
    test('+366 and -366', () => {
        expect(addCivilDays(2027, 1, 1, 366)).toEqual({y: 2028, m: 1, d: 2});
        expect(addCivilDays(2028, 1, 1, 366)).toEqual({y: 2029, m: 1, d: 1});
        expect(addCivilDays(2028, 12, 31, -366)).toEqual({y: 2027, m: 12, d: 31});
        expect(addCivilDays(2028, 2, 29, -366)).toEqual({y: 2027, m: 2, d: 28});
    });

    test('crossing a year', () => {
        expect(addCivilDays(2027, 12, 25, 10)).toEqual({y: 2028, m: 1, d: 4});
        expect(addCivilDays(2028, 1, 4, -10)).toEqual({y: 2027, m: 12, d: 25});
    });

    test('Feb 29 + 365 is Feb 28 of the next year', () => {
        expect(addCivilDays(2028, 2, 29, 365)).toEqual({y: 2029, m: 2, d: 28});
        expect(addCivilDays(2028, 2, 29, 366)).toEqual({y: 2029, m: 3, d: 1});
    });

    test('n=0 is identity, including Feb 29', () => {
        expect(addCivilDays(2028, 2, 29, 0)).toEqual({y: 2028, m: 2, d: 29});
        expect(addCivilDays(2027, 12, 31, 0)).toEqual({y: 2027, m: 12, d: 31});
    });
});

describe('zonedParts', () => {
    test.each([NY, 'Asia/Kathmandu', 'Pacific/Chatham', 'America/St_Johns', 'UTC'])('midnight is h=0, never 24, in %s', (tz) => {
        for (let day = 1; day <= 28; day += 9) {
            const t = zonedTime(2027, 6, day, 0, 0, tz);
            expect(zonedParts(t, tz)).toMatchObject({d: day, h: 0, mi: 0});
        }
    });

    test('no hour is ever 24 over a day of minutes', () => {
        const base = Date.UTC(2027, 5, 1);
        for (let ms = base; ms < base + (24 * HOUR); ms += MIN) {
            expect(zonedParts(ms, NY).h).toBeLessThan(24);
        }
    });

    test('negative ms (pre-1970) weekdays', () => {
        expect(zonedParts(Date.UTC(1969, 11, 31, 23, 59), 'UTC')).toEqual({y: 1969, m: 12, d: 31, h: 23, mi: 59, weekday: 2});
        expect(zonedParts(Date.UTC(1969, 6, 20, 20, 17), 'UTC').weekday).toBe(6); // Sun, Apollo 11 landing
        expect(zonedParts(Date.UTC(1941, 11, 7, 18, 0), 'UTC').weekday).toBe(6); // Sun
        expect(zonedParts(Date.UTC(1900, 0, 1, 12, 0), 'UTC').weekday).toBe(0); // Mon
        expect(zonedParts(Date.UTC(1970, 0, 1, 3, 0), NY)).toMatchObject({y: 1969, m: 12, d: 31, weekday: 2});
        expect(Date.UTC(1900, 0, 1)).toBeLessThan(0);
    });

    test('Monday-first mapping across a full week: Monday 0 .. Sunday 6', () => {
        // 2027-01-04 is a Monday.
        for (let i = 0; i < 7; i++) {
            expect(zonedParts(Date.UTC(2027, 0, 4 + i, 12, 0), 'UTC').weekday).toBe(i);
        }
    });
});

describe('userTimezone', () => {
    const both = {automaticTimezone: 'Asia/Tokyo', manualTimezone: 'Europe/Paris'};

    test('null host state, profiles missing, currentUserId missing -> browser zone', () => {
        expect(userTimezone(null as unknown as Parameters<typeof userTimezone>[0])).toBe(BROWSER);
        expect(userTimezone({entities: {users: {currentUserId: 'u1'}}})).toBe(BROWSER);
        expect(userTimezone({entities: {}})).toBe(BROWSER);
        expect(userTimezone({entities: {users: {profiles: {u1: {timezone: {...both, useAutomaticTimezone: false}}}}}})).toBe(BROWSER);
    });

    test('timezone object missing or null -> browser zone', () => {
        expect(userTimezone(hostState(undefined))).toBe(BROWSER);
        expect(userTimezone(hostState(null))).toBe(BROWSER);
        expect(userTimezone({entities: {users: {currentUserId: 'u1', profiles: {u1: {}}}}})).toBe(BROWSER);
        expect(userTimezone({entities: {users: {currentUserId: 'u1', profiles: {u1: undefined}}}})).toBe(BROWSER);
    });

    test('useAutomaticTimezone "false", false, true, "true"', () => {
        expect(userTimezone(hostState({...both, useAutomaticTimezone: 'false'}))).toBe('Europe/Paris');
        expect(userTimezone(hostState({...both, useAutomaticTimezone: false}))).toBe('Europe/Paris');
        expect(userTimezone(hostState({...both, useAutomaticTimezone: true}))).toBe('Asia/Tokyo');
        expect(userTimezone(hostState({...both, useAutomaticTimezone: 'true'}))).toBe('Asia/Tokyo');
    });

    test('useAutomaticTimezone missing or "TRUE" means manual, like the host', () => {
        expect(userTimezone(hostState(both))).toBe('Europe/Paris');
        expect(userTimezone(hostState({...both, useAutomaticTimezone: 'TRUE'}))).toBe('Europe/Paris');
        expect(userTimezone(hostState({...both, useAutomaticTimezone: ''}))).toBe('Europe/Paris');
    });

    // Divergence from host getUserCurrentTimezone, which returns 'UTC' here.
    // The workbench falls back to the browser zone, not to automaticTimezone.
    test('empty manualTimezone with automatic false -> browser zone (host would give UTC)', () => {
        expect(userTimezone(hostState({...both, manualTimezone: '', useAutomaticTimezone: false}))).toBe(BROWSER);
        expect(userTimezone(hostState({...both, manualTimezone: '', useAutomaticTimezone: 'false'}))).toBe(BROWSER);
    });

    test('empty automaticTimezone with automatic true -> browser zone (host would give UTC)', () => {
        expect(userTimezone(hostState({...both, automaticTimezone: '', useAutomaticTimezone: true}))).toBe(BROWSER);
    });

    test('when the browser has no zone either -> UTC', () => {
        const spy = jest.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({} as Intl.ResolvedDateTimeFormatOptions);
        try {
            expect(userTimezone(hostState({manualTimezone: '', useAutomaticTimezone: false}))).toBe('UTC');
        } finally {
            spy.mockRestore();
        }
    });

    // Not trimmed: Intl rejects " America/New_York ", so it becomes UTC.
    test('surrounding whitespace is not trimmed and the zone becomes UTC', () => {
        expect(userTimezone(hostState({manualTimezone: ' America/New_York ', useAutomaticTimezone: false}))).toBe('UTC');
        expect(userTimezone(hostState({manualTimezone: 'America/New_York\n', useAutomaticTimezone: false}))).toBe('UTC');
    });

    // Intl accepts zone names case-insensitively; the raw (non-canonical) string is returned.
    test('lowercase america/new_york is accepted and returned as given', () => {
        const tz = userTimezone(hostState({manualTimezone: 'america/new_york', useAutomaticTimezone: false}));
        expect(tz).toBe('america/new_york');
        const ms = Date.UTC(2027, 6, 1, 16, 0);
        expect(zonedParts(ms, tz)).toEqual(zonedParts(ms, NY));
        expect(zonedTime(2027, 7, 1, 12, 0, tz)).toBe(ms);
    });

    test('Etc/GMT+5 is valid and means UTC-5 (POSIX sign)', () => {
        const tz = userTimezone(hostState({manualTimezone: 'Etc/GMT+5', useAutomaticTimezone: false}));
        expect(tz).toBe('Etc/GMT+5');
        expect(zonedParts(Date.UTC(2027, 6, 1, 12, 0), tz)).toMatchObject({h: 7});
    });

    test.each(['Not/AZone', 'garbage!!', '+05:00x', 'America/', '../etc/passwd'])('bad zone %p -> UTC', (bad) => {
        expect(userTimezone(hostState({manualTimezone: bad, useAutomaticTimezone: false}))).toBe('UTC');
        expect(userTimezone(hostState({automaticTimezone: bad, useAutomaticTimezone: true}))).toBe('UTC');
    });
});

describe('runeLength counts code points, not graphemes', () => {
    test('ZWJ family emoji is 7 runes (4 people + 3 joiners), one grapheme', () => {
        const family = '\u{1F468}‍\u{1F469}‍\u{1F467}‍\u{1F466}';
        expect(runeLength(family)).toBe(7);
        expect(family.length).toBe(11);
    });

    test('flag emoji is 2 runes', () => {
        expect(runeLength('\u{1F1FA}\u{1F1F8}')).toBe(2);
    });

    test('combining marks count separately', () => {
        expect(runeLength('é')).toBe(2);
        expect(runeLength('é')).toBe(1);
    });

    test('lone surrogates count as one rune each', () => {
        expect(runeLength('\uD83D')).toBe(1);
        expect(runeLength('a\uDE00b')).toBe(3);
        expect(runeLength('\uDE00\uD83D')).toBe(2); // reversed pair is two lone surrogates
    });

    test('empty string is 0', () => {
        expect(runeLength('')).toBe(0);
    });
});

describe('performance', () => {
    test('100k zonedParts calls for one zone run in under 2 s', () => {
        const t0 = Date.now();
        for (let i = 0; i < 100000; i++) {
            zonedParts(Date.UTC(2027, 0, 1) + (i * 7 * MIN), 'Pacific/Chatham');
        }
        expect(Date.now() - t0).toBeLessThan(2000);
    });

    test('a fresh (uncached) zone on every call is not pathological', async () => {
        let fresh: typeof import('./tz') | undefined;
        await jest.isolateModulesAsync(async () => {
            fresh = await import('./tz');
        });
        const zones = Intl.supportedValuesOf('timeZone');
        expect(zones.length).toBeGreaterThan(300);
        const t0 = Date.now();
        for (const z of zones) {
            fresh!.zonedParts(Date.UTC(2027, 0, 1), z);
        }
        const elapsed = Date.now() - t0;

        // ~400 formatter constructions; budget 5 ms each.
        expect(elapsed).toBeLessThan(zones.length * 5);
    });
});

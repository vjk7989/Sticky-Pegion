// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {addCivilDays, runeLength, startOfZonedDay, userTimezone, weekStart, zonedParts, zonedTime} from './tz';

const NY = 'America/New_York';
const LH = 'Australia/Lord_Howe';
const KOL = 'Asia/Kolkata';

const state = (timezone: Record<string, unknown> | undefined, id = 'u1') => ({entities: {users: {currentUserId: id, profiles: {u1: {timezone}}}}});

describe('userTimezone', () => {
    const browser = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

    test('automatic boolean and string "true" use automaticTimezone', () => {
        const tz = {automaticTimezone: 'Asia/Tokyo', manualTimezone: 'Europe/Paris'};
        expect(userTimezone(state({...tz, useAutomaticTimezone: true}))).toBe('Asia/Tokyo');
        expect(userTimezone(state({...tz, useAutomaticTimezone: 'true'}))).toBe('Asia/Tokyo');
    });

    test('otherwise manualTimezone', () => {
        const tz = {automaticTimezone: 'Asia/Tokyo', manualTimezone: 'Europe/Paris'};
        expect(userTimezone(state({...tz, useAutomaticTimezone: false}))).toBe('Europe/Paris');
        expect(userTimezone(state({...tz, useAutomaticTimezone: 'false'}))).toBe('Europe/Paris');
    });

    test('falls back to the browser zone', () => {
        expect(userTimezone(state({useAutomaticTimezone: true, automaticTimezone: ''}))).toBe(browser);
        expect(userTimezone(state(undefined))).toBe(browser);
        expect(userTimezone({})).toBe(browser);
        expect(userTimezone(state({manualTimezone: 'Europe/Paris'}, 'nobody'))).toBe(browser);
    });

    test('falls back to UTC when the browser has no zone', () => {
        const spy = jest.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({} as Intl.ResolvedDateTimeFormatOptions);
        try {
            expect(userTimezone({})).toBe('UTC');
        } finally {
            spy.mockRestore();
        }
    });

    test('invalid zone becomes UTC', () => {
        expect(userTimezone(state({useAutomaticTimezone: false, manualTimezone: 'Not/AZone'}))).toBe('UTC');
    });
});

describe('zonedParts', () => {
    test('UTC', () => {
        expect(zonedParts(Date.UTC(2027, 0, 3, 23, 59), 'UTC')).toEqual({y: 2027, m: 1, d: 3, h: 23, mi: 59, weekday: 6});
        expect(zonedParts(Date.UTC(2027, 0, 4, 0, 0), 'UTC')).toEqual({y: 2027, m: 1, d: 4, h: 0, mi: 0, weekday: 0});
    });

    test('midnight is hour 0, not 24', () => {
        expect(zonedParts(Date.UTC(2027, 5, 1, 4, 0), NY).h).toBe(0);
    });

    test('Kolkata +05:30', () => {
        expect(zonedParts(Date.UTC(2027, 5, 1, 20, 0), KOL)).toMatchObject({d: 2, h: 1, mi: 30});
    });

    test('New York crosses the date line backwards', () => {
        expect(zonedParts(Date.UTC(2027, 0, 1, 3, 0), NY)).toMatchObject({y: 2026, m: 12, d: 31, h: 22, weekday: 3});
    });
});

describe('zonedTime', () => {
    test('UTC round trip', () => {
        const ms = Date.UTC(2027, 6, 4, 0, 0);
        expect(zonedTime(2027, 7, 4, 0, 0, 'UTC')).toBe(ms);
        expect(startOfZonedDay(ms + (5 * 3600000), 'UTC')).toBe(ms);
    });

    test('New York spring forward 2027-03-14', () => {
        expect(zonedTime(2027, 3, 14, 1, 59, NY)).toBe(Date.UTC(2027, 2, 14, 6, 59));
        expect(zonedTime(2027, 3, 14, 2, 30, NY)).toBe(Date.UTC(2027, 2, 14, 7, 30)); // 03:30 EDT
        expect(zonedTime(2027, 3, 14, 3, 0, NY)).toBe(Date.UTC(2027, 2, 14, 7, 0));
    });

    test('New York fall back 2027-11-07 takes the earlier instant', () => {
        expect(zonedTime(2027, 11, 7, 1, 30, NY)).toBe(Date.UTC(2027, 10, 7, 5, 30)); // EDT
        expect(zonedTime(2027, 11, 7, 2, 0, NY)).toBe(Date.UTC(2027, 10, 7, 7, 0));
        expect(zonedTime(2027, 11, 7, 0, 30, NY)).toBe(Date.UTC(2027, 10, 7, 4, 30));
    });

    test('Lord Howe 30-minute DST', () => {
        // Starts 2027-10-03: 02:00 +10:30 -> 02:30 +11:00.
        expect(zonedTime(2027, 10, 3, 2, 15, LH)).toBe(Date.UTC(2027, 9, 2, 15, 45)); // 02:45 +11
        expect(zonedTime(2027, 10, 3, 2, 30, LH)).toBe(Date.UTC(2027, 9, 2, 15, 30));

        // Ends 2027-04-04: 02:00 +11:00 -> 01:30 +10:30; 01:45 happens twice.
        expect(zonedTime(2027, 4, 4, 1, 45, LH)).toBe(Date.UTC(2027, 3, 3, 14, 45)); // +11
        expect(zonedTime(2027, 4, 4, 2, 0, LH)).toBe(Date.UTC(2027, 3, 3, 15, 30));
    });

    test('Kolkata has no DST', () => {
        expect(zonedTime(2027, 3, 14, 2, 30, KOL)).toBe(Date.UTC(2027, 2, 13, 21, 0));
        expect(zonedTime(2027, 11, 7, 1, 30, KOL)).toBe(Date.UTC(2027, 10, 6, 20, 0));
    });

    test('round trips with zonedParts', () => {
        const ms = zonedTime(2028, 2, 29, 13, 45, NY);
        expect(zonedParts(ms, NY)).toMatchObject({y: 2028, m: 2, d: 29, h: 13, mi: 45});
    });
});

describe('startOfZonedDay', () => {
    test('on a DST day it is the zoned midnight', () => {
        const ms = Date.UTC(2027, 2, 14, 20, 0);
        expect(startOfZonedDay(ms, NY)).toBe(Date.UTC(2027, 2, 14, 5, 0));
        expect(startOfZonedDay(Date.UTC(2027, 10, 7, 20, 0), NY)).toBe(Date.UTC(2027, 10, 7, 4, 0));
    });

    test('Kolkata', () => {
        expect(startOfZonedDay(Date.UTC(2027, 5, 1, 20, 0), KOL)).toBe(Date.UTC(2027, 5, 1, 18, 30));
    });
});

describe('addCivilDays', () => {
    test('month and year rollovers', () => {
        expect(addCivilDays(2027, 1, 31, 1)).toEqual({y: 2027, m: 2, d: 1});
        expect(addCivilDays(2027, 12, 31, 1)).toEqual({y: 2028, m: 1, d: 1});
        expect(addCivilDays(2028, 1, 1, -1)).toEqual({y: 2027, m: 12, d: 31});
        expect(addCivilDays(2027, 3, 1, -1)).toEqual({y: 2027, m: 2, d: 28});
    });

    test('leap day 2028-02-29', () => {
        expect(addCivilDays(2028, 2, 28, 1)).toEqual({y: 2028, m: 2, d: 29});
        expect(addCivilDays(2028, 2, 29, 1)).toEqual({y: 2028, m: 3, d: 1});
        expect(addCivilDays(2028, 3, 1, -1)).toEqual({y: 2028, m: 2, d: 29});
        expect(addCivilDays(2027, 2, 28, 366)).toEqual({y: 2028, m: 2, d: 29});
    });

    test('zero is identity', () => {
        expect(addCivilDays(2027, 6, 15, 0)).toEqual({y: 2027, m: 6, d: 15});
    });
});

describe('weekStart', () => {
    test('Sunday belongs to the week starting the previous Monday', () => {
        expect(weekStart(Date.UTC(2027, 0, 3, 12, 0), 'UTC')).toBe(Date.UTC(2026, 11, 28));
    });

    test('Monday is its own week start', () => {
        expect(weekStart(Date.UTC(2027, 0, 4, 0, 0), 'UTC')).toBe(Date.UTC(2027, 0, 4));
    });

    test('uses the zoned date, across DST', () => {
        // Sunday 2027-03-14 (spring forward) in New York -> Monday 2027-03-08 00:00 EST.
        expect(weekStart(Date.UTC(2027, 2, 14, 20, 0), NY)).toBe(Date.UTC(2027, 2, 8, 5, 0));

        // 2027-03-15 02:00 UTC is still Sunday evening in New York.
        expect(weekStart(Date.UTC(2027, 2, 15, 2, 0), NY)).toBe(Date.UTC(2027, 2, 8, 5, 0));
    });
});

describe('runeLength', () => {
    test('counts code points', () => {
        expect(runeLength('')).toBe(0);
        expect(runeLength('abc')).toBe(3);
        expect(runeLength('a😀b')).toBe(3);
        expect('😀'.length).toBe(2);
    });
});

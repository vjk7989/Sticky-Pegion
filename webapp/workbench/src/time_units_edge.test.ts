// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {formatMinutes, hoursToMinutes, todayLocal} from './time_units';

describe('hoursToMinutes edges', () => {
    test.each([
        ['+1', null],
        ['1,', 60],
        ['0,5', 30],
        [',5', 30],
        ['1,5,5', null],
        ['1.5,5', null],
        ['1,5.5', null],
        ['1 000', null],
        ['1_000', null],
        ['1.5h', null],
        ['1h', null],
        ['0x10', null],
        ['Infinity', null],
        ['NaN', null],
        ['-0', null],
        ['\u22121', null],
        ['\uff11', null],
        ['\u0661', null],
        ['1e-1', null],
        ['\t1.5\n', 90],
        ['\u00a02\u00a0', 120],
        ['00.5', 30],
        ['0.125', 8],
        ['0.0083', 0],
        ['0.0084', 1],
        ['24', 1440],
        ['999.99', 59999],
        [',', null],
        [', ', null],
    ])('%j -> %j', (text, want) => {
        expect(hoursToMinutes(text)).toBe(want);
    });

    test('results are always whole minutes', () => {
        for (const t of ['0.1', '0.3', '1.33', '2.7777', '0,01']) {
            const m = hoursToMinutes(t);
            expect(m).not.toBeNull();
            expect(Number.isInteger(m)).toBe(true);
        }
    });
});

describe('formatMinutes edges', () => {
    test.each([
        [1, '1m'],
        [59, '59m'],
        [61, '1h 1m'],
        [119, '1h 59m'],
        [120, '2h'],
        [1439, '23h 59m'],
        [1441, '24h 1m'],
        [59940, '999h'],
        [59941, '999h 1m'],
    ])('%d -> %s', (min, want) => {
        expect(formatMinutes(min)).toBe(want);
    });

    test('round-trips with hoursToMinutes at the estimate bound', () => {
        expect(formatMinutes(hoursToMinutes('999') as number)).toBe('999h');
        expect(formatMinutes(hoursToMinutes('0,75') as number)).toBe('45m');
    });
});

describe('todayLocal across zones', () => {
    const originalTZ = process.env.TZ; // eslint-disable-line no-process-env

    afterEach(() => {
        jest.useRealTimers();
        process.env.TZ = originalTZ; // eslint-disable-line no-process-env
    });

    // Node re-reads TZ when process.env.TZ is assigned. Skip the zone cases if this runtime does not.
    function zoneWorks(tz: string, utc: string, wantHour: number): boolean {
        process.env.TZ = tz; // eslint-disable-line no-process-env
        return new Date(utc).getHours() === wantHour;
    }

    test('far-east zone: local day ahead of the UTC day (toISOString would be wrong)', () => {
        if (!zoneWorks('Pacific/Kiritimati', '2026-01-01T10:30:00Z', 0)) {
            return;
        }
        jest.useFakeTimers().setSystemTime(new Date('2026-01-01T10:30:00Z'));
        expect(todayLocal()).toBe('2026-01-02');
    });

    test('far-west zone: local day behind the UTC day', () => {
        if (!zoneWorks('Pacific/Pago_Pago', '2026-01-01T05:00:00Z', 18)) {
            return;
        }
        jest.useFakeTimers().setSystemTime(new Date('2026-01-01T05:00:00Z'));
        expect(todayLocal()).toBe('2025-12-31');
    });

    test('DST spring-forward in New York keeps the local day', () => {
        if (!zoneWorks('America/New_York', '2026-03-08T06:59:59Z', 1)) {
            return;
        }
        jest.useFakeTimers().setSystemTime(new Date('2026-03-08T06:59:59Z'));
        expect(todayLocal()).toBe('2026-03-08');
        jest.setSystemTime(new Date('2026-03-08T07:00:00Z'));
        expect(todayLocal()).toBe('2026-03-08');
        jest.setSystemTime(new Date('2026-03-09T03:59:59Z'));
        expect(todayLocal()).toBe('2026-03-08');
        jest.setSystemTime(new Date('2026-03-09T04:00:00Z'));
        expect(todayLocal()).toBe('2026-03-09');
    });

    test('DST that skips local midnight (Sao Paulo 2018-11-04) lands on the new day', () => {
        if (!zoneWorks('America/Sao_Paulo', '2018-11-04T03:00:00Z', 1)) {
            return;
        }
        jest.useFakeTimers().setSystemTime(new Date('2018-11-04T02:59:59Z'));
        expect(todayLocal()).toBe('2018-11-03');
        jest.setSystemTime(new Date('2018-11-04T03:00:00Z'));
        expect(todayLocal()).toBe('2018-11-04');
    });

    test('DST fall-back in New York: the repeated hour stays on the same day', () => {
        if (!zoneWorks('America/New_York', '2026-11-01T05:30:00Z', 1)) {
            return;
        }
        jest.useFakeTimers().setSystemTime(new Date('2026-11-01T05:30:00Z'));
        expect(todayLocal()).toBe('2026-11-01');
        jest.setSystemTime(new Date('2026-11-01T06:30:00Z'));
        expect(todayLocal()).toBe('2026-11-01');
    });

    test('always YYYY-MM-DD with padded month and day', () => {
        jest.useFakeTimers().setSystemTime(new Date(2009, 8, 9, 0, 0, 0));
        expect(todayLocal()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(todayLocal()).toBe('2009-09-09');
    });
});

// Guard AC: no toLocale*String and no toISOString for local days.
test('time_units.ts uses no toLocale* and no toISOString', () => {
    const src = fs.readFileSync(path.join(__dirname, 'time_units.ts'), 'utf8');
    expect(src).not.toMatch(/toLocale\w*/);
    expect(src).not.toMatch(/toISOString/);
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(/);
    expect(src).not.toContain('\r\n');
});

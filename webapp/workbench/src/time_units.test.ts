// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {formatMinutes, hoursToMinutes, todayLocal} from './time_units';

describe('hoursToMinutes', () => {
    test.each([
        ['', null],
        [' ', null],
        ['abc', null],
        ['-1', null],
        ['1e3', null],
        ['1.2.3', null],
        ['.', null],
        ['0', 0],
        ['0.5', 30],
        [' 2 ', 120],
        ['1,5', 90],
        ['1.25', 75],
        ['1.999', 120],
        ['.5', 30],
        ['3.', 180],
        ['999', 59940],
    ])('%j -> %j', (text, want) => {
        expect(hoursToMinutes(text)).toBe(want);
    });

    test('a huge digit string is null, not Infinity', () => {
        expect(hoursToMinutes('9'.repeat(400))).toBeNull();
    });
});

describe('formatMinutes', () => {
    test.each([
        [0, '0h'],
        [45, '45m'],
        [60, '1h'],
        [90, '1h 30m'],
        [1440, '24h'],
    ])('%d -> %s', (min, want) => {
        expect(formatMinutes(min)).toBe(want);
    });
});

describe('todayLocal', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    test('pads month and day from local fields', () => {
        jest.useFakeTimers().setSystemTime(new Date(2026, 0, 5, 12, 0, 0));
        expect(todayLocal()).toBe('2026-01-05');
    });

    test('just before local midnight stays on the local day', () => {
        jest.useFakeTimers().setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
        expect(todayLocal()).toBe('2026-12-31');
    });

    test('just after local midnight is the next local day', () => {
        jest.useFakeTimers().setSystemTime(new Date(2026, 11, 31, 24, 0, 1));
        expect(todayLocal()).toBe('2027-01-01');
    });
});

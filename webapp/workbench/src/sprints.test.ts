// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {formatDueDate} from './due_date';
import {applyFilters, hasFilters, parseFilters, writeFilters} from './filters';
import {closedSprints, currentSprint, nextSprint, resolveSprintFilter, sprintDates, sprintName} from './sprints';
import type {Issue, Sprint} from './types';
import {zonedTime} from './tz';

const sprint = (number: number, extra: Partial<Sprint> = {}): Sprint => ({id: `s${number}`, project_id: 'p', number, start_at: number * 100, end_at: (number + 1) * 100, closed_at: 0, ...extra});
const items = [sprint(3), sprint(1, {closed_at: 200}), sprint(2)];
const issue = (id: string, sprintId?: string) => ({id, sprint_id: sprintId} as Issue);
const issues = [issue('a', 's2'), issue('b', 's3'), issue('c'), issue('d', '')];
const matched = (word: string, list: Sprint[], now: number) => applyFilters(issues, resolveSprintFilter({sprint: word}, {settings: null, items: list}, now)).map((i) => i.id);

test('current is the lowest open sprint that has started, next the open one after it', () => {
    expect(currentSprint(items, 200)?.id).toBe('s2');
    expect(nextSprint(items, 200)?.id).toBe('s3');

    // Ended but not rolled over yet: it stays current.
    expect(currentSprint(items, 350)?.id).toBe('s2');
    expect(nextSprint(items, 350)?.id).toBe('s3');
});

test('before the first day there is no current sprint, only next', () => {
    expect(currentSprint(items, 199)).toBeUndefined();
    expect(nextSprint(items, 199)?.id).toBe('s2');
    expect(matched('current', items, 199)).toEqual([]);
    expect(matched('next', items, 199)).toEqual(['a']);
});

test('the filter words resolve to issues', () => {
    expect(matched('current', items, 200)).toEqual(['a']);
    expect(matched('next', items, 200)).toEqual(['b']);
    expect(matched('none', items, 200)).toEqual(['c', 'd']);
    expect(matched('s3', items, 200)).toEqual(['b']);
});

test('current and next match nothing when sprints are off', () => {
    const off = [sprint(1, {closed_at: 200})];
    for (const word of ['current', 'next']) {
        expect(matched(word, off, 500)).toEqual([]);
        expect(applyFilters(issues, resolveSprintFilter({sprint: word}, undefined, 500))).toEqual([]);
    }
});

test('closed sprints are the last ten, newest first', () => {
    const many = Array.from({length: 12}, (_, n) => sprint(n + 1, {closed_at: 1}));
    expect(closedSprints([...many, sprint(13)]).map((s) => s.number)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
});

test('name and dates in the settings time zone, ending the day before end_at', () => {
    const tz = 'Pacific/Auckland';
    const s = sprint(12, {start_at: zonedTime(2026, 3, 30, 0, 0, tz), end_at: zonedTime(2026, 4, 13, 0, 0, tz)});
    expect(sprintName(s)).toBe('Sprint 12');
    expect(sprintDates(s, tz)).toBe(`${formatDueDate('2026-03-30')} – ${formatDueDate('2026-04-12')}`);
});

test.each([
    ['closed early', zonedTime(2026, 4, 2, 15, 0, 'Pacific/Auckland'), '2026-04-02'],
    ['closed exactly at end_at', zonedTime(2026, 4, 13, 0, 0, 'Pacific/Auckland'), '2026-04-12'],
    ['rolled over late', zonedTime(2026, 4, 20, 9, 0, 'Pacific/Auckland'), '2026-04-12'],
    ['closed on the first day', zonedTime(2026, 3, 30, 17, 0, 'Pacific/Auckland'), ''],
])('the last day of a sprint %s', (_, closedAt, last) => {
    const tz = 'Pacific/Auckland';
    const s = sprint(1, {start_at: zonedTime(2026, 3, 30, 0, 0, tz), end_at: zonedTime(2026, 4, 13, 0, 0, tz), closed_at: closedAt});
    const first = formatDueDate('2026-03-30');
    expect(sprintDates(s, tz)).toBe(last ? `${first} – ${formatDueDate(last)}` : first);
});

test('sprint is a filter param like the others', () => {
    expect(parseFilters('?sprint=current')).toEqual({sprint: 'current'});
    expect(hasFilters({sprint: 'none'})).toBe(true);
    expect(writeFilters('?x=a+b&status=s1', {status: 's1', sprint: 'next'})).toBe('?x=a+b&status=s1&sprint=next');
    expect(writeFilters('?x=1&sprint=next', {})).toBe('?x=1');
});

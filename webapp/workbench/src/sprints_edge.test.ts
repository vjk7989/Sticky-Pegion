// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge tests for the sprint rules: dates, current/next, options and the filter words (H20.35).

import {formatDueDate} from './due_date';
import {applyFilters, hasFilters, parseFilters, writeFilters} from './filters';
import {closedSprints, currentSprint, nextSprint, resolveSprintFilter, sprintDates, sprintOptions} from './sprints';
import type {Issue, ProjectSprints, Sprint} from './types';

const sprint = (number: number, extra: Partial<Sprint> = {}): Sprint => ({id: `s${number}`, project_id: 'p', number, start_at: number * 100, end_at: (number + 1) * 100, closed_at: 0, ...extra});
const closed = (number: number) => sprint(number, {closed_at: 1});
const freeze = (items: Sprint[]): Sprint[] => Object.freeze(items.map((s) => Object.freeze(s))) as Sprint[];
const project = (items: Sprint[]): ProjectSprints => ({settings: null, items});
const issue = (id: string, sprintId?: string) => ({id, sprint_id: sprintId, status_id: id === 'a' ? 'todo' : 'done'} as Issue);

// All instants are written out in UTC, so the tests do not lean on the zone helpers they check.
test.each([
    ['New York, clocks go forward inside', 'America/New_York', Date.UTC(2026, 2, 2, 5), Date.UTC(2026, 2, 16, 4), '2026-03-02', '2026-03-15'],
    ['New York, clocks go forward on the last day', 'America/New_York', Date.UTC(2026, 2, 2, 5), Date.UTC(2026, 2, 9, 4), '2026-03-02', '2026-03-08'],
    ['New York, clocks go back on the last day', 'America/New_York', Date.UTC(2026, 9, 19, 4), Date.UTC(2026, 10, 2, 5), '2026-10-19', '2026-11-01'],
    ['Santiago, the first day has no midnight', 'America/Santiago', Date.UTC(2026, 8, 6, 4), Date.UTC(2026, 8, 13, 3), '2026-09-06', '2026-09-12'],
    ['Santiago, ends on a day without midnight', 'America/Santiago', Date.UTC(2026, 7, 30, 4), Date.UTC(2026, 8, 6, 4), '2026-08-30', '2026-09-05'],
    ['Kiritimati, 14 hours ahead', 'Pacific/Kiritimati', Date.UTC(2026, 2, 1, 10), Date.UTC(2026, 2, 8, 10), '2026-03-02', '2026-03-08'],
    ['Pago Pago, 11 hours behind', 'Pacific/Pago_Pago', Date.UTC(2026, 2, 2, 11), Date.UTC(2026, 2, 9, 11), '2026-03-02', '2026-03-08'],
    ['Kolkata, over the new year', 'Asia/Kolkata', Date.UTC(2026, 11, 20, 18, 30), Date.UTC(2027, 0, 3, 18, 30), '2026-12-21', '2027-01-03'],
    ['UTC, ends with a leap day', 'UTC', Date.UTC(2028, 1, 16), Date.UTC(2028, 2, 1), '2028-02-16', '2028-02-29'],
])('dates in %s', (_, tz, start, end, first, last) => {
    expect(sprintDates(sprint(1, {start_at: start, end_at: end}), tz)).toBe(`${formatDueDate(first)} – ${formatDueDate(last)}`);
});

describe('current and next', () => {
    const items = freeze([sprint(4), closed(2), sprint(3), closed(1)]);
    const at = (list: Sprint[], now: number) => [currentSprint(list, now)?.number, nextSprint(list, now)?.number];

    test.each([
        ['a moment before start_at', 299, [undefined, 3]],
        ['at start_at', 300, [3, 4]],
        ['a moment before end_at', 399, [3, 4]],
        ['at end_at, before the rollover', 400, [3, 4]],
        ['long after, before the rollover', 100000, [3, 4]],
    ])('%s', (_, now, want) => {
        expect(at(items, now)).toEqual(want);
    });

    test.each([
        ['no sprints', [], [undefined, undefined]],
        ['only closed ones', [closed(1), closed(2)], [undefined, undefined]],
        ['one open, started', [closed(1), sprint(2)], [2, undefined]],
        ['one open, not started', [closed(1), sprint(20)], [undefined, 20]],
        ['a gap in the numbers', [closed(1), sprint(5), sprint(8)], [5, 8]],
        ['a closed one between the open ones', [sprint(2), closed(3), sprint(4)], [2, 4]],
        ['9 before 10, whatever the order', [sprint(10, {start_at: 1}), sprint(9, {start_at: 1})], [9, 10]],
        ['more than two open', [sprint(4), sprint(3), sprint(2)], [2, 3]],
    ])('%s', (_, list, want) => {
        expect(at(freeze(list), 1000)).toEqual(want);
    });
});

test.each([[9, 9, 1], [10, 10, 1], [11, 10, 2]])('of %i closed sprints %i are listed, down to number %i', (count, shown, lowest) => {
    const list = closedSprints(freeze([...Array.from({length: count}, (_, n) => closed(n + 1)), sprint(count + 1), sprint(count + 2)]));
    expect([list.length, list[0].number, list[list.length - 1].number]).toEqual([shown, count, lowest]);
});

test.each([
    ['none of its own', undefined, ['s9', 's10']],
    ['an empty own', '', ['s9', 's10']],
    ['its own is open', 's10', ['s9', 's10']],
    ['its own is closed', 's8', ['s8', 's9', 's10']],
    ['its own is unknown', 'gone', ['s9', 's10']],
])('options by number: %s', (_, own, want) => {
    const options = sprintOptions(freeze([sprint(10), sprint(9), closed(8), closed(7)]), own);
    expect(options.map((o) => o.id)).toEqual(want);
    expect(options.map((o) => o.name)).toEqual(want.map((id) => id.replace('s', 'Sprint ')));
});

describe('the filter words', () => {
    const items = freeze([sprint(3), sprint(2), closed(1)]);
    const issues = [issue('a', 's2'), issue('b', 's2'), issue('c', 's3'), issue('d', 's1'), issue('e', ''), issue('f')];
    const ids = (f: Parameters<typeof applyFilters>[1], list = items, now = 250) => applyFilters(issues, resolveSprintFilter(f, project(list), now)).map((i) => i.id);

    test('resolve together with the other filters, which are kept', () => {
        const filters = Object.freeze({status: 'done', sprint: 'current', label: 'l1'});
        expect(resolveSprintFilter(filters, project(items), 250)).toEqual({status: 'done', sprint: 's2', label: 'l1'});
        expect(ids({status: 'done', sprint: 'current'})).toEqual(['b']);
        expect(ids({status: 'todo', sprint: 'next'})).toEqual([]);
    });

    test.each([[{}], [{sprint: 'none'}], [{sprint: 's1'}], [{sprint: 'Current'}], [{status: 'current'}]])('%j is left alone', (f) => {
        expect(resolveSprintFilter(f, project(items), 250)).toBe(f);
    });

    test('none is no sprint at all, not a closed one', () => {
        expect(ids({sprint: 'none'})).toEqual(['e', 'f']);
        expect(ids({sprint: 's1'})).toEqual(['d']);
    });

    // An unresolved word must never fall back to "everything" or to "none".
    test.each([
        ['current', [closed(1)]],
        ['next', [closed(1)]],
        ['current', []],
        ['next', []],
        ['current', [sprint(9)]],
        ['next', [sprint(2)]],
    ])('%s matches nothing with %j', (word, list) => {
        expect(ids({sprint: word}, list)).toEqual([]);
        expect(hasFilters(resolveSprintFilter({sprint: word}, project(list), 250))).toBe(true);
    });
});

describe('addresses', () => {
    test.each([
        ['?sprint=current', {sprint: 'current'}],
        ['?sprint=next&status=s1', {status: 's1', sprint: 'next'}],
        ['?sprint=none', {sprint: 'none'}],
        ['?sprint=6sfg7d', {sprint: '6sfg7d'}],
        ['?sprint=', {}],
        ['?sprint', {}],
        ['?Sprint=current&sprints=next', {}],
        ['?sprint=next&sprint=current', {sprint: 'next'}],
        ['?s%70rint=current', {sprint: 'current'}],
    ])('%s is read', (search, want) => {
        expect(parseFilters(search)).toEqual(want);
    });

    test.each([
        ['replaced in place, the rest byte for byte', '?q=%20a+b&sprint=x&z=%zz&&w', {sprint: 'next'}, '?q=%20a+b&sprint=next&z=%zz&&w'],
        ['unchanged', '?sprint=current&issue=PA-1', {sprint: 'current'}, '?sprint=current&issue=PA-1'],
        ['appended last', '?issue=PA-1', {component: 'c', sprint: 'none'}, '?issue=PA-1&component=c&sprint=none'],
        ['removed', '?issue=PA-1&sprint=current&x=%2F', {}, '?issue=PA-1&x=%2F'],
        ['removed when undefined', '?sprint=current', {sprint: undefined}, ''],
        ['an empty one is removed', '?sprint=&x=1', {}, '?x=1'],
        ['a repeat is dropped', '?sprint=a&x=1&sprint=b', {sprint: 'a'}, '?sprint=a&x=1'],
        ['a lookalike is kept', '?sprints=1&Sprint=2', {}, '?sprints=1&Sprint=2'],
        ['an odd id is escaped', '', {sprint: 'a&b=c'}, '?sprint=a%26b%3Dc'],
    ])('writing: %s', (_, search, f, want) => {
        expect(writeFilters(search, f)).toBe(want);
    });
});

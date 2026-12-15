// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {applyFilters, hasFilters, parseFilters, writeFilters} from './filters';
import type {Issue} from './types';

const mk = (id: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'p', number: 1, title: id, description: '', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});

describe('parseFilters', () => {
    test('reads the six params and ignores unknown ones', () => {
        expect(parseFilters('?status=s1&priority=2&assignee=u1&label=l1&milestone=m1&component=c1&issue=AB-1&x=y')).toEqual({status: 's1', priority: '2', assignee: 'u1', label: 'l1', milestone: 'm1', component: 'c1'});
    });

    test('drops empty values and works without a leading ?', () => {
        expect(parseFilters('?status=&label=l1')).toEqual({label: 'l1'});
        expect(parseFilters('label=l1')).toEqual({label: 'l1'});
        expect(parseFilters('')).toEqual({});
    });

    test.each(['5', '-1', 'x', '1.5', '01', '10', ' 2'])('priority %j is rejected', (p) => {
        expect(parseFilters(`?priority=${encodeURIComponent(p)}`)).toEqual({});
    });

    test.each(['0', '1', '2', '3', '4'])('priority %s is accepted', (p) => {
        expect(parseFilters(`?priority=${p}`)).toEqual({priority: p});
    });

    test('none is kept as a value', () => {
        expect(parseFilters('?assignee=none')).toEqual({assignee: 'none'});
    });
});

describe('writeFilters', () => {
    test('round trips with parse', () => {
        const f = {status: 's 1', priority: '3', assignee: 'none', label: 'a&b', milestone: 'm#1', component: 'é'};
        expect(parseFilters(writeFilters('', f))).toEqual(f);
    });

    test('keeps other params, including issue, in their original order', () => {
        expect(writeFilters('?a=1&issue=AB-1&b=2', {label: 'l'})).toBe('?a=1&issue=AB-1&b=2&label=l');
        expect(writeFilters('?label=old&issue=AB-1&status=x', {label: 'new'})).toBe('?label=new&issue=AB-1');
    });

    test('removes unset filters and returns empty string when nothing is left', () => {
        expect(writeFilters('?status=s1&label=l1', {})).toBe('');
        expect(writeFilters('?status=s1&issue=AB-1', {})).toBe('?issue=AB-1');
        expect(writeFilters('', {})).toBe('');
    });

    test('an empty string value counts as unset', () => {
        expect(writeFilters('?status=s1', {status: ''})).toBe('');
    });
});

describe('applyFilters', () => {
    const issues = [
        mk('a', {status_id: 's1', priority: 1, assignee_id: 'u1', label_ids: ['l1', 'l2'], milestone_id: 'm1', component_id: 'c1'}),
        mk('b', {status_id: 's2', priority: 0, assignee_id: '', label_ids: [], milestone_id: '', component_id: ''}),
        mk('c', {status_id: 's1', priority: 4}),
    ];
    const ids = (f: Parameters<typeof applyFilters>[1]) => applyFilters(issues, f).map((i) => i.id);

    test('no filters returns the same array', () => {
        expect(applyFilters(issues, {})).toBe(issues);
        expect(hasFilters({})).toBe(false);
        expect(hasFilters({label: 'x'})).toBe(true);
    });

    test('each field on its own', () => {
        expect(ids({status: 's1'})).toEqual(['a', 'c']);
        expect(ids({priority: '1'})).toEqual(['a']);
        expect(ids({priority: '0'})).toEqual(['b']);
        expect(ids({assignee: 'u1'})).toEqual(['a']);
        expect(ids({label: 'l2'})).toEqual(['a']);
        expect(ids({milestone: 'm1'})).toEqual(['a']);
        expect(ids({component: 'c1'})).toEqual(['a']);
    });

    test('none matches empty or undefined', () => {
        expect(ids({assignee: 'none'})).toEqual(['b', 'c']);
        expect(ids({milestone: 'none'})).toEqual(['b', 'c']);
        expect(ids({component: 'none'})).toEqual(['b', 'c']);
    });

    test('undefined label_ids never matches a label and does not crash', () => {
        expect(ids({label: 'l1'})).toEqual(['a']);
        expect(applyFilters([mk('c')], {label: 'l1'})).toEqual([]);
    });

    test('filters combine with AND', () => {
        expect(ids({status: 's1', assignee: 'none'})).toEqual(['c']);
        expect(ids({status: 's2', priority: '1'})).toEqual([]);
    });

    test('unknown ids give an empty result', () => {
        expect(ids({label: 'deleted'})).toEqual([]);
        expect(ids({status: 'gone'})).toEqual([]);
        expect(ids({milestone: 'gone'})).toEqual([]);
    });
});

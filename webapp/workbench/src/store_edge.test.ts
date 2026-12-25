// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, createElement} from 'react';
import {createRoot} from 'react-dom/client';
import type {Root} from 'react-dom/client';

import {dispatch, getState, initialState, reducer, resetState, subscribe, useTrackerState, wsHandlers} from './store';
import type {Issue, Project} from './types';

const proj = (id: string, name: string, extra: Partial<Project> = {}): Project => ({id, team_id: 't', identifier: 'AB', name, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const issue = (id: string, number: number, sortOrder = 0, extra: Partial<Issue> = {}): Issue => ({
    id,
    project_id: 'p',
    number,
    title: id,
    description: '',
    status_id: 's',
    priority: 0,
    assignee_id: '',
    parent_id: '',
    sort_order: sortOrder,
    created_by: 'u',
    create_at: 1,
    update_at: 1,
    delete_at: 0,
    ...extra,
});

const ev = (name: string) => `custom_com.stickypigeon.workbench_${name}`;
const ids = (list: Array<{id: string}>) => list.map((x) => x.id);

beforeEach(resetState);

describe('reducer edges', () => {
    test('unknown action returns the same state object', () => {
        const s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('a', 1)]});
        expect(reducer(s, {type: 'nope'} as unknown as Parameters<typeof reducer>[1])).toBe(s);
    });

    test('issuesLoaded merges with issues already loaded from another project', () => {
        let s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('a1', 1, 0, {project_id: 'A'})]});
        s = reducer(s, {type: 'issuesLoaded', issues: [issue('b1', 1, 0, {project_id: 'B'})]});
        expect(ids(s.issues).sort()).toEqual(['a1', 'b1']);
    });

    test('issuesLoaded with an empty list keeps existing issues', () => {
        const s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('a', 1)]});
        expect(ids(reducer(s, {type: 'issuesLoaded', issues: []}).issues)).toEqual(['a']);
    });

    test('reloading a page never prunes issues the server no longer returns', () => {
        // Finding: merge-only load; an issue deleted while the socket was down stays visible.
        let s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('a', 1), issue('b', 2)]});
        s = reducer(s, {type: 'issuesLoaded', issues: [issue('a', 1)]});
        expect(ids(s.issues)).toEqual(['a', 'b']);
    });

    test('duplicate ids inside one load batch: the last wins', () => {
        const s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('a', 1, 0, {title: 'one'}), issue('a', 1, 0, {title: 'two'})]});
        expect(s.issues.filter((i) => i.id === 'a')).toHaveLength(1);
        expect(s.issues[0].title).toBe('two');
    });

    test('equal sort_order and number across projects break ties by id, independent of input order', () => {
        const xs = [issue('c', 1, 0, {project_id: 'P2'}), issue('a', 1, 0, {project_id: 'P1'}), issue('b', 1, 0, {project_id: 'P3'})];
        const s1 = reducer(initialState, {type: 'issuesLoaded', issues: xs});
        const s2 = reducer(initialState, {type: 'issuesLoaded', issues: [...xs].reverse()});
        expect(ids(s1.issues)).toEqual(['a', 'b', 'c']);
        expect(ids(s2.issues)).toEqual(['a', 'b', 'c']);
    });

    test('negative and fractional sort_order order numerically', () => {
        const s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('z', 1, 1.5), issue('y', 2, -3), issue('x', 3, 1.25), issue('w', 4, 10)]});
        expect(ids(s.issues)).toEqual(['y', 'x', 'z', 'w']);
    });

    test('number is compared numerically, not as text (10 after 9)', () => {
        const s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('ten', 10), issue('nine', 9), issue('one', 1)]});
        expect(ids(s.issues)).toEqual(['one', 'nine', 'ten']);
    });

    test('projects with equal names tie-break by id; order is case-insensitive-ish', () => {
        const s = reducer(initialState, {type: 'projectsLoaded', projects: [proj('2', 'Same'), proj('1', 'Same'), proj('3', 'beta'), proj('4', 'Alpha')]});
        expect(ids(s.projects)).toEqual(['4', '3', '1', '2']);
    });

    test('renaming a project via upsert moves it', () => {
        let s = reducer(initialState, {type: 'projectsLoaded', projects: [proj('1', 'A'), proj('2', 'B')]});
        s = reducer(s, {type: 'projectCreated', project: proj('1', 'C')});
        expect(ids(s.projects)).toEqual(['2', '1']);
        expect(s.projects).toHaveLength(2);
    });

    test('issueDeleted on empty state is safe', () => {
        expect(reducer(initialState, {type: 'issueDeleted', issueId: 'x'}).issues).toEqual([]);
    });
});

describe('websocket event edges', () => {
    test('project of another team is stored (store is not team-partitioned)', () => {
        // Finding: switching teams can show stale projects unless the UI filters by team_id.
        wsHandlers[ev('project_created')]({data: {project: proj('1', 'Mine', {team_id: 'T1'})}});
        wsHandlers[ev('project_created')]({data: {project: proj('2', 'Theirs', {team_id: 'T2'})}});
        expect(getState().projects.map((p) => p.team_id).sort()).toEqual(['T1', 'T2']);
    });

    test('issue for an unknown project is stored anyway', () => {
        wsHandlers[ev('issue_created')]({data: {issue: issue('a', 1, 0, {project_id: 'never-loaded'})}});
        expect(getState().issues).toHaveLength(1);
        expect(getState().projects).toHaveLength(0);
    });

    test('issue_updated for an issue not in state inserts it (upsert)', () => {
        wsHandlers[ev('issue_updated')]({data: {issue: issue('a', 1)}});
        expect(ids(getState().issues)).toEqual(['a']);
    });

    test('out of order: updated then late created keeps the newer data', () => {
        // An older event never overwrites newer data (update_at guard).
        wsHandlers[ev('issue_updated')]({data: {issue: issue('a', 1, 0, {title: 'new', update_at: 20})}});
        wsHandlers[ev('issue_created')]({data: {issue: issue('a', 1, 0, {title: 'old', update_at: 10})}});
        expect(getState().issues).toHaveLength(1);
        expect(getState().issues[0].title).toBe('new');
    });

    test('out of order: deleted then late updated is ignored (tombstone)', () => {
        wsHandlers[ev('issue_created')]({data: {issue: issue('a', 1)}});
        wsHandlers[ev('issue_deleted')]({data: {issue_id: 'a', project_id: 'p'}});
        wsHandlers[ev('issue_updated')]({data: {issue: issue('a', 1, 0, {title: 'late'})}});
        expect(getState().issues).toHaveLength(0);
    });

    test('duplicate created events are idempotent', () => {
        const p = proj('1', 'A');
        const i = issue('a', 1);
        for (let n = 0; n < 3; n++) {
            wsHandlers[ev('project_created')]({data: {project: p}});
            wsHandlers[ev('issue_created')]({data: {issue: i}});
            wsHandlers[ev('issue_created')]({data: {issue: JSON.stringify(i)}});
        }
        expect(getState().projects).toHaveLength(1);
        expect(getState().issues).toHaveLength(1);
    });

    test('duplicate deleted events are harmless', () => {
        wsHandlers[ev('issue_created')]({data: {issue: issue('a', 1)}});
        wsHandlers[ev('issue_deleted')]({data: {issue_id: 'a', project_id: 'p'}});
        expect(() => wsHandlers[ev('issue_deleted')]({data: {issue_id: 'a', project_id: 'p'}})).not.toThrow();
        expect(getState().issues).toHaveLength(0);
    });

    test.each([
        ['invalid JSON string', '{"id": "a",'],
        ['JSON null string', 'null'],
        ['JSON string literal', '"a"'],
        ['JSON number', '42'],
        ['JSON array', '[{"id":"a"}]'],
        ['object without id', {title: 'x'}],
        ['object with empty id', {id: ''}],
        ['empty string', ''],
        ['number', 7],
        ['boolean', true],
    ])('issue payload %s is ignored without throwing', (_label, value) => {
        const before = getState();
        for (const name of ['issue_created', 'issue_updated']) {
            expect(() => wsHandlers[ev(name)]({data: {issue: value}})).not.toThrow();
        }
        expect(() => wsHandlers[ev('project_created')]({data: {project: value}})).not.toThrow();
        expect(getState()).toBe(before);
    });

    test.each([
        ['undefined msg', undefined],
        ['null msg', null],
        ['null data', {data: null}],
        ['array data', {data: []}],
        ['number data', {data: 1}],
    ])('%s is ignored by every handler', (_label, msg) => {
        const before = getState();
        for (const h of Object.values(wsHandlers)) {
            expect(() => h(msg as unknown as {data?: unknown})).not.toThrow();
        }
        expect(getState()).toBe(before);
    });

    test('whole data object delivered as a JSON string is ignored', () => {
        const before = getState();
        wsHandlers[ev('issue_created')]({data: JSON.stringify({issue: issue('a', 1)})});
        expect(getState()).toBe(before);
    });

    test('issue_deleted with empty or missing issue_id is ignored', () => {
        wsHandlers[ev('issue_created')]({data: {issue: issue('a', 1)}});
        const before = getState();
        wsHandlers[ev('issue_deleted')]({data: {issue_id: ''}});
        wsHandlers[ev('issue_deleted')]({data: {project_id: 'p'}});
        expect(getState()).toBe(before);
    });

    test('issue_deleted with a digits-only issue_id still removes the issue', () => {
        wsHandlers[ev('issue_created')]({data: {issue: issue('12345', 1)}});
        wsHandlers[ev('issue_deleted')]({data: {issue_id: '12345', project_id: 'p'}});
        expect(getState().issues).toHaveLength(0);
    });

    test('issue_deleted ids are raw strings: a JSON-quoted issue_id does not match', () => {
        wsHandlers[ev('issue_created')]({data: {issue: issue('a', 1)}});
        wsHandlers[ev('issue_deleted')]({data: {issue_id: '"a"', project_id: 'p'}});
        expect(getState().issues).toHaveLength(1);
    });
});

describe('subscribe / resetState', () => {
    test('resetState clears to initialState and notifies', () => {
        dispatch({type: 'projectsLoaded', projects: [proj('1', 'A')]});
        dispatch({type: 'issuesLoaded', issues: [issue('a', 1)]});
        const fn = jest.fn();
        const off = subscribe(fn);
        resetState();
        expect(getState()).toBe(initialState);
        expect(getState()).toEqual({projects: [], issues: [], deletedIssueIds: [], deletedAt: {}, labels: {}, milestones: {}, components: {}, sprints: {}});
        expect(fn).toHaveBeenCalledTimes(1);
        off();
    });

    test('initialState is not mutated by dispatches', () => {
        dispatch({type: 'issueUpserted', issue: issue('a', 1)});
        dispatch({type: 'projectCreated', project: proj('1', 'A')});
        expect(initialState).toEqual({projects: [], issues: [], deletedIssueIds: [], deletedAt: {}, labels: {}, milestones: {}, components: {}, sprints: {}});
    });

    test('many subscribe/unsubscribe cycles leave no listeners behind', () => {
        const fns = Array.from({length: 500}, () => jest.fn());
        for (let round = 0; round < 3; round++) {
            const offs = fns.map((f) => subscribe(f));
            offs.forEach((off) => off());
        }
        dispatch({type: 'issueUpserted', issue: issue('a', 1)});
        fns.forEach((f) => expect(f).not.toHaveBeenCalled());
    });

    test('unsubscribe twice is safe and does not remove another listener', () => {
        const a = jest.fn();
        const b = jest.fn();
        const offA = subscribe(a);
        const offB = subscribe(b);
        offA();
        expect(() => offA()).not.toThrow();
        dispatch({type: 'issueUpserted', issue: issue('a', 1)});
        expect(a).not.toHaveBeenCalled();
        expect(b).toHaveBeenCalledTimes(1);
        offB();
    });

    test('listener that unsubscribes itself during notification does not break others', () => {
        const b = jest.fn();
        let offA: () => void = () => {};
        const a = jest.fn(() => offA());
        offA = subscribe(a);
        const offB = subscribe(b);
        dispatch({type: 'issueUpserted', issue: issue('a', 1)});
        dispatch({type: 'issueUpserted', issue: issue('b', 2)});
        expect(a).toHaveBeenCalledTimes(1);
        expect(b).toHaveBeenCalledTimes(2);
        offB();
    });

    test('listener sees the new state when notified', () => {
        const seen: number[] = [];
        const off = subscribe(() => seen.push(getState().issues.length));
        dispatch({type: 'issueUpserted', issue: issue('a', 1)});
        dispatch({type: 'issueUpserted', issue: issue('b', 2)});
        expect(seen).toEqual([1, 2]);
        off();
    });
});

describe('useTrackerState', () => {
    let container: HTMLDivElement;
    let root: Root;
    let renders = 0;

    function View() {
        const s = useTrackerState();
        renders++;
        return createElement('span', null, `${s.projects.length}/${ids(s.issues).join(',')}`);
    }

    beforeAll(() => {
        (globalThis as unknown as {IS_REACT_ACT_ENVIRONMENT: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
    });

    beforeEach(() => {
        renders = 0;
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    test('re-renders on dispatch, ws event and reset', () => {
        act(() => root.render(createElement(View)));
        expect(container.textContent).toBe('0/');
        act(() => dispatch({type: 'issuesLoaded', issues: [issue('b', 2), issue('a', 1)]}));
        expect(container.textContent).toBe('0/a,b');
        act(() => wsHandlers[ev('project_created')]({data: {project: proj('1', 'A')}}));
        expect(container.textContent).toBe('1/a,b');
        act(() => wsHandlers[ev('issue_deleted')]({data: {issue_id: 'a', project_id: 'p'}}));
        expect(container.textContent).toBe('1/b');
        act(() => resetState());
        expect(container.textContent).toBe('0/');
    });

    test('ignored ws message does not re-render', () => {
        act(() => root.render(createElement(View)));
        const before = renders;
        act(() => wsHandlers[ev('issue_created')]({data: {issue: '{bad'}}));
        expect(renders).toBe(before);
    });

    test('unmount unsubscribes: later dispatches do not render', () => {
        act(() => root.render(createElement(View)));
        act(() => root.unmount());
        const before = renders;
        act(() => dispatch({type: 'issueUpserted', issue: issue('z', 1)}));
        expect(renders).toBe(before);
        root = createRoot(container); // afterEach unmounts again
    });
});

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {dispatch, getState, initialState, reducer, resetState, subscribe, wsHandlers} from './store';
import type {Issue, Project} from './types';

const proj = (id: string, name: string): Project => ({id, team_id: 't', identifier: 'AB', name, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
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

describe('reducer', () => {
    test('projects are ordered by name and upserted by id', () => {
        let s = reducer(initialState, {type: 'projectsLoaded', projects: [proj('2', 'Beta'), proj('1', 'Alpha')]});
        expect(s.projects.map((p) => p.id)).toEqual(['1', '2']);
        s = reducer(s, {type: 'projectCreated', project: proj('3', 'Aardvark')});
        expect(s.projects.map((p) => p.id)).toEqual(['3', '1', '2']);
        s = reducer(s, {type: 'projectCreated', project: proj('1', 'Zed')});
        expect(s.projects.map((p) => p.name)).toEqual(['Aardvark', 'Beta', 'Zed']);
    });

    test('issues are ordered by sort_order then number', () => {
        const s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('c', 3, 1), issue('b', 2, 0), issue('a', 1, 1), issue('d', 4, 0)]});
        expect(s.issues.map((i) => i.id)).toEqual(['b', 'd', 'a', 'c']);
    });

    test('issueUpserted replaces by id and reorders', () => {
        let s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('a', 1), issue('b', 2)]});
        s = reducer(s, {type: 'issueUpserted', issue: issue('a', 1, 5, {title: 'new'})});
        expect(s.issues.map((i) => i.id)).toEqual(['b', 'a']);
        expect(s.issues).toHaveLength(2);
        expect(s.issues[1].title).toBe('new');
        s = reducer(s, {type: 'issueUpserted', issue: issue('z', 9)});
        expect(s.issues.map((i) => i.id)).toEqual(['b', 'z', 'a']);
    });

    test('issueDeleted removes the issue; unknown id is a no-op', () => {
        const s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('a', 1), issue('b', 2)]});
        expect(reducer(s, {type: 'issueDeleted', issueId: 'a'}).issues.map((i) => i.id)).toEqual(['b']);
        expect(reducer(s, {type: 'issueDeleted', issueId: 'x'}).issues).toHaveLength(2);
    });

    test('does not mutate the previous state', () => {
        const s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('a', 1)]});
        const snapshot = JSON.stringify(s);
        reducer(s, {type: 'issueUpserted', issue: issue('b', 2)});
        reducer(s, {type: 'issueDeleted', issueId: 'a'});
        expect(JSON.stringify(s)).toBe(snapshot);
    });
});

describe('reducer: replace, tombstones, staleness', () => {
    test('issuesLoaded with replace swaps only that project', () => {
        let s = reducer(initialState, {type: 'issuesLoaded', issues: [issue('a', 1), issue('b', 2), issue('x', 1, 0, {project_id: 'other'})]});
        s = reducer(s, {type: 'issuesLoaded', issues: [issue('a', 1)], replace: {projectId: 'p'}});
        expect(s.issues.map((i) => i.id).sort()).toEqual(['a', 'x']);
    });

    test('older update_at is dropped, equal replaces', () => {
        let s = reducer(initialState, {type: 'issueUpserted', issue: issue('a', 1, 0, {title: 'v2', update_at: 20})});
        s = reducer(s, {type: 'issueUpserted', issue: issue('a', 1, 0, {title: 'v1', update_at: 10})});
        expect(s.issues[0].title).toBe('v2');
        s = reducer(s, {type: 'issueUpserted', issue: issue('a', 1, 0, {title: 'v2b', update_at: 20})});
        expect(s.issues[0].title).toBe('v2b');
    });

    test('a deleted id is ignored until a server load contains it again', () => {
        let s = reducer(initialState, {type: 'issueUpserted', issue: issue('a', 1)});
        s = reducer(s, {type: 'issueDeleted', issueId: 'a'});
        s = reducer(s, {type: 'issueUpserted', issue: issue('a', 1)});
        expect(s.issues).toHaveLength(0);
        s = reducer(s, {type: 'issuesLoaded', issues: [issue('a', 1)]});
        expect(s.issues).toHaveLength(1);
        s = reducer(s, {type: 'issueUpserted', issue: issue('a', 1, 0, {title: 'again', update_at: 5})});
        expect(s.issues[0].title).toBe('again');
    });
});

describe('websocket handlers', () => {
    const ev = (name: string) => `custom_com.stickypigeon.workbench_${name}`;
    beforeEach(resetState);

    test('registers exactly the fifteen events', () => {
        const meta = ['label', 'milestone', 'component'].flatMap((k) => ['created', 'updated', 'deleted'].map((v) => `${k}_${v}`));
        expect(Object.keys(wsHandlers).sort()).toEqual(['project_created', 'issue_created', 'issue_updated', 'issue_deleted', 'inbox_item', 'sprints_changed', ...meta].map(ev).sort());
    });

    test('handles object payloads', () => {
        wsHandlers[ev('project_created')]({data: {project: proj('1', 'A')}});
        wsHandlers[ev('issue_created')]({data: {issue: issue('a', 1)}});
        wsHandlers[ev('issue_updated')]({data: {issue: issue('a', 1, 0, {title: 'upd'})}});
        expect(getState().projects).toHaveLength(1);
        expect(getState().issues[0].title).toBe('upd');
        wsHandlers[ev('issue_deleted')]({data: {issue_id: 'a', project_id: 'p'}});
        expect(getState().issues).toHaveLength(0);
    });

    test('handles JSON-stringified payload values', () => {
        wsHandlers[ev('project_created')]({data: {project: JSON.stringify(proj('1', 'A'))}});
        wsHandlers[ev('issue_created')]({data: {issue: JSON.stringify(issue('a', 1))}});
        expect(getState().projects).toHaveLength(1);
        expect(getState().issues).toHaveLength(1);
        wsHandlers[ev('issue_deleted')]({data: {issue_id: 'a', project_id: 'p'}});
        expect(getState().issues).toHaveLength(0);
    });

    test('ignores malformed messages', () => {
        const before = getState();
        wsHandlers[ev('issue_created')]({});
        wsHandlers[ev('issue_created')]({data: 'nope'});
        wsHandlers[ev('issue_created')]({data: {issue: '{not json'}});
        wsHandlers[ev('issue_deleted')]({data: {}});
        wsHandlers[ev('project_created')]({data: {project: null}});
        expect(getState()).toBe(before);
    });
});

test('subscribers are notified only on change and can unsubscribe', () => {
    resetState();
    const fn = jest.fn();
    const off = subscribe(fn);
    dispatch({type: 'issueDeleted', issueId: 'none'});
    expect(fn).toHaveBeenCalledTimes(1); // filter returns a new array
    dispatch({type: 'issueUpserted', issue: issue('a', 1)});
    expect(fn).toHaveBeenCalledTimes(2);
    off();
    dispatch({type: 'issueUpserted', issue: issue('b', 2)});
    expect(fn).toHaveBeenCalledTimes(2);
});

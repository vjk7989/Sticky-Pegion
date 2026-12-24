// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for the reconnect resync (H2.10). Tests named "FINDING" pin current behavior that the
// test writer reported as questionable; they pass today and should change if the behavior is fixed.

import * as client from './client';
import {dispatch, getState, resetState, resync, subscribe, wsHandlers} from './store';
import type {Issue, Project} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    listProjects: jest.fn(),
    listIssues: jest.fn(),
    listLabels: jest.fn(),
    getProject: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const ev = (name: string) => `custom_com.stickypigeon.workbench_${name}`;
const proj = (id: string, team = 't'): Project => ({id, team_id: team, identifier: id.toUpperCase(), name: id, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const mk = (id: string, projectId: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: projectId, number: 1, title: id, description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const cur = (t: string) => () => t;
const ids = () => getState().issues.map((i) => i.id).sort();

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

const flush = () => new Promise((r) => setTimeout(r));

let warn: jest.SpyInstance;
beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mocked.listLabels.mockResolvedValue([]);
    mocked.getProject.mockResolvedValue({project: {} as Project, statuses: []});
});

afterEach(() => {
    warn.mockRestore();
});

describe('no-op guards', () => {
    test('empty team id with a non-empty current team does nothing', async () => {
        await resync('', cur('t'));
        expect(mocked.listProjects).not.toHaveBeenCalled();
    });

    test('a team id when no team is current does nothing', async () => {
        await resync('t', cur(''));
        expect(mocked.listProjects).not.toHaveBeenCalled();
        expect(getState().projects).toEqual([]);
    });

    test('no loaded issues: projects reload but no issue fetch', async () => {
        mocked.listProjects.mockResolvedValue([proj('a')]);
        await resync('t', cur('t'));
        expect(getState().projects.map((p) => p.id)).toEqual(['a']);
        expect(mocked.listIssues).not.toHaveBeenCalled();
    });

    test('empty project list: nothing fetched, loaded issues untouched', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('x', 'a')]});
        mocked.listProjects.mockResolvedValue([]);
        await resync('t', cur('t'));
        expect(mocked.listIssues).not.toHaveBeenCalled();
        expect(ids()).toEqual(['x']);
    });
});

describe('fetch selection', () => {
    test('each loaded project of the team is fetched exactly once with page 0 / 200', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('a1', 'a'), mk('a2', 'a'), mk('b1', 'b')]});
        mocked.listProjects.mockResolvedValue([proj('a'), proj('b'), proj('c')]);
        mocked.listIssues.mockImplementation(async (id) => [mk(`${id}-srv`, id)]);
        await resync('t', cur('t'));
        expect(mocked.listIssues).toHaveBeenCalledTimes(2);
        expect(mocked.listIssues).toHaveBeenCalledWith('a', {page: 0, per_page: 200});
        expect(mocked.listIssues).toHaveBeenCalledWith('b', {page: 0, per_page: 200});
        expect(ids()).toEqual(['a-srv', 'b-srv']);
    });

    test('projects of another team in state are never fetched and their issues stay', async () => {
        dispatch({type: 'projectsLoaded', projects: [proj('o', 'other')]});
        dispatch({type: 'issuesLoaded', issues: [mk('o1', 'o'), mk('a1', 'a')]});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        mocked.listIssues.mockResolvedValue([mk('a1', 'a', {update_at: 2})]);
        await resync('t', cur('t'));
        expect(mocked.listIssues).toHaveBeenCalledTimes(1);
        expect(mocked.listIssues).toHaveBeenCalledWith('a', expect.anything());
        expect(ids()).toEqual(['a1', 'o1']);
    });

    test('a project gone from listProjects is removed from state together with its issues', async () => {
        dispatch({type: 'projectsLoaded', projects: [proj('a'), proj('z')]});
        dispatch({type: 'issuesLoaded', issues: [mk('a1', 'a'), mk('z1', 'z')]});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        mocked.listIssues.mockResolvedValue([mk('a1', 'a')]);
        await resync('t', cur('t'));
        expect(mocked.listIssues).not.toHaveBeenCalledWith('z', expect.anything());
        expect(getState().projects.map((p) => p.id)).toEqual(['a']);
        expect(ids()).toEqual(['a1']);
    });

    test('listProjects fails: no issue fetch, state unchanged, one warning', async () => {
        dispatch({type: 'projectsLoaded', projects: [proj('a')]});
        dispatch({type: 'issuesLoaded', issues: [mk('a1', 'a')]});
        const before = getState();
        mocked.listProjects.mockRejectedValue(new Error('down'));
        await expect(resync('t', cur('t'))).resolves.toBeUndefined();
        expect(mocked.listIssues).not.toHaveBeenCalled();
        expect(getState()).toBe(before);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toBe('workbench: resync failed');
    });
});

describe('failures', () => {
    test('one project failing does not stop the others', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('a1', 'a'), mk('b1', 'b'), mk('c1', 'c')]});
        mocked.listProjects.mockResolvedValue([proj('a'), proj('b'), proj('c')]);
        mocked.listIssues.mockImplementation(async (id) => {
            if (id === 'b') {
                throw new Error('b failed');
            }
            return [mk(`${id}-new`, id)];
        });
        await resync('t', cur('t'));
        expect(ids()).toEqual(['a-new', 'b1', 'c-new']);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toBe('workbench: resync of project issues failed');
    });

    test('all projects failing: each warns, state keeps the old issues', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('a1', 'a'), mk('b1', 'b')]});
        mocked.listProjects.mockResolvedValue([proj('a'), proj('b')]);
        mocked.listIssues.mockRejectedValue(new Error('x'));
        await expect(resync('t', cur('t'))).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledTimes(2);
        expect(ids()).toEqual(['a1', 'b1']);
    });

    test('warning carries a fixed message and the error only: no team or project ids', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('x', 'secret-project')]});
        mocked.listProjects.mockResolvedValue([proj('secret-project', 'secret-team')]);
        const err = new client.ApiError('forbidden', 403);
        mocked.listIssues.mockRejectedValue(err);
        await resync('secret-team', cur('secret-team'));
        expect(warn).toHaveBeenCalledTimes(1);
        const [msg, ...rest] = warn.mock.calls[0];
        expect(msg).toBe('workbench: resync of project issues failed');
        expect(rest).toEqual([err]);
        expect(JSON.stringify(warn.mock.calls[0])).not.toMatch(/secret/);
    });

    test('a non-Error rejection is also swallowed', async () => {
        mocked.listProjects.mockRejectedValue('plain string');
        await expect(resync('t', cur('t'))).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith('workbench: resync failed', 'plain string');
    });
});

describe('team switch', () => {
    test('switch during projectsLoaded dispatch: no issue fetch is sent and results are dropped', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('a1', 'a')]});
        let team = 't';
        const unsub = subscribe(() => {
            if (getState().projects.length) {
                team = 'other';
            }
        });
        mocked.listProjects.mockResolvedValue([proj('a')]);
        mocked.listIssues.mockResolvedValue([mk('srv', 'a')]);
        await resync('t', () => team);
        unsub();
        expect(ids()).toEqual(['a1']);

        expect(mocked.listIssues).not.toHaveBeenCalled();
    });

    test('switch while listIssues is in flight drops that result', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('a1', 'a')]});
        let team = 't';
        const d = deferred<Issue[]>();
        mocked.listProjects.mockResolvedValue([proj('a')]);
        mocked.listIssues.mockReturnValue(d.promise);
        const p = resync('t', () => team);
        await flush();
        team = 'other';
        d.resolve([mk('srv', 'a')]);
        await p;
        expect(ids()).toEqual(['a1']);
    });
});

describe('overlapping resyncs and live events', () => {
    test('two reconnects resolving in order: final state equals the later response, no duplicates', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('x', 'a')]});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        const first = deferred<Issue[]>();
        const second = deferred<Issue[]>();
        mocked.listIssues.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const p1 = resync('t', cur('t'));
        await flush();
        const p2 = resync('t', cur('t'));
        await flush();
        first.resolve([mk('x', 'a', {title: 'v1', update_at: 2})]);
        await flush();
        second.resolve([mk('x', 'a', {title: 'v2', update_at: 3}), mk('y', 'a', {update_at: 3})]);
        await Promise.all([p1, p2]);
        expect(ids()).toEqual(['x', 'y']);
        expect(getState().issues.find((i) => i.id === 'x')?.title).toBe('v2');
        expect(getState().projects.map((p) => p.id)).toEqual(['a']);
    });

    test('ordering race: an older resync response arriving last is dropped', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('x', 'a')]});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        const older = deferred<Issue[]>();
        const newer = deferred<Issue[]>();
        mocked.listIssues.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
        const p1 = resync('t', cur('t'));
        await flush();
        const p2 = resync('t', cur('t'));
        await flush();
        newer.resolve([mk('x', 'a', {title: 'v2', update_at: 3}), mk('y', 'a', {update_at: 3})]);
        await flush();
        older.resolve([mk('x', 'a', {title: 'v1', update_at: 2})]);
        await Promise.all([p1, p2]);

        expect(getState().issues.filter((i) => i.id === 'x')).toHaveLength(1);
        expect(ids()).toEqual(['x', 'y']);
        expect(getState().issues.find((i) => i.id === 'x')?.title).toBe('v2');
    });

    test('issue_deleted during resync: the server copy fetched before the delete does not bring it back', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('x', 'a'), mk('k', 'a')]});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        const d = deferred<Issue[]>();
        mocked.listIssues.mockReturnValue(d.promise);
        const p = resync('t', cur('t'));
        await flush();
        wsHandlers[ev('issue_deleted')]({data: {issue_id: 'x'}});
        expect(ids()).toEqual(['k']);
        expect(getState().deletedIssueIds).toEqual(['x']);
        d.resolve([mk('x', 'a'), mk('k', 'a')]);
        await p;
        expect(ids()).toEqual(['k']);
        expect(getState().deletedIssueIds).toEqual(['x']);

        // The tombstone is kept, so a late update for the deleted issue is still ignored.
        wsHandlers[ev('issue_updated')]({data: {issue: mk('x', 'a', {update_at: 9})}});
        expect(ids()).toEqual(['k']);
    });

    test('a live issue_updated newer than the resync response is kept over the older server copy', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('x', 'a', {update_at: 1})]});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        const d = deferred<Issue[]>();
        mocked.listIssues.mockReturnValue(d.promise);
        const p = resync('t', cur('t'));
        await flush();
        wsHandlers[ev('issue_updated')]({data: {issue: mk('x', 'a', {title: 'live', update_at: 5})}});
        expect(getState().issues[0].title).toBe('live');
        d.resolve([mk('x', 'a', {title: 'server-old', update_at: 2})]);
        await p;
        expect(getState().issues).toHaveLength(1);
        expect(getState().issues[0].title).toBe('live');
        expect(getState().issues[0].update_at).toBe(5);
    });

    test('issue_created during resync, absent from the server snapshot, is kept', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('x', 'a')]});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        const d = deferred<Issue[]>();
        mocked.listIssues.mockReturnValue(d.promise);
        const p = resync('t', cur('t'));
        await flush();
        wsHandlers[ev('issue_created')]({data: {issue: mk('new', 'a', {create_at: Date.now(), update_at: Date.now()})}});
        expect(ids()).toEqual(['new', 'x']);
        d.resolve([mk('x', 'a')]);
        await p;
        expect(ids()).toEqual(['new', 'x']);
    });
});

describe('page size boundary', () => {
    const many = (n: number, from = 0) => Array.from({length: n}, (_, i) => mk(`i${i + from}`, 'a', {number: i + from}));

    test('FINDING: exactly 200 returned replaces 250 loaded issues, dropping the 50 loaded via other pages', async () => {
        dispatch({type: 'issuesLoaded', issues: many(250)});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        mocked.listIssues.mockResolvedValue(many(200));
        await resync('t', cur('t'));
        const a = getState().issues.filter((i) => i.project_id === 'a');
        expect(a).toHaveLength(200);
        expect(a.some((i) => i.id === 'i249')).toBe(false);
    });

    test('199 returned (last page) replaces loaded issues with the server set', async () => {
        dispatch({type: 'issuesLoaded', issues: many(201)});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        mocked.listIssues.mockResolvedValue(many(199));
        await resync('t', cur('t'));
        expect(getState().issues).toHaveLength(199);
    });

    test('server returning duplicate ids in one page yields one issue each', async () => {
        dispatch({type: 'issuesLoaded', issues: [mk('x', 'a')]});
        mocked.listProjects.mockResolvedValue([proj('a')]);
        mocked.listIssues.mockResolvedValue([mk('x', 'a', {title: 'first'}), mk('x', 'a', {title: 'last'})]);
        await resync('t', cur('t'));
        expect(getState().issues).toHaveLength(1);
        expect(getState().issues[0].title).toBe('last');
    });
});

describe('reconnect registration', () => {
    type Init = {initialize(r: unknown, s: unknown): void};

    function load(host: unknown, registry: Record<string, unknown>) {
        (window as unknown as {registerPlugin: unknown}).registerPlugin = (_id: string, plugin: Init) => plugin.initialize(registry, host);
        let mod: typeof client = client;
        jest.isolateModules(() => {
            require('./index');
            mod = require('./client');
        });
        return mod as jest.Mocked<typeof client>;
    }

    test('reconnect before a host store exists does not crash and fetches nothing', async () => {
        let handler: (() => unknown) | undefined;
        const registerReconnectHandler = jest.fn((h: () => unknown) => {
            handler = h;
        });
        const registry = {registerProduct: jest.fn(), registerReconnectHandler};
        const c = load(undefined, registry);
        expect(handler).toBeDefined();
        expect(() => handler?.()).not.toThrow();
        await flush();
        expect(c.listProjects).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
    });

    test('host state without teams does not crash and fetches nothing', async () => {
        let handler: (() => unknown) | undefined;
        const registerReconnectHandler = jest.fn((h: () => unknown) => {
            handler = h;
        });
        const registry = {registerProduct: jest.fn(), registerReconnectHandler};
        const c = load({getState: () => ({}), subscribe: () => () => {}}, registry);
        handler?.();
        await flush();
        expect(c.listProjects).not.toHaveBeenCalled();
    });

    test('the handler reads the team at reconnect time, not at registration time', async () => {
        let team = 't1';
        let handler: (() => unknown) | undefined;
        const registerReconnectHandler = jest.fn((h: () => unknown) => {
            handler = h;
        });
        const registry = {registerProduct: jest.fn(), registerReconnectHandler};
        const c = load({getState: () => ({entities: {teams: {currentTeamId: team}}}), subscribe: () => () => {}}, registry);
        c.listProjects.mockResolvedValue([]);
        team = 't2';
        handler?.();
        await flush();
        expect(c.listProjects).toHaveBeenCalledTimes(1);
        expect(c.listProjects).toHaveBeenCalledWith('t2');
    });

    test('a registry without registerReconnectHandler (older host) initializes without error', () => {
        const registry = {registerProduct: jest.fn()};
        expect(() => load(undefined, registry)).not.toThrow();
        expect(registry.registerProduct).toHaveBeenCalledTimes(13);
    });
});

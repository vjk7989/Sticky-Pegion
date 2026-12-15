// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {getState, resetState} from '../store';
import type {Issue, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    getIssueByKey: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const mkProject = (id: string, identifier: string, team = 't'): Project => ({id, team_id: team, identifier, name: `Proj ${identifier}`, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const projA = mkProject('pa', 'AAA');
const projB = mkProject('pb', 'BBB');
const mkIssue = (id: string, projectId: string, number: number): Issue => ({id, project_id: projectId, number, title: `Issue ${id}`, description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const issue9 = mkIssue('i9', 'pb', 9);
const issue1 = mkIssue('i1', 'pa', 1);

type Deferred<T> = {promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void};
function deferred<T>(): Deferred<T> {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

function setSearch(search: string) {
    window.history.pushState({}, '', `/pigeon-loft/tracker${search}`);
}

// Host store whose current team can be switched; returns the switcher.
function hostWithTeam(initial: string) {
    let team = initial;
    const listeners = new Set<() => void>();
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: team}, users: {currentUserId: 'me'}}}),
        subscribe: (l: () => void) => {
            listeners.add(l);
            return () => {
                listeners.delete(l);
            };
        },
    });
    return (next: string) => act(() => {
        team = next;
        listeners.forEach((l) => l());
    });
}

type Listener = (...args: unknown[]) => void;
function installHistory(ret: unknown = jest.fn()) {
    const calls: Listener[] = [];
    const listen = jest.fn((fn: Listener) => {
        calls.push(fn);
        return ret;
    });
    (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {listen}};
    return {listen, latest: () => calls[calls.length - 1]};
}

const flush = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
});

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    setSearch('');
    hostWithTeam('t');
    mocked.listProjects.mockResolvedValue([projA, projB]);
    mocked.getProject.mockImplementation(async (id) => ({project: id === 'pa' ? projA : projB, statuses: [{id: 's', project_id: id, name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 0}]}));
    mocked.listIssues.mockImplementation(async (id) => (id === 'pb' ? [issue9] : [issue1]));
    mocked.getIssueByKey.mockResolvedValue(issue9);
});
afterEach(() => {
    setHostStore(null);
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
    setSearch('');
    jest.restoreAllMocks();
});

const aside = () => screen.findByRole('complementary', {name: 'Issue details'});

// While a deep-link lookup is pending the board shows no project, so wait for the lookup instead of a heading.
const lookupStarted = () => waitFor(() => expect(mocked.getIssueByKey).toHaveBeenCalled());
const heading = () => screen.findByRole('heading', {level: 2});

describe('URL parsing edges', () => {
    test('repeated ?issue uses the first value (URLSearchParams.get)', async () => {
        setSearch('?issue=BBB-9&issue=AAA-1');
        render(<TrackerMain/>);
        await aside();
        expect(mocked.getIssueByKey).toHaveBeenCalledTimes(1);
        expect(mocked.getIssueByKey).toHaveBeenCalledWith('t', 'BBB-9');
    });

    test('a malformed first value is ignored even when a later repeat is valid', async () => {
        setSearch('?issue=bbb-9&issue=BBB-9');
        render(<TrackerMain/>);
        await heading();
        await flush();
        expect(mocked.getIssueByKey).not.toHaveBeenCalled();
    });

    test('URL-encoded key ?issue=BBB%2D9 is decoded and accepted', async () => {
        setSearch('?issue=BBB%2D9');
        render(<TrackerMain/>);
        await aside();
        expect(mocked.getIssueByKey).toHaveBeenCalledWith('t', 'BBB-9');
    });

    test('a #hash after the key is not part of the key', async () => {
        setSearch('?issue=BBB-9#comments');
        render(<TrackerMain/>);
        await aside();
        expect(mocked.getIssueByKey).toHaveBeenCalledWith('t', 'BBB-9');
    });

    test('extra params before and after are tolerated', async () => {
        setSearch('?view=board&issue=BBB-9&x=%20y');
        render(<TrackerMain/>);
        await aside();
        expect(mocked.getIssueByKey).toHaveBeenCalledWith('t', 'BBB-9');
    });

    test.each([
        ['empty', '?issue='],
        ['lowercase', '?issue=tsk-1'],
        ['mixed case', '?issue=Tsk-1'],
        ['trailing space (+)', '?issue=TSK-1+'],
        ['leading encoded space', '?issue=%20TSK-1'],
        ['encoded newline suffix', '?issue=TSK-1%0A'],
        ['two dashes', '?issue=TSK--1'],
        ['negative', '?issue=TSK-%2D1'],
        ['unicode digit', '?issue=TSK-%D9%A1'],
        ['only key name', '?issue'],
        ['html', '?issue=%3Cb%3ETSK-1%3C%2Fb%3E'],
    ])('malformed (%s) %s is ignored', async (_label, search) => {
        setSearch(search);
        render(<TrackerMain/>);
        await heading();
        await flush();
        expect(mocked.getIssueByKey).not.toHaveBeenCalled();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test.each([
        ['min letters + min number', 'AB-1'],
        ['max letters', 'ABCDE-1'],
        ['max digits (18)', 'AB-123456789012345678'],
    ])('boundary key (%s) %s is accepted', async (_label, key) => {
        mocked.getIssueByKey.mockRejectedValue(new client.ApiError('nope', 404));
        setSearch(`?issue=${key}`);
        render(<TrackerMain/>);
        expect(await screen.findByText(`Issue ${key} not found`)).toBeTruthy();
        expect(mocked.getIssueByKey).toHaveBeenCalledWith('t', key);
    });

    test.each([
        ['1 letter', 'A-1'],
        ['6 letters', 'ABCDEF-1'],
        ['19 digits', 'AB-1234567890123456789'],
        ['leading zero', 'AB-01'],
    ])('just past the boundary (%s) %s is ignored', async (_label, key) => {
        setSearch(`?issue=${key}`);
        render(<TrackerMain/>);
        await heading();
        await flush();
        expect(mocked.getIssueByKey).not.toHaveBeenCalled();
    });
});

describe('errors', () => {
    test('a key from another team: server 404 for this team shows only the not-found text', async () => {
        mocked.getIssueByKey.mockRejectedValue(new client.ApiError('issue belongs to team other-team', 404));
        setSearch('?issue=OTH-3');
        render(<TrackerMain/>);
        const alert = await screen.findByText('Issue OTH-3 not found');
        expect(mocked.getIssueByKey).toHaveBeenCalledWith('t', 'OTH-3');
        expect(alert.textContent).not.toContain('other-team');
        expect(screen.queryByRole('complementary')).toBeNull();
    });

    test('ApiError with a non-404 status shows the server message, not "not found"', async () => {
        mocked.getIssueByKey.mockRejectedValue(new client.ApiError('forbidden', 403));
        setSearch('?issue=BBB-9');
        render(<TrackerMain/>);
        expect(await screen.findByText(/forbidden/)).toBeTruthy();
        expect(screen.queryByText(/not found/)).toBeNull();
    });

    test('error text containing HTML is rendered as text', async () => {
        mocked.getIssueByKey.mockRejectedValue(new Error('<img src=x onerror=alert(1)><b>boom</b>'));
        setSearch('?issue=BBB-9');
        render(<TrackerMain/>);
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toContain('<img src=x onerror=alert(1)><b>boom</b>');
        expect(alert.querySelector('img')).toBeNull();
        expect(alert.querySelector('b')).toBeNull();
    });

    test('Dismiss then the same URL navigation again shows the error again', async () => {
        const h = installHistory();
        mocked.getIssueByKey.mockRejectedValue(new client.ApiError('nope', 404));
        setSearch('?issue=ZZZ-5');
        render(<TrackerMain/>);
        await screen.findByText('Issue ZZZ-5 not found');
        fireEvent.click(screen.getByRole('button', {name: 'Dismiss'}));
        expect(screen.queryByRole('alert')).toBeNull();
        act(() => h.latest()());
        expect(await screen.findByText('Issue ZZZ-5 not found')).toBeTruthy();
        expect(mocked.getIssueByKey).toHaveBeenCalledTimes(2);
    });

    test('a later successful navigation clears an earlier error', async () => {
        const h = installHistory();
        mocked.getIssueByKey.mockRejectedValueOnce(new client.ApiError('nope', 404)).mockResolvedValueOnce(issue9);
        setSearch('?issue=ZZZ-5');
        render(<TrackerMain/>);
        await screen.findByText('Issue ZZZ-5 not found');
        setSearch('?issue=BBB-9');
        act(() => h.latest()());
        await aside();
        expect(screen.queryByText(/not found/)).toBeNull();
    });
});

describe('ordering and races', () => {
    test('newer navigation supersedes an older in-flight lookup (older resolves last)', async () => {
        const h = installHistory();
        const first = deferred<Issue>();
        const second = deferred<Issue>();
        mocked.getIssueByKey.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        setSearch('?issue=AAA-1');
        render(<TrackerMain/>);
        await lookupStarted();
        setSearch('?issue=BBB-9');
        act(() => h.latest()());
        await act(async () => second.resolve(issue9));
        await aside();
        await act(async () => first.resolve(mkIssue('i-stale', 'pa', 1)));
        const a = await aside();
        expect(a.textContent).toContain('BBB-9');
        expect(screen.getByRole('heading', {level: 2}).textContent).toContain('Proj BBB');
        expect(getState().issues.find((i) => i.id === 'i-stale')).toBeUndefined();
    });

    test('an older lookup failing after a newer success shows no error', async () => {
        const h = installHistory();
        const first = deferred<Issue>();
        mocked.getIssueByKey.mockReturnValueOnce(first.promise).mockResolvedValueOnce(issue9);
        setSearch('?issue=AAA-1');
        render(<TrackerMain/>);
        await lookupStarted();
        setSearch('?issue=BBB-9');
        act(() => h.latest()());
        await aside();
        await act(async () => first.reject(new Error('late failure')));
        expect(screen.queryByText(/late failure/)).toBeNull();
    });

    test('navigating to a URL without ?issue cancels an in-flight lookup', async () => {
        const h = installHistory();
        const first = deferred<Issue>();
        mocked.getIssueByKey.mockReturnValueOnce(first.promise);
        setSearch('?issue=BBB-9');
        render(<TrackerMain/>);
        await lookupStarted();
        setSearch('');
        act(() => h.latest()());
        await act(async () => first.resolve(issue9));

        expect(screen.queryByRole('complementary')).toBeNull();
        expect((await heading()).textContent).toContain('Proj AAA');
    });

    test('deep link before projects load: the target project is selected once they load, first project never loaded', async () => {
        const projects = deferred<Project[]>();
        mocked.listProjects.mockReturnValue(projects.promise);
        setSearch('?issue=BBB-9');
        render(<TrackerMain/>);
        await flush();
        expect(mocked.getIssueByKey).toHaveBeenCalled();
        expect(screen.queryByRole('complementary')).toBeNull();
        await act(async () => projects.resolve([projA, projB]));
        await aside();
        expect(screen.getByRole('heading', {level: 2}).textContent).toContain('Proj BBB');
        expect(mocked.listIssues).not.toHaveBeenCalledWith('pa', expect.anything());
    });

    test('projects loaded before the lookup resolves do not show or load the first project', async () => {
        const lookup = deferred<Issue>();
        mocked.getIssueByKey.mockReturnValue(lookup.promise);
        setSearch('?issue=BBB-9');
        render(<TrackerMain/>);
        await waitFor(() => expect(mocked.listProjects).toHaveBeenCalled());
        await flush();
        expect(screen.queryByRole('heading', {level: 2})).toBeNull();
        expect(mocked.listIssues).not.toHaveBeenCalled();
        await act(async () => lookup.resolve(issue9));
        await aside();
        expect(screen.getByRole('heading', {level: 2}).textContent).toContain('Proj BBB');
        expect(mocked.listIssues).not.toHaveBeenCalledWith('pa', expect.anything());
    });

    test('FINDING: issue beyond the first 200 of its project: page-0 replace drops it and the aside closes', async () => {
        mocked.listIssues.mockImplementation(async () => []); // page 0 of pb does not contain i9
        setSearch('?issue=BBB-9');
        render(<TrackerMain/>);
        await waitFor(() => expect(mocked.listIssues).toHaveBeenCalledWith('pb', expect.anything()));
        await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
        expect(getState().issues.find((i) => i.id === 'i9')).toBeUndefined();
        expect(screen.getByRole('heading', {level: 2}).textContent).toContain('Proj BBB');
        expect(screen.queryByRole('alert')).toBeNull(); // no message tells the user why
    });

    test('an issue whose project is not in this team list shows an error and does not open the aside', async () => {
        const orphan = mkIssue('ix', 'p-unknown', 4);
        mocked.getIssueByKey.mockResolvedValue(orphan);
        setSearch('?issue=XYZ-4');
        render(<TrackerMain/>);
        expect(await screen.findByText("Issue XYZ-4 is in a project that isn't available")).toBeTruthy();
        expect(screen.queryByRole('complementary')).toBeNull();
        expect(getState().issues.some((i) => i.id === 'ix')).toBe(false);
        expect((await heading()).textContent).toContain('Proj AAA');
    });

    test('lookup resolving after unmount: no state update warning, result dropped', async () => {
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        const lookup = deferred<Issue>();
        mocked.getIssueByKey.mockReturnValue(lookup.promise);
        setSearch('?issue=BBB-9');
        const {unmount} = render(<TrackerMain/>);
        await lookupStarted();
        unmount();
        await act(async () => lookup.resolve(issue9));
        expect(errSpy).not.toHaveBeenCalled();
        expect(getState().issues.find((i) => i.id === 'i9')).toBeUndefined();
    });

    test('lookup rejecting after unmount: no warning', async () => {
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        const lookup = deferred<Issue>();
        mocked.getIssueByKey.mockReturnValue(lookup.promise);
        setSearch('?issue=BBB-9');
        const {unmount} = render(<TrackerMain/>);
        await lookupStarted();
        unmount();
        await act(async () => lookup.reject(new client.ApiError('nope', 404)));
        expect(errSpy).not.toHaveBeenCalled();
    });
});

describe('team change', () => {
    test('team change while a lookup is in flight drops the old result', async () => {
        const switchTeam = hostWithTeam('t');
        const old = deferred<Issue>();
        mocked.getIssueByKey.mockReturnValueOnce(old.promise).mockRejectedValueOnce(new client.ApiError('nope', 404));
        mocked.listProjects.mockImplementation(async (team) => (team === 't' ? [projA, projB] : [mkProject('pc', 'CCC', 't2')]));
        setSearch('?issue=BBB-9');
        render(<TrackerMain/>);
        await lookupStarted();
        switchTeam('t2');
        await screen.findByText('Issue BBB-9 not found');
        expect(mocked.getIssueByKey).toHaveBeenLastCalledWith('t2', 'BBB-9');
        await act(async () => old.resolve(issue9));
        expect(screen.queryByRole('complementary')).toBeNull();
        expect(getState().issues.find((i) => i.id === 'i9')).toBeUndefined();
        expect(screen.getByText('Issue BBB-9 not found')).toBeTruthy();
    });

    test('team change clears the error and re-subscribes navigation', async () => {
        const unlisten = jest.fn();
        const h = installHistory(unlisten);
        const switchTeam = hostWithTeam('t');
        mocked.getIssueByKey.mockRejectedValueOnce(new client.ApiError('nope', 404));
        setSearch('?issue=ZZZ-5');
        render(<TrackerMain/>);
        await screen.findByText('Issue ZZZ-5 not found');
        setSearch('');
        switchTeam('t2');
        expect(screen.queryByText(/not found/)).toBeNull();
        expect(h.listen).toHaveBeenCalledTimes(2);
        expect(unlisten).toHaveBeenCalledTimes(1);
    });

    test('team switched to empty id unsubscribes and does not look up', async () => {
        const unlisten = jest.fn();
        const h = installHistory(unlisten);
        const switchTeam = hostWithTeam('t');
        render(<TrackerMain/>);
        await heading();
        setSearch('?issue=BBB-9');
        switchTeam('');
        await flush();
        expect(unlisten).toHaveBeenCalledTimes(1);
        expect(h.listen).toHaveBeenCalledTimes(1);
        expect(mocked.getIssueByKey).not.toHaveBeenCalled();
    });
});

describe('navigation subscription shapes', () => {
    test('history v4 shape: listen((location, action)) works', async () => {
        const h = installHistory();
        render(<TrackerMain/>);
        await heading();
        setSearch('?issue=BBB-9');
        act(() => h.latest()({pathname: '/pigeon-loft/tracker', search: '?issue=BBB-9', hash: ''}, 'PUSH'));
        await aside();
    });

    test('history v5 shape: listen(({location, action})) works', async () => {
        const h = installHistory();
        render(<TrackerMain/>);
        await heading();
        setSearch('?issue=BBB-9');
        act(() => h.latest()({action: 'PUSH', location: {pathname: '/pigeon-loft/tracker', search: '?issue=BBB-9', hash: ''}}));
        await aside();
    });

    test('FINDING: the listener ignores its location argument and reads window.location', async () => {
        const h = installHistory();
        render(<TrackerMain/>);
        await heading();

        // window.location has no ?issue; only the passed location does.
        act(() => h.latest()({pathname: '/pigeon-loft/tracker', search: '?issue=BBB-9', hash: ''}, 'PUSH'));
        await flush();
        expect(mocked.getIssueByKey).not.toHaveBeenCalled();
    });

    test('listen returning nothing (void) does not throw on unmount', async () => {
        installHistory(undefined);
        const {unmount} = render(<TrackerMain/>);
        await heading();
        expect(() => unmount()).not.toThrow();
    });

    test('WebappUtils without browserHistory falls back to popstate', async () => {
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {};
        render(<TrackerMain/>);
        await heading();
        setSearch('?issue=BBB-9');
        act(() => {
            window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await aside();
    });

    test('with host history present, popstate is not used', async () => {
        installHistory();
        const addSpy = jest.spyOn(window, 'addEventListener');
        render(<TrackerMain/>);
        await heading();
        expect(addSpy.mock.calls.some(([type]) => type === 'popstate')).toBe(false);
    });

    test('popstate fallback is removed on unmount and not duplicated after remount', async () => {
        const first = render(<TrackerMain/>);
        await heading();
        first.unmount();
        setSearch('?issue=BBB-9');
        act(() => {
            window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await flush();
        expect(mocked.getIssueByKey).not.toHaveBeenCalled();

        setSearch('');
        resetState();
        render(<TrackerMain/>);
        await heading();
        setSearch('?issue=BBB-9');
        act(() => {
            window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await aside();
        expect(mocked.getIssueByKey).toHaveBeenCalledTimes(1);
    });

    test('reopening the same ?issue after closing via Escape works (popstate)', async () => {
        setSearch('?issue=BBB-9');
        render(<TrackerMain/>);
        await aside();
        fireEvent.keyDown(document, {key: 'Escape'});
        await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
        act(() => {
            window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await aside();
        expect(mocked.getIssueByKey).toHaveBeenCalledTimes(2);
    });
});

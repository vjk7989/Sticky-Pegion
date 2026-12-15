// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import IssueSearch from './issue_search';
import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetState} from '../store';
import type {Issue, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    searchIssues: jest.fn(),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    listLabels: jest.fn(),
    getIssueByKey: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const proj = (id: string, identifier: string, name: string): Project => ({id, team_id: 't', identifier, name, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const pa = proj('pa', 'AAA', 'Alpha');
const pb = proj('pb', 'BBB', 'Beta');
const mk = (n: number, title: string, projectId = 'pa'): Issue => ({id: `i${n}`, project_id: projectId, number: n, title, description: '', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: n, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

const box = () => screen.getByRole('combobox', {name: 'Search issues'}) as HTMLInputElement;
const type = (v: string) => fireEvent.change(box(), {target: {value: v}});
const tick = async (ms = 250) => {
    await act(async () => {
        jest.advanceTimersByTime(ms);
    });
};
const options = () => screen.queryAllByRole('option');

beforeEach(() => {
    jest.useFakeTimers();
    jest.resetAllMocks();
    resetState();
    window.history.pushState({}, '', '/pigeon-loft/tracker');
    localStorage.clear();
});
afterEach(() => {
    jest.useRealTimers();
});

function setup(over: Partial<React.ComponentProps<typeof IssueSearch>> = {}) {
    const onOpen = jest.fn();
    const r = render(
        <IssueSearch
            teamId='t'
            projects={[pa, pb]}
            onOpen={onOpen}
            {...over}
        />,
    );
    return {onOpen, ...r};
}

describe('requests', () => {
    test('fast typing makes one request after 250 ms, with the trimmed text', async () => {
        mocked.searchIssues.mockResolvedValue([]);
        setup();
        type('a');
        await tick(100);
        type('ab');
        await tick(100);
        type('  abc  ');
        await tick(249);
        expect(mocked.searchIssues).not.toHaveBeenCalled();
        await tick(1);
        expect(mocked.searchIssues).toHaveBeenCalledTimes(1);
        expect(mocked.searchIssues).toHaveBeenCalledWith('t', 'abc', 0, 60);
    });

    test('blank or whitespace-only input sends nothing and clears results', async () => {
        mocked.searchIssues.mockResolvedValue([mk(1, 'one')]);
        setup();
        type('one');
        await tick();
        expect(options()).toHaveLength(1);
        type('   ');
        await tick(500);
        expect(mocked.searchIssues).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('listbox')).toBeNull();
        expect(box().getAttribute('aria-expanded')).toBe('false');
    });

    test('a stale response is ignored', async () => {
        const first = deferred<Issue[]>();
        const second = deferred<Issue[]>();
        mocked.searchIssues.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        setup();
        type('old');
        await tick();
        type('new');
        await tick();
        await act(async () => second.resolve([mk(2, 'fresh')]));
        await act(async () => first.resolve([mk(1, 'stale')]));
        expect(options().map((o) => o.textContent)).toEqual([expect.stringContaining('fresh')]);
        expect(screen.queryByText('stale')).toBeNull();
    });

    test('a response that arrives after the box was cleared is ignored', async () => {
        const d = deferred<Issue[]>();
        mocked.searchIssues.mockReturnValue(d.promise);
        setup();
        type('x');
        await tick();
        type('');
        await act(async () => d.resolve([mk(1, 'late')]));
        expect(screen.queryByRole('listbox')).toBeNull();
    });
});

describe('results', () => {
    test('rows show key, title, project and status; order is the server order', async () => {
        mocked.searchIssues.mockResolvedValue([mk(12, 'exact match'), mk(3, 'other', 'pb')]);
        setup({statusName: (i) => (i.number === 12 ? 'Todo' : undefined)});
        type('AAA-12');
        await tick();
        const rows = options();
        expect(rows.map((r) => r.textContent)).toEqual(['AAA-12exact matchAlphaTodo', 'BBB-3otherBeta']);
    });

    test('an issue whose project is unknown still renders', async () => {
        mocked.searchIssues.mockResolvedValue([mk(5, 'orphan', 'gone')]);
        setup();
        type('orphan');
        await tick();
        expect(options()[0].textContent).toBe('#5orphan');
    });

    test('no results shows the message', async () => {
        mocked.searchIssues.mockResolvedValue([]);
        setup();
        type('nothing');
        await tick();
        expect(screen.getByText('No results')).toBeTruthy();
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    test('at most 60 rows are shown', async () => {
        mocked.searchIssues.mockResolvedValue(Array.from({length: 75}, (_, i) => mk(i + 1, `t${i}`)));
        setup();
        type('t');
        await tick();
        expect(options()).toHaveLength(60);
    });

    test('HTML in a title renders as text', async () => {
        mocked.searchIssues.mockResolvedValue([mk(1, '<b>bold</b><img src=x onerror=alert(1)>')]);
        setup();
        type('b');
        await tick();
        const list = screen.getByRole('listbox');
        expect(list.querySelector('b')).toBeNull();
        expect(list.querySelector('img')).toBeNull();
        expect(within(list).getByText('<b>bold</b><img src=x onerror=alert(1)>')).toBeTruthy();
    });
});

describe('errors', () => {
    test('a failure shows "Search failed" and Retry repeats the same query', async () => {
        mocked.searchIssues.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce([mk(1, 'recovered')]);
        setup();
        type('q');
        await tick();
        expect(screen.getByRole('alert').textContent).toContain('Search failed');
        await act(async () => {
            fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
        });
        expect(mocked.searchIssues).toHaveBeenCalledTimes(2);
        expect(mocked.searchIssues).toHaveBeenLastCalledWith('t', 'q', 0, 60);
        expect(screen.queryByRole('alert')).toBeNull();
        expect(options()).toHaveLength(1);
    });
});

describe('keyboard and ARIA', () => {
    beforeEach(() => {
        mocked.searchIssues.mockResolvedValue([mk(1, 'one'), mk(2, 'two'), mk(3, 'three')]);
    });

    test('combobox attributes follow the popover state', async () => {
        setup();
        expect(box().getAttribute('aria-expanded')).toBe('false');
        expect(box().getAttribute('aria-controls')).toBeTruthy();
        expect(box().getAttribute('aria-activedescendant')).toBeNull();
        expect(box().getAttribute('placeholder')).toBe('Search issues or type a key (e.g. TSK-12)');
        type('o');
        await tick();
        expect(box().getAttribute('aria-expanded')).toBe('true');
        expect(document.getElementById(box().getAttribute('aria-controls') as string)?.contains(screen.getByRole('listbox'))).toBe(true);
        fireEvent.keyDown(box(), {key: 'ArrowDown'});
        const active = box().getAttribute('aria-activedescendant') as string;
        expect(document.getElementById(active)?.getAttribute('role')).toBe('option');
        expect(document.getElementById(active)?.getAttribute('aria-selected')).toBe('true');
    });

    test('arrows move through the rows and stay within the list', async () => {
        setup();
        type('o');
        await tick();
        const selected = () => options().findIndex((o) => o.getAttribute('aria-selected') === 'true');
        expect(selected()).toBe(-1);
        fireEvent.keyDown(box(), {key: 'ArrowDown'});
        expect(selected()).toBe(0);
        fireEvent.keyDown(box(), {key: 'ArrowDown'});
        fireEvent.keyDown(box(), {key: 'ArrowDown'});
        fireEvent.keyDown(box(), {key: 'ArrowDown'});
        expect(selected()).toBe(2);
        fireEvent.keyDown(box(), {key: 'ArrowUp'});
        expect(selected()).toBe(1);
    });

    test('Enter opens the highlighted row and closes the popover; with no highlight it does nothing', async () => {
        const {onOpen} = setup();
        type('o');
        await tick();
        fireEvent.keyDown(box(), {key: 'Enter'});
        expect(onOpen).not.toHaveBeenCalled();
        fireEvent.keyDown(box(), {key: 'ArrowDown'});
        fireEvent.keyDown(box(), {key: 'ArrowDown'});
        fireEvent.keyDown(box(), {key: 'Enter'});
        expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({id: 'i2'}));
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    test('Esc closes the popover and clears the highlight; a second Esc clears the input', async () => {
        setup();
        type('o');
        await tick();
        fireEvent.keyDown(box(), {key: 'ArrowDown'});
        fireEvent.keyDown(box(), {key: 'Escape'});
        expect(screen.queryByRole('listbox')).toBeNull();
        expect(box().getAttribute('aria-activedescendant')).toBeNull();
        expect(box().value).toBe('o');
        fireEvent.keyDown(box(), {key: 'Escape'});
        expect(box().value).toBe('');
    });

    test('typing again after Esc reopens the results', async () => {
        setup();
        type('o');
        await tick();
        fireEvent.keyDown(box(), {key: 'Escape'});
        type('on');
        await tick();
        expect(screen.getByRole('listbox')).toBeTruthy();
    });

    test('clicking a row opens it', async () => {
        const {onOpen} = setup();
        type('o');
        await tick();
        fireEvent.click(options()[2]);
        expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({id: 'i3'}));
    });
});

describe('in the tracker', () => {
    beforeEach(() => {
        jest.useRealTimers();
        const hostState = {entities: {teams: {currentTeamId: 't'}, users: {currentUserId: 'me', profiles: {}}}};
        setHostStore({getState: () => hostState, subscribe: () => () => {}});
        mocked.listProjects.mockResolvedValue([pa, pb]);
        mocked.getProject.mockImplementation(async (id: string) => ({project: id === 'pa' ? pa : pb, statuses: [{id: 's1', project_id: id, name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 0}], milestones: [], components: []}));
        mocked.listIssues.mockResolvedValue([]);
        mocked.listLabels.mockResolvedValue([]);
    });
    afterEach(() => setHostStore(null));

    test('opening a result in another project selects that project, opens the aside and writes ?issue=', async () => {
        window.history.pushState({}, '', '/pigeon-loft/tracker?priority=2&keep=1');
        mocked.searchIssues.mockResolvedValue([mk(7, 'In beta', 'pb')]);
        mocked.listIssues.mockImplementation(async (id: string) => (id === 'pb' ? [mk(7, 'In beta', 'pb')] : []));
        render(<TrackerMain/>);
        await screen.findByRole('heading', {level: 2, name: /Alpha/});
        fireEvent.change(box(), {target: {value: 'beta'}});
        fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', {name: /In beta/}));
        expect((await screen.findByRole('heading', {level: 2})).textContent).toContain('Beta');
        expect(await screen.findByRole('complementary', {name: 'Issue details'})).toBeTruthy();
        expect(window.location.search).toBe('?priority=2&keep=1&issue=BBB-7');
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    test('a team switch clears the box and the results', async () => {
        const listeners = new Set<() => void>();
        let team = 't';
        const state = () => ({entities: {teams: {currentTeamId: team}, users: {currentUserId: 'me', profiles: {}}}});
        let current = state();
        setHostStore({getState: () => current,
            subscribe: (l: () => void) => {
                listeners.add(l);
                return () => listeners.delete(l);
            }});
        mocked.searchIssues.mockResolvedValue([mk(1, 'one')]);
        render(<TrackerMain/>);
        await screen.findByRole('heading', {level: 2});
        fireEvent.change(box(), {target: {value: 'one'}});
        await screen.findByRole('listbox');
        team = 't2';
        current = state();
        act(() => listeners.forEach((l) => l()));
        expect(box().value).toBe('');
        expect(screen.queryByRole('listbox')).toBeNull();
    });
});

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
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
const flush = async () => {
    await act(async () => {
        await Promise.resolve();
    });
};
const options = () => screen.queryAllByRole('option');
const key = (k: string) => fireEvent.keyDown(box(), {key: k});
const selectedIndex = () => options().findIndex((o) => o.getAttribute('aria-selected') === 'true');
const queries = () => mocked.searchIssues.mock.calls.map((c) => c[1]);

beforeEach(() => {
    jest.useFakeTimers();
    jest.resetAllMocks();
    resetState();
    window.history.pushState({}, '', '/pigeon-loft/tracker');
    localStorage.clear();
});
afterEach(() => {
    jest.useRealTimers();
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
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

describe('debounce edges', () => {
    test('"a", 249 ms, then "b" sends exactly one request, for "ab", 250 ms after the last keystroke', async () => {
        mocked.searchIssues.mockResolvedValue([]);
        setup();
        type('a');
        await tick(249);
        type('ab');
        await tick(249);
        expect(mocked.searchIssues).not.toHaveBeenCalled();
        await tick(1);
        expect(mocked.searchIssues).toHaveBeenCalledTimes(1);
        expect(mocked.searchIssues).toHaveBeenCalledWith('t', 'ab', 0, 60);
        await tick(1000);
        expect(mocked.searchIssues).toHaveBeenCalledTimes(1);
    });

    test('typing then clearing the box within 250 ms sends no request', async () => {
        mocked.searchIssues.mockResolvedValue([mk(1, 'one')]);
        setup();
        type('abc');
        await tick(100);
        type('');
        await tick(1000);
        expect(mocked.searchIssues).not.toHaveBeenCalled();
        expect(screen.queryByRole('listbox')).toBeNull();
    });

    test('whitespace-only change after results arrived (same trimmed query) sends no new request and keeps the results', async () => {
        mocked.searchIssues.mockResolvedValue([mk(1, 'one')]);
        setup();
        type('one');
        await tick();
        expect(options()).toHaveLength(1);
        type('one   ');
        await tick(1000);
        expect(mocked.searchIssues).toHaveBeenCalledTimes(1);
        expect(options()).toHaveLength(1);
    });

    test('retyping the same query (one -> on -> one) within the debounce sends a second request for the same text', async () => {
        mocked.searchIssues.mockResolvedValue([mk(1, 'one')]);
        setup();
        type('one');
        await tick();
        type('on');
        await tick(100);
        type('one');
        await tick();

        // Current behaviour: no cache, the repeated query goes to the server again.
        expect(queries()).toEqual(['one', 'one']);
    });
});

describe('slow responses', () => {
    test('a slow "ab" response that lands while "abc" is in flight is not shown', async () => {
        const ab = deferred<Issue[]>();
        const abc = deferred<Issue[]>();
        mocked.searchIssues.mockReturnValueOnce(ab.promise).mockReturnValueOnce(abc.promise);
        setup();
        type('ab');
        await tick();
        type('abc');
        await tick();
        expect(queries()).toEqual(['ab', 'abc']);
        await act(async () => ab.resolve([mk(1, 'from ab')]));
        expect(screen.queryByText('from ab')).toBeNull();
        expect(screen.queryByRole('listbox')).toBeNull();
        await act(async () => abc.resolve([mk(2, 'from abc')]));
        expect(screen.getByText('from abc')).toBeTruthy();
        expect(screen.queryByText('from ab')).toBeNull();
    });

    test('a slow "ab" response that lands after "abc" was shown does not overwrite it', async () => {
        const ab = deferred<Issue[]>();
        mocked.searchIssues.mockReturnValueOnce(ab.promise).mockResolvedValueOnce([mk(2, 'from abc')]);
        setup();
        type('ab');
        await tick();
        type('abc');
        await tick();
        expect(screen.getByText('from abc')).toBeTruthy();
        await act(async () => ab.resolve([mk(1, 'from ab')]));
        expect(screen.getByText('from abc')).toBeTruthy();
        expect(screen.queryByText('from ab')).toBeNull();
    });

    test('an old request that fails after a newer success shows no error', async () => {
        const old = deferred<Issue[]>();
        mocked.searchIssues.mockReturnValueOnce(old.promise).mockResolvedValueOnce([mk(2, 'newer')]);
        setup();
        type('old');
        await tick();
        type('newer');
        await tick();
        expect(screen.getByText('newer')).toBeTruthy();
        await act(async () => old.reject(new Error('boom')));
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByText(/Search failed/)).toBeNull();
        expect(screen.getByText('newer')).toBeTruthy();
    });

    test('after a failure, typing a new query clears the error at once; the query is sent only once', async () => {
        mocked.searchIssues.mockRejectedValueOnce(new Error('down')).mockResolvedValue([mk(5, 'fresh')]);
        setup();
        type('old');
        await tick();
        expect(screen.getByRole('alert').textContent).toContain('Search failed');
        type('new');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByRole('button', {name: 'Retry'})).toBeNull();
        await tick();
        await flush();
        expect(queries()).toEqual(['old', 'new']);
        expect(screen.getByText('fresh')).toBeTruthy();
    });

    test('a failed Retry shows the error again and keeps the Retry button', async () => {
        mocked.searchIssues.mockRejectedValue(new Error('down'));
        setup();
        type('x');
        await tick();
        fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
        await flush();
        expect(mocked.searchIssues).toHaveBeenCalledTimes(2);
        expect(screen.getByRole('alert').textContent).toContain('Search failed');
        expect(screen.getByRole('button', {name: 'Retry'})).toBeTruthy();
    });
});

describe('team switch', () => {
    test('a request in flight for the old team is not shown after the switch, and no request is sent for the new team', async () => {
        const d = deferred<Issue[]>();
        mocked.searchIssues.mockReturnValueOnce(d.promise);
        const {rerender, onOpen} = setup();
        type('ab');
        await tick();
        expect(mocked.searchIssues).toHaveBeenCalledWith('t', 'ab', 0, 60);
        rerender(
            <IssueSearch
                teamId='t2'
                projects={[]}
                onOpen={onOpen}
            />,
        );
        await act(async () => d.resolve([mk(1, 'old team')]));
        await tick(1000);
        expect(box().value).toBe('');
        expect(screen.queryByText('old team')).toBeNull();
        expect(screen.queryByRole('listbox')).toBeNull();
        expect(mocked.searchIssues).toHaveBeenCalledTimes(1);
    });

    test('the next query after a switch goes to the new team', async () => {
        mocked.searchIssues.mockResolvedValue([]);
        const {rerender, onOpen} = setup();
        rerender(
            <IssueSearch
                teamId='t2'
                projects={[]}
                onOpen={onOpen}
            />,
        );
        type('q');
        await tick();
        expect(mocked.searchIssues).toHaveBeenCalledWith('t2', 'q', 0, 60);
    });
});

describe('result content', () => {
    test('exactly 60 results are all shown and 61 are capped at 60, in server order', async () => {
        const many = Array.from({length: 61}, (_, i) => mk(i + 1, `t${i + 1}`));
        mocked.searchIssues.mockResolvedValueOnce(many.slice(0, 60)).mockResolvedValueOnce(many);
        setup();
        type('a');
        await tick();
        expect(options()).toHaveLength(60);
        type('b');
        await tick();
        expect(options()).toHaveLength(60);
        expect(options()[0].textContent).toContain('t1');
        expect(options()[59].textContent).toContain('t60');
        expect(screen.queryByText('t61')).toBeNull();
    });

    test('a result whose project is not in the list shows #n and no project name; clicking still calls onOpen', async () => {
        mocked.searchIssues.mockResolvedValue([mk(9, 'Orphan', 'gone')]);
        const {onOpen} = setup();
        type('orphan');
        await tick();
        const row = options()[0];
        expect(row.textContent).toContain('#9');
        expect(row.textContent).not.toContain('Alpha');
        expect(row.textContent).not.toContain('Beta');
        fireEvent.click(row);
        expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({id: 'i9'}));
    });

    test('a status that is not loaded renders no status text and does not crash', async () => {
        mocked.searchIssues.mockResolvedValue([mk(1, 'Plain')]);
        setup({statusName: () => undefined});
        type('p');
        await tick();
        expect(options()[0].textContent).toBe('AAA-1PlainAlpha');
    });

    test('without a statusName prop the row still renders', async () => {
        mocked.searchIssues.mockResolvedValue([mk(1, 'Plain')]);
        setup({statusName: undefined});
        type('p');
        await tick();
        expect(options()[0].textContent).toBe('AAA-1PlainAlpha');
    });

    test('an empty-string status renders no status element', async () => {
        mocked.searchIssues.mockResolvedValue([mk(1, 'Plain')]);
        setup({statusName: () => ''});
        type('p');
        await tick();
        expect(options()[0].querySelectorAll('span')).toHaveLength(3);
    });

    test('HTML in a title or project name renders as text', async () => {
        const evil = proj('px', 'XSS', '<img src=x onerror=alert(1)>Proj');
        mocked.searchIssues.mockResolvedValue([mk(1, '<b>bold</b><script>x()</script>', 'px')]);
        setup({projects: [evil], statusName: () => '<i>st</i>'});
        type('b');
        await tick();
        const row = options()[0];
        expect(row.querySelector('b')).toBeNull();
        expect(row.querySelector('script')).toBeNull();
        expect(row.querySelector('img')).toBeNull();
        expect(row.querySelector('i')).toBeNull();
        expect(row.textContent).toContain('<b>bold</b><script>x()</script>');
        expect(row.textContent).toContain('<img src=x onerror=alert(1)>Proj');
        expect(row.textContent).toContain('<i>st</i>');
    });
});

describe('keyboard and ARIA', () => {
    test('with "No results", ArrowDown/ArrowUp/Enter do nothing and do not crash', async () => {
        mocked.searchIssues.mockResolvedValue([]);
        const {onOpen} = setup();
        type('nothing');
        await tick();
        expect(screen.getByText('No results')).toBeTruthy();
        key('ArrowDown');
        key('ArrowUp');
        key('Enter');
        expect(box().getAttribute('aria-activedescendant')).toBeNull();
        expect(onOpen).not.toHaveBeenCalled();
    });

    test('ArrowDown before any result (box empty) does nothing', () => {
        const {onOpen} = setup();
        key('ArrowDown');
        key('Enter');
        expect(box().getAttribute('aria-activedescendant')).toBeNull();
        expect(onOpen).not.toHaveBeenCalled();
    });

    test('ArrowUp with no highlight highlights the first option; ArrowDown clamps at the last', async () => {
        mocked.searchIssues.mockResolvedValue([mk(1, 'one'), mk(2, 'two')]);
        setup();
        type('o');
        await tick();
        key('ArrowUp');
        expect(selectedIndex()).toBe(0);
        key('ArrowDown');
        key('ArrowDown');
        key('ArrowDown');
        expect(selectedIndex()).toBe(1);
    });

    test('the highlight resets when new results arrive and never points past the end', async () => {
        mocked.searchIssues.mockResolvedValueOnce([mk(1, 'one'), mk(2, 'two'), mk(3, 'three')]).mockResolvedValueOnce([mk(4, 'four')]);
        setup();
        type('o');
        await tick();
        key('ArrowDown');
        key('ArrowDown');
        key('ArrowDown');
        expect(selectedIndex()).toBe(2);
        type('fo');
        await tick();
        expect(options()).toHaveLength(1);
        expect(selectedIndex()).toBe(-1);
        expect(box().getAttribute('aria-activedescendant')).toBeNull();
        key('ArrowDown');
        expect(selectedIndex()).toBe(0);
    });

    test('aria-activedescendant names the highlighted option, and ids are unique across two rendered boxes', async () => {
        mocked.searchIssues.mockResolvedValue([mk(1, 'one'), mk(2, 'two')]);
        render(
            <>
                <IssueSearch
                    teamId='t'
                    projects={[pa]}
                    onOpen={jest.fn()}
                />
                <IssueSearch
                    teamId='t'
                    projects={[pa]}
                    onOpen={jest.fn()}
                />
            </>,
        );
        const boxes = screen.getAllByRole('combobox', {name: 'Search issues'});
        fireEvent.change(boxes[0], {target: {value: 'o'}});
        fireEvent.change(boxes[1], {target: {value: 'o'}});
        await tick();
        const all = screen.getAllByRole('option');
        expect(all).toHaveLength(4);
        expect(new Set(all.map((o) => o.id)).size).toBe(4);
        const controls = boxes.map((b) => b.getAttribute('aria-controls'));
        expect(controls[0]).not.toBe(controls[1]);

        fireEvent.keyDown(boxes[1], {key: 'ArrowDown'});
        fireEvent.keyDown(boxes[1], {key: 'ArrowDown'});
        const activeId = boxes[1].getAttribute('aria-activedescendant') as string;
        const target = document.getElementById(activeId) as HTMLElement;
        expect(target.getAttribute('aria-selected')).toBe('true');
        expect(target.textContent).toContain('two');
        expect(document.getElementById(controls[1] as string)?.contains(target)).toBe(true);
        expect(boxes[0].getAttribute('aria-activedescendant')).toBeNull();
    });

    test('Esc with an empty box does not throw and changes nothing', () => {
        setup();
        expect(() => key('Escape')).not.toThrow();
        expect(box().value).toBe('');
        expect(box().getAttribute('aria-expanded')).toBe('false');
    });

    test('Esc on a failure closes the alert first, then clears the box', async () => {
        mocked.searchIssues.mockRejectedValue(new Error('x'));
        setup();
        type('x');
        await tick();
        key('Escape');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(box().value).toBe('x');
        key('Escape');
        expect(box().value).toBe('');
    });

    test('blur (Tab out) leaves the list open; a mousedown outside closes it', async () => {
        mocked.searchIssues.mockResolvedValue([mk(1, 'one')]);
        setup();
        box().focus();
        type('o');
        await tick();
        key('Tab');
        fireEvent.blur(box());
        expect(screen.queryByRole('listbox')).not.toBeNull();
        expect(box().getAttribute('aria-expanded')).toBe('true');
        fireEvent.mouseDown(document.body);
        expect(screen.queryByRole('listbox')).toBeNull();
        expect(box().getAttribute('aria-expanded')).toBe('false');
    });

    test('Enter right after typing a new query (debounce pending) does not open the previously highlighted result', async () => {
        mocked.searchIssues.mockResolvedValue([mk(1, 'one'), mk(2, 'two')]);
        const {onOpen} = setup();
        type('o');
        await tick();
        key('ArrowDown');
        type('on');
        key('Enter');
        expect(onOpen).not.toHaveBeenCalled();
    });

    test('during the debounce the old results are gone and Enter or arrows open nothing', async () => {
        mocked.searchIssues.mockResolvedValueOnce([mk(1, 'stale one'), mk(2, 'stale two')]).mockReturnValueOnce(new Promise(() => {}));
        const {onOpen} = setup();
        type('stale');
        await tick();
        type('fresh');

        expect(screen.queryByText('stale one')).toBeNull();
        key('ArrowDown');
        key('Enter');
        expect(onOpen).not.toHaveBeenCalled();
    });
});

describe('other input', () => {
    test('a 300-character query is sent as typed; a server error shows "Search failed"', async () => {
        const long = 'x'.repeat(300);
        mocked.searchIssues.mockRejectedValue(new Error('query too long'));
        setup();
        type(long);
        await tick();
        expect(mocked.searchIssues).toHaveBeenCalledWith('t', long, 0, 60);
        expect(screen.getByRole('alert').textContent).toContain('Search failed');
        expect(screen.getByRole('alert').textContent).not.toContain('query too long');
    });

    test('Unicode whitespace (NBSP, ideographic space, newline) is trimmed and emoji are kept intact', async () => {
        mocked.searchIssues.mockResolvedValue([]);
        setup();
        type(' 　\n café 🐦‍⬛ 日本 \t ');
        await tick();
        expect(mocked.searchIssues).toHaveBeenCalledWith('t', 'café 🐦‍⬛ 日本', 0, 60);
    });

    test('a box with only a zero-width space is not blank to trim(), so a request is sent (current behaviour)', async () => {
        mocked.searchIssues.mockResolvedValue([]);
        setup();
        type('​');
        await tick();
        expect(mocked.searchIssues).toHaveBeenCalledWith('t', '​', 0, 60);
    });
});

describe('accessibility', () => {
    test('aria-expanded follows the list; the listbox is named and controlled by the input', async () => {
        mocked.searchIssues.mockResolvedValue([mk(1, 'one')]);
        setup();
        expect(box().getAttribute('aria-expanded')).toBe('false');
        type('o');
        expect(box().getAttribute('aria-expanded')).toBe('false');
        await tick();
        expect(box().getAttribute('aria-expanded')).toBe('true');
        const list = screen.getByRole('listbox', {name: 'Search results'});
        const controlled = document.getElementById(box().getAttribute('aria-controls') as string);
        expect(controlled?.contains(list)).toBe(true);
        key('Escape');
        expect(box().getAttribute('aria-expanded')).toBe('false');
        expect(box().getAttribute('aria-activedescendant')).toBeNull();
    });
});

describe('opening from the tracker', () => {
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

    const search = async (q: string) => {
        fireEvent.change(box(), {target: {value: q}});
        return within(await screen.findByRole('listbox'));
    };
    const aside = () => screen.queryByRole('complementary', {name: 'Issue details'});

    test('keeps the filter params and the hash, and replaces an existing issue param in place', async () => {
        window.history.pushState({}, '', '/pigeon-loft/tracker?priority=2&issue=junk&keep=1#frag');
        mocked.searchIssues.mockResolvedValue([mk(7, 'In beta', 'pb')]);
        mocked.listIssues.mockImplementation(async (id: string) => (id === 'pb' ? [mk(7, 'In beta', 'pb')] : []));
        render(<TrackerMain/>);
        await screen.findByRole('heading', {level: 2, name: /Alpha/});
        fireEvent.click((await search('beta')).getByRole('option', {name: /In beta/}));
        expect(await screen.findByRole('complementary', {name: 'Issue details'})).toBeTruthy();
        expect(window.location.pathname).toBe('/pigeon-loft/tracker');
        expect(window.location.search).toBe('?priority=2&issue=BBB-7&keep=1');
        expect(window.location.hash).toBe('#frag');
    });

    test('when browserHistory.replace throws, the URL is written with replaceState', async () => {
        const replace = jest.fn(() => {
            throw new Error('host broke');
        });
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {listen: () => () => {}, replace}};
        const replaceState = jest.spyOn(window.history, 'replaceState');
        mocked.searchIssues.mockResolvedValue([mk(7, 'In beta', 'pb')]);
        mocked.listIssues.mockImplementation(async (id: string) => (id === 'pb' ? [mk(7, 'In beta', 'pb')] : []));
        render(<TrackerMain/>);
        await screen.findByRole('heading', {level: 2, name: /Alpha/});
        fireEvent.click((await search('beta')).getByRole('option', {name: /In beta/}));
        expect(replace).toHaveBeenCalledWith('/pigeon-loft/tracker?issue=BBB-7');
        expect(replaceState).toHaveBeenCalledWith(expect.anything(), '', '/pigeon-loft/tracker?issue=BBB-7');
        expect(window.location.search).toBe('?issue=BBB-7');
        expect(await screen.findByRole('complementary', {name: 'Issue details'})).toBeTruthy();
        replaceState.mockRestore();
    });

    test('when browserHistory.replace works, it is used and replaceState is not', async () => {
        const replace = jest.fn();
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {listen: () => () => {}, replace}};
        const replaceState = jest.spyOn(window.history, 'replaceState');
        mocked.searchIssues.mockResolvedValue([mk(7, 'In beta', 'pb')]);
        mocked.listIssues.mockImplementation(async (id: string) => (id === 'pb' ? [mk(7, 'In beta', 'pb')] : []));
        render(<TrackerMain/>);
        await screen.findByRole('heading', {level: 2, name: /Alpha/});
        replaceState.mockClear();
        fireEvent.click((await search('beta')).getByRole('option', {name: /In beta/}));
        expect(replace).toHaveBeenCalledWith('/pigeon-loft/tracker?issue=BBB-7');
        expect(replaceState).not.toHaveBeenCalled();
        replaceState.mockRestore();
    });

    test('a result whose project is not loaded shows the "project isn\'t available" message: no aside, no URL change', async () => {
        window.history.pushState({}, '', '/pigeon-loft/tracker?keep=1');
        mocked.searchIssues.mockResolvedValue([mk(9, 'Orphan', 'gone')]);
        render(<TrackerMain/>);
        await screen.findByRole('heading', {level: 2, name: /Alpha/});
        const list = await search('orphan');
        const row = list.getByRole('option', {name: /Orphan/});
        expect(row.textContent).toContain('#9');
        fireEvent.click(row);
        await act(async () => {
            await new Promise((r) => setTimeout(r, 50));
        });
        expect(aside()).toBeNull();
        expect(window.location.search).toBe('?keep=1');
        expect((await screen.findByRole('alert')).textContent).toContain("Issue #9 is in a project that isn't available");
        expect(screen.queryByRole('listbox')).toBeNull();
        expect(screen.getByRole('heading', {level: 2}).textContent).toContain('Alpha');
    });

    test('same project, issue outside the loaded list: the aside opens and no second list fetch happens', async () => {
        mocked.searchIssues.mockResolvedValue([mk(250, 'Beyond the first page', 'pa')]);
        mocked.listIssues.mockResolvedValue([mk(1, 'Loaded')]);
        render(<TrackerMain/>);
        await screen.findByRole('heading', {level: 2, name: /Alpha/});
        await screen.findByText('Loaded');
        const before = mocked.listIssues.mock.calls.length;
        fireEvent.click((await search('beyond')).getByRole('option', {name: /Beyond the first page/}));
        expect(await screen.findByRole('complementary', {name: 'Issue details'})).toBeTruthy();
        await act(async () => {
            await new Promise((r) => setTimeout(r, 50));
        });
        expect(mocked.listIssues.mock.calls.length).toBe(before);
        expect(aside()).not.toBeNull();
        expect(window.location.search).toBe('?issue=AAA-250');
    });

    test('other project, issue not returned by its list fetch: the aside opens, then the refetch drops the issue and the aside closes; ?issue= stays (finding)', async () => {
        const pbList = deferred<Issue[]>();
        mocked.searchIssues.mockResolvedValue([mk(250, 'Beyond in beta', 'pb')]);
        mocked.listIssues.mockImplementation((id: string) => (id === 'pb' ? pbList.promise : Promise.resolve([])));
        render(<TrackerMain/>);
        await screen.findByRole('heading', {level: 2, name: /Alpha/});
        fireEvent.click((await search('beyond')).getByRole('option', {name: /Beyond in beta/}));
        expect(await screen.findByRole('complementary', {name: 'Issue details'})).toBeTruthy();
        expect((await screen.findByRole('heading', {level: 2})).textContent).toContain('Beta');
        await act(async () => pbList.resolve([]));
        await waitFor(() => expect(aside()).toBeNull());
        expect(window.location.search).toBe('?issue=BBB-250');
    });

    test('Esc in the search box with the list open closes only the list, not an open aside', async () => {
        mocked.searchIssues.mockResolvedValue([mk(250, 'Beyond the first page', 'pa')]);
        mocked.listIssues.mockResolvedValue([mk(1, 'Loaded')]);
        render(<TrackerMain/>);
        await screen.findByRole('heading', {level: 2, name: /Alpha/});
        fireEvent.click((await search('beyond')).getByRole('option', {name: /Beyond the first page/}));
        expect(await screen.findByRole('complementary', {name: 'Issue details'})).toBeTruthy();
        await search('beyond again');
        fireEvent.keyDown(box(), {key: 'Escape'});
        expect(screen.queryByRole('listbox')).toBeNull();
        expect(box().value).toBe('beyond again');
        await act(async () => {
            await new Promise((r) => setTimeout(r, 30));
        });
        expect(aside()).not.toBeNull();
    });
});

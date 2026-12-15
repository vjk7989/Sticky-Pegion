// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for H4.8: tracker filters in the URL, the filter bar and the filtered list/board.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import * as client from './client';
import FilterBar from './components/filter_bar';
import TrackerMain, {setHostStore} from './components/tracker_main';
import {applyFilters, NONE, parseFilters, writeFilters} from './filters';
import type {Filters} from './filters';
import {resetState} from './store';
import type {Issue, Label, Project, Status} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    listLabels: jest.fn(),
    getIssueByKey: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const mk = (id: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'pa', number: Number(id.slice(1)) || 1, title: `${id} task`, description: '', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: Number(id.slice(1)) || 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const status = (id: string, name: string, order: number, project = 'pa'): Status => ({id, project_id: project, name, category: 'unstarted', color: '#fff', sort_order: order});

describe('parseFilters edges', () => {
    test('a repeated param: the first value wins (URLSearchParams.get)', () => {
        expect(parseFilters('?status=a&status=b')).toEqual({status: 'a'});
    });

    test('a repeated param whose first value is empty is dropped, not replaced by the second', () => {
        expect(parseFilters('?label=&label=l2')).toEqual({});
    });

    test('URL-encoded values are decoded', () => {
        expect(parseFilters('?label=a%20b')).toEqual({label: 'a b'});
        expect(parseFilters('?label=a+b')).toEqual({label: 'a b'});
        expect(parseFilters('?milestone=m%26%23%3D1')).toEqual({milestone: 'm&#=1'});
    });

    test.each(['4.0', '04', '-0', '5', '', '-1', ' 1', '1 ', '%201', '1e0', '0x1', '٣'])('priority=%p is rejected', (p) => {
        expect(parseFilters(`?priority=${p}`)).toEqual({});
    });

    test.each(['0', '1', '2', '3', '4'])('priority=%s (both ends of 0..4) is accepted', (p) => {
        expect(parseFilters(`?priority=${p}`)).toEqual({priority: p});
    });

    test('none is case-sensitive: None is kept as a literal id, not the none sentinel', () => {
        expect(parseFilters('?assignee=none')).toEqual({assignee: NONE});
        expect(parseFilters('?assignee=None')).toEqual({assignee: 'None'});
        const unassigned = mk('i1', {assignee_id: ''});
        expect(applyFilters([unassigned], {assignee: 'None'})).toEqual([]);
        expect(applyFilters([unassigned], {assignee: 'none'})).toEqual([unassigned]);
    });

    test('__proto__ / constructor params do not pollute the parsed object or Object.prototype', () => {
        const parsed = parseFilters('?__proto__=x&constructor=y&prototype=z&__proto__[status]=evil&status=s1');
        expect(parsed).toEqual({status: 's1'});
        expect(Object.keys(parsed)).toEqual(['status']);
        expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
        expect(({} as Record<string, unknown>).status).toBeUndefined();
        expect(({} as Record<string, unknown>).x).toBeUndefined();
        expect(typeof parsed.constructor).toBe('function'); // still Object, not the string 'y'
    });

    test('empty and missing input give no filters', () => {
        expect(parseFilters('')).toEqual({});
        expect(parseFilters('?')).toEqual({});
        expect(parseFilters('status')).toEqual({}); // key without a value parses as ''
    });

    test('param names are case-sensitive', () => {
        expect(parseFilters('?Status=s1&LABEL=l1')).toEqual({});
    });
});

describe('writeFilters edges', () => {
    test('keeps ?issue=TSK-1&foo=1 in order and appends new filters', () => {
        expect(writeFilters('?issue=TSK-1&foo=1', {status: 's1'})).toBe('?issue=TSK-1&foo=1&status=s1');
    });

    test('an existing filter keeps its position when its value changes', () => {
        expect(writeFilters('?issue=TSK-1&status=a&foo=1', {status: 'b'})).toBe('?issue=TSK-1&status=b&foo=1');
    });

    test('a repeated filter param collapses to one', () => {
        expect(writeFilters('?status=a&x=1&status=b', {status: 'c'})).toBe('?status=c&x=1');
    });

    test('an empty-string value removes the param', () => {
        expect(writeFilters('?issue=TSK-1&label=l1', {label: ''})).toBe('?issue=TSK-1');
        expect(writeFilters('?label=l1', {label: ''})).toBe('');
    });

    test('writing the same filters twice is idempotent', () => {
        const f: Filters = {status: 's1', priority: '0', assignee: NONE, label: 'a&b', milestone: 'm 1', component: 'c#1'};
        const once = writeFilters('?issue=TSK-1&foo=1', f);
        expect(writeFilters(once, f)).toBe(once);
        expect(parseFilters(once)).toEqual(f);
    });

    test('special characters in values are encoded and round-trip', () => {
        const out = writeFilters('', {label: 'a&b=c#d'});
        expect(out).toBe('?label=a%26b%3Dc%23d');
        expect(parseFilters(out)).toEqual({label: 'a&b=c#d'});
    });

    test('works without a leading ?', () => {
        expect(writeFilters('issue=TSK-1', {priority: '2'})).toBe('?issue=TSK-1&priority=2');
    });

    test('keys outside the six are not written even if present on the object', () => {
        const f = {status: 's1', issue: 'XX-9', foo: 'bar'} as unknown as Filters;
        expect(writeFilters('?issue=TSK-1', f)).toBe('?issue=TSK-1&status=s1');
    });

    test('a hash in the input stays part of the last param, byte for byte (callers must pass location.search only)', () => {
        expect(writeFilters('?a=1#frag', {status: 's'})).toBe('?a=1#frag&status=s');
    });

    test('other params are kept byte for byte', () => {
        expect(writeFilters('?q=a%20b&flag', {status: 's'})).toBe('?q=a%20b&flag&status=s');
    });
});

describe('applyFilters edges', () => {
    const a = mk('a1', {status_id: 's1', priority: 0, assignee_id: 'u1', label_ids: ['l1'], milestone_id: 'm1', component_id: 'c1'});
    const b = mk('b2', {status_id: 's1', priority: 2, assignee_id: 'u1', label_ids: ['l1', 'l2']});
    const c = mk('c3', {status_id: 's2', priority: 2, assignee_id: 'u2'});
    const d = mk('d4', {status_id: 's1', priority: 0, assignee_id: undefined as unknown as string, label_ids: []});
    const all = [a, b, c, d];

    test('combined filters AND together', () => {
        expect(applyFilters(all, {status: 's1', priority: '2'})).toEqual([b]);
        expect(applyFilters(all, {status: 's1', label: 'l1', assignee: 'u1'})).toEqual([a, b]);
        expect(applyFilters(all, {status: 's2', label: 'l1'})).toEqual([]);
    });

    test('a label filter excludes issues whose label_ids is undefined', () => {
        expect(applyFilters(all, {label: 'l2'})).toEqual([b]);
        expect(applyFilters([c], {label: 'l1'})).toEqual([]);
    });

    test('priority 0 (the falsy value) filters', () => {
        expect(applyFilters(all, {priority: '0'})).toEqual([a, d]);
    });

    test('FINDING: label=none has no none semantics: it does not match unlabelled issues', () => {
        expect(applyFilters(all, {label: NONE})).toEqual([]);
        expect(applyFilters([mk('x9', {label_ids: [NONE]})], {label: NONE})).toHaveLength(1);
    });

    test('none matches empty and undefined for assignee, milestone and component', () => {
        expect(applyFilters(all, {assignee: NONE})).toEqual([d]);
        expect(applyFilters(all, {milestone: NONE})).toEqual([b, c, d]);
        expect(applyFilters(all, {component: NONE})).toEqual([b, c, d]);
        expect(applyFilters([mk('e5', {milestone_id: ''})], {milestone: NONE})).toHaveLength(1);
    });

    test('a status id from another project gives an empty result', () => {
        expect(applyFilters(all, {status: 'other-project-status'})).toEqual([]);
    });

    test('does not mutate the input and keeps the order', () => {
        const input = [d, c, b, a];
        const copy = [...input];
        const out = applyFilters(input, {status: 's1'});
        expect(input).toEqual(copy);
        expect(out).toEqual([d, b, a]);
        expect(out).not.toBe(input);
    });

    test('no filters returns the input; an empty list stays empty', () => {
        expect(applyFilters(all, {})).toBe(all);
        expect(applyFilters([], {status: 's1'})).toEqual([]);
    });

    test('empty-string filter values are treated as unset', () => {
        expect(applyFilters(all, {status: '', label: ''})).toBe(all);
    });
});

describe('FilterBar edges', () => {
    const labels: Label[] = [{id: 'l1', team_id: 't', name: 'bug', color: '#f00', created_by: 'u', create_at: 1, update_at: 1}];
    const baseProps = {
        statuses: [status('s1', 'Todo', 0)],
        assigneeIds: ['u1', 'u2'],
        names: {u1: 'alice'},
        labels,
        milestones: [],
        components: [],
    };

    test('every select has an accessible name and Clear is a button', () => {
        render(
            <FilterBar
                {...baseProps}
                filters={{status: 's1'}}
                onChange={jest.fn()}
            />,
        );
        for (const name of ['status', 'priority', 'assignee', 'label', 'milestone', 'component']) {
            expect(screen.getByRole('combobox', {name: `Filter by ${name}`})).toBeTruthy();
        }
        expect(screen.getByRole('button', {name: 'Clear'})).toBeTruthy();
        expect(screen.getByRole('group', {name: 'Filters'})).toBeTruthy();
    });

    test('None appears only for assignee, milestone and component', () => {
        render(
            <FilterBar
                {...baseProps}
                filters={{}}
                onChange={jest.fn()}
            />,
        );
        const hasNone = (name: string) => within(screen.getByRole('combobox', {name: `Filter by ${name}`})).queryByRole('option', {name: 'None'}) !== null;
        expect(['status', 'priority', 'assignee', 'label', 'milestone', 'component'].map(hasNone)).toEqual([false, false, true, false, true, true]);
    });

    test('an unknown assignee falls back to the id; Clear is hidden with no filters', () => {
        render(
            <FilterBar
                {...baseProps}
                filters={{}}
                onChange={jest.fn()}
            />,
        );
        const assignee = screen.getByRole('combobox', {name: 'Filter by assignee'});
        expect(within(assignee).getByRole('option', {name: 'alice'})).toBeTruthy();
        expect(within(assignee).getByRole('option', {name: 'u2'})).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Clear'})).toBeNull();
    });

    test('an unknown id shows Unavailable selected; choosing any clears that key only', () => {
        const onChange = jest.fn();
        render(
            <FilterBar
                {...baseProps}
                filters={{label: 'ghost', status: 's1'}}
                onChange={onChange}
            />,
        );
        const label = screen.getByRole('combobox', {name: 'Filter by label'}) as HTMLSelectElement;
        expect(label.value).toBe('ghost');
        expect(label.selectedOptions[0].textContent).toBe('Unavailable');
        fireEvent.change(label, {target: {value: ''}});
        expect(onChange).toHaveBeenCalledWith({label: undefined, status: 's1'});
    });

    test('the Unavailable option is not shown for a known id or for none', () => {
        render(
            <FilterBar
                {...baseProps}
                filters={{label: 'l1', milestone: NONE}}
                onChange={jest.fn()}
            />,
        );
        expect(screen.queryByRole('option', {name: 'Unavailable'})).toBeNull();
    });

    test('FINDING: label=none from the URL shows as Unavailable (no None option for labels)', () => {
        render(
            <FilterBar
                {...baseProps}
                filters={{label: NONE}}
                onChange={jest.fn()}
            />,
        );
        const label = screen.getByRole('combobox', {name: 'Filter by label'}) as HTMLSelectElement;
        expect(label.selectedOptions[0].textContent).toBe('Unavailable');
    });

    test('Clear sends an empty filter set', () => {
        const onChange = jest.fn();
        render(
            <FilterBar
                {...baseProps}
                filters={{priority: '0'}}
                onChange={onChange}
            />,
        );
        fireEvent.click(screen.getByRole('button', {name: 'Clear'}));
        expect(onChange).toHaveBeenCalledWith({});
    });
});

describe('TrackerMain filter edges', () => {
    const proj = (id: string, team = 't', identifier = id.toUpperCase()): Project => ({id, team_id: team, identifier, name: `Proj ${id}`, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
    const label: Label = {id: 'l1', team_id: 't', name: 'bug', color: '#f00', created_by: 'u', create_at: 1, update_at: 1};
    const i1 = mk('i1', {priority: 1, label_ids: ['l1']});
    const i2 = mk('i2', {priority: 2, status_id: 's2'});
    const i3 = mk('i3', {priority: 2});

    const setSearch = (search: string) => window.history.pushState({}, '', `/pigeon-loft/tracker${search}`);
    const titles = () => within(screen.getByRole('main')).queryAllByText(/^i\d task$/).map((e) => e.textContent); // list/board only, not the aside
    const select = (name: string) => screen.getByRole('combobox', {name: `Filter by ${name}`}) as HTMLSelectElement;
    const aside = () => screen.findByRole('complementary', {name: 'Issue details'});
    const navigate = (search: string) => act(() => {
        setSearch(search);
        window.dispatchEvent(new PopStateEvent('popstate'));
    });

    let team = 't';
    const hostStates: Record<string, unknown> = {}; // one stable state object per team, as useSyncExternalStore requires
    const hostListeners = new Set<() => void>();
    const switchTeam = (next: string) => act(() => {
        team = next;
        hostListeners.forEach((l) => l());
    });

    // A host history like the webapp's: replace rewrites the URL and notifies listeners synchronously.
    function installHostHistory(replaceImpl?: (path: string) => void) {
        const listeners = new Set<() => void>();
        const replace = jest.fn(replaceImpl ?? ((path: string) => {
            window.history.replaceState({}, '', path);
            listeners.forEach((l) => l());
        }));
        const listen = jest.fn((cb: () => void) => {
            listeners.add(cb);
            return () => {
                listeners.delete(cb);
            };
        });
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {listen, replace}};
        return {replace, listen, notify: () => listeners.forEach((l) => l())};
    }

    beforeEach(() => {
        jest.resetAllMocks();
        resetState();
        setSearch('');
        localStorage.clear();
        team = 't';
        hostListeners.clear();
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        setHostStore({
            getState: () => {
                hostStates[team] ??= {entities: {teams: {currentTeamId: team}, users: {currentUserId: 'me', profiles: {}}}};
                return hostStates[team];
            },
            subscribe: (l: () => void) => {
                hostListeners.add(l);
                return () => {
                    hostListeners.delete(l);
                };
            },
        });
        mocked.listProjects.mockImplementation(async (t) => (t === 't2' ? [proj('pz', 't2')] : [proj('pa')]));
        mocked.getProject.mockImplementation(async (id) => ({project: proj(id), statuses: [status('s1', 'Todo', 0, id), status('s2', 'Done', 1, id)], milestones: [], components: []}));
        mocked.listIssues.mockImplementation(async (id) => (id === 'pa' ? [i1, i2, i3] : [mk('i7', {project_id: 'pz', priority: 1})]));
        mocked.listLabels.mockResolvedValue([label]);
        mocked.getIssueByKey.mockResolvedValue(i1);
    });
    afterEach(() => {
        setHostStore(null);
        delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
        setSearch('');
        jest.restoreAllMocks();
    });

    test('a filter change while ?issue= is open keeps the aside and does not refetch the issue', async () => {
        setSearch('?issue=PA-1&foo=1');
        render(<TrackerMain/>);
        await aside();
        expect(mocked.getIssueByKey).toHaveBeenCalledTimes(1);
        fireEvent.change(select('priority'), {target: {value: '2'}}); // filters out the open issue itself
        expect(window.location.search).toBe('?issue=PA-1&foo=1&priority=2');
        expect(titles()).toEqual(['i3 task', 'i2 task']);
        await act(async () => {
            await Promise.resolve();
        });
        expect(screen.getByRole('complementary', {name: 'Issue details'})).toBeTruthy();
        expect(mocked.getIssueByKey).toHaveBeenCalledTimes(1);
    });

    test('with a host history that notifies synchronously on replace, the self rewrite does not refetch ?issue=', async () => {
        const host = installHostHistory();
        setSearch('?issue=PA-1');
        render(<TrackerMain/>);
        await aside();
        fireEvent.change(select('priority'), {target: {value: '2'}});
        fireEvent.change(select('label'), {target: {value: 'l1'}});
        expect(host.replace).toHaveBeenCalledTimes(2);
        expect(host.replace).toHaveBeenLastCalledWith('/pigeon-loft/tracker?issue=PA-1&priority=2&label=l1');
        await act(async () => {
            await Promise.resolve();
        });
        expect(mocked.getIssueByKey).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('complementary', {name: 'Issue details'})).toBeTruthy();
        expect(select('priority').value).toBe('2');
        expect(select('label').value).toBe('l1');
    });

    test('back/forward between two filter states restores the selects', async () => {
        render(<TrackerMain/>);
        await screen.findByText('i3 task');
        navigate('?priority=1');
        await waitFor(() => expect(select('priority').value).toBe('1'));
        expect(select('label').value).toBe('');
        navigate('?label=l1&status=s1');
        await waitFor(() => expect(select('label').value).toBe('l1'));
        expect(select('priority').value).toBe('');
        expect(select('status').value).toBe('s1');
        navigate('?priority=1');
        await waitFor(() => expect(select('label').value).toBe(''));
        expect(select('priority').value).toBe('1');
        expect(select('status').value).toBe('');
        expect(titles()).toEqual(['i1 task']);
    });

    test('a navigation that changes both issue and filters applies both', async () => {
        render(<TrackerMain/>);
        await screen.findByText('i3 task');
        navigate('?issue=PA-1&priority=1');
        await aside();
        expect(mocked.getIssueByKey).toHaveBeenCalledWith('t', 'PA-1');
        await waitFor(() => expect(select('priority').value).toBe('1'));
        expect(titles()).toEqual(['i1 task']);
    });

    test('rapid filter changes: one replaceState each and no loop', async () => {
        render(<TrackerMain/>);
        await screen.findByText('i3 task');
        const replace = jest.spyOn(window.history, 'replaceState');
        const push = jest.spyOn(window.history, 'pushState');
        fireEvent.change(select('priority'), {target: {value: '2'}});
        fireEvent.change(select('status'), {target: {value: 's1'}});
        fireEvent.change(select('priority'), {target: {value: '0'}});
        fireEvent.change(select('priority'), {target: {value: ''}});
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(replace).toHaveBeenCalledTimes(4);
        expect(push).not.toHaveBeenCalled();
        expect(window.location.search).toBe('?status=s1');
        expect(titles()).toEqual(['i1 task', 'i3 task']);
        expect(mocked.listIssues).toHaveBeenCalledTimes(1); // filtering is client side
    });

    test('rapid filter changes with the host history: one replace each, no loop', async () => {
        const host = installHostHistory();
        render(<TrackerMain/>);
        await screen.findByText('i3 task');
        for (const v of ['1', '2', '3']) {
            fireEvent.change(select('priority'), {target: {value: v}});
        }
        await act(async () => {
            await Promise.resolve();
        });
        expect(host.replace).toHaveBeenCalledTimes(3);
        expect(window.location.search).toBe('?priority=3');
    });

    test('a host history without replace falls back to history.replaceState', async () => {
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {listen: () => () => {}}};
        render(<TrackerMain/>);
        await screen.findByText('i3 task');
        const replace = jest.spyOn(window.history, 'replaceState');
        fireEvent.change(select('priority'), {target: {value: '1'}});
        expect(replace).toHaveBeenCalledTimes(1);
        expect(replace.mock.calls[0][2]).toBe('/pigeon-loft/tracker?priority=1');
    });

    test('the hash is kept when the filters are written', async () => {
        window.history.pushState({}, '', '/pigeon-loft/tracker?foo=1#top');
        render(<TrackerMain/>);
        await screen.findByText('i3 task');
        fireEvent.change(select('priority'), {target: {value: '1'}});
        expect(window.location.search).toBe('?foo=1&priority=1');
        expect(window.location.hash).toBe('#top');
    });

    test('browserHistory.replace throwing falls back to replaceState; the filter change is kept', async () => {
        const host = installHostHistory(() => {
            throw new Error('replace failed');
        });
        const swallow = (e: ErrorEvent) => e.preventDefault();
        window.addEventListener('error', swallow);
        jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            render(<TrackerMain/>);
            await screen.findByText('i3 task');
            const replaceState = jest.spyOn(window.history, 'replaceState');
            try {
                fireEvent.change(select('priority'), {target: {value: '1'}});
            } catch {
                // React may rethrow the handler error.
            }
            expect(host.replace).toHaveBeenCalledTimes(1);
            expect(replaceState).toHaveBeenCalledTimes(1);
            expect(window.location.search).toBe('?priority=1');
            expect(select('priority').value).toBe('1');
            expect(titles()).toEqual(['i1 task']);

            // The finally block reset the self-navigation guard: a later host navigation still opens ?issue=.
            act(() => {
                setSearch('?issue=PA-1');
                host.notify();
            });
            await aside();
            expect(mocked.getIssueByKey).toHaveBeenCalledTimes(1);
        } finally {
            window.removeEventListener('error', swallow);
        }
    });

    test('the filter-bar Clear removes only the filter params and shows all issues', async () => {
        setSearch('?foo=1&priority=1&label=l1&bar=2');
        render(<TrackerMain/>);
        await screen.findByText('i1 task');
        expect(titles()).toEqual(['i1 task']);
        fireEvent.click(screen.getByRole('button', {name: 'Clear'}));
        expect(window.location.search).toBe('?foo=1&bar=2');
        expect(titles()).toEqual(['i1 task', 'i3 task', 'i2 task']);
        expect(screen.queryByRole('button', {name: 'Clear'})).toBeNull();
    });

    test('the no-match message is not shown when no issues are loaded', async () => {
        mocked.listIssues.mockResolvedValue([]);
        setSearch('?label=l1');
        render(<TrackerMain/>);
        await waitFor(() => expect(within(select('status')).queryByRole('option', {name: 'Todo'})).not.toBeNull()); // project load done
        await act(async () => {
            await Promise.resolve();
        });
        expect(screen.queryByText(/No issues match these filters/)).toBeNull();
        expect(screen.queryByRole('button', {name: 'Clear filters'})).toBeNull();
    });

    test('an unknown label id in the URL selects Unavailable and shows the no-match message with a Clear button', async () => {
        setSearch('?label=ghost');
        render(<TrackerMain/>);
        expect(await screen.findByText(/No issues match these filters/)).toBeTruthy();
        await waitFor(() => expect(within(select('label')).queryByRole('option', {name: 'bug'})).not.toBeNull());
        expect(select('label').value).toBe('ghost');
        expect(select('label').selectedOptions[0].textContent).toBe('Unavailable');
        expect(screen.getByRole('button', {name: 'Clear filters'})).toBeTruthy();
        expect(titles()).toEqual([]);
    });

    test('loadLabels runs once per team across filter changes; a team switch loads the new team once', async () => {
        setSearch('?priority=1');
        render(<TrackerMain/>);
        await screen.findByText('i1 task');
        fireEvent.change(select('priority'), {target: {value: '2'}});
        fireEvent.change(select('priority'), {target: {value: '1'}});
        expect(mocked.listLabels).toHaveBeenCalledTimes(1);
        expect(mocked.listLabels).toHaveBeenCalledWith('t');

        switchTeam('t2');
        await screen.findByText('i7 task');
        expect(mocked.listLabels).toHaveBeenCalledTimes(2);
        expect(mocked.listLabels).toHaveBeenLastCalledWith('t2');
    });

    test('a team switch resets the filters and removes them from the URL', async () => {
        setSearch('?priority=2');
        render(<TrackerMain/>);
        await screen.findByText('i3 task');
        switchTeam('t2');
        await waitFor(() => expect(mocked.listIssues).toHaveBeenCalledWith('pz', expect.anything()));
        await waitFor(() => expect(screen.getByRole('heading', {level: 2}).textContent).toContain('Proj pz'));
        expect(window.location.search).toBe('');
        expect(select('priority').value).toBe('');
        expect(screen.queryByText(/No issues match these filters/)).toBeNull();
    });

    test('board view with filters: columns show only matches and the counts match', async () => {
        localStorage.setItem('wb.view.pa', 'board');
        setSearch('?priority=2');
        render(<TrackerMain/>);
        const todo = await screen.findByRole('region', {name: 'Todo'});
        const done = screen.getByRole('region', {name: 'Done'});
        await within(todo).findByText('i3 task');
        expect(within(todo).queryByText('i1 task')).toBeNull();
        expect(within(todo).getAllByText(/^i\d task$/).map((e) => e.textContent)).toEqual(['i3 task']);
        expect(within(done).getAllByText(/^i\d task$/).map((e) => e.textContent)).toEqual(['i2 task']);
        expect(within(todo).getByText('1')).toBeTruthy();
        expect(within(done).getByText('1')).toBeTruthy();

        fireEvent.change(select('status'), {target: {value: 's2'}});
        expect(within(todo).queryAllByText(/^i\d task$/)).toEqual([]);
        expect(within(todo).getByText('0')).toBeTruthy();
        expect(within(done).getAllByText(/^i\d task$/).map((e) => e.textContent)).toEqual(['i2 task']);
    });

    test('statuses arrive via onDetail and fill the status select', async () => {
        render(<TrackerMain/>);
        await screen.findByText('i3 task');
        await waitFor(() => expect(Array.from(select('status').options).map((o) => o.textContent)).toEqual(['Status: any', 'Todo', 'Done']));
    });
});

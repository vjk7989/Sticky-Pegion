// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {getState, resetState, wsHandlers} from '../store';
import type {Issue, Project, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    patchIssue: jest.fn(),
    deleteIssue: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const other: Project = {...project, id: 'p2', identifier: 'ZET', name: 'Zeta'};
const statuses: Status[] = [
    {id: 's1', project_id: 'p', name: 'Backlog', category: 'backlog', color: '#fff', sort_order: 0},
    {id: 's2', project_id: 'p', name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 1},
];
const issue: Issue = {id: 'i1', project_id: 'p', number: 2, title: 'Fix login', description: 'old', status_id: 's1', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const second: Issue = {...issue, id: 'i2', number: 3, title: 'Second one', description: 'second desc', sort_order: 1};
const ev = (name: string) => `custom_com.stickypigeon.workbench_${name}`;

type HostState = {entities: {teams: {currentTeamId: string}; users: {currentUserId?: string}}};
let hostState: HostState;
let hostListeners: Array<() => void>;

function installHost(state: HostState) {
    hostState = state;
    hostListeners = [];
    setHostStore({
        getState: () => hostState,
        subscribe: (l: () => void) => {
            hostListeners.push(l);
            return () => {
                hostListeners = hostListeners.filter((x) => x !== l);
            };
        },
    });
}

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    installHost({entities: {teams: {currentTeamId: 't'}, users: {currentUserId: 'me'}}});
    mocked.listProjects.mockResolvedValue([project]);
    mocked.getProject.mockResolvedValue({project, statuses});
    mocked.listIssues.mockResolvedValue([issue]);
    mocked.patchIssue.mockImplementation(async (_id, p) => ({...issue, ...p, update_at: 5}));
});
afterEach(() => setHostStore(null));

const aside = () => screen.getByRole('complementary', {name: 'Issue details'});
const row = (name: RegExp | string = /Fix login/) => screen.getAllByRole('button', {name})[0];

async function open(name: RegExp = /Fix login/) {
    render(<TrackerMain/>);
    fireEvent.click(await screen.findByRole('button', {name}));
    return screen.findByRole('complementary', {name: 'Issue details'});
}

function startTitleEdit(current = 'Fix login') {
    fireEvent.click(within(aside()).getByText(current, {selector: 'h3 button'}));
    return screen.getByLabelText('Title') as HTMLInputElement;
}

// ---------- AC: opening ----------

test('AC open: the row is a native button (Enter activates it) and the aside is 480px wide', async () => {
    render(<TrackerMain/>);
    const r = await screen.findByRole('button', {name: /Fix login/});
    expect(r.tagName).toBe('BUTTON');
    fireEvent.click(r);
    const a = await screen.findByRole('complementary', {name: 'Issue details'});
    expect(a.tagName).toBe('ASIDE');
    expect(a.style.width).toBe('480px');
});

// ---------- AC: title ----------

test('AC title: blur (without Enter) saves the trimmed title', async () => {
    await open();
    const input = startTitleEdit();
    fireEvent.change(input, {target: {value: 'Blur save'}});
    fireEvent.blur(input);
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {title: 'Blur save'}));
    expect(mocked.patchIssue).toHaveBeenCalledTimes(1);
});

test('edge title: Enter then blur sends exactly one patch', async () => {
    await open();
    const input = startTitleEdit();
    fireEvent.change(input, {target: {value: 'Once only'}});
    fireEvent.keyDown(input, {key: 'Enter'});
    fireEvent.blur(input);
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {title: 'Once only'}));
    await act(async () => {
        await Promise.resolve();
    });
    expect(mocked.patchIssue).toHaveBeenCalledTimes(1);
});

test('edge title: surrounding spaces around an unchanged title send no request', async () => {
    await open();
    const input = startTitleEdit();
    fireEvent.change(input, {target: {value: '   Fix login  '}});
    fireEvent.keyDown(input, {key: 'Enter'});
    await act(async () => {
        await Promise.resolve();
    });
    expect(mocked.patchIssue).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
});

test('edge title: Escape after typing reverts, keeps the aside open and a later re-edit starts from the stored title', async () => {
    await open();
    let input = startTitleEdit();
    fireEvent.change(input, {target: {value: 'Discard me'}});
    fireEvent.keyDown(input, {key: 'Escape'});
    expect(aside()).toBeTruthy();
    input = startTitleEdit();
    expect(input.value).toBe('Fix login');
    expect(mocked.patchIssue).not.toHaveBeenCalled();
});

test('boundary title: 256 ASCII characters are accepted', async () => {
    await open();
    const input = startTitleEdit();
    const t = 'a'.repeat(256);
    fireEvent.change(input, {target: {value: t}});
    fireEvent.keyDown(input, {key: 'Enter'});
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {title: t}));
});

test('boundary title: 256 emoji (512 UTF-16 units) accepted, counted as runes', async () => {
    await open();
    const input = startTitleEdit();
    const t = '\u{1F600}'.repeat(256);
    expect(t.length).toBe(512);
    fireEvent.change(input, {target: {value: t}});
    fireEvent.keyDown(input, {key: 'Enter'});
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {title: t}));
    expect(screen.queryByRole('alert')).toBeNull();
});

test('boundary title: 257 emoji rejected inline with no request', async () => {
    await open();
    const input = startTitleEdit();
    fireEvent.change(input, {target: {value: '\u{1F600}'.repeat(257)}});
    fireEvent.keyDown(input, {key: 'Enter'});
    expect((await screen.findByRole('alert')).textContent).toMatch(/too long/);
    expect(mocked.patchIssue).not.toHaveBeenCalled();
});

test('edge title: HTML in the title renders as text', async () => {
    mocked.listIssues.mockResolvedValue([{...issue, title: '<img src=x onerror=alert(1)>'}]);
    await open(/img src/);
    expect(aside().querySelector('img')).toBeNull();
    expect(within(aside()).getByText('<img src=x onerror=alert(1)>', {selector: 'h3 button'})).toBeTruthy();
});

// ---------- AC: save result goes through the store ----------

test('AC save: the server response (not the request) is what renders and is stored', async () => {
    mocked.patchIssue.mockResolvedValue({...issue, title: 'Server normalized', update_at: 7});
    await open();
    const input = startTitleEdit();
    fireEvent.change(input, {target: {value: 'Typed'}});
    fireEvent.keyDown(input, {key: 'Enter'});
    expect(await within(aside()).findByText('Server normalized', {selector: 'h3 button'})).toBeTruthy();
    expect(getState().issues.find((i) => i.id === 'i1')?.title).toBe('Server normalized');
});

// ---------- AC: description ----------

test('AC description: a save error reverts the text and shows an alert', async () => {
    mocked.patchIssue.mockRejectedValue(new Error('nope'));
    await open();
    const box = screen.getByLabelText('Description') as HTMLTextAreaElement;
    fireEvent.change(box, {target: {value: 'lost'}});
    fireEvent.blur(box);
    expect((await screen.findByRole('alert')).textContent).toBe('nope');
    expect(box.value).toBe('old');
});

test('edge description: 10k chars with HTML are kept as plain text', async () => {
    const big = '<b>bold</b><script>window.x=1</script>' + 'y'.repeat(10000);
    mocked.listIssues.mockResolvedValue([{...issue, description: big}]);
    await open();
    const box = screen.getByLabelText('Description') as HTMLTextAreaElement;
    expect(box.value).toBe(big);
    expect(aside().querySelector('b, script')).toBeNull();
});

test('edge description: Escape in the textarea reverts it and does not close the aside', async () => {
    await open();
    const box = screen.getByLabelText('Description') as HTMLTextAreaElement;
    fireEvent.change(box, {target: {value: 'draft'}});
    fireEvent.keyDown(box, {key: 'Escape'});
    expect(box.value).toBe('old');
    expect(aside()).toBeTruthy();
});

// Finding candidate: a late response for an earlier description save overwrites newer typing.
test('race description: a late response for the first save does not overwrite newer typing', async () => {
    const d = deferred<Issue>();
    mocked.patchIssue.mockReturnValueOnce(d.promise);
    await open();
    const box = screen.getByLabelText('Description') as HTMLTextAreaElement;
    fireEvent.change(box, {target: {value: 'A'}});
    fireEvent.blur(box);
    fireEvent.change(box, {target: {value: 'AB newer'}});
    await act(async () => {
        d.resolve({...issue, description: 'A', update_at: 5});
        await d.promise;
    });
    expect(box.value).toBe('AB newer');
});

// Finding candidate: a live update from another user clobbers an unsaved description edit.
test('race description: a live issue_updated from another user does not clobber an unsaved edit', async () => {
    await open();
    const box = screen.getByLabelText('Description') as HTMLTextAreaElement;
    fireEvent.change(box, {target: {value: 'my unsaved text'}});
    act(() => wsHandlers[ev('issue_updated')]({data: {issue: {...issue, description: 'theirs', update_at: 9}}}));
    expect(box.value).toBe('my unsaved text');
});

test('race title: a live issue_updated while editing the title does not clobber the draft', async () => {
    await open();
    const input = startTitleEdit();
    fireEvent.change(input, {target: {value: 'My draft'}});
    act(() => wsHandlers[ev('issue_updated')]({data: {issue: {...issue, title: 'Remote title', update_at: 9}}}));
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('My draft');
});

// ---------- switching issues while a save is pending ----------

test('race switch: a successful late save for issue 1 does not render into issue 2', async () => {
    mocked.listIssues.mockResolvedValue([issue, second]);
    const d = deferred<Issue>();
    mocked.patchIssue.mockReturnValueOnce(d.promise);
    await open();
    const box = screen.getByLabelText('Description') as HTMLTextAreaElement;
    fireEvent.change(box, {target: {value: 'for issue one'}});
    fireEvent.blur(box);
    fireEvent.click(row(/Second one/));
    await waitFor(() => expect(within(aside()).getByText('TSK-3')).toBeTruthy());
    await act(async () => {
        d.resolve({...issue, description: 'for issue one', update_at: 5});
        await d.promise;
    });
    expect((screen.getByLabelText('Description') as HTMLTextAreaElement).value).toBe('second desc');
    expect(within(aside()).getByText('Second one', {selector: 'h3 button'})).toBeTruthy();
    expect(getState().issues.find((i) => i.id === 'i1')?.description).toBe('for issue one');
});

// Finding candidate: save() reverts with the closed-over issue, so issue 1's description lands in issue 2's box.
test('race switch: a failed late save for issue 1 does not put issue 1 text into issue 2', async () => {
    mocked.listIssues.mockResolvedValue([issue, second]);
    const d = deferred<Issue>();
    mocked.patchIssue.mockReturnValueOnce(d.promise);
    await open();
    const box = screen.getByLabelText('Description') as HTMLTextAreaElement;
    fireEvent.change(box, {target: {value: 'for issue one'}});
    fireEvent.blur(box);
    fireEvent.click(row(/Second one/));
    await waitFor(() => expect(within(aside()).getByText('TSK-3')).toBeTruthy());
    await act(async () => {
        d.reject(new Error('late failure'));
        await d.promise.catch(() => undefined);
    });
    expect((screen.getByLabelText('Description') as HTMLTextAreaElement).value).toBe('second desc');
});

// ---------- status / priority ----------

test('AC status: a save error reverts the select and shows role=alert', async () => {
    mocked.patchIssue.mockRejectedValue(new Error('denied'));
    await open();
    const sel = screen.getByLabelText('Status') as HTMLSelectElement;
    await waitFor(() => expect(sel.options.length).toBe(2));
    fireEvent.change(sel, {target: {value: 's2'}});
    expect((await screen.findByRole('alert')).textContent).toBe('denied');
    expect(sel.value).toBe('s1');
    expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {status_id: 's2'});
});

test('edge priority: a stored out-of-range priority (7) does not crash and can be changed', async () => {
    mocked.listIssues.mockResolvedValue([{...issue, priority: 7}]);
    await open();
    const sel = screen.getByLabelText('Priority') as HTMLSelectElement;
    expect(sel.options.length).toBe(5);
    fireEvent.change(sel, {target: {value: '3'}});
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {priority: 3}));
});

// An unlisted status_id shows a disabled "Unknown status" option, so picking any real status fires a change.
test('edge status: an unknown status_id shows a disabled Unknown status option and Backlog can be picked', async () => {
    mocked.listIssues.mockResolvedValue([{...issue, status_id: 'gone'}]);
    await open();
    const sel = screen.getByLabelText('Status') as HTMLSelectElement;
    await waitFor(() => expect(sel.options.length).toBe(3));
    expect(sel.value).toBe('gone');
    expect(within(aside()).getByText('Unknown status')).toBeTruthy();
    fireEvent.change(sel, {target: {value: 's1'}});
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {status_id: 's1'}));
});

test('edge statuses: getProject failure shows an alert, the status select has no options, the rest still saves', async () => {
    mocked.getProject.
        mockResolvedValueOnce({project, statuses}). // issue list
        mockRejectedValueOnce(new Error('statuses unavailable')); // aside
    await open();
    expect((await within(aside()).findByRole('alert')).textContent).toBe('statuses unavailable');
    const sel = screen.getByLabelText('Status') as HTMLSelectElement;
    expect(sel.options.length).toBe(0);
    expect(sel.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Priority'), {target: {value: '2'}});
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {priority: 2}));
});

// ---------- assignee ----------

test('edge assignee: without a current user, Assign to me is not offered', async () => {
    installHost({entities: {teams: {currentTeamId: 't'}, users: {}}});
    await open();
    expect(within(aside()).queryByRole('button', {name: 'Assign to me'})).toBeNull();
    expect(within(aside()).getByText('Unassigned')).toBeTruthy();
    expect(mocked.patchIssue).not.toHaveBeenCalled();
});

test('edge assignee: another user assigned shows their id, Unassign sends "" even with no current user', async () => {
    installHost({entities: {teams: {currentTeamId: 't'}, users: {}}});
    mocked.listIssues.mockResolvedValue([{...issue, assignee_id: 'bob'}]);
    await open();
    expect(within(aside()).getByText('bob')).toBeTruthy();
    fireEvent.click(within(aside()).getByRole('button', {name: 'Unassign'}));
    await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('i1', {assignee_id: ''}));
});

test('AC assignee: assigned to the current user reads "You"', async () => {
    mocked.listIssues.mockResolvedValue([{...issue, assignee_id: 'me'}]);
    await open();
    expect(within(aside()).getByText('You')).toBeTruthy();
});

// ---------- delete ----------

test('AC delete: Cancel returns to the Delete button without a request', async () => {
    await open();
    fireEvent.click(within(aside()).getByRole('button', {name: 'Delete'}));
    fireEvent.click(within(aside()).getByRole('button', {name: 'Cancel'}));
    expect(within(aside()).getByRole('button', {name: 'Delete'})).toBeTruthy();
    expect(mocked.deleteIssue).not.toHaveBeenCalled();
});

// Finding candidate: Confirm delete is not guarded while the request is in flight.
test('edge delete: clicking Confirm delete twice sends one deleteIssue', async () => {
    const d = deferred<void>();
    mocked.deleteIssue.mockReturnValue(d.promise);
    await open();
    fireEvent.click(within(aside()).getByRole('button', {name: 'Delete'}));
    const confirm = within(aside()).getByRole('button', {name: 'Confirm delete'});
    fireEvent.click(confirm);
    if (confirm.isConnected) {
        fireEvent.click(confirm);
    }
    await act(async () => {
        d.resolve();
        await d.promise;
    });
    expect(mocked.deleteIssue).toHaveBeenCalledTimes(1);
});

test('edge delete: Escape while delete is in flight closes; the late success removes the row without errors', async () => {
    const d = deferred<void>();
    mocked.deleteIssue.mockReturnValue(d.promise);
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        await open();
        fireEvent.click(within(aside()).getByRole('button', {name: 'Delete'}));
        fireEvent.click(within(aside()).getByRole('button', {name: 'Confirm delete'}));
        fireEvent.keyDown(document, {key: 'Escape'});
        await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
        await act(async () => {
            d.resolve();
            await d.promise;
        });
        expect(screen.queryByRole('button', {name: /Fix login/})).toBeNull();
        expect(screen.queryByRole('complementary')).toBeNull();
        expect(spy).not.toHaveBeenCalled();
    } finally {
        spy.mockRestore();
    }
});

// A 404 means it was already deleted elsewhere: treat as deleted and close.
test('edge delete: deleteIssue 404 is treated as already deleted and closes the aside', async () => {
    mocked.deleteIssue.mockRejectedValue(new client.ApiError('issue not found', 404));
    await open();
    fireEvent.click(within(aside()).getByRole('button', {name: 'Delete'}));
    fireEvent.click(within(aside()).getByRole('button', {name: 'Confirm delete'}));
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
    expect(getState().issues.some((i) => i.id === 'i1')).toBe(false);
});

// ---------- closing ----------

test('AC close: Escape with the priority select focused closes the aside', async () => {
    await open();
    const sel = screen.getByLabelText('Priority');
    sel.focus();
    fireEvent.keyDown(sel, {key: 'Escape'});
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
});

test('AC close: switching project closes the aside', async () => {
    mocked.listProjects.mockResolvedValue([project, other]);
    mocked.getProject.mockImplementation(async (id) => ({project: id === 'p' ? project : other, statuses}));
    mocked.listIssues.mockImplementation(async (id) => (id === 'p' ? [issue] : []));
    await open();
    fireEvent.click(screen.getByRole('button', {name: /^(?!Manage).*Zeta/}));
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
});

test('AC close: a team change closes the aside', async () => {
    await open();
    act(() => {
        hostState = {entities: {teams: {currentTeamId: 't2'}, users: {currentUserId: 'me'}}};
        hostListeners.forEach((l) => l());
    });
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
});

test('AC close: live issue_deleted closes the aside and a stale issue_updated does not bring the issue back', async () => {
    await open();
    act(() => wsHandlers[ev('issue_deleted')]({data: {issue_id: 'i1'}}));
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());

    // A stale issue_updated after the delete must not resurrect it.
    act(() => wsHandlers[ev('issue_updated')]({data: {issue: {...issue, update_at: 99}}}));
    expect(screen.queryByRole('button', {name: /Fix login/})).toBeNull();
});

// ---------- timestamps ----------

test('AC timestamps: created/updated render as relative time', async () => {
    const now = Date.now();
    mocked.listIssues.mockResolvedValue([{...issue, create_at: now - (3 * 24 * 3600 * 1000), update_at: now - (5 * 60 * 1000)}]);
    await open();
    expect(within(aside()).getByText('Created 3 days ago')).toBeTruthy();
    expect(within(aside()).getByText('Updated 5 minutes ago')).toBeTruthy();
});

// ---------- a11y focus (documents current behavior) ----------

test('a11y: on open focus moves into the aside; on close it returns to the row', async () => {
    render(<TrackerMain/>);
    const r = await screen.findByRole('button', {name: /Fix login/});
    r.focus();
    fireEvent.click(r);
    const a = await screen.findByRole('complementary', {name: 'Issue details'});
    expect(a.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, {key: 'Escape'});
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
    expect(document.activeElement).toBe(row());
});

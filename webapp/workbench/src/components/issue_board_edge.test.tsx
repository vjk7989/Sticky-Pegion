// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import IssueBoard from './issue_board';
import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {dispatch, getState, resetState, wsHandlers} from '../store';
import type {Issue, Project, Status} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    patchIssue: jest.fn(),
    createIssue: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const proj = (id: string, identifier: string, name: string): Project => ({id, team_id: 't', identifier, name, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const project = proj('p', 'TSK', 'Alpha');
const other = proj('q', 'OTH', 'Beta');

const statuses: Status[] = [
    {id: 's1', project_id: 'p', name: 'Backlog', category: 'backlog', color: '#fff', sort_order: 0},
    {id: 's2', project_id: 'p', name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 1},
    {id: 's3', project_id: 'p', name: 'Done', category: 'completed', color: '#fff', sort_order: 2},
];
const mk = (id: string, number: number, status: string, extra: Partial<Issue> = {}): Issue => ({id, project_id: 'p', number, title: `Issue ${id}`, description: '', status_id: status, priority: 0, assignee_id: '', parent_id: '', sort_order: number, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0, ...extra});
const ev = (name: string) => `custom_com.stickypigeon.workbench_${name}`;
const col = (name: string) => screen.getByRole('region', {name});
const card = (name: string) => screen.getByRole('button', {name: new RegExp(`Issue ${name}\\b`)});
const statusOf = (id: string) => getState().issues.find((i) => i.id === id)?.status_id;

// Minimal HTML5 DataTransfer stand-in for jsdom.
function makeDataTransfer(initial: Record<string, string> = {}) {
    const data: Record<string, string> = {...initial};
    return {
        data,
        dropEffect: 'none',
        effectAllowed: 'all',
        setData: jest.fn((k: string, v: string) => {
            data[k] = v;
        }),
        getData: jest.fn((k: string) => data[k] ?? ''),
    };
}

const drag = (from: HTMLElement, to: HTMLElement) => {
    const dataTransfer = makeDataTransfer();
    fireEvent.dragStart(from, {dataTransfer});
    fireEvent.dragOver(to, {dataTransfer});
    fireEvent.drop(to, {dataTransfer});
    fireEvent.dragEnd(from, {dataTransfer});
};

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
    jest.restoreAllMocks();
    jest.resetAllMocks();
    resetState();
    localStorage.clear();
    mocked.getProject.mockImplementation(async (id) => ({project: id === 'q' ? other : project, statuses: id === 'q' ? [] : statuses}));
    mocked.listIssues.mockImplementation(async (id) => (id === 'q' ? [] : [mk('a', 1, 's1'), mk('b', 2, 's1'), mk('c', 3, 's2')]));
    mocked.patchIssue.mockImplementation(async (id, p) => ({...mk(id, 1, 's1'), ...p, update_at: 5}));
    mocked.listProjects.mockResolvedValue([project]);
    setHostStore({getState: () => ({entities: {teams: {currentTeamId: 't'}, users: {currentUserId: 'me'}}}), subscribe: () => () => {}});
});
afterEach(() => setHostStore(null));

async function renderBoard(props: Partial<React.ComponentProps<typeof IssueBoard>> = {}) {
    const utils = render(
        <IssueBoard
            project={project}
            {...props}
        />,
    );
    await screen.findByRole('button', {name: /Issue a\b/});
    return utils;
}

describe('drop sources', () => {
    test('drop with no drag in progress and no dataTransfer is ignored', async () => {
        await renderBoard();
        fireEvent.drop(col('Done'));
        expect(mocked.patchIssue).not.toHaveBeenCalled();
        expect(statusOf('a')).toBe('s1');
    });

    test('foreign text dragged in from outside the page is ignored', async () => {
        await renderBoard();
        const dataTransfer = makeDataTransfer({'text/plain': 'hello from another app'});
        fireEvent.dragOver(col('Done'), {dataTransfer});
        fireEvent.drop(col('Done'), {dataTransfer});
        expect(mocked.patchIssue).not.toHaveBeenCalled();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a card id from another project in dataTransfer is ignored', async () => {
        dispatch({type: 'issueUpserted', issue: mk('z', 9, 'x1', {project_id: 'q'})});
        await renderBoard();
        const dataTransfer = makeDataTransfer({'text/plain': 'z'});
        fireEvent.drop(col('Done'), {dataTransfer});
        expect(mocked.patchIssue).not.toHaveBeenCalled();
        expect(getState().issues.find((i) => i.id === 'z')?.status_id).toBe('x1');
    });

    test('an empty dataTransfer string is ignored', async () => {
        await renderBoard();
        fireEvent.drop(col('Done'), {dataTransfer: makeDataTransfer({'text/plain': ''})});
        expect(mocked.patchIssue).not.toHaveBeenCalled();
    });

    test('dragend clears the drag, so a later bare drop is ignored', async () => {
        await renderBoard();
        fireEvent.dragStart(card('a'));
        fireEvent.dragEnd(card('a'));
        fireEvent.drop(col('Done'));
        expect(mocked.patchIssue).not.toHaveBeenCalled();
    });

    test('dragStart writes the issue id to dataTransfer', async () => {
        await renderBoard();
        const dataTransfer = makeDataTransfer();
        fireEvent.dragStart(card('b'), {dataTransfer});
        expect(dataTransfer.setData).toHaveBeenCalledWith('text/plain', 'b');
    });
});

describe('No status column', () => {
    beforeEach(() => {
        mocked.listIssues.mockResolvedValue([mk('a', 1, 's1'), mk('x', 2, 'gone')]);
    });

    test('drop onto No status is ignored and it has no create button', async () => {
        await renderBoard();
        drag(card('a'), col('No status'));
        expect(mocked.patchIssue).not.toHaveBeenCalled();
        expect(statusOf('a')).toBe('s1');
        expect(within(col('No status')).queryByRole('button', {name: /New issue/})).toBeNull();
        expect(within(col('No status')).getByText('1')).toBeTruthy();
    });

    test('an orphan card can be dragged out of No status into a real column', async () => {
        await renderBoard();
        drag(card('x'), col('Todo'));
        await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('x', {status_id: 's2'}));
        await waitFor(() => expect(screen.queryByRole('region', {name: 'No status'})).toBeNull());
    });

    test('No status column is absent when every issue has a known status', async () => {
        mocked.listIssues.mockResolvedValue([mk('a', 1, 's1')]);
        await renderBoard();
        expect(screen.queryByRole('region', {name: 'No status'})).toBeNull();
    });
});

describe('dragOver', () => {
    test('preventDefault only on droppable columns while a card is dragged', async () => {
        mocked.listIssues.mockResolvedValue([mk('a', 1, 's1'), mk('x', 2, 'gone')]);
        await renderBoard();

        // fireEvent returns false when the handler called preventDefault.
        expect(fireEvent.dragOver(col('Done'))).toBe(true);

        fireEvent.dragStart(card('a'));
        expect(fireEvent.dragOver(col('Done'))).toBe(false);
        expect(fireEvent.dragOver(col('Backlog'))).toBe(false);
        expect(fireEvent.dragOver(col('No status'))).toBe(true);

        fireEvent.dragEnd(card('a'));
        expect(fireEvent.dragOver(col('Todo'))).toBe(true);
    });
});

describe('races', () => {
    test('two quick drags resolving out of order end on the last server response', async () => {
        const first = deferred<Issue>();
        const second = deferred<Issue>();
        mocked.patchIssue.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
        await renderBoard();

        drag(card('a'), col('Todo'));
        expect(statusOf('a')).toBe('s2');
        drag(card('a'), col('Done'));
        expect(statusOf('a')).toBe('s3');
        expect(mocked.patchIssue).toHaveBeenNthCalledWith(2, 'a', {status_id: 's3'});

        await act(async () => second.resolve(mk('a', 1, 's3', {update_at: 6})));
        await act(async () => first.resolve(mk('a', 1, 's2', {update_at: 5})));
        expect(statusOf('a')).toBe('s3');
        expect(within(col('Done')).getByRole('button', {name: /Issue a\b/})).toBeTruthy();
    });

    // FINDING (race): move() restores the snapshot it captured, which for the second drag is the first
    // drag's optimistic copy and has the same update_at, so a failure of the first patch reverts the
    // second (still pending) move.
    test('a failure of the first move does not revert a second pending move', async () => {
        const first = deferred<Issue>();
        const second = deferred<Issue>();
        mocked.patchIssue.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
        await renderBoard();

        drag(card('a'), col('Todo'));
        drag(card('a'), col('Done'));
        await act(async () => first.reject(new Error('first failed')));
        expect(statusOf('a')).toBe('s3');

        await act(async () => second.resolve(mk('a', 1, 's3', {update_at: 6})));
        expect(statusOf('a')).toBe('s3');
    });

    // FINDING (race): when both patches fail (first, then second), the second restore writes the first
    // drag's optimistic status s2, which the server never accepted.
    test('when both quick moves fail the card returns to its original column', async () => {
        const first = deferred<Issue>();
        const second = deferred<Issue>();
        mocked.patchIssue.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
        await renderBoard();

        drag(card('a'), col('Todo'));
        drag(card('a'), col('Done'));
        await act(async () => first.reject(new Error('first failed')));
        await act(async () => second.reject(new Error('second failed')));
        expect(statusOf('a')).toBe('s1');
        expect(screen.getByRole('alert').textContent).toBe('second failed');
    });

    test('a newer live issue_updated between optimistic update and server response wins', async () => {
        const pending = deferred<Issue>();
        mocked.patchIssue.mockImplementationOnce(() => pending.promise);
        await renderBoard();

        drag(card('a'), col('Done'));
        act(() => wsHandlers[ev('issue_updated')]({data: {issue: mk('a', 1, 's2', {title: 'Renamed elsewhere', update_at: 9})}}));
        expect(statusOf('a')).toBe('s2');

        await act(async () => pending.resolve(mk('a', 1, 's3', {update_at: 5})));

        // The server response is older (update_at 5 < 9) and is dropped by the store.
        const a = getState().issues.find((i) => i.id === 'a');
        expect(a?.status_id).toBe('s2');
        expect(a?.title).toBe('Renamed elsewhere');
        expect(within(col('Todo')).getByRole('button', {name: /Renamed elsewhere/})).toBeTruthy();
    });

    test('a failed patch does not overwrite a newer live update', async () => {
        const pending = deferred<Issue>();
        mocked.patchIssue.mockImplementationOnce(() => pending.promise);
        await renderBoard();

        drag(card('a'), col('Done'));
        act(() => wsHandlers[ev('issue_updated')]({data: {issue: mk('a', 1, 's2', {update_at: 9})}}));
        await act(async () => pending.reject(new Error('nope')));
        expect(statusOf('a')).toBe('s2');
        expect(screen.getByRole('alert').textContent).toBe('nope');
    });

    test('a failed patch after a live issue_deleted does not resurrect the issue', async () => {
        const pending = deferred<Issue>();
        mocked.patchIssue.mockImplementationOnce(() => pending.promise);
        await renderBoard();

        drag(card('a'), col('Done'));
        act(() => wsHandlers[ev('issue_deleted')]({data: {issue_id: 'a'}}));
        expect(screen.queryByRole('button', {name: /Issue a\b/})).toBeNull();

        await act(async () => pending.reject(new Error('gone')));
        expect(getState().issues.find((i) => i.id === 'a')).toBeUndefined();
        expect(screen.queryByRole('button', {name: /Issue a\b/})).toBeNull();
    });

    test('a successful patch after a live issue_deleted does not resurrect the issue', async () => {
        const pending = deferred<Issue>();
        mocked.patchIssue.mockImplementationOnce(() => pending.promise);
        await renderBoard();

        drag(card('a'), col('Done'));
        act(() => wsHandlers[ev('issue_deleted')]({data: {issue_id: 'a'}}));
        await act(async () => pending.resolve(mk('a', 1, 's3', {update_at: 5})));
        expect(getState().issues.find((i) => i.id === 'a')).toBeUndefined();
    });

    test('a later successful move clears the previous error alert', async () => {
        mocked.patchIssue.mockRejectedValueOnce(new Error('nope'));
        await renderBoard();
        drag(card('a'), col('Done'));
        await screen.findByRole('alert');
        drag(card('b'), col('Todo'));
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    });
});

describe('cards', () => {
    test('aria-pressed follows selectedIssueId', async () => {
        await renderBoard({selectedIssueId: 'b'});
        expect(card('b').getAttribute('aria-pressed')).toBe('true');
        expect(card('a').getAttribute('aria-pressed')).toBe('false');
        expect(card('a').getAttribute('draggable')).toBe('true');
    });

    test('card title with HTML is rendered as text', async () => {
        const evil = '<img src=x onerror="window.pwned=1"><b>bold</b>';
        mocked.listIssues.mockResolvedValue([mk('a', 1, 's1', {title: evil})]);
        render(<IssueBoard project={project}/>);
        expect(await screen.findByText(evil)).toBeTruthy();
        expect(document.querySelector('section img')).toBeNull();
        expect(document.querySelector('section b')).toBeNull();
    });

    // jsdom does not synthesize click from Enter on a <button>; native buttons do, so we check the card
    // is a real, focusable button in column order and that activation selects it.
    test('keyboard: cards are focusable buttons in column order and activation selects', async () => {
        const onSelect = jest.fn();
        await renderBoard({onSelectIssue: onSelect});
        const cards = Array.from(document.querySelectorAll('section button[draggable="true"]')) as HTMLButtonElement[];
        expect(cards.map((c) => c.textContent?.replace(/^TSK-\d+.*?Issue /, ''))).toEqual(['a', 'b', 'c']);
        cards.forEach((c) => {
            expect(c.tagName).toBe('BUTTON');
            expect(c.getAttribute('type')).toBe('button');
            expect(c.tabIndex).toBeGreaterThanOrEqual(0);
        });
        cards[2].focus();
        expect(document.activeElement).toBe(cards[2]);
        fireEvent.click(cards[2]);
        expect(onSelect).toHaveBeenCalledWith('c');
    });

    test('board with 0 statuses shows a message and lists the issues under No status', async () => {
        mocked.getProject.mockResolvedValue({project, statuses: []});
        render(<IssueBoard project={project}/>);
        await waitFor(() => expect(getState().issues).toHaveLength(3));

        expect(await screen.findByText('This project has no statuses')).toBeTruthy();
        expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['No status']);
        expect(within(col('No status')).getAllByRole('button', {name: /^TSK-/})).toHaveLength(3);
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('200+ issues render without crashing and counts are right', async () => {
        const many = Array.from({length: 250}, (_, n) => mk(`i${n}`, n + 1, n < 150 ? 's1' : 's3'));
        mocked.listIssues.mockResolvedValue(many);
        render(<IssueBoard project={project}/>);
        await screen.findByRole('button', {name: /Issue i0\b/});
        expect(within(col('Backlog')).getAllByRole('button', {name: /^TSK-/})).toHaveLength(150);
        expect(within(col('Done')).getAllByRole('button', {name: /^TSK-/})).toHaveLength(100);
        expect(within(col('Backlog')).getByText('150')).toBeTruthy();
        expect(within(col('Todo')).getByText('0')).toBeTruthy();
        expect(within(col('Done')).getByText('100')).toBeTruthy();

        // The board loads one page only (no paging past 200).
        expect(mocked.listIssues).toHaveBeenCalledWith('p', {page: 0, per_page: 200});
        expect(screen.queryByText('Showing the first 200 issues')).toBeNull();
    });

    test('a load error shows an alert and no columns', async () => {
        mocked.getProject.mockRejectedValue(new Error('load failed'));
        render(<IssueBoard project={project}/>);
        expect((await screen.findByRole('alert')).textContent).toBe('load failed');
        expect(screen.queryAllByRole('region')).toHaveLength(0);
    });
});

describe('tracker main integration', () => {
    const viewGroup = () => screen.getByRole('group', {name: 'View'});
    const pressed = (name: 'List' | 'Board') => within(viewGroup()).getByRole('button', {name}).getAttribute('aria-pressed');

    test('dragging the card open in the aside updates the aside status select', async () => {
        localStorage.setItem('wb.view.p', 'board');
        render(<TrackerMain/>);
        fireEvent.click(await screen.findByRole('button', {name: /Issue a\b/}));
        const select = await screen.findByLabelText('Status') as HTMLSelectElement;
        await waitFor(() => expect(select.value).toBe('s1'));
        const boardCard = () => within(col('Backlog')).queryByRole('button', {name: /Issue a\b/}) ?? within(col('Done')).getByRole('button', {name: /Issue a\b/});
        expect(boardCard().getAttribute('aria-pressed')).toBe('true');

        drag(boardCard(), col('Done'));
        await waitFor(() => expect(mocked.patchIssue).toHaveBeenCalledWith('a', {status_id: 's3'}));
        await waitFor(() => expect((screen.getByLabelText('Status') as HTMLSelectElement).value).toBe('s3'));
    });

    test('bogus stored view value defaults to list', async () => {
        localStorage.setItem('wb.view.p', 'grid');
        render(<TrackerMain/>);
        await screen.findByRole('group', {name: 'View'});
        expect(pressed('List')).toBe('true');
        expect(pressed('Board')).toBe('false');
        expect(document.querySelector('button[draggable="true"]')).toBeNull();
    });

    test('view is persisted per project (A board, B list)', async () => {
        mocked.listProjects.mockResolvedValue([project, other]);
        localStorage.setItem('wb.view.p', 'board');
        render(<TrackerMain/>);
        await screen.findByRole('group', {name: 'View'});
        expect(pressed('Board')).toBe('true');

        const nav = screen.getByRole('navigation', {name: 'Projects'});
        fireEvent.click(within(nav).getByRole('button', {name: /^(?!Manage).*Beta/}));
        await waitFor(() => expect(pressed('List')).toBe('true'));
        expect(localStorage.getItem('wb.view.q')).toBeNull();

        fireEvent.click(within(nav).getByRole('button', {name: /^(?!Manage).*Alpha/}));
        await waitFor(() => expect(pressed('Board')).toBe('true'));
        expect(localStorage.getItem('wb.view.p')).toBe('board');
    });

    test('view falls back to list and still toggles when localStorage throws', async () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('denied');
        });
        render(<TrackerMain/>);
        await screen.findByRole('group', {name: 'View'});
        expect(pressed('List')).toBe('true');
        fireEvent.click(within(viewGroup()).getByRole('button', {name: 'Board'}));
        expect(pressed('Board')).toBe('true');
        await waitFor(() => expect(document.querySelector('button[draggable="true"]')).not.toBeNull());
    });

    test('board toggle survives a live update', async () => {
        render(<TrackerMain/>);
        await screen.findByRole('group', {name: 'View'});
        fireEvent.click(within(viewGroup()).getByRole('button', {name: 'Board'}));
        await screen.findByRole('button', {name: /Issue c\b/});
        act(() => wsHandlers[ev('issue_updated')]({data: {issue: mk('c', 3, 's3', {update_at: 9})}}));
        act(() => wsHandlers[ev('issue_created')]({data: {issue: mk('n', 4, 's1', {update_at: 9})}}));
        expect(pressed('Board')).toBe('true');
        expect(within(col('Done')).getByRole('button', {name: /Issue c\b/})).toBeTruthy();
        expect(within(col('Backlog')).getByRole('button', {name: /Issue n\b/})).toBeTruthy();
    });
});

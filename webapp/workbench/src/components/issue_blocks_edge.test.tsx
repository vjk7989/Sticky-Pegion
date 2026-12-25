// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H20.T3 edge tests for the blocked-by links of an issue.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import IssueBlocks from './issue_blocks';

import * as client from '../client';
import {issueWsHandlers} from '../issue_events';
import type {Issue, IssueBlocks as Links, IssueLink, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getIssueBlocks: jest.fn(),
    addIssueBlock: jest.fn(),
    removeIssueBlock: jest.fn(),
    searchIssues: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const changed = (issueId: string) => act(async () => issueWsHandlers['custom_com.stickypigeon.workbench_issue_detail_changed']({data: {issue_id: issueId}}));

const link = (n: number, over: Partial<IssueLink> = {}): IssueLink => ({id: `i${n}`, key: `ABC-${n}`, title: `Task ${n}`, status_name: 'Todo', status_category: 'unstarted', ...over});
const found = [4, 5].map((n) => ({id: `i${n}`, project_id: 'p1', number: n, title: `Found ${n}`, status_id: 's'} as Issue));

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}
const flush = () => act(async () => {});

beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers();
    mocked.getIssueBlocks.mockResolvedValue({blocked_by: [link(2)], blocking: [link(3)]});
    mocked.searchIssues.mockResolvedValue(found);
});

afterEach(() => jest.useRealTimers());

const section = (issueId = 'i1') => (
    <IssueBlocks
        issueId={issueId}
        teamId='t1'
        projects={[{id: 'p1', identifier: 'ABC'} as Project]}
    />
);
const open = async () => {
    const view = render(section());
    await flush();
    return view;
};
const rows = (name: string) => within(screen.getByRole('list', {name})).getAllByRole('listitem').map((li) => li.firstElementChild!.textContent);
const click = (el: HTMLElement) => act(async () => fireEvent.click(el));
const button = (name: string) => screen.getByRole('button', {name}) as HTMLButtonElement;
const type = async (value: string) => {
    fireEvent.change(screen.getByRole('combobox'), {target: {value}});
    await act(async () => jest.advanceTimersByTime(250));
};
const search = async (value = 'found') => {
    await click(button('Add blocker'));
    await type(value);
};

describe('loading', () => {
    test('late answers for the previous issue are ignored', async () => {
        const first = deferred<Links>();
        mocked.getIssueBlocks.mockImplementation((id) => (id === 'i1' ? first.promise : Promise.resolve({blocked_by: [link(9)], blocking: []})));
        const view = await open();
        view.rerender(section('i2'));
        await flush();
        await act(async () => first.resolve({blocked_by: [link(2)], blocking: []}));
        expect(rows('Blocked by')).toEqual(['ABC-9 Task 9']);
    });

    test('an event during a load: the newer answer wins', async () => {
        const first = deferred<Links>();
        mocked.getIssueBlocks.mockReturnValueOnce(first.promise);
        await open();
        await changed('i1');
        await act(async () => first.resolve({blocked_by: [], blocking: []}));
        expect(rows('Blocked by')).toEqual(['ABC-2 Task 2']);
    });

    test('an event for another issue fetches nothing; a failed reload keeps the lists', async () => {
        await open();
        await changed('i2');
        expect(mocked.getIssueBlocks).toHaveBeenCalledTimes(1);
        mocked.getIssueBlocks.mockRejectedValue(new Error('boom'));
        await changed('i1');
        expect(mocked.getIssueBlocks).toHaveBeenCalledTimes(2);
        expect(rows('Blocked by')).toEqual(['ABC-2 Task 2']);
        expect(screen.queryByRole('button', {name: 'Retry dependencies'})).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('the lists', () => {
    test('each direction has its own list, with status; only blockers can be removed', async () => {
        mocked.getIssueBlocks.mockResolvedValue({blocked_by: [link(2, {status_name: 'Done', status_category: 'completed'}), link(5)], blocking: [link(3)]});
        await open();
        expect(rows('Blocked by')).toEqual(['ABC-2 Task 2', 'ABC-5 Task 5']);
        expect(rows('Blocking')).toEqual(['ABC-3 Task 3']);
        expect(screen.getByText('Done')).toBeTruthy();
        expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Remove blocker ABC-2', 'Remove blocker ABC-5', 'Add blocker']);
    });

    test('an empty direction has no title and no list', async () => {
        mocked.getIssueBlocks.mockResolvedValue({blocked_by: [], blocking: [link(3)]});
        await open();
        expect(screen.queryByText('Blocked by')).toBeNull();
        expect(screen.getAllByRole('list')).toHaveLength(1);
    });

    test('titles are text and long words wrap', async () => {
        const title = `<script>alert(1)</script> @channel ${'x'.repeat(250)}`;
        mocked.getIssueBlocks.mockResolvedValue({blocked_by: [link(2, {title})], blocking: []});
        const view = await open();
        const shown = screen.getByText(`ABC-2 ${title}`);
        expect(shown.children).toHaveLength(0);
        expect(shown.style.overflowWrap).toBe('anywhere');
        expect(view.container.querySelector('script')).toBeNull();
    });
});

describe('removing', () => {
    test('a double click removes once', async () => {
        const gone = deferred<void>();
        mocked.removeIssueBlock.mockReturnValue(gone.promise);
        mocked.getIssueBlocks.mockResolvedValueOnce({blocked_by: [link(2), link(5)], blocking: []});
        await open();
        const remove = button('Remove blocker ABC-2');
        await click(remove);
        await click(remove);
        expect(button('Remove blocker ABC-5').disabled).toBe(true);
        expect(mocked.removeIssueBlock.mock.calls).toEqual([['i1', 'i2']]);
        mocked.getIssueBlocks.mockResolvedValue({blocked_by: [link(5)], blocking: []});
        await act(async () => gone.resolve());
        expect(rows('Blocked by')).toEqual(['ABC-5 Task 5']);
        expect(button('Remove blocker ABC-5').disabled).toBe(false);
    });

    test('a link already removed elsewhere: the refusal is shown, and the event takes the row away', async () => {
        mocked.removeIssueBlock.mockRejectedValue(new client.ApiError('link not found', 404));
        await open();
        await click(button('Remove blocker ABC-2'));
        expect(screen.getByRole('alert').textContent).toBe('link not found');
        expect(rows('Blocked by')).toEqual(['ABC-2 Task 2']);
        mocked.getIssueBlocks.mockResolvedValue({blocked_by: [], blocking: [link(3)]});
        await changed('i1');
        expect(screen.queryByText('ABC-2 Task 2')).toBeNull();
        expect(rows('Blocking')).toEqual(['ABC-3 Task 3']);
    });
});

describe('adding', () => {
    test('a refused loop shows the server text, keeps the search open and changes nothing', async () => {
        mocked.addIssueBlock.mockRejectedValueOnce(new client.ApiError('this would make a loop', 400)).mockResolvedValue(undefined);
        await open();
        await search();
        await click(screen.getByRole('option', {name: /Found 4/}));
        expect(screen.getByRole('alert').textContent).toBe('this would make a loop');
        expect(screen.getByRole('combobox')).toBeTruthy();
        expect(mocked.getIssueBlocks).toHaveBeenCalledTimes(1);

        await type('found again');
        await click(screen.getByRole('option', {name: /Found 5/}));
        expect(mocked.addIssueBlock.mock.calls).toEqual([['i1', 'i4'], ['i1', 'i5']]);
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByRole('combobox')).toBeNull();
        expect(mocked.getIssueBlocks).toHaveBeenCalledTimes(2);
    });

    test('Cancel closes the search and its error, adds nothing, and the next search starts empty', async () => {
        mocked.addIssueBlock.mockRejectedValue(new Error('too many blockers'));
        await open();
        await search();
        await click(screen.getByRole('option', {name: /Found 4/}));
        await click(button('Cancel'));
        expect(screen.queryByRole('combobox')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
        await click(button('Add blocker'));
        expect((screen.getByRole('combobox') as HTMLInputElement).value).toBe('');
        expect(mocked.addIssueBlock).toHaveBeenCalledTimes(1);
    });

    test('Cancel while the search is still running: its late results never appear', async () => {
        const results = deferred<Issue[]>();
        mocked.searchIssues.mockReturnValue(results.promise);
        await open();
        await search();
        await click(button('Cancel'));
        await act(async () => results.resolve(found));
        expect(screen.queryByRole('option')).toBeNull();
        expect(mocked.addIssueBlock).not.toHaveBeenCalled();
        expect(button('Add blocker')).toBeTruthy();
    });

    test('a second pick while the first is being saved is ignored', async () => {
        const added = deferred<void>();
        mocked.addIssueBlock.mockReturnValue(added.promise);
        await open();
        await search();
        await click(screen.getByRole('option', {name: /Found 4/}));
        await type('found more');
        await click(screen.getByRole('option', {name: /Found 5/}));
        expect(mocked.addIssueBlock.mock.calls).toEqual([['i1', 'i4']]);
        await act(async () => added.resolve());
        expect(screen.queryByRole('combobox')).toBeNull();
    });

    test('an open search, its error and a late failure stay with their issue', async () => {
        const added = deferred<void>();
        mocked.addIssueBlock.mockReturnValue(added.promise);
        const view = await open();
        await search();
        await click(screen.getByRole('option', {name: /Found 4/}));
        view.rerender(section('i2'));
        await flush();
        expect(screen.queryByRole('combobox')).toBeNull();
        await act(async () => added.reject(new Error('late failure')));
        expect(screen.queryByRole('alert')).toBeNull();
        expect(button('Remove blocker ABC-2').disabled).toBe(false);
    });

    test('results are named by project key, from this team', async () => {
        await open();
        await search();
        expect(mocked.searchIssues.mock.calls[0][0]).toBe('t1');
        expect(screen.getByRole('option', {name: /ABC-4/})).toBeTruthy();
    });
});

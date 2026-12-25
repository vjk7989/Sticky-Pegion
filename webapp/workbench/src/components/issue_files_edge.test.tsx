// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H20.T3 edge tests for the files of an issue.

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import IssueFiles from './issue_files';

import * as client from '../client';
import {issueWsHandlers} from '../issue_events';
import {loadPeople} from '../people_store';
import type {IssueFile} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listIssueFiles: jest.fn(),
    uploadIssueFile: jest.fn(),
    deleteIssueFile: jest.fn(),
    listTeamUsers: jest.fn(),
    getPeople: jest.fn(),
    listDepartments: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const changed = (issueId: string) => act(async () => issueWsHandlers['custom_com.stickypigeon.workbench_issue_detail_changed']({data: {issue_id: issueId}}));

const file = (over: Partial<IssueFile> = {}): IssueFile => ({id: 'f1', issue_id: 'i1', name: 'mine.txt', mime_type: 'text/plain', size: 2048, created_by: 'me', create_at: 1, ...over});
const theirs = file({id: 'f2', name: 'theirs.txt', created_by: 'bob'});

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

let teams = 0;
let team = ''; // a fresh team per test: the people store is shared and remembers the last one

beforeEach(() => {
    jest.resetAllMocks();
    teams += 1;
    team = `team${teams}`;
    mocked.listIssueFiles.mockResolvedValue([file(), theirs]);
    mocked.listTeamUsers.mockResolvedValue([]);
    mocked.getPeople.mockResolvedValue({profiles: [], can_admin: false});
    mocked.listDepartments.mockResolvedValue([]);
    window.confirm = jest.fn(() => true);
});

const section = (issueId = 'i1', currentUserId = 'me') => (
    <IssueFiles
        issueId={issueId}
        teamId={team}
        currentUserId={currentUserId}
    />
);
const open = async (currentUserId = 'me') => {
    const view = render(section('i1', currentUserId));
    await flush();
    return view;
};
const names = () => screen.queryAllByRole('link').map((a) => a.textContent);
const input = () => screen.getByLabelText('Attach file to issue') as HTMLInputElement;
const pick = (...files: File[]) => act(async () => fireEvent.change(input(), {target: {files}}));
const click = (el: HTMLElement) => act(async () => fireEvent.click(el));

describe('loading', () => {
    test('late answers for the previous issue are ignored', async () => {
        const first = deferred<IssueFile[]>();
        mocked.listIssueFiles.mockImplementation((id) => (id === 'i1' ? first.promise : Promise.resolve([file({name: 'i2.txt'})])));
        const view = await open();
        expect(screen.queryByText('No files yet')).toBeNull(); // loading is not empty
        view.rerender(section('i2'));
        await flush();
        await act(async () => first.resolve([file({name: 'i1.txt'})]));
        expect(names()).toEqual(['i2.txt']);
    });

    test('an event during a load: the newer answer wins', async () => {
        const first = deferred<IssueFile[]>();
        mocked.listIssueFiles.mockReturnValueOnce(first.promise).mockResolvedValueOnce([]);
        await open();
        await changed('i1');
        await act(async () => first.resolve([file()]));
        expect(names()).toEqual([]);
        expect(screen.getByText('No files yet')).toBeTruthy();
    });

    test('an event for another issue fetches nothing; a failed reload keeps the list', async () => {
        await open();
        await changed('i2');
        expect(mocked.listIssueFiles).toHaveBeenCalledTimes(1);
        mocked.listIssueFiles.mockRejectedValue(new Error('boom'));
        await changed('i1');
        expect(mocked.listIssueFiles).toHaveBeenCalledTimes(2);
        expect(names()).toEqual(['mine.txt', 'theirs.txt']);
        expect(screen.queryByRole('button', {name: 'Retry files'})).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a failed first load says so instead of claiming there are no files, also after a second failure', async () => {
        mocked.listIssueFiles.mockRejectedValue(new Error('boom'));
        await open();
        expect(screen.queryByText('No files yet')).toBeNull();
        await click(screen.getByRole('button', {name: 'Retry files'}));
        expect(mocked.listIssueFiles).toHaveBeenCalledTimes(2);
        expect(screen.getByText('Could not load files.')).toBeTruthy();
    });
});

describe('uploading', () => {
    test.each([
        ['empty', new File([], 'empty.txt'), 'file is empty'],
        ['oversized', new File(['x'.repeat(4096)], 'big.bin'), 'file too large'],
        ['oddly named', new File(['x'], '../..\\a%20<b>.txt'), 'invalid file name'],
    ])('an %s file is left to the server; its refusal is shown and the list stays', async (_, picked, message) => {
        mocked.uploadIssueFile.mockRejectedValue(new client.ApiError(message, 400));
        await open();
        await pick(picked);
        expect(mocked.uploadIssueFile.mock.calls[0][1]).toBe(picked);
        expect(screen.getByRole('alert').textContent).toBe(message);
        expect(names()).toEqual(['mine.txt', 'theirs.txt']);
        expect(mocked.listIssueFiles).toHaveBeenCalledTimes(1);
        expect((screen.getByRole('button', {name: 'Attach file'}) as HTMLButtonElement).disabled).toBe(false);
    });

    // A browser fires no change event for the same file again unless the field was emptied, and emptying it empties `files`.
    test('the same file can be picked twice: the field is emptied after the file is read', async () => {
        mocked.uploadIssueFile.mockResolvedValue(file());
        await open();
        const picked = new File(['x'], 'a.txt');
        let files: File[] = [];
        let value = '';
        Object.defineProperty(input(), 'files', {configurable: true, get: () => files});
        Object.defineProperty(input(), 'value', {
            configurable: true,
            get: () => value,
            set: (v: string) => {
                value = v;
                files = v === '' ? [] : files;
            },
        });
        const choose = () => act(async () => {
            const next = 'C:\\fakepath\\a.txt';
            if (value !== next) {
                value = next;
                files = [picked];
                input().dispatchEvent(new Event('change', {bubbles: true}));
            }
        });
        await choose();
        await choose();
        expect(mocked.uploadIssueFile.mock.calls).toEqual([['i1', picked], ['i1', picked]]);
    });

    test('closing the file dialog without a choice does nothing', async () => {
        await open();
        await pick();
        expect(mocked.uploadIssueFile).not.toHaveBeenCalled();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('the button opens the file dialog, and is off while a file is on its way', async () => {
        const sent = deferred<IssueFile>();
        mocked.uploadIssueFile.mockReturnValue(sent.promise);
        await open();
        const dialog = jest.spyOn(input(), 'click').mockImplementation(() => {});
        await click(screen.getByRole('button', {name: 'Attach file'}));
        expect(dialog).toHaveBeenCalledTimes(1);
        await pick(new File(['x'], 'a.txt'));
        const busy = screen.getByRole('button', {name: 'Working…'}) as HTMLButtonElement;
        expect(busy.disabled).toBe(true);
        expect((screen.getByRole('button', {name: 'Delete mine.txt'}) as HTMLButtonElement).disabled).toBe(true);
        mocked.listIssueFiles.mockResolvedValue([file({id: 'f3', name: 'a.txt'}), file()]);
        await act(async () => sent.resolve(file()));
        expect(names()).toEqual(['a.txt', 'mine.txt']);
        expect(screen.getByRole('button', {name: 'Attach file'})).toBeTruthy();
    });

    test('an upload that fails after switching issues says nothing on the new one', async () => {
        const sent = deferred<IssueFile>();
        mocked.uploadIssueFile.mockReturnValue(sent.promise);
        const view = await open();
        await pick(new File(['x'], 'a.txt'));
        view.rerender(section('i2'));
        await flush();
        expect((screen.getByRole('button', {name: 'Attach file'}) as HTMLButtonElement).disabled).toBe(false);
        await act(async () => sent.reject(new Error('late failure')));
        expect(screen.queryByRole('alert')).toBeNull();
        expect(mocked.listIssueFiles.mock.calls).toEqual([['i1'], ['i2']]);
    });

    test('a new try clears the old message', async () => {
        mocked.uploadIssueFile.mockRejectedValueOnce(new Error('file is empty')).mockReturnValue(new Promise(() => {}));
        await open();
        await pick(new File([], 'a'));
        expect(screen.getByRole('alert')).toBeTruthy();
        await pick(new File(['x'], 'a'));
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('the list', () => {
    test('odd names are text, the address is the encoded id, and equal names are separate rows', async () => {
        const odd = ['<img src=x onerror=alert(1)>.png', '../../etc/passwd', '@channel.txt', 'x'.repeat(255)];
        mocked.listIssueFiles.mockResolvedValue([...odd.map((name, i) => file({id: `o${i}`, name})), file({id: 'a/b?c', name: 'same'}), file({id: 'd2', name: 'same'})]);
        const view = await open();
        expect(names()).toEqual([...odd, 'same', 'same']);
        expect(view.container.querySelector('img')).toBeNull();
        const links = screen.getAllByRole('link') as HTMLAnchorElement[];
        expect(links[0].getAttribute('href')).toBe('/plugins/com.stickypigeon.workbench/api/v1/issue_files/o0/download');
        expect(links[4].getAttribute('href')).toBe('/plugins/com.stickypigeon.workbench/api/v1/issue_files/a%2Fb%3Fc/download');
        for (const link of links) {
            expect(link.hasAttribute('download')).toBe(true); // never opened in the page
            expect(link.style.overflowWrap).toBe('anywhere');
        }
    });

    test.each([
        [0, '0 B'],
        [1023, '1023 B'],
        [1024, '1 KB'],
        [1024 * 1000, '1000 KB'],
        [1024 * 1024, '1.0 MB'],
        [1.5 * 1024 * 1024, '1.5 MB'],
    ])('%i bytes is shown as %s', async (size, text) => {
        mocked.listIssueFiles.mockResolvedValue([file({size})]);
        await open();
        expect(screen.getByText(text)).toBeTruthy();
    });

    test.each([
        ['the uploader', 'me', false, ['Delete mine.txt']],
        ['a team admin', 'boss', true, ['Delete mine.txt', 'Delete theirs.txt']],
        ['someone else', 'cy', false, []],
    ])('%s can delete', async (_, user, admin, expected) => {
        mocked.getPeople.mockResolvedValue({profiles: [], can_admin: admin});
        await open(user);
        expect(screen.queryAllByRole('button', {name: /^Delete /}).map((b) => b.getAttribute('aria-label'))).toEqual(expected);
    });

    test('admin rights in another team count for nothing here', async () => {
        mocked.getPeople.mockResolvedValueOnce({profiles: [], can_admin: true}).mockReturnValue(new Promise(() => {}));
        await loadPeople('elsewhere');
        await open('cy');
        expect(screen.queryByRole('button', {name: /^Delete /})).toBeNull();
    });

    test('a double click on Delete asks and deletes once; a failure keeps the row', async () => {
        const gone = deferred<void>();
        mocked.deleteIssueFile.mockReturnValue(gone.promise);
        await open();
        const button = screen.getByRole('button', {name: 'Delete mine.txt'});
        await click(button);
        await click(button);
        expect((window.confirm as jest.Mock).mock.calls).toEqual([['Delete "mine.txt"?']]);
        expect(mocked.deleteIssueFile.mock.calls).toEqual([['f1']]);
        await act(async () => gone.reject(new Error('file not found')));
        expect(screen.getByRole('alert').textContent).toBe('file not found');
        expect(names()).toEqual(['mine.txt', 'theirs.txt']);
    });

    test('a deleted file leaves the list', async () => {
        mocked.deleteIssueFile.mockResolvedValue(undefined);
        await open();
        mocked.listIssueFiles.mockResolvedValue([theirs]);
        await click(screen.getByRole('button', {name: 'Delete mine.txt'}));
        expect(names()).toEqual(['theirs.txt']);
    });
});

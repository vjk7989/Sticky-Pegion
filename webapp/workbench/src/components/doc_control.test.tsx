// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import {DocControl} from './doc_control';

import * as client from '../client';
import type {DocRelease, DocReleaseDetail} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listDocReleases: jest.fn(),
    getDocRelease: jest.fn(),
    getDocReaders: jest.fn(),
    signDocRelease: jest.fn(),
    closeDocRelease: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const release = (over: Partial<DocRelease> = {}): DocRelease => ({id: 'r1', doc_id: 'd1', team_id: 't1', number: 1, status: 'effective', title: 'Policy', change_note: '', submitted_by: 'sue', create_at: 1, effective_at: new Date(2026, 11, 22, 12).getTime(), closed_by: '', closed_at: 0, approvers: 2, approved: 2, confirmed: 1, my_action: '', ...over});
const pending = release({id: 'r2', number: 0, status: 'review', effective_at: 0, approved: 1, confirmed: 0, my_action: 'approve'});
const detail = (r: DocRelease): DocReleaseDetail => ({
    release: r,
    content: {type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: `text of ${r.id}`}]}]},
    signoffs: [{user_id: 'u1', role: 'approver', state: 'pending', note: '', signed_at: 0}],
    usernames: {u1: 'ann', sue: 'sue'},
});

const setup = (releases: DocRelease[], canAdmin = false) => {
    mocked.listDocReleases.mockResolvedValue({releases, can_admin: canAdmin});
    mocked.getDocRelease.mockImplementation(async (id) => detail(releases.find((r) => r.id === id)!));
    return render(
        <DocControl
            docId='d1'
            teamId='t1'
            userId='me'
        />,
    );
};

const press = (name: string) => fireEvent.click(screen.getByRole('button', {name}));
const openDetails = async () => fireEvent.click(await screen.findByRole('button', {name: 'Details'}));
const isDisabled = (name: string) => (screen.getByRole('button', {name}) as HTMLButtonElement).disabled;

beforeEach(() => jest.clearAllMocks());

test('no releases shows one button and a failed list shows nothing', async () => {
    const view = setup([]);
    expect(await screen.findByRole('button', {name: 'Submit for approval'})).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    view.unmount();
    mocked.listDocReleases.mockRejectedValue(new Error('no'));
    const failed = render(
        <DocControl
            docId='d1'
            teamId='t1'
            userId='me'
        />,
    );
    await waitFor(() => expect(mocked.listDocReleases).toHaveBeenCalledTimes(2));
    expect(failed.container.textContent).toBe('');
});

test('the bar states the effective version, the pending approval and the draft', async () => {
    setup([pending, release({my_action: 'read'})]);
    expect(await screen.findByText('Version 1 effective since 2026-12-22 · The text below is the working draft')).toBeTruthy();
    expect(screen.getByText('Waiting for approval (1 of 2)')).toBeTruthy();
    expect(screen.getByText('Please read and confirm')).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Submit for approval'})).toBeNull();
    expect(mocked.getDocRelease).not.toHaveBeenCalled();
});

test('approve waits for the shown text, ignores a second click and refetches after a 409', async () => {
    setup([pending, release()]);
    await openDetails();
    await screen.findByText('text of r2');
    press('Version 1, effective, 1970-01-01');
    await screen.findByText('text of r1');
    expect(screen.queryByRole('button', {name: 'Approve'})).toBeNull();

    let load: (d: DocReleaseDetail) => void = () => {};
    mocked.getDocRelease.mockReturnValueOnce(new Promise((resolve) => {
        load = resolve;
    }));
    press('Submission, in review, 1970-01-01');
    expect(isDisabled('Approve')).toBe(true);
    expect(isDisabled('Reject')).toBe(true);
    load(detail(pending));
    await screen.findByText('text of r2');
    expect(screen.getByText('ann: pending')).toBeTruthy();

    let fail: (e: Error) => void = () => {};
    mocked.signDocRelease.mockReturnValue(new Promise((_, reject) => {
        fail = reject;
    }));
    press('Approve');
    press('Approve');
    expect(mocked.signDocRelease.mock.calls).toEqual([['r2', 'approve']]);
    fail(new client.ApiError('already signed', 409));
    expect((await screen.findByRole('alert')).textContent).toBe('already signed');
    await waitFor(() => expect(mocked.listDocReleases).toHaveBeenCalledTimes(2));
});

test('a late reply for an earlier release does not replace the shown text', async () => {
    setup([pending, release()]);
    let late: (d: DocReleaseDetail) => void = () => {};
    mocked.getDocRelease.mockReturnValueOnce(new Promise((resolve) => {
        late = resolve;
    }));
    await openDetails();
    press('Version 1, effective, 1970-01-01');
    press('Submission, in review, 1970-01-01');
    await screen.findByText('text of r2');
    late(detail(release()));
    await waitFor(() => expect(screen.getByText('text of r2')).toBeTruthy());
    expect(screen.queryByText('text of r1')).toBeNull();
});

test('reject needs a reason; withdraw is for the submitter', async () => {
    mocked.signDocRelease.mockResolvedValue(pending);
    setup([{...pending, submitted_by: 'me'}]);
    await openDetails();
    await screen.findByText('text of r2');
    expect(screen.getByRole('button', {name: 'Withdraw'})).toBeTruthy();
    press('Reject');
    expect(isDisabled('Confirm rejection')).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason for rejection'), {target: {value: ' wrong '}});
    press('Confirm rejection');
    expect(mocked.signDocRelease.mock.calls).toEqual([['r2', 'reject', 'wrong']]);
    await waitFor(() => expect(mocked.listDocReleases).toHaveBeenCalledTimes(2));
});

test('retire is for admins with a confirm, and readers load only when opened', async () => {
    mocked.closeDocRelease.mockResolvedValue(release());
    mocked.getDocReaders.mockResolvedValue({total: 3, missing: ['u2'], confirmed: [{user_id: 'u1', role: 'reader', state: 'read', note: '', signed_at: new Date(2026, 11, 23, 12).getTime()}], usernames: {u1: 'ann'}});
    setup([release()], true);
    await openDetails();
    expect(mocked.getDocReaders).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', {name: 'Withdraw'})).toBeNull();
    press('Reading confirmations (1)');
    expect(await screen.findByText('2 of 3 team members have confirmed')).toBeTruthy();
    expect(screen.getByText('Still missing: u2')).toBeTruthy();
    expect(screen.getByText('ann: confirmed on 2026-12-23')).toBeTruthy();
    press('Retire');
    expect(mocked.closeDocRelease).not.toHaveBeenCalled();
    press('Confirm retire');
    expect(mocked.closeDocRelease).toHaveBeenCalledWith('r1');
    await waitFor(() => expect(mocked.getDocReaders).toHaveBeenCalledTimes(2));
});

test('an approver is told, details opens on that release, and a hand pick survives a refetch', async () => {
    mocked.signDocRelease.mockResolvedValue(pending);
    setup([pending, release()]);
    expect(await screen.findByText('Your approval is needed')).toBeTruthy();
    await openDetails();
    await screen.findByText('text of r2');
    mocked.listDocReleases.mockResolvedValue({releases: [{...pending, my_action: ''}, release()], can_admin: false});
    press('Approve');
    await waitFor(() => expect(screen.queryByText('Your approval is needed')).toBeNull());
    expect(screen.getByText('text of r2')).toBeTruthy();

    press('Version 1, effective, 1970-01-01');
    await screen.findByText('text of r1');
    mocked.listDocReleases.mockResolvedValue({releases: [pending, release()], can_admin: false});
    press('Details');
    press('Details');
    expect(await screen.findByText('text of r1')).toBeTruthy();
});

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H17.9 and H17.10 edge cases for DocControl and its place on the docs page (plan docs/plans/phase-3-h17-qms.md §3.4, §5 .9 .10).

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import {DocControl} from './doc_control';
import DocsMain from './docs_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetDocs} from '../docs_store';
import type {DocMeta, DocReaders, DocRelease, DocReleaseDetail, DocReleaseStatus, DocSignoff} from '../types';

jest.mock('./doc_editor', () => {
    const R = require('react');
    return {
        __esModule: true,
        default: ({docId}: {docId: string}) => R.createElement('div', {'data-testid': 'editor'}, docId),
    };
});
jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listTeamDocs: jest.fn(),
    listTeamUsers: jest.fn(),
    listDocReleases: jest.fn(),
    submitDocRelease: jest.fn(),
    getDocRelease: jest.fn(),
    getDocReaders: jest.fn(),
    signDocRelease: jest.fn(),
    closeDocRelease: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const DAY = Date.UTC(2026, 11, 22, 12);
const TEXT_FAILED = 'Could not load the release text.';
const READ = 'I have read and understood this version';

const release = (over: Partial<DocRelease> = {}): DocRelease => ({id: 'r1', doc_id: 'd1', team_id: 't1', number: 1, status: 'effective', title: 'Policy', change_note: '', submitted_by: 'sue', create_at: DAY, effective_at: DAY, closed_by: '', closed_at: 0, approvers: 2, approved: 2, confirmed: 1, my_action: '', ...over});
const inReview = (over: Partial<DocRelease> = {}) => release({id: 'r2', number: 0, status: 'review', title: 'Draft policy', effective_at: 0, approved: 0, confirmed: 0, ...over});
const old = (over: Partial<DocRelease> = {}) => release({id: 'r0', number: 7, status: 'superseded', title: 'Old policy', ...over});

const paragraph = (text: string) => ({type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text}]}]});
const detail = (r: DocRelease, over: Partial<DocReleaseDetail> = {}): DocReleaseDetail => ({release: r, content: paragraph(`text of ${r.id}`), signoffs: [], usernames: {}, ...over});
const signoff = (over: Partial<DocSignoff> = {}): DocSignoff => ({user_id: 'u1', role: 'reader', state: 'read', note: '', signed_at: DAY, ...over});
const readersOf = (over: Partial<DocReaders> = {}): DocReaders => ({total: 3, missing: ['u2'], confirmed: [signoff()], usernames: {u1: 'ann', u2: 'bob'}, ...over});

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

// One turn of the event loop, so an unhandled rejection has been reported; no waiting.
const macrotask = () => new Promise((resolve) => jest.requireActual<typeof import('timers')>('timers').setImmediate(resolve));
const flush = () => act(async () => {
    await macrotask();
});

const bar = (docId = 'd1') => (
    <DocControl
        docId={docId}
        teamId='t1'
        userId='me'
    />
);
const serveList = (releases: DocRelease[], canAdmin = false) => mocked.listDocReleases.mockResolvedValue({releases, can_admin: canAdmin});

async function setup(releases: DocRelease[], canAdmin = false) {
    serveList(releases, canAdmin);
    mocked.getDocRelease.mockImplementation(async (id) => detail(releases.find((r) => r.id === id)!));
    const view = render(bar());
    await flush();
    return view;
}

const press = async (name: string | RegExp) => {
    fireEvent.click(screen.getByRole('button', {name}));
    await flush();
};
const button = (name: string | RegExp) => screen.queryByRole('button', {name}) as HTMLButtonElement | null;
const heading = () => screen.getByRole('heading', {level: 3}).textContent;
const pick = (id: string, releases: DocRelease[]) => {
    const index = releases.findIndex((r) => r.id === id);
    const lists = screen.getAllByRole('list');
    fireEvent.click(within(lists[lists.length - 1]).getAllByRole('button')[index]);
};

const unhandled = jest.fn();
beforeEach(() => {
    jest.resetAllMocks();
    process.on('unhandledRejection', unhandled);
});
afterEach(async () => {
    await macrotask();
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    jest.restoreAllMocks();
});

describe('the bar', () => {
    test.each<[string, DocRelease[], string]>([
        ['effective only', [release({number: 12})], 'Version 12 effective since 2026-12-22 · The text below is the working draft'],
        ['first review', [inReview({approvers: 3})], 'No version is effective · The text below is the working draftWaiting for approval (0 of 3)'],
        ['rejected', [inReview({status: 'rejected'})], 'No version is effective · The text below is the working draft'],
        ['withdrawn', [inReview({status: 'withdrawn'})], 'No version is effective · The text below is the working draft'],
        ['retired', [release({status: 'retired'})], 'No version is effective · The text below is the working draft'],
        ['newer rejected over an effective one', [inReview({status: 'rejected'}), release(), old()], 'Version 1 effective since 2026-12-22 · The text below is the working draft'],
    ])('%s', async (_label, releases, text) => {
        await setup(releases);
        expect(button('Details')!.parentElement!.textContent!.replace(/Details(Submit for approval)?$/, '')).toBe(text);
    });

    test.each<[DocReleaseStatus, boolean]>([
        ['review', false],
        ['effective', true],
        ['superseded', true],
        ['rejected', true],
        ['withdrawn', true],
        ['retired', true],
    ])('a newest release that is %s offers a new submit: %s', async (status, offered) => {
        await setup([release({status})]);
        expect(Boolean(button('Submit for approval'))).toBe(offered);
    });

    test.each<[string, DocRelease[], boolean, boolean]>([
        ['nothing to do', [inReview(), release()], false, false],
        ['approve', [inReview({my_action: 'approve'}), release()], true, false],
        ['read', [inReview(), release({my_action: 'read'})], false, true],
        ['both', [inReview({my_action: 'approve'}), release({my_action: 'read'})], true, true],
    ])('hints for my_action: %s', async (_label, releases, approve, read) => {
        await setup(releases);
        expect(Boolean(screen.queryByText('Your approval is needed'))).toBe(approve);
        expect(Boolean(screen.queryByText('Please read and confirm'))).toBe(read);
    });

    test('a closed bar loads only the list of this document', async () => {
        await setup([inReview({my_action: 'approve'}), release()]);
        expect(mocked.listDocReleases.mock.calls).toEqual([['d1']]);
        expect(mocked.getDocRelease).not.toHaveBeenCalled();
        expect(mocked.getDocReaders).not.toHaveBeenCalled();
        expect(button('Details')!.getAttribute('aria-expanded')).toBe('false');
        await press('Details');
        expect(button('Details')!.getAttribute('aria-expanded')).toBe('true');
    });

    test('nothing shows while the list loads', async () => {
        mocked.listDocReleases.mockReturnValue(new Promise(() => {}));
        const view = render(bar());
        await flush();
        expect(view.container.innerHTML).toBe('');
    });

    test('the submit form replaces the button, cancel brings it back, and a submit reloads the list', async () => {
        resetDocs();
        await setup([release()]);
        mocked.listTeamUsers.mockResolvedValue([{id: 'bob', username: 'bob', first_name: '', last_name: '', nickname: '', position: ''}]);
        await press('Submit for approval');
        expect(screen.getAllByRole('button', {name: 'Submit for approval'})).toHaveLength(1);
        expect(mocked.listTeamUsers).toHaveBeenCalledWith('t1');
        await press('Cancel');
        expect(screen.queryByRole('form')).toBeNull();

        await press('Submit for approval');
        fireEvent.click(screen.getByRole('checkbox'));
        serveList([inReview(), release()]);
        await press('Submit for approval');
        expect(mocked.submitDocRelease).toHaveBeenCalledWith('d1', expect.objectContaining({approver_ids: ['bob']}));
        expect(screen.queryByRole('form')).toBeNull();
        expect(screen.getByText('Waiting for approval (0 of 2)')).toBeTruthy();
        expect(button('Submit for approval')).toBeNull();
    });
});

describe('days', () => {
    test.each([
        [Date.UTC(2026, 2, 7, 23, 59, 59, 999), '2026-03-07'],
        [Date.UTC(2026, 2, 8, 0, 0, 0, 0), '2026-03-08'],
        [Date.UTC(2026, 11, 31, 23, 59), '2026-12-31'],
        [Date.UTC(2027, 0, 1), '2027-01-01'],
    ])('under TZ=UTC %d shows zero-padded %s everywhere', async (at, expected) => {
        await setup([release({effective_at: at, create_at: at})]);
        mocked.getDocRelease.mockResolvedValue(detail(release(), {signoffs: [signoff({role: 'approver', state: 'approved', signed_at: at})]}));
        mocked.getDocReaders.mockResolvedValue(readersOf({confirmed: [signoff({signed_at: at})]}));
        expect(screen.getByText(new RegExp(`effective since ${expected} `))).toBeTruthy();
        await press('Details');
        await press(/^Reading confirmations/);
        expect(screen.getByText(`Submitted by sue on ${expected}`)).toBeTruthy();
        expect(screen.getByText(`u1: approved on ${expected}`)).toBeTruthy();
        expect(screen.getByText(`ann: confirmed on ${expected}`)).toBeTruthy();
        expect(button(`Version 1, effective, ${expected}`)).toBeTruthy();
    });

    test('the day is the local one, not the UTC one', async () => {
        // Local getters of a UTC+9 zone; the UTC getters keep the real value.
        const shifted = (d: Date) => new Date(d.getTime() + (9 * 3600000));
        jest.spyOn(Date.prototype, 'getFullYear').mockImplementation(function(this: Date) {
            return shifted(this).getUTCFullYear();
        });
        jest.spyOn(Date.prototype, 'getMonth').mockImplementation(function(this: Date) {
            return shifted(this).getUTCMonth();
        });
        jest.spyOn(Date.prototype, 'getDate').mockImplementation(function(this: Date) {
            return shifted(this).getUTCDate();
        });
        await setup([release({effective_at: Date.UTC(2026, 11, 31, 15)})]);
        expect(screen.getByText(/effective since 2027-01-01 /)).toBeTruthy();
    });

    test('the sources use no locale or ISO date text', () => {
        for (const file of ['doc_control.tsx', 'doc_release_form.tsx']) {
            expect(fs.readFileSync(path.join(__dirname, file), 'utf8')).not.toMatch(/toISOString|toLocale\w*String|getUTC/);
        }
    });
});

describe('which release Details opens on', () => {
    const three = [inReview({status: 'rejected'}), release(), old()];

    test.each<[string, DocRelease[], string]>([
        ['the one to approve before the effective one', [inReview({my_action: 'approve'}), release({my_action: 'read'})], 'Submission (in review): Draft policy'],
        ['the effective one before a newer review', [inReview(), release()], 'Version 1 (effective): Policy'],
        ['the effective one before a newer rejection', three, 'Version 1 (effective): Policy'],
        ['the newest when none is effective', [old({status: 'retired'}), inReview({status: 'withdrawn'})], 'Version 7 (retired): Old policy'],
    ])('%s', async (_label, releases, expected) => {
        await setup(releases);
        await press('Details');
        expect(heading()).toBe(expected);
        expect(mocked.getDocRelease).toHaveBeenCalledTimes(1);
    });

    test('a hand pick stays after an action and falls back once it is gone', async () => {
        const mine = [inReview({submitted_by: 'me'}), release(), old()];
        await setup(mine);
        await press('Details');
        pick('r2', mine);
        await flush();
        expect(heading()).toBe('Submission (in review): Draft policy');

        serveList([inReview({status: 'withdrawn', submitted_by: 'me'}), release(), old()]);
        await press('Withdraw');
        expect(heading()).toBe('Submission (withdrawn): Draft policy');
        expect(document.querySelectorAll('[aria-current="true"]')).toHaveLength(1);
        expect(document.querySelector('[aria-current="true"]')!.textContent).toMatch(/^Submission, withdrawn/);
    });

    test('a hand pick that is gone after a refetch falls back to the effective one', async () => {
        const mine = [inReview({submitted_by: 'me'}), release()];
        await setup(mine);
        await press('Details');
        pick('r2', mine);
        await flush();
        serveList([release()]);
        await press('Withdraw');
        expect(heading()).toBe('Version 1 (effective): Policy');
        expect(screen.getByText('text of r1')).toBeTruthy();
    });

    test('after one of two approvals the view stays on the submission, not on the effective version', async () => {
        await setup([inReview({my_action: 'approve'}), release()]);
        await press('Details');
        serveList([inReview({approved: 1}), release()]);
        await press('Approve');
        expect(screen.getByText('Waiting for approval (1 of 2)')).toBeTruthy();
        expect(heading()).toBe('Submission (in review): Draft policy');
        expect(button('Approve')).toBeNull();
    });

    test('after the last approval the view stays on the approved release', async () => {
        await setup([inReview({my_action: 'approve'}), release()]);
        await press('Details');
        const now = [release({id: 'r2', number: 2, my_action: 'read'}), old({id: 'r1', number: 1})];
        serveList(now);
        mocked.getDocRelease.mockImplementation(async (id) => detail(now.find((r) => r.id === id)!));
        await press('Approve');
        expect(heading()).toBe('Version 2 (effective): Policy');
        expect(button('Approve')).toBeNull();
        expect(button(READ)!.disabled).toBe(false);
    });
});

describe('buttons each viewer gets', () => {
    const ACTIONS = ['Approve', 'Reject', READ, 'Withdraw', 'Retire'];
    const offered = () => ACTIONS.filter((name) => button(name));

    test.each<[string, DocRelease, boolean, string[]]>([
        ['review, onlooker', inReview(), false, []],
        ['review, approver', inReview({my_action: 'approve'}), false, ['Approve', 'Reject']],
        ['review, submitter', inReview({submitted_by: 'me'}), false, ['Withdraw']],
        ['review, admin', inReview(), true, ['Withdraw']],
        ['review, approving admin', inReview({my_action: 'approve'}), true, ['Approve', 'Reject', 'Withdraw']],
        ['effective, onlooker', release(), false, []],
        ['effective, reader', release({my_action: 'read'}), false, [READ]],
        ['effective, submitter', release({submitted_by: 'me'}), false, []],
        ['effective, admin', release(), true, ['Retire']],
        ['effective, reading admin', release({my_action: 'read'}), true, [READ, 'Retire']],
        ['superseded, submitting admin', old({submitted_by: 'me'}), true, []],
        ['rejected, submitting admin', inReview({status: 'rejected', submitted_by: 'me'}), true, []],
        ['withdrawn, submitting admin', inReview({status: 'withdrawn', submitted_by: 'me'}), true, []],
        ['retired, submitting admin', old({status: 'retired', submitted_by: 'me'}), true, []],
    ])('%s', async (_label, r, admin, expected) => {
        await setup([r], admin);
        await press('Details');
        expect(offered()).toEqual(expected);
    });

    test.each<[string, DocRelease, string[]]>([
        ['approver', inReview({my_action: 'approve'}), ['Approve', 'Reject']],
        ['reader', release({my_action: 'read'}), [READ]],
    ])('%s buttons wait for the text, stay off when it fails, and send nothing', async (_label, r, labels) => {
        await setup([r]);
        const load = deferred<DocReleaseDetail>();
        mocked.getDocRelease.mockReturnValue(load.promise);
        await press('Details');
        expect(screen.getByText('Loading release text…')).toBeTruthy();
        for (const label of labels) {
            expect(button(label)!.disabled).toBe(true);
            fireEvent.click(button(label)!);
        }
        await act(async () => load.reject(new Error('no')));
        expect(screen.getByRole('alert').textContent).toBe(TEXT_FAILED);
        expect(screen.queryByText('Loading release text…')).toBeNull();
        for (const label of labels) {
            expect(button(label)!.disabled).toBe(true);
            fireEvent.click(button(label)!);
        }
        expect(mocked.signDocRelease).not.toHaveBeenCalled();
        expect(screen.queryByLabelText('Reason for rejection')).toBeNull();
    });

    test('a reply that carries another release does not unlock the buttons', async () => {
        await setup([inReview({my_action: 'approve'}), release()]);
        mocked.getDocRelease.mockResolvedValue(detail(release()));
        await press('Details');
        expect(screen.queryByText('text of r1')).toBeNull();
        expect(button('Approve')!.disabled).toBe(true);
    });

    test('closing and opening Details works again after a failed text load', async () => {
        await setup([inReview({my_action: 'approve'})]);
        mocked.getDocRelease.mockRejectedValueOnce(new Error('no'));
        await press('Details');
        expect(screen.getByRole('alert')).toBeTruthy();
        await press('Details');
        await press('Details');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByText('text of r2')).toBeTruthy();
        expect(button('Approve')!.disabled).toBe(false);
    });
});

describe('signing', () => {
    test('the reading button signs the shown release, not the one Details opened on', async () => {
        const both = [inReview({my_action: 'approve'}), release({my_action: 'read'})];
        await setup(both);
        await press('Details');
        pick('r1', both);
        await flush();
        await press(READ);
        expect(mocked.signDocRelease.mock.calls).toEqual([['r1', 'read']]);
    });

    test('clicks in one batch sign once, and every action button is off until the reply', async () => {
        await setup([inReview({my_action: 'approve', submitted_by: 'me'})]);
        await press('Details');
        const reply = deferred<DocRelease>();
        mocked.signDocRelease.mockReturnValue(reply.promise);
        const [approve, withdraw] = [button('Approve')!, button('Withdraw')!];
        act(() => {
            approve.click();
            approve.click();
            withdraw.click();
        });
        expect(mocked.signDocRelease.mock.calls).toEqual([['r2', 'approve']]);
        expect(mocked.closeDocRelease).not.toHaveBeenCalled();
        expect(['Approve', 'Reject', 'Withdraw'].map((n) => button(n)!.disabled)).toEqual([true, true, true]);
        expect(mocked.listDocReleases).toHaveBeenCalledTimes(1);
        await act(async () => reply.resolve(release()));
        await flush();
        expect(mocked.listDocReleases).toHaveBeenCalledTimes(2);
        expect(button('Approve')!.disabled).toBe(false);
    });

    test('a 409 shows the message, reloads list and text, and drops the buttons that no longer apply', async () => {
        await setup([inReview({my_action: 'approve'})]);
        await press('Details');
        mocked.signDocRelease.mockRejectedValue(new client.ApiError('release is withdrawn', 409));
        serveList([inReview({status: 'withdrawn'})]);
        await press('Approve');
        expect(screen.getByRole('alert').textContent).toBe('release is withdrawn');
        expect(mocked.listDocReleases).toHaveBeenCalledTimes(2);
        expect(mocked.getDocRelease).toHaveBeenCalledTimes(2);
        expect(button('Approve')).toBeNull();
        expect(screen.queryByText('Your approval is needed')).toBeNull();
        expect(heading()).toBe('Submission (withdrawn): Draft policy');
    });

    test('the next action clears the error of the last one', async () => {
        await setup([release({my_action: 'read'})]);
        await press('Details');
        mocked.signDocRelease.mockRejectedValueOnce(new client.ApiError('try again', 500));
        await press(READ);
        expect(screen.getByRole('alert').textContent).toBe('try again');
        await press(READ);
        expect(screen.queryByRole('alert')).toBeNull();
        expect(mocked.signDocRelease).toHaveBeenCalledTimes(2);
    });

    test('a text that fails to reload after an action turns the buttons off again', async () => {
        await setup([release({my_action: 'read'})]);
        await press('Details');
        mocked.signDocRelease.mockRejectedValue(new client.ApiError('busy', 503));
        mocked.getDocRelease.mockRejectedValue(new Error('down'));
        await press(READ);
        expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['busy', TEXT_FAILED]);
        expect(button(READ)!.disabled).toBe(true);
    });

    describe('a list that fails to reload after an action', () => {
        const LINE = 'Version 1 effective since 2026-12-22 · The text below is the working draft';

        test('that worked keeps the last data without an alert, and the next reload catches up', async () => {
            await setup([release({my_action: 'read'})]);
            await press('Details');
            mocked.listDocReleases.mockRejectedValueOnce(new Error('down'));
            await press(READ);
            expect(mocked.listDocReleases).toHaveBeenCalledTimes(2);
            expect(screen.getByText(LINE)).toBeTruthy();
            expect(heading()).toBe('Version 1 (effective): Policy');
            expect(screen.getByText('text of r1')).toBeTruthy();
            expect(screen.queryByRole('alert')).toBeNull();

            serveList([release()]);
            await press(READ);
            expect(button(READ)).toBeNull();
        });

        test('that failed keeps the bar and the message of the action', async () => {
            await setup([release({my_action: 'read'})]);
            await press('Details');
            mocked.signDocRelease.mockRejectedValue(new client.ApiError('release is retired', 409));
            mocked.listDocReleases.mockRejectedValue(new Error('down'));
            await press(READ);
            expect(mocked.listDocReleases).toHaveBeenCalledTimes(2);
            expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['release is retired']);
            expect(screen.getByText(LINE)).toBeTruthy();
            expect(button(READ)!.disabled).toBe(false);
        });

        test('keeps an open submit form with its note, filter and ticks', async () => {
            await setup([release({my_action: 'read'})]);
            mocked.listTeamUsers.mockResolvedValue([{id: 'bob', username: 'bob', first_name: '', last_name: '', nickname: '', position: ''}]);
            await press('Details');
            await press('Submit for approval');
            fireEvent.change(screen.getByLabelText('Change note'), {target: {value: 'why'}});
            fireEvent.change(screen.getByLabelText('Filter people'), {target: {value: 'bo'}});
            fireEvent.click(screen.getByRole('checkbox'));
            mocked.listDocReleases.mockRejectedValue(new Error('down'));
            await press(READ);
            expect(mocked.listDocReleases).toHaveBeenCalledTimes(2);
            expect((screen.getByLabelText('Change note') as HTMLTextAreaElement).value).toBe('why');
            expect((screen.getByLabelText('Filter people') as HTMLInputElement).value).toBe('bo');
            expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);

            // Not remounted: the people were asked for once.
            expect(mocked.listTeamUsers).toHaveBeenCalledTimes(1);
        });
    });

    test('a first list load that fails shows nothing, not even an alert', async () => {
        mocked.listDocReleases.mockRejectedValue(new Error('down'));
        const view = render(bar());
        await flush();
        expect(view.container.innerHTML).toBe('');
    });
});

describe('reject and retire', () => {
    const reason = () => screen.getByLabelText('Reason for rejection') as HTMLTextAreaElement;
    const type = (value: string) => fireEvent.change(reason(), {target: {value}});

    test.each([['', true], ['   ', true], ['\n\t ', true], ['x', false], [' x ', false]])('a reason of %j keeps confirm off: %s', async (value, off) => {
        await setup([inReview({my_action: 'approve'})]);
        await press('Details');
        await press('Reject');
        type('seed');
        type(value);
        expect(button('Confirm rejection')!.disabled).toBe(off);
        await press('Confirm rejection');
        expect(mocked.signDocRelease.mock.calls).toEqual(off ? [] : [['r2', 'reject', 'x']]);
    });

    test('the reason is limited to 500 characters and 500 are sent whole', async () => {
        await setup([inReview({my_action: 'approve'})]);
        await press('Details');
        await press('Reject');
        expect(reason().maxLength).toBe(500);
        type('é'.repeat(500));
        await press('Confirm rejection');
        expect(mocked.signDocRelease.mock.calls).toEqual([['r2', 'reject', 'é'.repeat(500)]]);
    });

    test('a failed rejection keeps the typed reason; cancel sends nothing and the next try starts empty', async () => {
        await setup([inReview({my_action: 'approve'})]);
        await press('Details');
        await press('Reject');
        type('wrong');
        mocked.signDocRelease.mockRejectedValueOnce(new client.ApiError('down', 500));
        await press('Confirm rejection');
        expect(reason().value).toBe('wrong');
        await press('Cancel rejection');
        expect(screen.queryByLabelText('Reason for rejection')).toBeNull();
        await press('Reject');
        expect(reason().value).toBe('');
        expect(mocked.signDocRelease).toHaveBeenCalledTimes(1);
    });

    test('a text that is lost while the reason is typed turns confirm off', async () => {
        await setup([inReview({my_action: 'approve'})]);
        await press('Details');
        await press('Reject');
        type('wrong');
        mocked.getDocRelease.mockRejectedValue(new Error('down'));
        await press('Details');
        await press('Details');
        expect(reason().value).toBe('wrong');
        expect(button('Confirm rejection')!.disabled).toBe(true);
    });

    test('the reason box belongs to one release and does not follow to another', async () => {
        const both = [inReview({my_action: 'approve'}), release()];
        await setup(both);
        await press('Details');
        await press('Reject');
        pick('r1', both);
        await flush();
        expect(screen.queryByLabelText('Reason for rejection')).toBeNull();
        expect(button('Confirm rejection')).toBeNull();
    });

    test('retire asks first; keep sends nothing; a failed retire shows why and keeps the version', async () => {
        await setup([release()], true);
        await press('Details');
        await press('Retire');
        expect(screen.getByText('Retire this version?')).toBeTruthy();
        expect(button('Retire')).toBeNull();
        await press('Keep');
        expect(screen.queryByText('Retire this version?')).toBeNull();
        expect(button('Retire')).toBeTruthy();
        expect(mocked.closeDocRelease).not.toHaveBeenCalled();

        mocked.closeDocRelease.mockRejectedValueOnce(new client.ApiError('forbidden', 403));
        await press('Retire');
        await press('Confirm retire');
        expect(mocked.closeDocRelease.mock.calls).toEqual([['r1']]);
        expect(screen.getByRole('alert').textContent).toBe('forbidden');
        expect(heading()).toBe('Version 1 (effective): Policy');
    });
});

describe('late replies', () => {
    test('the text of a release that was left never replaces or unlocks the current one', async () => {
        const both = [inReview({my_action: 'approve'}), release({my_action: 'read'})];
        await setup(both);
        const first = deferred<DocReleaseDetail>();
        const second = deferred<DocReleaseDetail>();
        mocked.getDocRelease.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        await press('Details');
        pick('r1', both);
        await act(async () => second.resolve(detail(both[1])));
        await act(async () => first.resolve(detail(both[0])));
        expect(screen.getByText('text of r1')).toBeTruthy();
        expect(screen.queryByText('text of r2')).toBeNull();
        expect(button(READ)!.disabled).toBe(false);
    });

    test('a late failure of a release that was left shows no error on the current one', async () => {
        const both = [inReview({my_action: 'approve'}), release()];
        await setup(both);
        const first = deferred<DocReleaseDetail>();
        mocked.getDocRelease.mockReturnValueOnce(first.promise);
        await press('Details');
        pick('r1', both);
        await flush();
        await act(async () => first.reject(new Error('late')));
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByText('text of r1')).toBeTruthy();
    });

    test('the list of an earlier document is dropped', async () => {
        const first = deferred<{releases: DocRelease[]; can_admin: boolean}>();
        mocked.listDocReleases.mockReturnValueOnce(first.promise);
        const view = render(bar('d1'));
        serveList([release({id: 'x', doc_id: 'd2', number: 5})]);
        view.rerender(bar('d2'));
        await flush();
        await act(async () => first.resolve({releases: [release({number: 4})], can_admin: true}));
        expect(screen.getByText(/^Version 5 effective/)).toBeTruthy();
    });

    test('the readers of a release that was left do not show under another', async () => {
        const both = [release(), old()];
        await setup(both);
        await press('Details');
        const first = deferred<DocReaders>();
        mocked.getDocReaders.mockReturnValueOnce(first.promise);
        await press('Reading confirmations (1)');
        pick('r0', both);
        await flush();
        mocked.getDocReaders.mockResolvedValue(readersOf({total: 0, missing: [], confirmed: [signoff({user_id: 'zed'})]}));
        await press('Reading confirmations (1)');
        await act(async () => first.resolve(readersOf()));
        expect(mocked.getDocReaders.mock.calls).toEqual([['r1'], ['r0']]);
        expect(screen.getByText('zed: confirmed on 2026-12-22')).toBeTruthy();
        expect(screen.queryByText(/^ann: confirmed/)).toBeNull();
    });

    test.each(['resolve', 'reject'] as const)('replies after the bar is gone (%s) do nothing', async (how) => {
        const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
        const view = await setup([release({my_action: 'read'})]);
        await press('Details');
        const sign = deferred<DocRelease>();
        const readers = deferred<DocReaders>();
        mocked.signDocRelease.mockReturnValue(sign.promise);
        mocked.getDocReaders.mockReturnValue(readers.promise);
        await press('Reading confirmations (1)');
        await press(READ);
        view.unmount();
        if (how === 'resolve') {
            sign.resolve(release());
            readers.resolve(readersOf());
        } else {
            sign.reject(new Error('late'));
            readers.reject(new Error('late'));
        }
        await flush();
        expect(mocked.listDocReleases).toHaveBeenCalledTimes(1);
        expect(errors).not.toHaveBeenCalled();
    });
});

describe('reading confirmations', () => {
    test.each<[string, DocRelease, boolean]>([
        ['review', inReview(), false],
        ['rejected', inReview({status: 'rejected'}), false],
        ['withdrawn', inReview({status: 'withdrawn'}), false],
        ['effective', release(), true],
        ['superseded', old(), true],
        ['retired', old({status: 'retired'}), true],
    ])('the toggle shows only for a release that has been effective: %s', async (_label, r, shows) => {
        await setup([r]);
        await press('Details');
        expect(Boolean(button(/^Reading confirmations/))).toBe(shows);
        expect(mocked.getDocReaders).not.toHaveBeenCalled();
    });

    const open = async (data: DocReaders, r = release()) => {
        await setup([r]);
        mocked.getDocReaders.mockResolvedValue(data);
        await press('Details');
        await press(/^Reading confirmations/);
    };

    test.each([
        ['nobody yet', readersOf({total: 2, missing: ['u1', 'u2'], confirmed: []}), '0 of 2', 'Still missing: ann, bob'],
        ['everyone', readersOf({total: 1, missing: []}), '1 of 1', null],
        ['someone who left still counts as confirmed but not as a member', readersOf({total: 1, missing: ['u2']}), '0 of 1', 'Still missing: bob'],
        ['an unknown name falls back to the id', readersOf({missing: ['u2', 'u9']}), '1 of 3', 'Still missing: bob, u9'],
        ['an empty name falls back to the id', readersOf({usernames: {u1: 'ann', u2: ''}}), '2 of 3', 'Still missing: u2'],
    ])('%s', async (_label, data, count, missing) => {
        await open(data);
        expect(screen.getByText(`${count} team members have confirmed`)).toBeTruthy();
        expect(screen.queryByText(/^Still missing/)?.textContent ?? null).toBe(missing);
        expect(screen.queryAllByText(/: confirmed on 2026-12-22$/).map((el) => el.textContent)).toEqual(data.confirmed.map(() => 'ann: confirmed on 2026-12-22'));
    });

    test('a person who left and has no name is listed by id', async () => {
        await open(readersOf({confirmed: [signoff({user_id: 'gone'})]}));
        expect(screen.getByText('gone: confirmed on 2026-12-22')).toBeTruthy();
    });

    test.each<DocReleaseStatus>(['superseded', 'retired'])('a %s version shows only the confirmed names, whatever else is sent', async (status) => {
        await open(readersOf(), old({status}));
        expect(screen.getByText('ann: confirmed on 2026-12-22')).toBeTruthy();
        expect(screen.queryByText(/team members have confirmed/)).toBeNull();
        expect(screen.queryByText(/Still missing/)).toBeNull();
    });

    test('a failed load is a muted line, not an alert, and reopening tries again', async () => {
        await setup([release()]);
        mocked.getDocReaders.mockRejectedValueOnce(new Error('down'));
        await press('Details');
        await press('Reading confirmations (1)');
        expect(screen.getByText('Reading confirmations are unavailable.')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByText('text of r1')).toBeTruthy();

        mocked.getDocReaders.mockResolvedValue(readersOf());
        await press('Reading confirmations (1)');
        expect(screen.queryByText('Reading confirmations are unavailable.')).toBeNull();
        await press('Reading confirmations (1)');
        expect(screen.getByText('2 of 3 team members have confirmed')).toBeTruthy();
        expect(mocked.getDocReaders).toHaveBeenCalledTimes(2);
    });

    test('a slow load is not called unavailable', async () => {
        await setup([release()]);
        mocked.getDocReaders.mockReturnValue(new Promise(() => {}));
        await press('Details');
        await press('Reading confirmations (1)');
        expect(screen.queryByText('Reading confirmations are unavailable.')).toBeNull();
        expect(button('Reading confirmations (1)')!.getAttribute('aria-expanded')).toBe('true');
    });

    test('confirming reloads the open list; with the list closed it is not loaded', async () => {
        await open(readersOf(), release({my_action: 'read'}));
        serveList([release({confirmed: 2})]);
        mocked.getDocReaders.mockResolvedValue(readersOf({missing: []}));
        await press(READ);
        expect(screen.getByText('3 of 3 team members have confirmed')).toBeTruthy();
        expect(mocked.getDocReaders).toHaveBeenCalledTimes(2);
        await press('Reading confirmations (2)');
        serveList([release({confirmed: 2, my_action: 'read'})]);
        await press('Details');
        await press('Details');
        expect(mocked.getDocReaders).toHaveBeenCalledTimes(2);
    });
});

describe('release text and names are data, never HTML', () => {
    const EVIL = '<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>';
    const show = async (content: unknown, over: Partial<DocReleaseDetail> = {}) => {
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        const r = release({title: EVIL, change_note: EVIL});
        await setup([r]);
        mocked.getDocRelease.mockResolvedValue(detail(r, {content, ...over}));
        await press('Details');
        return document.querySelector<HTMLElement>('.wb-doc-editor')!;
    };
    const noMarkup = () => {
        expect(document.querySelector('img:not(.ProseMirror-separator), script, iframe')).toBeNull();
        expect((window as unknown as {pwned?: number}).pwned).toBeUndefined();
    };

    test.each([
        ['an HTML string', `<h1>Big</h1>${EVIL}`],
        ['a JSON string', JSON.stringify(paragraph('hidden'))],
        ['null', null],
        ['undefined', undefined],
        ['a number', 5],
        ['true', true],
        ['an empty object', {}],
        ['an empty list', []],
        ['an unknown node', {type: 'doc', content: [{type: 'evil', attrs: {html: EVIL}}]}],
        ['a node of the wrong shape', {type: 'doc', content: 'x'}],
        ['an unknown mark', {type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: 'a', marks: [{type: 'evil'}]}]}]}],
    ])('%s renders an empty read-only text and the rest of the page stays', async (_label, content) => {
        const el = await show(content);
        expect(el.textContent).toBe('');
        expect(el.querySelector('h1')).toBeNull();
        expect(screen.getByRole('heading', {name: 'Approvals'})).toBeTruthy();
        noMarkup();
    });

    test('script-like text shows as typed in the text, title, note, names and sign-off notes', async () => {
        const el = await show(paragraph(EVIL), {
            signoffs: [signoff({user_id: 'u1', role: 'approver', state: 'rejected', note: EVIL}), signoff({user_id: 'u2', role: 'approver', state: 'pending', signed_at: 0})],
            usernames: {u1: '<b>ann</b>'},
        });
        expect(el.textContent).toBe(EVIL);
        expect(heading()).toBe(`Version 1 (effective): ${EVIL}`);
        expect(screen.getByText(`<b>ann</b>: rejected on 2026-12-22 (${EVIL})`)).toBeTruthy();
        expect(screen.getByText('u2: pending')).toBeTruthy();
        expect(document.querySelector('section b')).toBeNull();
        noMarkup();
    });

    test('a link that runs script loses its address; a normal one keeps it', async () => {
        const link = (href: string) => ({type: 'text', text: href, marks: [{type: 'link', attrs: {href}}]});
        // eslint-disable-next-line no-script-url
        const el = await show({type: 'doc', content: [{type: 'paragraph', content: [link('javascript:alert(1)'), {type: 'text', text: ' '}, link('https://example.com/a')]}]});
        expect(Array.from(el.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual(['', 'https://example.com/a']);
    });

    test('the text cannot be edited, and task lists render', async () => {
        const el = await show({type: 'doc', content: [{type: 'taskList', content: [{type: 'taskItem', attrs: {checked: true}, content: [{type: 'paragraph', content: [{type: 'text', text: 'done'}]}]}]}]});
        expect(el.querySelector('.ProseMirror')!.getAttribute('contenteditable')).toBe('false');
        expect((el.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
        expect(el.textContent).toContain('done');
    });

    test('switching releases replaces the whole text', async () => {
        const both = [release(), old()];
        await setup(both);
        await press('Details');
        pick('r0', both);
        await flush();
        expect(document.querySelectorAll('.wb-doc-editor')).toHaveLength(1);
        expect(document.querySelector('.wb-doc-editor')!.textContent).toBe('text of r0');
    });
});

describe('the docs page', () => {
    const TEAMS = {t: {name: 'pigeon-loft'}}; // a stable reference, as the host store gives
    const doc = (id: string): DocMeta => ({id, teamspace_id: 'ts1', team_id: 't', parent_id: '', title: `Title ${id}`, is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1});

    async function mount(search: string) {
        window.history.pushState({}, '', `/pigeon-loft/docs${search}`);
        mocked.listTeamDocs.mockResolvedValue({teamspaces: [{id: 'ts1', team_id: 't', name: 'General', description: '', created_by: 'u', create_at: 1, update_at: 1}], docs: [doc('d1'), doc('d2')], starred: []});
        render(<DocsMain/>);
        await flush();
    }

    beforeEach(() => {
        resetDocs();
        localStorage.clear();
        setHostStore({
            getState: () => ({entities: {teams: {currentTeamId: 't', teams: TEAMS}, users: {currentUserId: 'me'}}}),
            subscribe: () => () => {},
        });
    });
    afterEach(() => {
        setHostStore(null);
        window.history.pushState({}, '', '/');
    });

    test('without a document no releases are asked for', async () => {
        await mount('');
        expect(mocked.listDocReleases).not.toHaveBeenCalled();
        expect(button('Submit for approval')).toBeNull();
    });

    test('another document gets a fresh closed bar and a late reply of the first is dropped', async () => {
        const late = deferred<DocReleaseDetail>();
        mocked.listDocReleases.mockImplementation(async (id) => ({releases: [release({id: `${id}-r`, doc_id: id, number: id === 'd1' ? 4 : 5})], can_admin: false}));
        mocked.getDocRelease.mockReturnValue(late.promise);
        await mount('?doc=d1');
        expect(screen.getAllByRole('button', {name: 'Details'})).toHaveLength(1);
        await press('Details');
        expect(heading()).toBe('Version 4 (effective): Policy');

        fireEvent.click(screen.getByText('Title d2'));
        expect(screen.queryByText(/^Version 4 effective/)).toBeNull();
        await flush();
        await act(async () => late.resolve(detail(release({id: 'd1-r'}))));
        expect(mocked.listDocReleases.mock.calls).toEqual([['d1'], ['d2']]);
        expect(screen.getAllByRole('button', {name: 'Details'})).toHaveLength(1);
        expect(button('Details')!.getAttribute('aria-expanded')).toBe('false');
        expect(screen.getByText(/^Version 5 effective/)).toBeTruthy();
        expect(screen.queryByText('text of d1-r')).toBeNull();
    });

    test('a failed release list leaves the editor alone', async () => {
        mocked.listDocReleases.mockRejectedValue(new Error('down'));
        await mount('?doc=d1');
        expect(screen.getByTestId('editor').textContent).toBe('d1');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(button('Details')).toBeNull();
    });
});

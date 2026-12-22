// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H17.8 edge cases for DocReleaseForm (plan docs/plans/phase-3-h17-qms.md §3.4, §5 .8).

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import {DocReleaseForm} from './doc_release_form';

import * as client from '../client';
import * as store from '../docs_store';
import type {DocRelease, TeamUser} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listTeamUsers: jest.fn(),
    submitDocRelease: jest.fn(),
}));
jest.mock('../docs_store', () => ({getDocs: jest.fn()}));
const mocked = client as jest.Mocked<typeof client>;
const getDocs = store.getDocs as jest.Mock;

const user = (id: string, over: Partial<TeamUser> = {}): TeamUser => ({id, username: id, first_name: '', last_name: '', nickname: '', position: '', ...over});
const PEOPLE = [user('me', {first_name: 'Meg'}), user('bob', {first_name: 'Bob', last_name: 'Stone'}), user('cat', {nickname: 'Kit'}), user('dan')];

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

const macrotask = () => new Promise((resolve) => jest.requireActual<typeof import('timers')>('timers').setImmediate(resolve));
const flush = () => act(async () => {
    await macrotask();
});

const onDone = jest.fn();
const onCancel = jest.fn();
const form = () => (
    <DocReleaseForm
        docId='d1'
        teamId='t1'
        userId='me'
        onDone={onDone}
        onCancel={onCancel}
    />
);

async function setup(users: TeamUser[] = PEOPLE) {
    mocked.listTeamUsers.mockResolvedValue(users);
    const view = render(form());
    await flush();
    return view;
}

const submitButton = () => screen.getByRole('button', {name: 'Submit for approval'}) as HTMLButtonElement;
const box = (name: string) => screen.getByRole('checkbox', {name}) as HTMLInputElement;
const names = () => screen.queryAllByRole('checkbox').map((c) => c.closest('label')!.textContent);
const filter = (value: string) => fireEvent.change(screen.getByLabelText('Filter people'), {target: {value}});
const sent = () => mocked.submitDocRelease.mock.calls.map(([, body]) => body);

const unhandled = jest.fn();
beforeEach(() => {
    jest.resetAllMocks();
    getDocs.mockReturnValue({docs: {d1: {version: 1}, d2: {version: 99}}});
    process.on('unhandledRejection', unhandled);
});
afterEach(async () => {
    await macrotask();
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
});

describe('people', () => {
    test('the team of the document is asked once and names fall back from full name to nickname to username', async () => {
        await setup();
        expect(mocked.listTeamUsers.mock.calls).toEqual([['t1']]);
        expect(names()).toEqual(['Bob Stone (@bob)', 'Kit (@cat)', 'dan (@dan)']);
    });

    test.each([
        ['  STONE ', ['Bob Stone (@bob)']],
        ['kit', ['Kit (@cat)']],
        ['cat', ['Kit (@cat)']],
        ['   ', ['Bob Stone (@bob)', 'Kit (@cat)', 'dan (@dan)']],
        ['.*', []],
        ['meg', []],
    ])('filter %j matches name or username, trimmed, any case, as plain text', async (value, expected) => {
        await setup();
        filter(value);
        expect(names()).toEqual(expected);
    });

    test('ticked people stay through several filters, can be unticked under one, and are sent once each', async () => {
        await setup();
        fireEvent.click(box('Bob Stone (@bob)'));
        filter('dan');
        fireEvent.click(box('dan (@dan)'));
        filter('kit');
        expect(names()).toEqual(['Bob Stone (@bob)', 'Kit (@cat)', 'dan (@dan)']);
        fireEvent.click(box('Bob Stone (@bob)'));
        expect(names()).toEqual(['Kit (@cat)', 'dan (@dan)']);
        filter('');
        expect(box('Bob Stone (@bob)').checked).toBe(false);
        fireEvent.click(box('Bob Stone (@bob)'));
        fireEvent.click(submitButton());
        await flush();
        expect(sent().map((b) => b.approver_ids)).toEqual([['dan', 'bob']]);
    });

    test('unticking the last approver disables submit again, and a forced submit sends nothing', async () => {
        await setup();
        fireEvent.click(box('dan (@dan)'));
        fireEvent.click(box('dan (@dan)'));
        expect(submitButton().disabled).toBe(true);
        fireEvent.submit(screen.getByRole('form', {name: 'Submit for approval'}));
        await flush();
        expect(mocked.submitDocRelease).not.toHaveBeenCalled();
    });

    test.each([['an empty team', []], ['a team of one', [user('me')]]])('%s offers nobody and cannot submit', async (_label, users) => {
        await setup(users);
        expect(names()).toEqual([]);
        expect(screen.getByRole('group', {name: 'Approvers'})).toBeTruthy();
        expect(submitButton().disabled).toBe(true);
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a failed people load says so, offers nobody and still lets the user cancel', async () => {
        mocked.listTeamUsers.mockRejectedValue(new client.ApiError('secret detail', 500));
        render(form());
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('Could not load people.');
        expect(names()).toEqual([]);
        expect(submitButton().disabled).toBe(true);
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(onCancel).toHaveBeenCalledTimes(1);
    });
});

describe('the limit of 20 approvers', () => {
    const many = Array.from({length: 22}, (_, i) => user(`p${i}`));
    const tick = (from: number, to: number) => many.slice(from, to).forEach((u) => fireEvent.click(box(`${u.id} (@${u.id})`)));
    const disabledCount = () => (screen.getAllByRole('checkbox') as HTMLInputElement[]).filter((c) => c.disabled).length;

    test('19 leaves all open, 20 closes only the unticked, and unticking one opens them again', async () => {
        await setup(many);
        tick(0, 19);
        expect(disabledCount()).toBe(0);
        tick(19, 20);
        expect(disabledCount()).toBe(2);
        expect(box('p20 (@p20)').disabled).toBe(true);
        expect(box('p0 (@p0)').disabled).toBe(false);
        tick(0, 1);
        expect(disabledCount()).toBe(0);
        tick(20, 21);
        expect(disabledCount()).toBe(2);
        fireEvent.click(submitButton());
        await flush();
        expect(sent()[0].approver_ids).toEqual(many.slice(1, 21).map((u) => u.id));
    });
});

describe('submit', () => {
    test('the version comes from this document at each submit, not from when the form opened', async () => {
        await setup();
        fireEvent.click(box('dan (@dan)'));
        mocked.submitDocRelease.mockRejectedValueOnce(new client.ApiError('the document changed', 409));
        getDocs.mockReturnValue({docs: {d1: {version: 7}, d2: {version: 99}}});
        fireEvent.click(submitButton());
        await flush();
        getDocs.mockReturnValue({docs: {d1: {version: 8}, d2: {version: 99}}});
        fireEvent.click(submitButton());
        await flush();
        expect(mocked.submitDocRelease.mock.calls.map(([id, b]) => [id, b.version])).toEqual([['d1', 7], ['d1', 8]]);
        expect(onDone).toHaveBeenCalledTimes(1);
    });

    test('a document that is not in the store sends version 0 instead of crashing', async () => {
        await setup();
        getDocs.mockReturnValue({docs: {}});
        fireEvent.click(box('dan (@dan)'));
        fireEvent.click(submitButton());
        await flush();
        expect(sent()).toEqual([{version: 0, change_note: '', approver_ids: ['dan']}]);
    });

    test('a double submit sends one request; both buttons are off until the reply and done is told once', async () => {
        await setup();
        const reply = deferred<DocRelease>();
        mocked.submitDocRelease.mockReturnValue(reply.promise);
        fireEvent.click(box('dan (@dan)'));
        const el = screen.getByRole('form', {name: 'Submit for approval'});
        act(() => {
            // One batch: the second submit comes before React has disabled the button.
            fireEvent.submit(el);
            fireEvent.submit(el);
        });
        fireEvent.submit(el);
        expect(mocked.submitDocRelease).toHaveBeenCalledTimes(1);
        expect(submitButton().disabled).toBe(true);
        expect((screen.getByRole('button', {name: 'Cancel'}) as HTMLButtonElement).disabled).toBe(true);
        expect(onDone).not.toHaveBeenCalled();
        await act(async () => reply.resolve({} as DocRelease));
        expect(onDone).toHaveBeenCalledTimes(1);
    });

    test('a server error keeps note, filter and ticks, and the next submit clears the message', async () => {
        await setup();
        fireEvent.click(box('dan (@dan)'));
        fireEvent.change(screen.getByLabelText('Change note'), {target: {value: ' line 1\nline 2 '}});
        filter('kit');
        mocked.submitDocRelease.mockRejectedValueOnce(new client.ApiError('<b>no</b>', 400));
        fireEvent.click(submitButton());
        await flush();
        const alert = screen.getByRole('alert');
        expect(alert.textContent).toBe('<b>no</b>');
        expect(alert.querySelector('b')).toBeNull();
        expect((screen.getByLabelText('Change note') as HTMLTextAreaElement).value).toBe(' line 1\nline 2 ');
        expect((screen.getByLabelText('Filter people') as HTMLInputElement).value).toBe('kit');
        expect(box('dan (@dan)').checked).toBe(true);

        const reply = deferred<DocRelease>();
        mocked.submitDocRelease.mockReturnValue(reply.promise);
        fireEvent.click(submitButton());
        expect(screen.queryByRole('alert')).toBeNull();
        await act(async () => reply.resolve({} as DocRelease));
        expect(sent()[1]).toEqual({version: 1, change_note: ' line 1\nline 2 ', approver_ids: ['dan']});
    });

    test('the request holds only version, change_note and approver_ids', async () => {
        await setup();
        fireEvent.click(box('dan (@dan)'));
        fireEvent.click(submitButton());
        await flush();
        expect(Object.keys(sent()[0]).sort()).toEqual(['approver_ids', 'change_note', 'version']);
    });

    test('Enter in the filter does not submit the form', async () => {
        await setup();
        fireEvent.click(box('dan (@dan)'));

        // fireEvent returns false when the default (submit) was prevented.
        expect(fireEvent.keyDown(screen.getByLabelText('Filter people'), {key: 'Enter'})).toBe(false);
        expect(fireEvent.keyDown(screen.getByLabelText('Filter people'), {key: 'a'})).toBe(true);
        expect(fireEvent.keyDown(screen.getByLabelText('Change note'), {key: 'Enter'})).toBe(true);
    });
});

describe('unmount while loading', () => {
    test.each(['resolve', 'reject'] as const)('a people list that comes back later (%s) is dropped without an error', async (how) => {
        const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
        const list = deferred<TeamUser[]>();
        mocked.listTeamUsers.mockReturnValue(list.promise);
        const view = render(form());
        view.unmount();
        if (how === 'resolve') {
            list.resolve(PEOPLE);
        } else {
            list.reject(new Error('gone'));
        }
        await flush();
        expect(view.container.innerHTML).toBe('');
        expect(errors).not.toHaveBeenCalled();
        errors.mockRestore();
    });

    test('a late list for an earlier team does not replace the people of the current one', async () => {
        const late = deferred<TeamUser[]>();
        mocked.listTeamUsers.mockReturnValueOnce(late.promise);
        const props = {docId: 'd1', userId: 'me', onDone, onCancel};
        const view = render(
            <DocReleaseForm
                {...props}
                teamId='t1'
            />,
        );
        mocked.listTeamUsers.mockResolvedValue([user('new')]);
        view.rerender(
            <DocReleaseForm
                {...props}
                teamId='t2'
            />,
        );
        await flush();
        await act(async () => late.resolve([user('old')]));
        expect(names()).toEqual(['new (@new)']);
    });
});

test('two forms on one page keep their labels apart, and the group is named and holds the checkboxes', async () => {
    mocked.listTeamUsers.mockResolvedValue(PEOPLE);
    render(
        <>
            {form()}
            {form()}
        </>,
    );
    await flush();
    const notes = screen.getAllByLabelText('Change note') as HTMLTextAreaElement[];
    const filters = screen.getAllByLabelText('Filter people');
    expect(new Set([...notes, ...filters].map((el) => el.id)).size).toBe(4);
    expect(notes.map((n) => n.tagName)).toEqual(['TEXTAREA', 'TEXTAREA']);
    expect(filters.map((f) => f.tagName)).toEqual(['INPUT', 'INPUT']);
    const groups = screen.getAllByRole('group', {name: 'Approvers'});
    expect(groups).toHaveLength(2);
    expect(within(groups[0]).getAllByRole('checkbox')).toHaveLength(3);
});

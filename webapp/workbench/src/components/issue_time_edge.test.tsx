// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import IssueTime from './issue_time';

import * as client from '../client';
import {todayLocal} from '../time_units';
import type {IssueTime as IssueTimeData, TeamUser, TimeReportView} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getIssueTime: jest.fn(),
    setIssueEstimate: jest.fn(),
    addTimeReport: jest.fn(),
    patchTimeReport: jest.fn(),
    deleteTimeReport: jest.fn(),
    listTeamUsers: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const report = (over: Partial<TimeReportView> = {}): TimeReportView => ({id: 'r1', issue_id: 'i', project_id: 'p', user_id: 'me', work_date: '2026-03-02', minutes: 90, note: 'wrote it', created_by: 'me', create_at: 1, update_at: 1, can_edit: true, ...over});
const data = (over: Partial<IssueTimeData> = {}): IssueTimeData => ({estimate_minutes: 240, reported_minutes: 90, can_log_for_others: false, reports: [report()], ...over});
const user = (id: string, first: string): TeamUser => ({id, username: id, first_name: first, last_name: 'Ray', nickname: '', position: ''});

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

const flush = () => act(async () => {
    await new Promise((r) => setTimeout(r, 0));
});

const ui = (issueId = 'i') => (
    <IssueTime
        issueId={issueId}
        teamId='t'
        currentUserId='me'
    />
);

const setup = async (d: IssueTimeData = data()) => {
    mocked.getIssueTime.mockResolvedValue(d);
    const view = render(ui());
    await screen.findByText('Time');
    return view;
};

const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
const valueOf = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

beforeEach(() => {
    jest.resetAllMocks();
    mocked.listTeamUsers.mockResolvedValue([user('bob', 'Bob')]);
    mocked.setIssueEstimate.mockResolvedValue({estimate_minutes: 0});
    mocked.addTimeReport.mockResolvedValue(report());
    mocked.patchTimeReport.mockResolvedValue(report());
    mocked.deleteTimeReport.mockResolvedValue(undefined);
});

describe('IssueTime estimate edges', () => {
    test('Enter then blur while the save is in flight saves once', async () => {
        await setup();
        const pending = deferred<{estimate_minutes: number}>();
        mocked.setIssueEstimate.mockReturnValue(pending.promise);
        fill('Estimate (hours)', '5');
        fireEvent.keyDown(screen.getByLabelText('Estimate (hours)'), {key: 'Enter'});
        fireEvent.blur(screen.getByLabelText('Estimate (hours)'));
        await act(async () => {
            pending.resolve({estimate_minutes: 300});
        });
        await flush();
        expect(mocked.setIssueEstimate).toHaveBeenCalledTimes(1);
    });

    test('other keys do not save', async () => {
        await setup();
        fill('Estimate (hours)', '5');
        fireEvent.keyDown(screen.getByLabelText('Estimate (hours)'), {key: 'Tab'});
        fireEvent.keyDown(screen.getByLabelText('Estimate (hours)'), {key: 'a'});
        expect(mocked.setIssueEstimate).not.toHaveBeenCalled();
    });

    test('blur with the unchanged value sends nothing', async () => {
        await setup();
        fireEvent.blur(screen.getByLabelText('Estimate (hours)'));
        fill('Estimate (hours)', '4.0');
        fireEvent.blur(screen.getByLabelText('Estimate (hours)'));
        await flush();
        expect(mocked.setIssueEstimate).not.toHaveBeenCalled();
    });

    test.each([
        ['0', 0],
        ['', 0],
        ['   ', 0],
        ['999', 59940],
        ['999,0', 59940],
        [' 2 ', 120],
        ['.5', 30],
    ])('estimate %p is accepted as %p minutes', async (text, minutes) => {
        await setup();
        fill('Estimate (hours)', text);
        fireEvent.blur(screen.getByLabelText('Estimate (hours)'));
        await waitFor(() => expect(mocked.setIssueEstimate).toHaveBeenCalledWith('i', minutes));
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test.each(['999.01', '1e2', '1.2.3', '.', '2h'])('estimate %p is rejected without a request', async (text) => {
        await setup();
        fill('Estimate (hours)', text);
        fireEvent.blur(screen.getByLabelText('Estimate (hours)'));
        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(mocked.setIssueEstimate).not.toHaveBeenCalled();
    });

    test('a validation error clears when the estimate is put back', async () => {
        await setup();
        fill('Estimate (hours)', '1000');
        fireEvent.blur(screen.getByLabelText('Estimate (hours)'));
        await screen.findByRole('alert');
        fill('Estimate (hours)', '4');
        fireEvent.blur(screen.getByLabelText('Estimate (hours)'));
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
        expect(mocked.setIssueEstimate).not.toHaveBeenCalled();
    });

    test('estimate 0 shows an empty input and Remaining 0h', async () => {
        await setup(data({estimate_minutes: 0, reported_minutes: 90}));
        expect(valueOf('Estimate (hours)')).toBe('');
        expect(screen.getByText('Remaining 0h')).toBeTruthy();
    });

    test('remaining is never negative when reported far exceeds the estimate', async () => {
        await setup(data({estimate_minutes: 1, reported_minutes: 59940}));
        expect(screen.getByText('Remaining 0h')).toBeTruthy();
        expect(screen.queryByText(/Remaining -/)).toBeNull();
    });

    test('estimate save failure shows the banner and keeps the typed value', async () => {
        await setup();
        mocked.setIssueEstimate.mockRejectedValue(new Error('denied'));
        fill('Estimate (hours)', '7');
        fireEvent.blur(screen.getByLabelText('Estimate (hours)'));
        expect((await screen.findByRole('alert')).textContent).toBe('denied');
        expect(valueOf('Estimate (hours)')).toBe('7');
        expect(mocked.getIssueTime).toHaveBeenCalledTimes(1);
    });
});

describe('IssueTime entry edges', () => {
    test.each([
        ['0.01', 1],
        ['0,5', 30],
        [' 2 ', 120],
        ['23.99', 1439],
    ])('hours %p are accepted as %p minutes', async (text, minutes) => {
        await setup();
        fill('Hours', text);
        fireEvent.click(screen.getByText('Add'));
        await waitFor(() => expect(mocked.addTimeReport).toHaveBeenCalledWith('i', expect.objectContaining({minutes})));
    });

    test.each(['0.008', '24.01', 'abc', '-1', '   ', '.', '1e1', '1,5,0'])('hours %p are rejected without a request', async (text) => {
        await setup();
        fill('Hours', text);
        fireEvent.click(screen.getByText('Add'));
        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(mocked.addTimeReport).not.toHaveBeenCalled();
    });

    test('date defaults to today and an added entry clears hours and note but keeps the date', async () => {
        await setup();
        expect(valueOf('Date')).toBe(todayLocal());
        fill('Date', '2026-01-31');
        fill('Hours', '1');
        fill('Note', 'n');
        fireEvent.click(screen.getByText('Add'));
        await waitFor(() => expect(valueOf('Hours')).toBe(''));
        expect(valueOf('Note')).toBe('');
        expect(valueOf('Date')).toBe('2026-01-31');
        expect(mocked.addTimeReport).toHaveBeenCalledWith('i', {work_date: '2026-01-31', minutes: 60, note: 'n'});
    });

    test('note inputs are capped at 500 characters', async () => {
        await setup();
        expect((screen.getByLabelText('Note') as HTMLInputElement).maxLength).toBe(500);
        fireEvent.click(screen.getByText('Edit'));
        expect((screen.getByLabelText('Edit note') as HTMLInputElement).maxLength).toBe(500);
    });

    test('add failure shows the banner, keeps the form and does not refetch', async () => {
        await setup();
        mocked.addTimeReport.mockRejectedValue(new Error('nope'));
        fill('Hours', '1.5');
        fill('Note', 'keep me');
        fireEvent.click(screen.getByText('Add'));
        expect((await screen.findByRole('alert')).textContent).toBe('nope');
        expect(valueOf('Hours')).toBe('1.5');
        expect(valueOf('Note')).toBe('keep me');
        expect(mocked.getIssueTime).toHaveBeenCalledTimes(1);
    });

    test('a successful retry clears the banner', async () => {
        await setup();
        mocked.addTimeReport.mockRejectedValueOnce(new Error('nope'));
        fill('Hours', '1');
        fireEvent.click(screen.getByText('Add'));
        await screen.findByRole('alert');
        fireEvent.click(screen.getByText('Add'));
        await waitFor(() => expect(mocked.addTimeReport).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    });

    test('entries are ordered by date then creation, newest first', async () => {
        await setup(data({
            reports: [
                report({id: 'a', work_date: '2026-03-01', create_at: 9, note: 'oldest'}),
                report({id: 'b', work_date: '2026-03-02', create_at: 1, note: 'middle'}),
                report({id: 'c', work_date: '2026-03-02', create_at: 5, note: 'newest'}),
            ],
        }));
        const notes = screen.getAllByText(/^(oldest|middle|newest)$/).map((n) => n.textContent);
        expect(notes).toEqual(['newest', 'middle', 'oldest']);
    });

    test('no entries renders the form only', async () => {
        await setup(data({reports: [], reported_minutes: 0}));
        expect(screen.getByText('Reported 0h')).toBeTruthy();
        expect(screen.queryByText('Edit')).toBeNull();
        expect(screen.getByText('Add')).toBeTruthy();
    });
});

describe('IssueTime edit and delete edges', () => {
    test('edit Cancel sends nothing and restores the row', async () => {
        await setup();
        fireEvent.click(screen.getByText('Edit'));
        fill('Edit hours', '3');
        fireEvent.click(screen.getByText('Cancel'));
        expect(mocked.patchTimeReport).not.toHaveBeenCalled();
        expect(screen.queryByLabelText('Edit hours')).toBeNull();
        expect(screen.getByText('wrote it')).toBeTruthy();
    });

    test('edit failure keeps the edit row and its values', async () => {
        await setup();
        mocked.patchTimeReport.mockRejectedValue(new Error('forbidden'));
        fireEvent.click(screen.getByText('Edit'));
        fill('Edit hours', '2');
        fill('Edit note', 'mine');
        fireEvent.click(screen.getByText('Save'));
        expect((await screen.findByRole('alert')).textContent).toBe('forbidden');
        expect(valueOf('Edit hours')).toBe('2');
        expect(valueOf('Edit note')).toBe('mine');
    });

    test.each(['0', '', 'x', '24.01'])('edit hours %p are rejected without a request', async (text) => {
        await setup();
        fireEvent.click(screen.getByText('Edit'));
        fill('Edit hours', text);
        fireEvent.click(screen.getByText('Save'));
        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(mocked.patchTimeReport).not.toHaveBeenCalled();
    });

    test('delete Cancel sends nothing', async () => {
        await setup();
        fireEvent.click(screen.getByText('Delete'));
        expect(screen.getByText('Delete this entry?')).toBeTruthy();
        fireEvent.click(screen.getByText('Cancel'));
        await flush();
        expect(mocked.deleteTimeReport).not.toHaveBeenCalled();
        expect(screen.queryByText('Delete this entry?')).toBeNull();
    });

    test('delete failure shows the banner and keeps the confirmation', async () => {
        await setup();
        mocked.deleteTimeReport.mockRejectedValue(new Error('gone'));
        fireEvent.click(screen.getByText('Delete'));
        fireEvent.click(screen.getByText('Confirm delete'));
        expect((await screen.findByRole('alert')).textContent).toBe('gone');
        expect(screen.getByText('Confirm delete')).toBeTruthy();
    });

    test('confirming one entry does not touch the other', async () => {
        await setup(data({reports: [report({id: 'r1', note: 'one'}), report({id: 'r2', note: 'two', create_at: 2})]}));
        fireEvent.click(screen.getAllByText('Delete')[0]);
        expect(screen.getAllByText('Delete')).toHaveLength(1);
        fireEvent.click(screen.getByText('Confirm delete'));
        await waitFor(() => expect(mocked.deleteTimeReport).toHaveBeenCalledTimes(1));
        expect(mocked.deleteTimeReport).toHaveBeenCalledWith('r2');
    });
});

describe('IssueTime person (T2=B) edges', () => {
    test('non-admin: no Person select and no team-user fetch', async () => {
        await setup();
        await flush();
        expect(screen.queryByLabelText('Person')).toBeNull();
        expect(mocked.listTeamUsers).not.toHaveBeenCalled();
    });

    test('admin: Person lists team members except self, fetched for the team', async () => {
        mocked.listTeamUsers.mockResolvedValue([user('me', 'Me'), user('bob', 'Bob')]);
        await setup(data({can_log_for_others: true}));
        await screen.findByText('Bob Ray');
        expect(mocked.listTeamUsers).toHaveBeenCalledWith('t');
        const options = Array.from((screen.getByLabelText('Person') as HTMLSelectElement).options).map((o) => [o.value, o.textContent]);
        expect(options).toEqual([['', 'You'], ['bob', 'Bob Ray']]);
    });

    test('admin picks another person then back to You: no user_id is sent', async () => {
        await setup(data({can_log_for_others: true}));
        await screen.findByText('Bob Ray');
        fill('Person', 'bob');
        fill('Person', '');
        fill('Hours', '1');
        fireEvent.click(screen.getByText('Add'));
        await waitFor(() => expect(mocked.addTimeReport).toHaveBeenCalled());
        expect(mocked.addTimeReport.mock.calls[0][1]).not.toHaveProperty('user_id');
    });

    test('admin logs for another person: user_id is that person', async () => {
        mocked.listTeamUsers.mockResolvedValue([user('bob', 'Bob'), user('cat', 'Cat')]);
        await setup(data({can_log_for_others: true}));
        await screen.findByText('Cat Ray');
        fill('Person', 'cat');
        fill('Hours', '0.5');
        fireEvent.click(screen.getByText('Add'));
        await waitFor(() => expect(mocked.addTimeReport).toHaveBeenCalledWith('i', expect.objectContaining({user_id: 'cat', minutes: 30})));
    });

    test('admin: a failed team-user fetch leaves only You and no alert', async () => {
        mocked.listTeamUsers.mockRejectedValue(new Error('x'));
        await setup(data({can_log_for_others: true}));
        await flush();
        const select = screen.getByLabelText('Person') as HTMLSelectElement;
        expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['You']);
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('IssueTime loading and issue switch edges', () => {
    test('failed load: muted text, no alert, no unhandled rejection', async () => {
        const unhandled: unknown[] = [];
        const onUnhandled = (e: unknown) => unhandled.push(e);
        process.on('unhandledRejection', onUnhandled);
        try {
            mocked.getIssueTime.mockRejectedValue(new Error('boom'));
            render(ui());
            expect(await screen.findByText('Time is unavailable.')).toBeTruthy();
            await flush();
            await flush();
            expect(screen.queryByRole('alert')).toBeNull();
            expect(screen.queryByText('Time')).toBeNull();
            expect(screen.queryByText('boom')).toBeNull();
            expect(unhandled).toEqual([]);
        } finally {
            process.off('unhandledRejection', onUnhandled);
        }
    });

    test('renders nothing while loading', () => {
        mocked.getIssueTime.mockReturnValue(new Promise(() => {}));
        const {container} = render(ui());
        expect(container.textContent).toBe('');
    });

    test('changing issueId refetches and shows the new issue', async () => {
        mocked.getIssueTime.mockImplementation(async (id) => data({reports: [report({id: `r-${id}`, note: `from ${id}`})]}));
        const view = render(ui('i'));
        await screen.findByText('from i');
        view.rerender(ui('j'));
        await screen.findByText('from j');
        expect(mocked.getIssueTime).toHaveBeenLastCalledWith('j');
        expect(screen.queryByText('from i')).toBeNull();
    });

    test('a late response for the previous issue does not overwrite the new one', async () => {
        const late = deferred<IssueTimeData>();
        mocked.getIssueTime.mockImplementation((id) => (id === 'i' ? late.promise : Promise.resolve(data({reports: [report({id: 'rj', note: 'from j'})]}))));
        const view = render(ui('i'));
        view.rerender(ui('j'));
        await screen.findByText('from j');
        await act(async () => {
            late.resolve(data({estimate_minutes: 600, reports: [report({note: 'from i'})]}));
        });
        await flush();
        expect(screen.getByText('from j')).toBeTruthy();
        expect(screen.queryByText('from i')).toBeNull();
        expect(valueOf('Estimate (hours)')).toBe('4');
    });

    test('switching issue clears an open edit, delete confirmation and error', async () => {
        mocked.getIssueTime.mockImplementation(async (id) => data({reports: [report({id: `r-${id}`, note: `from ${id}`})]}));
        mocked.addTimeReport.mockRejectedValue(new Error('nope'));
        const view = render(ui('i'));
        await screen.findByText('from i');
        fill('Hours', '1');
        fireEvent.click(screen.getByText('Add'));
        await screen.findByRole('alert');
        fireEvent.click(screen.getByText('Delete'));
        view.rerender(ui('j'));
        await screen.findByText('from j');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByText('Delete this entry?')).toBeNull();
    });

    test('an add that finishes after switching issue does not show the old issue', async () => {
        mocked.getIssueTime.mockImplementation(async (id) => data({reports: [report({id: `r-${id}`, note: `from ${id}`})]}));
        const pending = deferred<TimeReportView>();
        mocked.addTimeReport.mockReturnValue(pending.promise);
        const view = render(ui('i'));
        await screen.findByText('from i');
        fill('Hours', '1');
        fireEvent.click(screen.getByText('Add'));
        view.rerender(ui('j'));
        await screen.findByText('from j');
        await act(async () => {
            pending.resolve(report());
        });
        await flush();
        await flush();
        expect(screen.queryByText('from i')).toBeNull();
        expect(screen.getByText('from j')).toBeTruthy();
    });
});

describe('IssueTime keyboard and labels', () => {
    test('every control has an accessible name and is keyboard reachable', async () => {
        await setup(data({can_log_for_others: true}));
        await screen.findByText('Bob Ray');
        for (const label of ['Estimate (hours)', 'Person', 'Date', 'Hours', 'Note']) {
            const el = screen.getByLabelText(label);
            expect(el.getAttribute('tabindex')).not.toBe('-1');
            expect((el as HTMLInputElement).disabled).toBe(false);
        }
        const buttons = screen.getAllByRole('button');
        expect(buttons.map((b) => b.textContent)).toEqual(['Add', 'Edit', 'Delete']);
        for (const b of buttons) {
            expect(b.getAttribute('type')).toBe('button');
            expect(b.getAttribute('tabindex')).not.toBe('-1');
        }
        expect(screen.getByRole('heading', {name: 'Time'})).toBeTruthy();
    });

    test('edit row controls are labelled', async () => {
        await setup();
        fireEvent.click(screen.getByText('Edit'));
        for (const label of ['Edit date', 'Edit hours', 'Edit note']) {
            expect(screen.getByLabelText(label)).toBeTruthy();
        }
        expect(screen.getByRole('button', {name: 'Save'})).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Cancel'})).toBeTruthy();
    });
});

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import IssueTime from './issue_time';

import * as client from '../client';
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
const bob: TeamUser = {id: 'bob', username: 'bob', first_name: 'Bob', last_name: 'Ray', nickname: '', position: ''};

const setup = async (d: IssueTimeData = data()) => {
    mocked.getIssueTime.mockResolvedValue(d);
    mocked.listTeamUsers.mockResolvedValue([bob]);
    const view = render(
        <IssueTime
            issueId='i'
            teamId='t'
            currentUserId='me'
        />,
    );
    await screen.findByText('Time');
    return view;
};

beforeEach(() => {
    jest.resetAllMocks();
    mocked.setIssueEstimate.mockResolvedValue({estimate_minutes: 0});
    mocked.addTimeReport.mockResolvedValue(report());
    mocked.patchTimeReport.mockResolvedValue(report());
    mocked.deleteTimeReport.mockResolvedValue(undefined);
});

const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});

describe('IssueTime', () => {
    test('shows totals and entries', async () => {
        await setup();
        expect(screen.getByText('Reported 1h 30m')).toBeTruthy();
        expect(screen.getByText('Remaining 2h 30m')).toBeTruthy();
        expect((screen.getByLabelText('Estimate (hours)') as HTMLInputElement).value).toBe('4');
        expect(screen.getByText('2026-03-02')).toBeTruthy();
        expect(screen.getByText('You')).toBeTruthy();
        expect(screen.getByText('wrote it')).toBeTruthy();
        expect(screen.queryByLabelText('Person')).toBeNull();
    });

    test('remaining clamps at 0', async () => {
        await setup(data({estimate_minutes: 60, reported_minutes: 90}));
        expect(screen.getByText('Remaining 0h')).toBeTruthy();
    });

    test('estimate saves on blur and refetches', async () => {
        await setup();
        fill('Estimate (hours)', '5,5');
        fireEvent.blur(screen.getByLabelText('Estimate (hours)'));
        await waitFor(() => expect(mocked.setIssueEstimate).toHaveBeenCalledWith('i', 330));
        await waitFor(() => expect(mocked.getIssueTime).toHaveBeenCalledTimes(2));
    });

    test('estimate saves on Enter', async () => {
        await setup();
        fill('Estimate (hours)', '1');
        fireEvent.keyDown(screen.getByLabelText('Estimate (hours)'), {key: 'Enter'});
        await waitFor(() => expect(mocked.setIssueEstimate).toHaveBeenCalledWith('i', 60));
    });

    test.each(['abc', '-1', '1000'])('invalid estimate %s shows an error and does not save', async (text) => {
        await setup();
        fill('Estimate (hours)', text);
        fireEvent.blur(screen.getByLabelText('Estimate (hours)'));
        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(mocked.setIssueEstimate).not.toHaveBeenCalled();
    });

    test('adds an own entry without user_id', async () => {
        await setup();
        fill('Date', '2026-03-03');
        fill('Hours', '1.5');
        fill('Note', 'review');
        fireEvent.click(screen.getByText('Add'));
        await waitFor(() => expect(mocked.addTimeReport).toHaveBeenCalledWith('i', {work_date: '2026-03-03', minutes: 90, note: 'review'}));
        await waitFor(() => expect(mocked.getIssueTime).toHaveBeenCalledTimes(2));
    });

    test('admin logging for another person sends user_id', async () => {
        await setup(data({can_log_for_others: true}));
        await screen.findByText('Bob Ray');
        fill('Person', 'bob');
        fill('Hours', '2');
        fireEvent.click(screen.getByText('Add'));
        await waitFor(() => expect(mocked.addTimeReport).toHaveBeenCalledWith('i', expect.objectContaining({user_id: 'bob', minutes: 120})));
    });

    test('admin default person is You and omits user_id', async () => {
        await setup(data({can_log_for_others: true}));
        fill('Hours', '1');
        fireEvent.click(screen.getByText('Add'));
        await waitFor(() => expect(mocked.addTimeReport).toHaveBeenCalledWith('i', expect.not.objectContaining({user_id: expect.anything()})));
    });

    test.each(['0', '0.001', '24.1', 'x', ''])('rejects hours %p without a request', async (text) => {
        await setup();
        fill('Hours', text);
        fireEvent.click(screen.getByText('Add'));
        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(mocked.addTimeReport).not.toHaveBeenCalled();
    });

    test('accepts the 1 minute and 24 hour bounds', async () => {
        await setup();
        fill('Hours', '24');
        fireEvent.click(screen.getByText('Add'));
        await waitFor(() => expect(mocked.addTimeReport).toHaveBeenCalledWith('i', expect.objectContaining({minutes: 1440})));
    });

    test('edits an entry', async () => {
        await setup();
        fireEvent.click(screen.getByText('Edit'));
        expect((screen.getByLabelText('Edit hours') as HTMLInputElement).value).toBe('1.5');
        fill('Edit hours', '2');
        fill('Edit note', 'changed');
        fireEvent.click(screen.getByText('Save'));
        await waitFor(() => expect(mocked.patchTimeReport).toHaveBeenCalledWith('r1', {work_date: '2026-03-02', minutes: 120, note: 'changed'}));
        await waitFor(() => expect(screen.queryByLabelText('Edit hours')).toBeNull());
    });

    test('edit with bad minutes is rejected without a request', async () => {
        await setup();
        fireEvent.click(screen.getByText('Edit'));
        fill('Edit hours', '25');
        fireEvent.click(screen.getByText('Save'));
        expect(await screen.findByRole('alert')).toBeTruthy();
        expect(mocked.patchTimeReport).not.toHaveBeenCalled();
    });

    test('delete needs confirmation', async () => {
        await setup();
        fireEvent.click(screen.getByText('Delete'));
        expect(mocked.deleteTimeReport).not.toHaveBeenCalled();
        fireEvent.click(screen.getByText('Cancel'));
        expect(screen.getByText('Delete')).toBeTruthy();
        fireEvent.click(screen.getByText('Delete'));
        fireEvent.click(screen.getByText('Confirm delete'));
        await waitFor(() => expect(mocked.deleteTimeReport).toHaveBeenCalledWith('r1'));
        await waitFor(() => expect(mocked.getIssueTime).toHaveBeenCalledTimes(2));
    });

    test('can_edit false hides Edit and Delete', async () => {
        await setup(data({reports: [report({can_edit: false, user_id: 'bob'})]}));
        expect(screen.queryByText('Edit')).toBeNull();
        expect(screen.queryByText('Delete')).toBeNull();
        expect(screen.getByText('bob')).toBeTruthy();
    });

    test('action error shows in an alert', async () => {
        await setup();
        mocked.addTimeReport.mockRejectedValue(new Error('nope'));
        fill('Hours', '1');
        fireEvent.click(screen.getByText('Add'));
        expect((await screen.findByRole('alert')).textContent).toBe('nope');
    });

    test('failed load is quiet', async () => {
        mocked.getIssueTime.mockRejectedValue(new Error('boom'));
        render(
            <IssueTime
                issueId='i'
                teamId='t'
                currentUserId='me'
            />,
        );
        expect(await screen.findByText('Time is unavailable.')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

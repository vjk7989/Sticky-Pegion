// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import IssueBlocks from './issue_blocks';

import * as client from '../client';
import {issueWsHandlers} from '../issue_events';
import type {Issue, IssueLink, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getIssueBlocks: jest.fn(),
    addIssueBlock: jest.fn(),
    removeIssueBlock: jest.fn(),
    searchIssues: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const link = (over: Partial<IssueLink> = {}): IssueLink => ({id: 'i2', key: 'ABC-2', title: 'Pour concrete', status_name: 'Todo', status_category: 'unstarted', ...over});
const found = {id: 'i4', project_id: 'p1', number: 4, title: 'Order steel', status_id: 's'} as Issue;
const project = {id: 'p1', identifier: 'ABC'} as Project;

beforeEach(() => {
    jest.clearAllMocks();
    mocked.getIssueBlocks.mockResolvedValue({blocked_by: [link()], blocking: [link({id: 'i3', key: 'ABC-3', title: 'Paint'})]});
    mocked.searchIssues.mockResolvedValue([found]);
});

const show = () => render(
    <IssueBlocks
        issueId='i1'
        teamId='t1'
        projects={[project]}
    />,
);

const pick = async () => {
    fireEvent.click(screen.getByRole('button', {name: 'Add blocker'}));
    const box = screen.getByRole('combobox');
    fireEvent.change(box, {target: {value: 'steel'}});
    fireEvent.click(await screen.findByRole('option', {name: /Order steel/}));
    await act(async () => {});
};

test('lists both directions; only a blocker can be removed', async () => {
    mocked.removeIssueBlock.mockResolvedValue(undefined);
    show();
    expect(await screen.findByText('ABC-2 Pour concrete')).toBeTruthy();
    expect(screen.getByText('ABC-3 Paint')).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Remove blocker ABC-3'})).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole('button', {name: 'Remove blocker ABC-2'})));
    expect(mocked.removeIssueBlock).toHaveBeenCalledWith('i1', 'i2');
    expect(mocked.getIssueBlocks).toHaveBeenCalledTimes(2);
});

test('search appears only after Add blocker, and picking adds the link', async () => {
    mocked.addIssueBlock.mockResolvedValue(undefined);
    show();
    await screen.findByText('ABC-2 Pour concrete');
    expect(screen.queryByRole('combobox')).toBeNull();
    await pick();
    expect(mocked.addIssueBlock).toHaveBeenCalledWith('i1', 'i4');
    expect(screen.queryByRole('combobox')).toBeNull();
});

test('a refused loop shows the server message', async () => {
    mocked.addIssueBlock.mockRejectedValue(new client.ApiError('this would make a loop', 400));
    show();
    await screen.findByText('ABC-2 Pour concrete');
    await pick();
    expect(screen.getByRole('alert').textContent).toBe('this would make a loop');
});

test('refetches on an event for this issue', async () => {
    show();
    await screen.findByText('ABC-2 Pour concrete');
    mocked.getIssueBlocks.mockResolvedValue({blocked_by: [], blocking: []});
    await act(async () => issueWsHandlers['custom_com.stickypigeon.workbench_issue_detail_changed']({data: {issue_id: 'i1'}}));
    expect(screen.queryByText('ABC-2 Pour concrete')).toBeNull();
});

test('a failed first load shows plain text with Retry', async () => {
    mocked.getIssueBlocks.mockRejectedValueOnce(new Error('boom'));
    show();
    const retry = await screen.findByRole('button', {name: 'Retry dependencies'});
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => fireEvent.click(retry));
    expect(screen.getByText('ABC-2 Pour concrete')).toBeTruthy();
});

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetState} from '../store';
import type {Issue, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
    getIssueByKey: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const mkProject = (id: string, identifier: string): Project => ({id, team_id: 't', identifier, name: `Proj ${identifier}`, description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const projA = mkProject('pa', 'AAA');
const projB = mkProject('pb', 'BBB');
const issue: Issue = {id: 'i9', project_id: 'pb', number: 9, title: 'Deep issue', description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};

function setSearch(search: string) {
    window.history.pushState({}, '', `/pigeon-loft/tracker${search}`);
}

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    setSearch('');
    setHostStore({getState: () => ({entities: {teams: {currentTeamId: 't'}, users: {currentUserId: 'me'}}}), subscribe: () => () => {}});
    mocked.listProjects.mockResolvedValue([projA, projB]);
    mocked.getProject.mockImplementation(async (id) => ({project: id === 'pa' ? projA : projB, statuses: [{id: 's', project_id: id, name: 'Todo', category: 'unstarted', color: '#fff', sort_order: 0}]}));
    mocked.listIssues.mockImplementation(async (id) => (id === 'pb' ? [issue] : []));
    mocked.getIssueByKey.mockResolvedValue(issue);
});
afterEach(() => {
    setHostStore(null);
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
    setSearch('');
});

const aside = () => screen.findByRole('complementary', {name: 'Issue details'});

test('?issue=KEY on mount selects the project and opens the aside', async () => {
    setSearch('?issue=BBB-9');
    render(<TrackerMain/>);
    const a = await aside();
    expect(a.textContent).toContain('BBB-9');
    expect(mocked.getIssueByKey).toHaveBeenCalledWith('t', 'BBB-9');
    expect(screen.getByRole('heading', {level: 2}).textContent).toContain('Proj BBB');
});

test('an unknown key shows a dismissible inline error', async () => {
    setSearch('?issue=ZZZ-5');
    mocked.getIssueByKey.mockRejectedValue(new client.ApiError('nope', 404));
    render(<TrackerMain/>);
    expect((await screen.findByText(/Issue ZZZ-5 not found/)).textContent).toContain('Issue ZZZ-5 not found');
    fireEvent.click(screen.getByRole('button', {name: 'Dismiss'}));
    expect(screen.queryByText(/not found/)).toBeNull();
    expect(screen.queryByRole('complementary')).toBeNull();
});

test.each(['?issue=bbb-9', '?issue=B-9', '?issue=BBB-0', '?issue=BBB-09', '?issue=BBB-', '?issue=', '?issue=BBBBBB-1', '?issue=BBB-1234567890123456789', '?x=1'])('malformed %s is ignored', async (search) => {
    setSearch(search);
    render(<TrackerMain/>);
    await screen.findByRole('heading', {level: 2});
    expect(mocked.getIssueByKey).not.toHaveBeenCalled();
    expect(screen.queryByRole('complementary')).toBeNull();
});

test('uses the host browserHistory.listen when present and reopens after close', async () => {
    let cb: () => void = () => {};
    const unlisten = jest.fn();
    (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {listen: (fn: () => void) => {
        cb = fn;
        return unlisten;
    }}};
    const {unmount} = render(<TrackerMain/>);
    await screen.findByRole('heading', {level: 2});
    expect(mocked.getIssueByKey).not.toHaveBeenCalled();
    setSearch('?issue=BBB-9');
    act(() => cb());
    await aside();
    fireEvent.click(screen.getByRole('button', {name: 'Close'}));
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
    act(() => cb());
    await aside();
    unmount();
    expect(unlisten).toHaveBeenCalled();
});

test('falls back to popstate without WebappUtils', async () => {
    render(<TrackerMain/>);
    await screen.findByRole('heading', {level: 2});
    setSearch('?issue=BBB-9');
    act(() => {
        window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await aside();
});

test('a non-404 failure shows its message', async () => {
    setSearch('?issue=BBB-9');
    mocked.getIssueByKey.mockRejectedValue(new Error('network down'));
    render(<TrackerMain/>);
    expect(await screen.findByText(/network down/)).toBeTruthy();
});

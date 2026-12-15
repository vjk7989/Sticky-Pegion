// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import IssueAside from './issue_aside';

import * as client from '../client';
import {dispatch, resetState} from '../store';
import type {Backlink, Issue, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getProject: jest.fn(),
    getBacklinks: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const mkIssue = (id: string, n: number): Issue => ({id, project_id: 'p', number: n, title: `Issue ${id}`, description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});
const teams = {t: {name: 'loft'}, u: {name: 'my team/ü'}};
const post = (id: string, extra: Partial<Extract<Backlink, {kind: 'post'}>> = {}): Backlink => ({kind: 'post', post_id: id, channel_id: 'c', team_id: 't', snippet: `snippet ${id}`, create_at: 1, ...extra});
const issueLink: Backlink = {kind: 'issue', issue_id: 'i2', key: 'TSK-2', title: 'Other issue', create_at: 1};

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((res) => {
        resolve = res;
    });
    return {promise, resolve};
};

function renderAside(issueId = 'i1') {
    return render(
        <IssueAside
            project={project}
            issueId={issueId}
            currentUserId='me'
            currentTeamId='t'
            teams={teams}
            onClose={() => {}}
        />,
    );
}

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    dispatch({type: 'issuesLoaded', issues: [mkIssue('i1', 1), mkIssue('i2', 2)]});
    mocked.getProject.mockResolvedValue({project, statuses: []});
    mocked.getBacklinks.mockResolvedValue([]);
});
afterEach(() => {
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
});

const list = () => screen.findByRole('list', {name: 'Mentioned in'});

test('renders post and issue entries with the right hrefs and a count', async () => {
    mocked.getBacklinks.mockResolvedValue([post('p1'), issueLink]);
    renderAside();
    const ul = await list();
    expect(mocked.getBacklinks).toHaveBeenCalledWith('i1');
    expect(screen.getByText('Mentioned in (2)')).toBeTruthy();
    const links = within(ul).getAllByRole('link');
    expect(links[0].getAttribute('href')).toBe('/loft/pl/p1');
    expect(links[0].textContent).toBe('snippet p1');
    expect(links[1].getAttribute('href')).toBe('/loft/tracker?issue=TSK-2');
    expect(links[1].textContent).toBe('TSK-2Other issue');
});

test('team names are URL-encoded and post links use the post team', async () => {
    mocked.getBacklinks.mockResolvedValue([post('p1', {team_id: 'u'}), post('p2', {team_id: 'unknown'})]);
    renderAside();
    const links = within(await list()).getAllByRole('link');
    expect(links[0].getAttribute('href')).toBe(`/${encodeURIComponent('my team/ü')}/pl/p1`);
    expect(links[1].getAttribute('href')).toBe('/loft/pl/p2'); // unknown team falls back to the current team
});

test('snippet HTML renders as text', async () => {
    mocked.getBacklinks.mockResolvedValue([post('p1', {snippet: '<img src=x onerror=alert(1)><b>bold</b>'})]);
    renderAside();
    const ul = await list();
    expect(ul.querySelector('img')).toBeNull();
    expect(ul.querySelector('b')).toBeNull();
    expect(ul.textContent).toContain('<b>bold</b>');
});

test('shows Loading… and then hides the section entirely when empty', async () => {
    const d = deferred<Backlink[]>();
    mocked.getBacklinks.mockReturnValue(d.promise);
    renderAside();
    expect(screen.getByText('Loading…')).toBeTruthy();
    await act(async () => d.resolve([]));
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.queryByText(/Mentioned in/)).toBeNull();
    expect(screen.queryByRole('list', {name: 'Mentioned in'})).toBeNull();
});

test('an error shows a message with Retry, which reloads', async () => {
    mocked.getBacklinks.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce([post('p1')]);
    renderAside();
    expect(await screen.findByText(/Could not load mentions/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
    await list();
    expect(mocked.getBacklinks).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/Could not load mentions/)).toBeNull();
});

test('switching issues quickly drops the stale response', async () => {
    const first = deferred<Backlink[]>();
    const second = deferred<Backlink[]>();
    mocked.getBacklinks.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const {rerender} = renderAside('i1');
    rerender(
        <IssueAside
            key='i2'
            project={project}
            issueId='i2'
            currentUserId='me'
            currentTeamId='t'
            teams={teams}
            onClose={() => {}}
        />,
    );
    await act(async () => second.resolve([post('new')]));
    await act(async () => first.resolve([post('stale')]));
    const ul = await list();
    expect(ul.textContent).toContain('snippet new');
    expect(ul.textContent).not.toContain('snippet stale');
});

test('unmount mid-request logs no warning', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const d = deferred<Backlink[]>();
    mocked.getBacklinks.mockReturnValue(d.promise);
    const {unmount} = renderAside();
    unmount();
    await act(async () => d.resolve([post('p1')]));
    expect(errSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
});

test('click uses browserHistory.push with preventDefault; modified clicks fall through', async () => {
    const push = jest.fn();
    (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
    mocked.getBacklinks.mockResolvedValue([post('p1')]);
    renderAside();
    const link = within(await list()).getByRole('link');
    expect(fireEvent.click(link)).toBe(false); // default prevented
    expect(push).toHaveBeenCalledWith('/loft/pl/p1');
    push.mockClear();
    expect(fireEvent.click(link, {ctrlKey: true})).toBe(true);
    expect(push).not.toHaveBeenCalled();
});

test('without browserHistory the href is left to the browser', async () => {
    mocked.getBacklinks.mockResolvedValue([post('p1')]);
    renderAside();
    const link = within(await list()).getByRole('link');
    link.addEventListener('click', (e) => e.preventDefault()); // keep jsdom from navigating
    await waitFor(() => expect(link.getAttribute('href')).toBe('/loft/pl/p1'));
});

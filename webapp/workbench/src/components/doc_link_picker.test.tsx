// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import DocLinkPicker from './doc_link_picker';

import * as client from '../client';
import {dispatch, resetState} from '../store';
import type {DocMeta, Issue, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    searchIssues: jest.fn(),
    listProjects: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
const doc = (id: string, title: string): DocMeta => ({id, teamspace_id: 'ts', team_id: 't', parent_id: '', title, is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1});
const issue = (n: number, title: string, projectId = 'p'): Issue => ({id: `i${n}`, project_id: projectId, number: n, title, description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: n, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0});

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((res) => {
        resolve = res;
    });
    return {promise, resolve};
};

beforeEach(() => {
    jest.useFakeTimers();
    jest.resetAllMocks();
    resetState();
    dispatch({type: 'projectsLoaded', projects: [project]});
    mocked.searchIssues.mockResolvedValue([]);
});
afterEach(() => jest.useRealTimers());

function setup(docs: DocMeta[] = [doc('d1', 'Roadmap'), doc('d2', 'Road trip')]) {
    const onPick = jest.fn();
    const onClose = jest.fn();
    render(
        <DocLinkPicker
            teamId='t'
            teamName='pigeon loft'
            docs={docs}
            onPick={onPick}
            onClose={onClose}
        />,
    );
    return {onPick, onClose};
}

const input = () => screen.getByRole('textbox') as HTMLInputElement;
const type = (v: string) => fireEvent.change(input(), {target: {value: v}});
const tick = async (ms = 250) => {
    await act(async () => {
        jest.advanceTimersByTime(ms);
    });
};

test('docs are filtered by title on the client, at most 10, and pick with a team-scoped href', () => {
    const many = Array.from({length: 15}, (_, i) => doc(`d${i}`, `Plan ${i}`));
    const {onPick} = setup([...many, doc('x', 'Other')]);
    type('plan');
    const group = screen.getByRole('group', {name: 'Docs'});
    expect(within(group).getAllByRole('button')).toHaveLength(10);
    fireEvent.click(within(group).getByRole('button', {name: 'Plan 3'}));
    expect(onPick).toHaveBeenCalledWith({href: '/pigeon%20loft/docs?doc=d3', text: 'Plan 3'});
});

test('issue results come from a debounced search and link by KEY', async () => {
    mocked.searchIssues.mockResolvedValue([issue(12, 'Fix login')]);
    const {onPick} = setup();
    type('log');
    await tick(249);
    expect(mocked.searchIssues).not.toHaveBeenCalled();
    await tick(1);
    expect(mocked.searchIssues).toHaveBeenCalledTimes(1);
    expect(mocked.searchIssues).toHaveBeenCalledWith('t', 'log', 0, 10);
    fireEvent.click(within(screen.getByRole('group', {name: 'Issues'})).getByRole('button', {name: 'TSK-12 Fix login'}));
    expect(onPick).toHaveBeenCalledWith({href: '/pigeon%20loft/tracker?issue=TSK-12', text: 'TSK-12'});
});

test('the newest issue search wins over a late older one', async () => {
    const first = deferred<Issue[]>();
    mocked.searchIssues.mockReturnValueOnce(first.promise).mockResolvedValueOnce([issue(2, 'new')]);
    setup();
    type('a');
    await tick();
    type('ab');
    await tick();
    await act(async () => first.resolve([issue(1, 'old')]));
    expect(screen.queryByText('TSK-1 old')).toBeNull();
    expect(screen.getByText('TSK-2 new')).toBeTruthy();
});

test('an issue whose project is unknown is not offered (no key to link)', async () => {
    mocked.searchIssues.mockResolvedValue([issue(5, 'orphan', 'gone')]);
    setup();
    type('o');
    await tick();
    expect(screen.queryByText(/orphan/)).toBeNull();
});

test('an http(s) URL is offered and inserted as typed', () => {
    const {onPick} = setup();
    type('  https://example.com/a?b=1#c ');
    fireEvent.click(screen.getByRole('button', {name: 'Link to https://example.com/a?b=1#c'}));
    expect(onPick).toHaveBeenCalledWith({href: 'https://example.com/a?b=1#c', text: 'https://example.com/a?b=1#c'});
});

test.each([`${'java'}script:alert(1)`, 'ftp://x.y', 'example.com', 'https://has space.com'])('%s is not offered as a URL', (v) => {
    setup();
    type(v);
    expect(screen.queryByRole('group', {name: 'URL'})).toBeNull();
});

test('Enter picks the first result; with none, nothing happens', () => {
    const {onPick} = setup();
    type('road');
    fireEvent.keyDown(input(), {key: 'Enter'});
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({text: 'Roadmap'}));
    onPick.mockClear();
    type('zzzz');
    fireEvent.keyDown(input(), {key: 'Enter'});
    expect(onPick).not.toHaveBeenCalled();
    expect(screen.getByText('No matches')).toBeTruthy();
});

test('Esc closes, the input is focused on open, and a blank query shows nothing', () => {
    const {onClose} = setup();
    expect(document.activeElement).toBe(input());
    expect(screen.queryByRole('group')).toBeNull();
    fireEvent.keyDown(input(), {key: 'Escape'});
    expect(onClose).toHaveBeenCalledTimes(1);
});

test('HTML in a title renders as text', () => {
    setup([doc('d1', '<img src=x onerror=alert(1)>')]);
    type('img');
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
});

test('projects are loaded once when the tracker store has none for the team', () => {
    resetState();
    mocked.listProjects.mockResolvedValue([project]);
    setup();
    expect(mocked.listProjects).toHaveBeenCalledWith('t');
});

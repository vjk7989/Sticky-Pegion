// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetState} from '../store';
import type {Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listProjects: jest.fn(),
    createProject: jest.fn(),
    getProject: jest.fn(),
    listIssues: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const proj = (id: string, team: string, identifier: string, name: string): Project => ({
    id,
    team_id: team,
    identifier,
    name,
    description: '',
    seq: 0,
    created_by: 'u',
    create_at: 1,
    update_at: 1,
    delete_at: 0,
});

function fakeHostStore(initial: string) {
    let teamId = initial;
    const listeners = new Set<() => void>();
    return {
        getState: () => ({entities: {teams: {currentTeamId: teamId}}}),
        subscribe: (l: () => void) => {
            listeners.add(l);
            return () => listeners.delete(l);
        },
        setTeam: (id: string) => {
            teamId = id;
            listeners.forEach((l) => l());
        },
    };
}

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    mocked.getProject.mockResolvedValue({project: {} as Project, statuses: []});
    mocked.listIssues.mockResolvedValue([]);
});

afterEach(() => setHostStore(null));

test('loads the current team projects on mount and selects the first', async () => {
    setHostStore(fakeHostStore('t1'));
    mocked.listProjects.mockResolvedValue([proj('p2', 't1', 'BBB', 'Beta'), proj('p1', 't1', 'AAA', 'Alpha')]);

    render(<TrackerMain/>);

    await screen.findByRole('heading', {name: /Alpha/});
    expect(mocked.listProjects).toHaveBeenCalledWith('t1');
    expect(screen.getByRole('button', {name: /^(?!Manage).*Alpha/}).getAttribute('aria-current')).toBe('page');
});

test('shows the empty state when the team has no projects', async () => {
    setHostStore(fakeHostStore('t1'));
    mocked.listProjects.mockResolvedValue([]);

    render(<TrackerMain/>);

    await screen.findByText('Create your first project');
});

test('does not list other teams projects from the shared store', async () => {
    setHostStore(fakeHostStore('t1'));
    mocked.listProjects.mockResolvedValue([proj('p1', 't1', 'AAA', 'Mine'), proj('p9', 't2', 'ZZZ', 'Theirs')]);

    render(<TrackerMain/>);

    await screen.findByRole('heading', {name: /Mine/});
    expect(screen.queryByText('Theirs')).toBeNull();
});

test('shows a load error', async () => {
    setHostStore(fakeHostStore('t1'));
    mocked.listProjects.mockRejectedValue(new Error('boom'));

    render(<TrackerMain/>);

    expect((await screen.findByRole('alert')).textContent).toBe('boom');
});

test('does not load without a team', () => {
    setHostStore(fakeHostStore(''));

    render(<TrackerMain/>);

    expect(mocked.listProjects).not.toHaveBeenCalled();
});

test('team change reloads and shows only the new team', async () => {
    const host = fakeHostStore('t1');
    setHostStore(host);
    mocked.listProjects.mockImplementation(async (t) => (t === 't1' ? [proj('p1', 't1', 'AAA', 'One')] : [proj('p2', 't2', 'BBB', 'Two')]));

    render(<TrackerMain/>);
    await screen.findByRole('heading', {name: /One/});

    act(() => host.setTeam('t2'));

    await screen.findByRole('heading', {name: /Two/});
    expect(mocked.listProjects).toHaveBeenLastCalledWith('t2');
    expect(screen.queryByRole('heading', {name: /One/})).toBeNull();
});

async function openModal() {
    mocked.listProjects.mockResolvedValue([]);
    render(<TrackerMain/>);
    await screen.findByText('Create your first project');
    fireEvent.click(screen.getAllByRole('button', {name: 'New project'})[0]);
    return screen.getByRole('dialog');
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});

test('creating a project calls the client, selects it and closes the modal', async () => {
    setHostStore(fakeHostStore('t1'));
    mocked.createProject.mockResolvedValue(proj('p1', 't1', 'TSK', 'Sticky Pigeon'));
    await openModal();

    type('Identifier', 'tsk');
    expect((screen.getByLabelText('Identifier') as HTMLInputElement).value).toBe('TSK');
    type('Name', '  Sticky Pigeon ');
    type('Description', 'd');
    fireEvent.click(screen.getByRole('button', {name: 'Create project'}));

    await screen.findByRole('heading', {name: /Sticky Pigeon/});
    expect(mocked.createProject).toHaveBeenCalledWith('t1', {identifier: 'TSK', name: 'Sticky Pigeon', description: 'd'});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', {name: /^(?!Manage).*Sticky Pigeon/}).getAttribute('aria-current')).toBe('page');
});

test('client-side validation blocks the request', async () => {
    setHostStore(fakeHostStore('t1'));
    await openModal();

    type('Identifier', 'a');
    fireEvent.click(screen.getByRole('button', {name: 'Create project'}));

    expect(screen.getByText('Identifier must be 2-5 letters (A-Z).')).toBeTruthy();
    expect(screen.getByText('Name is required.')).toBeTruthy();
    expect(mocked.createProject).not.toHaveBeenCalled();
});

test.each(['A', 'ABCDE', 'ab1'])('identifier %j: letters only, then validity matches the server rule', async (id) => {
    setHostStore(fakeHostStore('t1'));
    mocked.createProject.mockResolvedValue(proj('p1', 't1', 'ABCDE', 'N'));
    await openModal();

    type('Identifier', id);
    type('Name', 'N');
    fireEvent.click(screen.getByRole('button', {name: 'Create project'}));

    if ((/^[A-Z]{2,5}$/).test(id.replace(/[^A-Za-z]/g, '').toUpperCase())) {
        await waitFor(() => expect(mocked.createProject).toHaveBeenCalled());
    } else {
        expect(screen.getByText('Identifier must be 2-5 letters (A-Z).')).toBeTruthy();
        expect(mocked.createProject).not.toHaveBeenCalled();
    }
});

test('shows the server error inline and keeps the modal open', async () => {
    setHostStore(fakeHostStore('t1'));
    mocked.createProject.mockRejectedValue(new client.ApiError('conflict: identifier "TSK" already used in this team', 409));
    await openModal();

    type('Identifier', 'TSK');
    type('Name', 'N');
    fireEvent.click(screen.getByRole('button', {name: 'Create project'}));

    expect((await screen.findByRole('alert')).textContent).toContain('already used');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect((screen.getByRole('button', {name: 'Create project'}) as HTMLButtonElement).disabled).toBe(false);
});

test('cancel closes the modal without a request', async () => {
    setHostStore(fakeHostStore('t1'));
    await openModal();

    fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocked.createProject).not.toHaveBeenCalled();
});

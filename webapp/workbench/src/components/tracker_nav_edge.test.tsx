// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import TrackerMain, {setHostStore} from './tracker_main';

import * as client from '../client';
import {pluginId} from '../manifest';
import {getState, resetState, wsHandlers} from '../store';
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
            return () => {
                listeners.delete(l);
            };
        },
        setTeam: (id: string) => {
            teamId = id;
            listeners.forEach((l) => l());
        },
    };
}

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

const navNames = () => Array.from(screen.getByRole('navigation', {name: 'Projects'}).querySelectorAll('button')).map((b) => b.textContent);
const activeNav = () => screen.getByRole('navigation', {name: 'Projects'}).querySelector('[aria-current="page"]');
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
const createButton = () => screen.getByRole('button', {name: 'Create project'}) as HTMLButtonElement;

async function openModal() {
    render(<TrackerMain/>);
    await screen.findByText('Create your first project');
    fireEvent.click(screen.getAllByRole('button', {name: 'New project'})[0]);
    return screen.getByRole('dialog');
}

beforeEach(() => {
    jest.resetAllMocks();
    resetState();
    mocked.getProject.mockResolvedValue({project: {} as Project, statuses: []});
    mocked.listIssues.mockResolvedValue([]);
});

afterEach(() => setHostStore(null));

describe('team source and loading', () => {
    test('reads the team id from entities.teams.currentTeamId', async () => {
        setHostStore(fakeHostStore('team-x'));
        mocked.listProjects.mockResolvedValue([]);

        render(<TrackerMain/>);

        await screen.findByText('Create your first project');
        expect(mocked.listProjects).toHaveBeenCalledTimes(1);
        expect(mocked.listProjects).toHaveBeenCalledWith('team-x');
    });

    test('switching to an empty team does not call listProjects and shows the empty state', async () => {
        const host = fakeHostStore('t1');
        setHostStore(host);
        mocked.listProjects.mockResolvedValue([proj('p1', 't1', 'AAA', 'One')]);
        render(<TrackerMain/>);
        await screen.findByRole('heading', {name: /One/});

        act(() => host.setTeam(''));

        expect(mocked.listProjects).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Create your first project')).toBeTruthy();
        expect(screen.queryByText('One')).toBeNull();
    });

    test('a host store notification without a team change does not reload', async () => {
        const host = fakeHostStore('t1');
        setHostStore(host);
        mocked.listProjects.mockResolvedValue([]);
        render(<TrackerMain/>);
        await screen.findByText('Create your first project');

        act(() => host.setTeam('t1'));

        expect(mocked.listProjects).toHaveBeenCalledTimes(1);
    });

    test('nav renders identifier badge and name; only the active item has aria-current', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([proj('p1', 't1', 'AAA', 'Alpha'), proj('p2', 't1', 'BBB', 'Beta')]);
        render(<TrackerMain/>);
        await screen.findByRole('heading', {name: /Alpha/});

        const beta = screen.getByRole('button', {name: /^(?!Manage).*Beta/});
        expect(beta.querySelectorAll('span')[0].textContent).toBe('BBB');
        expect(beta.querySelectorAll('span')[1].textContent).toBe('Beta');
        expect(beta.hasAttribute('aria-current')).toBe(false);

        fireEvent.click(beta);

        expect(beta.getAttribute('aria-current')).toBe('page');
        expect(screen.getByRole('button', {name: /^(?!Manage).*Alpha/}).hasAttribute('aria-current')).toBe(false);
        expect(screen.getByRole('heading', {name: /Beta/})).toBeTruthy();
        expect(screen.getAllByRole('button', {name: 'New project'}).length).toBeGreaterThanOrEqual(1);
    });

    test('selection resets to the first project after leaving and returning to a team', async () => {
        const host = fakeHostStore('t1');
        setHostStore(host);
        mocked.listProjects.mockImplementation(async (t) => (t === 't1' ? [proj('p1', 't1', 'AAA', 'Alpha'), proj('p2', 't1', 'BBB', 'Beta')] : []));
        render(<TrackerMain/>);
        await screen.findByRole('heading', {name: /Alpha/});
        fireEvent.click(screen.getByRole('button', {name: /^(?!Manage).*Beta/}));
        expect(screen.getByRole('heading', {name: /Beta/})).toBeTruthy();

        act(() => host.setTeam('t2'));
        await screen.findByText('Create your first project');
        act(() => host.setTeam('t1'));

        await screen.findByRole('heading', {name: /Alpha/});
        expect(activeNav()?.textContent).toContain('Alpha');
    });
});

describe('race: team switch while listProjects is pending', () => {
    test('late old-team response does not show old projects nor override the new team selection', async () => {
        const host = fakeHostStore('t1');
        setHostStore(host);
        const t1 = deferred<Project[]>();
        const t2 = deferred<Project[]>();
        mocked.listProjects.mockImplementation((t) => (t === 't1' ? t1.promise : t2.promise));
        render(<TrackerMain/>);

        act(() => host.setTeam('t2'));
        await act(async () => t2.resolve([proj('p3', 't2', 'CCC', 'Charlie'), proj('p4', 't2', 'DDD', 'Delta')]));
        await screen.findByRole('heading', {name: /Charlie/});
        fireEvent.click(screen.getByRole('button', {name: /^(?!Manage).*Delta/}));

        await act(async () => t1.resolve([proj('p1', 't1', 'AAA', 'Aardvark')]));

        expect(screen.queryByText('Aardvark')).toBeNull();
        expect(screen.getByRole('heading', {name: /Delta/})).toBeTruthy();
        expect(activeNav()?.textContent).toContain('Delta');

        // The cancelled response is not dispatched into the shared store either.
        expect(getState().projects.map((p) => p.id)).not.toContain('p1');
    });

    test('late old-team failure does not raise an alert for the new team', async () => {
        const host = fakeHostStore('t1');
        setHostStore(host);
        const t1 = deferred<Project[]>();
        mocked.listProjects.mockImplementation((t) => (t === 't1' ? t1.promise : Promise.resolve([])));
        render(<TrackerMain/>);

        act(() => host.setTeam('t2'));
        await screen.findByText('Create your first project');
        await act(async () => t1.reject(new Error('old team failed')));

        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a load error is cleared on team change', async () => {
        const host = fakeHostStore('t1');
        setHostStore(host);
        mocked.listProjects.mockImplementation((t) => (t === 't1' ? Promise.reject(new Error('boom')) : Promise.resolve([])));
        render(<TrackerMain/>);
        await screen.findByRole('alert');

        act(() => host.setTeam('t2'));

        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    });
});

describe('race: create in flight, then team switch', () => {
    test('the old-team project does not appear in the new team and the dialog closes', async () => {
        const host = fakeHostStore('t1');
        setHostStore(host);
        mocked.listProjects.mockImplementation(async (t) => (t === 't2' ? [proj('p3', 't2', 'CCC', 'Charlie')] : []));
        const created = deferred<Project>();
        mocked.createProject.mockReturnValue(created.promise);
        await openModal();
        type('Identifier', 'NEW');
        type('Name', 'Newbie');
        fireEvent.click(createButton());
        expect(mocked.createProject).toHaveBeenCalledWith('t1', expect.objectContaining({identifier: 'NEW'}));

        act(() => host.setTeam('t2'));
        await screen.findByRole('heading', {name: /Charlie/});
        await act(async () => created.resolve(proj('pN', 't1', 'NEW', 'Newbie')));

        expect(screen.queryByText('Newbie')).toBeNull();
        expect(screen.getByRole('heading', {name: /Charlie/})).toBeTruthy();
        expect(activeNav()?.textContent).toContain('Charlie');
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('an open (unsubmitted) dialog does not create in the new team after a team switch', async () => {
        // Finding probe: `creating` is not reset on team change, so the dialog survives the switch and
        // submits against whatever team is current at click time.
        const host = fakeHostStore('t1');
        setHostStore(host);
        mocked.listProjects.mockResolvedValue([]);
        mocked.createProject.mockResolvedValue(proj('pN', 't2', 'NEW', 'N'));
        await openModal();

        act(() => host.setTeam('t2'));

        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('create: submission guard', () => {
    test('double click on Create project calls createProject once', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        mocked.createProject.mockReturnValue(new Promise(() => {}));
        await openModal();
        type('Identifier', 'ABC');
        type('Name', 'N');

        fireEvent.click(createButton());
        fireEvent.click(createButton());

        expect(mocked.createProject).toHaveBeenCalledTimes(1);
        expect(createButton().disabled).toBe(true);
        expect((screen.getByRole('button', {name: 'Cancel'}) as HTMLButtonElement).disabled).toBe(true);
    });

    test('two submit events (Enter twice) call createProject once', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        mocked.createProject.mockReturnValue(new Promise(() => {}));
        const dialog = await openModal();
        type('Identifier', 'ABC');
        type('Name', 'N');

        fireEvent.submit(dialog);
        fireEvent.submit(dialog);

        expect(mocked.createProject).toHaveBeenCalledTimes(1);
    });

    test('no team: the New project buttons are hidden and createProject is never called', async () => {
        setHostStore(fakeHostStore(''));
        mocked.listProjects.mockResolvedValue([]);
        render(<TrackerMain/>);
        await screen.findByText('Create your first project');

        expect(screen.queryByRole('button', {name: 'New project'})).toBeNull();
        expect(mocked.createProject).not.toHaveBeenCalled();
    });
});

describe('create: identifier sanitizing', () => {
    test.each([
        ['ab', 'AB', true],
        ['ab1', 'AB', true],
        ['a b', 'AB', true],
        [' ab', 'AB', true],
        ['é', '', false],
        ['abé', 'AB', true],
        ['a', 'A', false],
        ['abcde', 'ABCDE', true],
    ])('input %j becomes %j, valid=%s', async (input, shown, valid) => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        mocked.createProject.mockReturnValue(new Promise(() => {}));
        await openModal();

        type('Identifier', input);
        type('Name', 'N');
        expect((screen.getByLabelText('Identifier') as HTMLInputElement).value).toBe(shown);
        fireEvent.click(createButton());

        if (valid) {
            expect(mocked.createProject).toHaveBeenCalledWith('t1', expect.objectContaining({identifier: shown}));
        } else {
            expect(screen.getByText('Identifier must be 2-5 letters (A-Z).')).toBeTruthy();
            expect(mocked.createProject).not.toHaveBeenCalled();
        }
    });

    test('identifier input carries maxLength 5', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        await openModal();

        expect((screen.getByLabelText('Identifier') as HTMLInputElement).maxLength).toBe(5);
    });

    test('ß is dropped (not uppercased to SS): non-ASCII letters never enter the identifier', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        await openModal();

        type('Identifier', 'ß');
        expect((screen.getByLabelText('Identifier') as HTMLInputElement).value).toBe('');
    });

    test('ß inside an identifier is dropped (abcdß -> ABCD)', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        await openModal();

        type('Identifier', 'abcdß');
        expect((screen.getByLabelText('Identifier') as HTMLInputElement).value).toBe('ABCD');
    });
});

describe('create: name rules (server: TrimSpace, 1-128 runes)', () => {
    async function submitName(name: string) {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        mocked.createProject.mockReturnValue(new Promise(() => {}));
        await openModal();
        type('Identifier', 'ABC');
        type('Name', name);
        fireEvent.click(createButton());
    }

    test('name of only spaces is rejected', async () => {
        await submitName('    \t ');
        expect(screen.getByText('Name is required.')).toBeTruthy();
        expect(mocked.createProject).not.toHaveBeenCalled();
    });

    test('128 ASCII characters is accepted', async () => {
        await submitName('a'.repeat(128));
        expect(mocked.createProject).toHaveBeenCalledWith('t1', expect.objectContaining({name: 'a'.repeat(128)}));
    });

    test('129 ASCII characters is rejected', async () => {
        await submitName('a'.repeat(129));
        expect(screen.getByText('Name must be at most 128 characters.')).toBeTruthy();
        expect(mocked.createProject).not.toHaveBeenCalled();
    });

    test('128 chars padded with spaces is accepted and sent trimmed', async () => {
        await submitName(`  ${'a'.repeat(128)}  `);
        expect(mocked.createProject).toHaveBeenCalledWith('t1', expect.objectContaining({name: 'a'.repeat(128)}));
    });

    test('128 emoji (256 UTF-16 units, 128 runes) is accepted like the server', async () => {
        const name = '\u{1F600}'.repeat(128);
        expect(name.length).toBe(256);
        await submitName(name);
        expect(mocked.createProject).toHaveBeenCalledWith('t1', expect.objectContaining({name}));
    });

    test('129 emoji is rejected', async () => {
        await submitName('\u{1F600}'.repeat(129));
        expect(screen.getByText('Name must be at most 128 characters.')).toBeTruthy();
        expect(mocked.createProject).not.toHaveBeenCalled();
    });
});

describe('create: dialog a11y', () => {
    test('Escape closes the dialog', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        const dialog = await openModal();

        fireEvent.keyDown(dialog, {key: 'Escape', code: 'Escape'});

        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('focus moves into the dialog on open', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        const dialog = await openModal();

        expect(dialog.contains(document.activeElement)).toBe(true);
    });

    test('focus returns to the trigger on close', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        render(<TrackerMain/>);
        await screen.findByText('Create your first project');
        const trigger = screen.getAllByRole('button', {name: 'New project'})[0];
        trigger.focus();
        fireEvent.click(trigger);

        // The user works inside the dialog, then cancels.
        const cancel = screen.getByRole('button', {name: 'Cancel'});
        cancel.focus();
        fireEvent.click(cancel);

        expect(document.activeElement).toBe(trigger);
    });
});

describe('create: server errors', () => {
    test('409 ApiError message is shown verbatim, dialog stays open, buttons re-enabled', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        mocked.createProject.mockRejectedValue(new client.ApiError('conflict: identifier "ABC" already used in this team', 409));
        await openModal();
        type('Identifier', 'ABC');
        type('Name', 'N');
        fireEvent.click(createButton());

        expect((await screen.findByRole('alert')).textContent).toBe('conflict: identifier "ABC" already used in this team');
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(createButton().disabled).toBe(false);
        expect(screen.queryByRole('heading', {name: /ABC/})).toBeNull();
    });

    test('HTML in a server error is rendered as text, not markup', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        const evil = '<img src=x onerror="window.__pwned=1">';
        mocked.createProject.mockRejectedValue(new client.ApiError(evil, 400));
        await openModal();
        type('Identifier', 'ABC');
        type('Name', 'N');
        fireEvent.click(createButton());

        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toBe(evil);
        expect(alert.querySelector('img')).toBeNull();
        expect(document.querySelector('img')).toBeNull();
    });

    test('HTML in a load error is rendered as text, not markup', async () => {
        setHostStore(fakeHostStore('t1'));
        const evil = '<img src=x onerror="window.__pwned=1">';
        mocked.listProjects.mockRejectedValue(new client.ApiError(evil, 500));
        render(<TrackerMain/>);

        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toBe(evil);
        expect(document.querySelector('img')).toBeNull();
    });

    test('a retry after a server error clears the old error and succeeds', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        mocked.createProject.
            mockRejectedValueOnce(new client.ApiError('conflict', 409)).
            mockResolvedValueOnce(proj('p1', 't1', 'ABD', 'N'));
        await openModal();
        type('Identifier', 'ABC');
        type('Name', 'N');
        fireEvent.click(createButton());
        await screen.findByRole('alert');

        type('Identifier', 'ABD');
        fireEvent.click(createButton());

        await screen.findByRole('heading', {name: /ABD/});
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('live project_created event', () => {
    const event = `custom_${pluginId}_project_created`;

    test('a project for the current team appears in the nav without reload', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([proj('p1', 't1', 'AAA', 'Alpha')]);
        render(<TrackerMain/>);
        await screen.findByRole('heading', {name: /Alpha/});

        act(() => wsHandlers[event]({data: {project: JSON.stringify(proj('p2', 't1', 'BBB', 'Beta'))}}));

        expect(screen.getByRole('button', {name: /^(?!Manage).*Beta/})).toBeTruthy();
        expect(activeNav()?.textContent).toContain('Alpha');
        expect(mocked.listProjects).toHaveBeenCalledTimes(1);
    });

    test('a project for another team does not appear', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([proj('p1', 't1', 'AAA', 'Alpha')]);
        render(<TrackerMain/>);
        await screen.findByRole('heading', {name: /Alpha/});

        act(() => wsHandlers[event]({data: {project: proj('p9', 't2', 'ZZZ', 'Theirs')}}));

        expect(screen.queryByText('Theirs')).toBeNull();
        expect(navNames().some((n) => n?.includes('Theirs'))).toBe(false);
    });

    test('an event on an empty team replaces the empty state and becomes selected', async () => {
        setHostStore(fakeHostStore('t1'));
        mocked.listProjects.mockResolvedValue([]);
        render(<TrackerMain/>);
        await screen.findByText('Create your first project');

        act(() => wsHandlers[event]({data: {project: proj('p1', 't1', 'AAA', 'Alpha')}}));

        expect(screen.getByRole('heading', {name: /Alpha/})).toBeTruthy();
        expect(screen.queryByText('Create your first project')).toBeNull();
    });
});

describe('host store missing or malformed', () => {
    test.each([
        ['null store', null],
        ['state undefined', {getState: () => undefined, subscribe: () => () => {}}],
        ['no entities', {getState: () => ({}), subscribe: () => () => {}}],
        ['no teams', {getState: () => ({entities: {}}), subscribe: () => () => {}}],
        ['no subscribe', {getState: () => ({entities: {teams: {}}})} as unknown as Parameters<typeof setHostStore>[0]],
    ])('%s: renders the team-less empty state without loading', (_label, store) => {
        setHostStore(store);

        render(<TrackerMain/>);

        expect(screen.getByText('Create your first project')).toBeTruthy();
        expect(mocked.listProjects).not.toHaveBeenCalled();
    });

    test('initialize(registry) without a store: the registered main component renders', () => {
        window.registerPlugin = jest.fn();

        // Shares React with Testing Library (isolateModules would load a second copy).
        const {Plugin} = require('../index') as typeof import('../index');
        const registerProduct = jest.fn();
        new Plugin().initialize({registerProduct});
        const Main = registerProduct.mock.calls[0][4] as React.ComponentType;

        render(<Main/>);

        expect(screen.getByText('Create your first project')).toBeTruthy();
        expect(mocked.listProjects).not.toHaveBeenCalled();
    });

    test('initialize(registry, store) wires the host store team into the main component', async () => {
        window.registerPlugin = jest.fn();
        const {Plugin} = require('../index') as typeof import('../index');
        const registerProduct = jest.fn();
        mocked.listProjects.mockResolvedValue([proj('p1', 'tz', 'AAA', 'Alpha')]);
        new Plugin().initialize({registerProduct}, fakeHostStore('tz'));
        const Main = registerProduct.mock.calls[0][4] as React.ComponentType;

        render(<Main/>);

        await screen.findByRole('heading', {name: /Alpha/});
        expect(mocked.listProjects).toHaveBeenCalledWith('tz');
    });
});

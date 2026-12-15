// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import DocsMain from './docs_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {getDocs, resetDocs} from '../docs_store';
import type {DocMeta, DocVersion, Teamspace} from '../types';

// The editor and aside have their own suites: stand-ins that expose their props.
jest.mock('./doc_editor', () => {
    const R = require('react');
    let mounts = 0;
    return {
        __esModule: true,
        default: function MockEditor({docId, teamId, teamName, userId, onToggleAside}: {docId: string; teamId: string; teamName: string; userId: string; onToggleAside: (t: string) => void}) {
            const instance = R.useRef(0);
            if (!instance.current) {
                mounts += 1;
                instance.current = mounts;
            }
            return R.createElement('div', {'data-testid': 'editor', 'data-doc': docId, 'data-team': teamId, 'data-team-name': teamName, 'data-user': userId, 'data-instance': instance.current},
                R.createElement('button', {onClick: () => onToggleAside('comments')}, 'toggle comments'),
                R.createElement('button', {onClick: () => onToggleAside('history')}, 'toggle history'));
        },
    };
});
const mockVersion: {v: unknown} = {v: null};
jest.mock('./doc_aside', () => {
    const R = require('react');
    return {
        __esModule: true,
        default: ({docId, tab, onTab, onClose, onRestore}: {docId: string; tab: string; onTab: (t: string) => void; onClose: () => void; onRestore: (v: unknown) => void}) =>
            R.createElement('aside', {'data-testid': 'aside', 'data-doc': docId, 'data-tab': tab},
                R.createElement('button', {onClick: () => onTab('links')}, 'tab links'),
                R.createElement('button', {onClick: onClose}, 'close aside'),
                R.createElement('button', {onClick: () => onRestore(mockVersion.v)}, 'restore version')),
    };
});

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listTeamDocs: jest.fn(),
    patchDoc: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const ts = (id: string): Teamspace => ({id, team_id: 't', name: id, description: '', created_by: 'u', create_at: 1, update_at: 1});
const doc = (id: string, over: Partial<DocMeta> = {}): DocMeta => ({id, teamspace_id: 'ts1', team_id: 't', parent_id: '', title: `Title ${id}`, is_template: false, sort_order: 0, version: 3, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});
const version: DocVersion = {id: 'v1', version: 1, title: 'Old title', created_by: 'u', create_at: 1, update_at: 1, content: {type: 'doc', content: ['old']}};

const TEAMS = {t: {name: 'pigeon-loft'}, u: {name: 'other'}}; // a stable reference, as the host store gives
let teamId = 't';
const listeners = new Set<() => void>();
const switchTeam = (id: string) => act(async () => {
    teamId = id;
    listeners.forEach((l) => l());
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
});

const setSearch = (search: string) => window.history.pushState({}, '', `/pigeon-loft/docs${search}`);
const flush = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
});
const editor = () => screen.queryByTestId('editor');

async function mount(search = '', docs: DocMeta[] = [doc('d1'), doc('d2')], spaces: Teamspace[] = [ts('ts1')]) {
    setSearch(search);
    mocked.listTeamDocs.mockResolvedValue({teamspaces: spaces, docs, starred: []});
    render(<DocsMain/>);
    await flush();
}

beforeEach(() => {
    jest.resetAllMocks();
    resetDocs();
    localStorage.clear();
    window.confirm = jest.fn(() => true);
    teamId = 't';
    listeners.clear();
    mockVersion.v = version;
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: teamId, teams: TEAMS}, users: {currentUserId: 'me'}}}),
        subscribe: (l) => {
            listeners.add(l);
            return () => listeners.delete(l);
        },
    });
});
afterEach(() => {
    setHostStore(null);
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
    setSearch('');
});

describe('loading and selection', () => {
    test('loads the docs store for the current team on mount and again on team change', async () => {
        await mount();
        expect(mocked.listTeamDocs).toHaveBeenCalledTimes(1);
        expect(mocked.listTeamDocs).toHaveBeenCalledWith('t');
        await switchTeam('u');
        expect(mocked.listTeamDocs).toHaveBeenLastCalledWith('u');
        expect(mocked.listTeamDocs).toHaveBeenCalledTimes(2);
    });

    test('does not load without a current team', async () => {
        teamId = '';
        await mount();
        expect(mocked.listTeamDocs).not.toHaveBeenCalled();
        expect(editor()).toBeNull();
    });

    test('?doc=<id> opens that doc in the editor with team, team name and user', async () => {
        await mount('?doc=d2');
        const ed = screen.getByTestId('editor');
        expect(ed.getAttribute('data-doc')).toBe('d2');
        expect(ed.getAttribute('data-team')).toBe('t');
        expect(ed.getAttribute('data-team-name')).toBe('pigeon-loft');
        expect(ed.getAttribute('data-user')).toBe('me');
    });

    test('selecting a doc in the navigator rewrites the URL without a history entry, and opens it', async () => {
        const replace = jest.fn((url: string) => window.history.replaceState({}, '', url));
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {listen: () => () => {}, replace}};
        await mount('?keep=1');
        const before = window.history.length;
        fireEvent.click(screen.getByRole('button', {name: 'Title d1'}));
        expect(replace).toHaveBeenCalledWith('/pigeon-loft/docs?keep=1&doc=d1');
        expect(window.history.length).toBe(before);
        expect(screen.getByTestId('editor').getAttribute('data-doc')).toBe('d1');
    });

    test('without host history the URL is rewritten with replaceState', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Title d2'}));
        expect(window.location.search).toBe('?doc=d2');
    });

    test('back/forward (popstate) changes the open doc', async () => {
        await mount('?doc=d1');
        setSearch('?doc=d2');
        await act(async () => {
            window.dispatchEvent(new PopStateEvent('popstate'));
        });
        expect(screen.getByTestId('editor').getAttribute('data-doc')).toBe('d2');
        setSearch('');
        await act(async () => {
            window.dispatchEvent(new PopStateEvent('popstate'));
        });
        expect(editor()).toBeNull();
    });

    test('a team switch drops the open doc and clears ?doc', async () => {
        await mount('?doc=d1');
        await switchTeam('u');
        expect(editor()).toBeNull();
        expect(window.location.search).toBe('');
    });

    test('the editor stays mounted when only the aside changes', async () => {
        await mount('?doc=d1');
        const instance = screen.getByTestId('editor').getAttribute('data-instance');
        fireEvent.click(screen.getByText('toggle comments'));
        expect(screen.getByTestId('editor').getAttribute('data-instance')).toBe(instance);
    });
});

describe('empty states', () => {
    test('no teamspaces: a Create a teamspace button opens the navigator input', async () => {
        await mount('', [], []);
        expect(screen.queryByText('Select or create a document')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Create a teamspace'}));
        expect(screen.getByRole('textbox', {name: 'New teamspace name'})).toBeTruthy();
    });

    test('teamspaces but no doc selected: Select or create a document', async () => {
        await mount();
        expect(screen.getByText('Select or create a document')).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Create a teamspace'})).toBeNull();
        expect(editor()).toBeNull();
    });

    test('a load error is shown', async () => {
        setSearch('');
        mocked.listTeamDocs.mockRejectedValue(new Error('nav down'));
        render(<DocsMain/>);
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('nav down');
        expect(screen.queryByText('Select or create a document')).toBeNull();
    });
});

describe('aside', () => {
    test('is closed until the editor asks; the same tab closes it; another tab switches', async () => {
        await mount('?doc=d1');
        expect(screen.queryByTestId('aside')).toBeNull();
        fireEvent.click(screen.getByText('toggle comments'));
        expect(screen.getByTestId('aside').getAttribute('data-tab')).toBe('comments');
        expect(screen.getByTestId('aside').getAttribute('data-doc')).toBe('d1');
        fireEvent.click(screen.getByText('toggle history'));
        expect(screen.getByTestId('aside').getAttribute('data-tab')).toBe('history');
        fireEvent.click(screen.getByText('toggle history'));
        expect(screen.queryByTestId('aside')).toBeNull();
    });

    test('the aside can switch tabs itself and close itself', async () => {
        await mount('?doc=d1');
        fireEvent.click(screen.getByText('toggle comments'));
        fireEvent.click(screen.getByText('tab links'));
        expect(screen.getByTestId('aside').getAttribute('data-tab')).toBe('links');
        fireEvent.click(screen.getByText('close aside'));
        expect(screen.queryByTestId('aside')).toBeNull();
    });

    test('the aside is hidden when no doc is open', async () => {
        await mount('?doc=d1');
        fireEvent.click(screen.getByText('toggle comments'));
        setSearch('');
        await act(async () => {
            window.dispatchEvent(new PopStateEvent('popstate'));
        });
        expect(screen.queryByTestId('aside')).toBeNull();
    });
});

describe('restore', () => {
    const openAside = async () => {
        await mount('?doc=d1');
        fireEvent.click(screen.getByText('toggle history'));
    };

    test('patches with the current meta version, applies the saved meta and remounts the editor', async () => {
        await openAside();
        const instance = screen.getByTestId('editor').getAttribute('data-instance');
        mocked.patchDoc.mockResolvedValue({...doc('d1', {title: 'Old title', version: 4, update_at: 5}), content: {type: 'doc'}});
        fireEvent.click(screen.getByText('restore version'));
        await flush();
        expect(mocked.patchDoc).toHaveBeenCalledWith('d1', {base_version: 3, title: 'Old title', content: {type: 'doc', content: ['old']}});
        expect(getDocs().docs.d1.version).toBe(4);
        expect(getDocs().docs.d1.title).toBe('Old title');
        expect('content' in getDocs().docs.d1).toBe(false);
        expect(screen.getByTestId('editor').getAttribute('data-instance')).not.toBe(instance);
        expect(screen.getByTestId('editor').getAttribute('data-doc')).toBe('d1');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('declining the confirmation sends nothing', async () => {
        await openAside();
        (window.confirm as jest.Mock).mockReturnValueOnce(false);
        fireEvent.click(screen.getByText('restore version'));
        await flush();
        expect(mocked.patchDoc).not.toHaveBeenCalled();
    });

    test('409 asks the user to reload and keeps the editor', async () => {
        await openAside();
        const instance = screen.getByTestId('editor').getAttribute('data-instance');
        mocked.patchDoc.mockRejectedValue(new client.ApiError('conflict', 409));
        fireEvent.click(screen.getByText('restore version'));
        await flush();
        expect(screen.getByRole('alert').textContent).toMatch(/reload/i);
        expect(screen.getByTestId('editor').getAttribute('data-instance')).toBe(instance);
        expect(getDocs().docs.d1.version).toBe(3);
    });

    test('another failure shows its message', async () => {
        await openAside();
        mocked.patchDoc.mockRejectedValue(new Error('server error'));
        fireEvent.click(screen.getByText('restore version'));
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('server error');
    });

    test('the error clears when another doc is opened', async () => {
        await openAside();
        mocked.patchDoc.mockRejectedValue(new client.ApiError('conflict', 409));
        fireEvent.click(screen.getByText('restore version'));
        await flush();
        fireEvent.click(screen.getByRole('button', {name: 'Title d2'}));
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

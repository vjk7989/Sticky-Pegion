// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import DocsMain from './docs_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {getDocs, recordRecent, resetDocs} from '../docs_store';
import type {DocMeta, DocVersion, Teamspace} from '../types';

// Every render of the editor stand-in is recorded, so a brief wrong render (a flash) is visible.
const mockRenders: Array<{docId: string; teamId: string}> = [];
jest.mock('./doc_editor', () => {
    const R = require('react');
    let mounts = 0;
    return {
        __esModule: true,
        default: function MockEditor({docId, teamId, onToggleAside}: {docId: string; teamId: string; onToggleAside: (t: string) => void}) {
            const instance = R.useRef(0);
            const [dirty, setDirty] = R.useState(false);
            if (!instance.current) {
                mounts += 1;
                instance.current = mounts;
            }
            mockRenders.push({docId, teamId});
            return R.createElement('div', {'data-testid': 'editor', 'data-doc': docId, 'data-team': teamId, 'data-instance': instance.current, 'data-dirty': dirty ? 'yes' : 'no'},
                R.createElement('button', {onClick: () => setDirty(true)}, 'type something'),
                R.createElement('button', {onClick: () => onToggleAside('history')}, 'toggle history'));
        },
    };
});
const mockVersion: {v: unknown} = {v: null};
jest.mock('./doc_aside', () => {
    const R = require('react');
    return {
        __esModule: true,
        default: ({docId, tab, onRestore}: {docId: string; tab: string; onRestore: (v: unknown) => void}) =>
            R.createElement('aside', {'data-testid': 'aside', 'data-doc': docId, 'data-tab': tab},
                R.createElement('button', {onClick: () => onRestore(mockVersion.v)}, 'restore version')),
    };
});

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listTeamDocs: jest.fn(),
    patchDoc: jest.fn(),
    deleteDoc: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const ts = (id: string, team = 't'): Teamspace => ({id, team_id: team, name: id, description: '', created_by: 'u', create_at: 1, update_at: 1});
const doc = (id: string, over: Partial<DocMeta> = {}): DocMeta => ({id, teamspace_id: 'ts1', team_id: 't', parent_id: '', title: `Title ${id}`, is_template: false, sort_order: 0, version: 3, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});
const version: DocVersion = {id: 'v1', version: 1, title: 'Old title', created_by: 'u', create_at: 1, update_at: 1, content: {type: 'doc', content: ['old']}};
const saved = (id: string, over: Partial<DocMeta> = {}) => ({...doc(id, {title: 'Old title', version: 4, update_at: 5, ...over}), content: {type: 'doc'}});

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

const TEAMS = {t: {name: 'pigeon-loft'}, u: {name: 'other'}};
let teamId = 't';
const listeners = new Set<() => void>();
const ticks = async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
};
const switchTeam = (id: string) => act(async () => {
    teamId = id;
    listeners.forEach((l) => l());
    await ticks();
});
const setSearch = (search: string) => window.history.pushState({}, '', `/pigeon-loft/docs${search}`);
const flush = () => act(ticks);
const editor = () => screen.queryByTestId('editor');
const recent = (team = 't') => JSON.parse(localStorage.getItem(`workbench.recentDocs.me.${team}`) ?? '[]');
const RELOAD = /reload/i;

async function mount(search = '', docs: DocMeta[] = [doc('d1'), doc('d2')], spaces: Teamspace[] = [ts('ts1')]) {
    setSearch(search);
    mocked.listTeamDocs.mockResolvedValue({teamspaces: spaces, docs, starred: []});
    render(<DocsMain/>);
    await flush();
}

const openHistory = async (search = '?doc=d1', docs?: DocMeta[]) => {
    await mount(search, docs);
    fireEvent.click(screen.getByText('toggle history'));
};

beforeEach(() => {
    jest.resetAllMocks();
    resetDocs();
    localStorage.clear();
    mockRenders.length = 0;
    teamId = 't';
    listeners.clear();
    mockVersion.v = version;
    window.confirm = jest.fn(() => true);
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

describe('deep links and odd ?doc values', () => {
    test('a ?doc= for an id not in the store still mounts the editor for it (the editor owns not-found)', async () => {
        await mount('?doc=ghost');
        expect(editor()?.getAttribute('data-doc')).toBe('ghost');
        expect(screen.queryByText('Select or create a document')).toBeNull();
    });

    // FINDING: show() records any ?doc id before the store is even loaded; a ghost id takes one of the 8 slots.
    test('a ?doc= for an id not in the store is not recorded as recent', async () => {
        await mount('?doc=ghost');
        expect(recent()).not.toContain('ghost');
    });

    test('a ghost deep link does not push a real doc out of the 8 recent slots', async () => {
        const docs = Array.from({length: 8}, (_, i) => doc(`r${i}`));
        for (let i = 7; i >= 0; i--) {
            recordRecent('me', 't', `r${i}`);
        }
        await mount('?doc=ghost', docs);
        const names = within(screen.getByRole('region', {name: 'Recent'})).getAllByRole('button').map((b) => b.textContent);
        expect(names).toHaveLength(8);
    });

    test('a percent-encoded ?doc is decoded before use', async () => {
        await mount('?doc=a%2Fb%20c%26d%3D1');
        expect(editor()?.getAttribute('data-doc')).toBe('a/b c&d=1');
    });

    test('an empty ?doc= opens nothing and records nothing', async () => {
        await mount('?doc=');
        expect(editor()).toBeNull();
        expect(screen.getByText('Select or create a document')).toBeTruthy();
        expect(localStorage.getItem('workbench.recentDocs.me.t')).toBeNull();
    });

    test('a repeated ?doc uses the first value', async () => {
        await mount('?doc=d1&doc=d2');
        expect(editor()?.getAttribute('data-doc')).toBe('d1');
    });

    test('selecting an id with reserved characters round-trips through the URL and keeps other params', async () => {
        await mount('?keep=1', [doc('x y&z=1', {title: 'Odd'})]);
        fireEvent.click(screen.getByRole('button', {name: 'Odd'}));
        const params = new URLSearchParams(window.location.search);
        expect(params.get('doc')).toBe('x y&z=1');
        expect(params.get('keep')).toBe('1');
        expect(editor()?.getAttribute('data-doc')).toBe('x y&z=1');
    });

    test('the URL hash survives selecting and clearing a doc', async () => {
        window.history.pushState({}, '', '/pigeon-loft/docs#frag');
        mocked.listTeamDocs.mockResolvedValue({teamspaces: [ts('ts1')], docs: [doc('d1')], starred: []});
        render(<DocsMain/>);
        await flush();
        fireEvent.click(screen.getByRole('button', {name: 'Title d1'}));
        expect(window.location.hash).toBe('#frag');
        expect(window.location.search).toBe('?doc=d1');
    });
});

describe('history navigation', () => {
    const hostHistory = () => {
        const nav: {cb: (() => void) | null} = {cb: null};
        const replace = jest.fn((url: string) => {
            window.history.replaceState({}, '', url);
            nav.cb?.(); // a real history notifies its listeners on replace too
        });
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {
            listen: (cb: () => void) => {
                nav.cb = cb;
                return () => {
                    nav.cb = null;
                };
            },
            replace,
        }};
        return {nav, replace};
    };

    test('back/forward between two docs follows the URL without calling replace', async () => {
        const {nav, replace} = hostHistory();
        await mount('?doc=d1');
        setSearch('?doc=d2');
        await act(async () => nav.cb?.());
        expect(editor()?.getAttribute('data-doc')).toBe('d2');
        setSearch('?doc=d1');
        await act(async () => nav.cb?.());
        expect(editor()?.getAttribute('data-doc')).toBe('d1');
        expect(replace).not.toHaveBeenCalled();
    });

    test('selecting calls replace exactly once even when replace notifies the listener (no loop)', async () => {
        const {replace} = hostHistory();
        await mount('?doc=d1');
        fireEvent.click(screen.getByRole('button', {name: 'Title d2'}));
        await flush();
        expect(replace).toHaveBeenCalledTimes(1);
        expect(editor()?.getAttribute('data-doc')).toBe('d2');
    });

    test('a host history whose replace throws falls back to replaceState', async () => {
        const replace = () => {
            throw new Error('nope');
        };
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {listen: () => undefined, replace}};
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Title d2'}));
        expect(window.location.search).toBe('?doc=d2');
    });

    test('the history listener is removed on unmount', async () => {
        const {nav} = hostHistory();
        setSearch('');
        mocked.listTeamDocs.mockResolvedValue({teamspaces: [ts('ts1')], docs: [], starred: []});
        const {unmount} = render(<DocsMain/>);
        await flush();
        expect(nav.cb).not.toBeNull();
        unmount();
        expect(nav.cb).toBeNull();
    });
});

describe('team switch', () => {
    test('a switch while a doc is open clears ?doc, keeps other params and unmounts the editor', async () => {
        await mount('?doc=d1&keep=1');
        await switchTeam('u');
        expect(editor()).toBeNull();
        expect(window.location.search).toBe('?keep=1');
    });

    // FINDING: the render right after the host's team change still has the old doc, so the editor renders
    // once with the old team's doc and the new team id before the effect clears it.
    test('the editor never renders the old doc with the new team, even briefly', async () => {
        await mount('?doc=d1');
        mockRenders.length = 0;
        await switchTeam('u');
        expect(mockRenders.filter((r) => r.teamId === 'u')).toEqual([]);
    });

    test('the old team docs are not shown while the new team loads', async () => {
        await mount('?doc=d1');
        const slow = deferred<Awaited<ReturnType<typeof client.listTeamDocs>>>();
        mocked.listTeamDocs.mockReturnValue(slow.promise);
        await switchTeam('u');
        expect(screen.queryByRole('button', {name: 'Title d1'})).toBeNull();
        expect(screen.queryByRole('button', {name: 'Title d2'})).toBeNull();
        expect(screen.getByText('Loading…')).toBeTruthy();
    });

    test('a switch during the first load: the late old-team response is dropped', async () => {
        const forT = deferred<Awaited<ReturnType<typeof client.listTeamDocs>>>();
        const forU = deferred<Awaited<ReturnType<typeof client.listTeamDocs>>>();
        mocked.listTeamDocs.mockImplementation((team: string) => (team === 't' ? forT.promise : forU.promise));
        setSearch('');
        render(<DocsMain/>);
        await switchTeam('u');
        await act(async () => {
            forU.resolve({teamspaces: [ts('tsu', 'u')], docs: [doc('u1', {team_id: 'u', teamspace_id: 'tsu'})], starred: []});
            await ticks();
        });
        await act(async () => {
            forT.resolve({teamspaces: [ts('ts1')], docs: [doc('d1')], starred: []});
            await ticks();
        });
        expect(screen.getByRole('button', {name: 'Title u1'})).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Title d1'})).toBeNull();
        expect(getDocs().teamId).toBe('u');
    });

    test('DocsMain records no recent itself (the editor does); a team switch records nothing', async () => {
        await mount('?doc=d1');
        await switchTeam('u');
        expect(recent('t')).toEqual([]);
        expect(recent('u')).toEqual([]);
    });
});

describe('empty state signal', () => {
    test('Create a teamspace reopens the navigator input after it was cancelled', async () => {
        await mount('', [], []);
        fireEvent.click(screen.getByRole('button', {name: 'Create a teamspace'}));
        const input = screen.getByRole('textbox', {name: 'New teamspace name'});
        fireEvent.keyDown(input, {key: 'Escape'});
        expect(screen.queryByRole('textbox', {name: 'New teamspace name'})).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Create a teamspace'}));
        expect(screen.getByRole('textbox', {name: 'New teamspace name'})).toBeTruthy();
    });

    test('a deep link renders the editor while the navigator is still loading', async () => {
        setSearch('?doc=d1');
        mocked.listTeamDocs.mockReturnValue(new Promise(() => {}));
        render(<DocsMain/>);
        await flush();
        expect(editor()?.getAttribute('data-doc')).toBe('d1');
        expect(screen.queryByText('Loading…')).toBeNull();
    });
});

describe('aside across docs (observed behaviour)', () => {
    test('an open aside follows the selection to another doc', async () => {
        await openHistory();
        fireEvent.click(screen.getByRole('button', {name: 'Title d2'}));
        expect(screen.getByTestId('aside').getAttribute('data-doc')).toBe('d2');
        expect(screen.getByTestId('aside').getAttribute('data-tab')).toBe('history');
    });
});

describe('restore edges', () => {
    // FINDING: no in-flight guard; both clicks send base_version 3, and the second one's 409 shows a reload
    // error although the first restore succeeded.
    test('a double click on Restore sends one patch and shows no error', async () => {
        await openHistory();
        mocked.patchDoc.mockResolvedValueOnce(saved('d1')).mockRejectedValueOnce(new client.ApiError('conflict', 409));
        fireEvent.click(screen.getByText('restore version'));
        fireEvent.click(screen.getByText('restore version'));
        await flush();
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('alert')).toBeNull();
    });

    // Observed: the remount drops the editor's local (unsaved) state without asking.
    test('restore remounts the editor and drops its unsaved local state (observed)', async () => {
        await openHistory();
        fireEvent.click(screen.getByText('type something'));
        expect(editor()?.getAttribute('data-dirty')).toBe('yes');
        mocked.patchDoc.mockResolvedValue(saved('d1'));
        fireEvent.click(screen.getByText('restore version'));
        await flush();
        expect(editor()?.getAttribute('data-dirty')).toBe('no');
    });

    test('restore of a doc missing from the store shows an error and sends nothing', async () => {
        await openHistory('?doc=ghost');
        mocked.patchDoc.mockRejectedValue(new client.ApiError('conflict', 409));
        fireEvent.click(screen.getByText('restore version'));
        await flush();
        expect(mocked.patchDoc).not.toHaveBeenCalled();
        expect(screen.getByRole('alert').textContent).toMatch(RELOAD);
    });

    test('a non-409 ApiError shows its own message, not the reload text', async () => {
        await openHistory();
        mocked.patchDoc.mockRejectedValue(new client.ApiError('forbidden', 403));
        fireEvent.click(screen.getByText('restore version'));
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('forbidden');
    });

    test('a retry after a 409 clears the error once it starts', async () => {
        await openHistory();
        mocked.patchDoc.mockRejectedValueOnce(new client.ApiError('conflict', 409)).mockResolvedValueOnce(saved('d1'));
        fireEvent.click(screen.getByText('restore version'));
        await flush();
        expect(screen.getByRole('alert')).toBeTruthy();
        fireEvent.click(screen.getByText('restore version'));
        await flush();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    // FINDING: restore() bumps the nonce after the await whatever doc is open now, so the new doc remounts.
    test('a restore that succeeds after switching to another doc does not remount the new doc', async () => {
        await openHistory();
        const slow = deferred<Awaited<ReturnType<typeof client.patchDoc>>>();
        mocked.patchDoc.mockReturnValue(slow.promise);
        fireEvent.click(screen.getByText('restore version'));
        fireEvent.click(screen.getByRole('button', {name: 'Title d2'}));
        const instance = editor()?.getAttribute('data-instance');
        await act(async () => {
            slow.resolve(saved('d1'));
            await ticks();
        });
        expect(editor()?.getAttribute('data-doc')).toBe('d2');
        expect(editor()?.getAttribute('data-instance')).toBe(instance);
    });

    // FINDING: a late failure of the old doc's restore is shown over the newly opened doc.
    test('a restore that fails after switching to another doc shows no error on the new doc', async () => {
        await openHistory();
        const slow = deferred<Awaited<ReturnType<typeof client.patchDoc>>>();
        mocked.patchDoc.mockReturnValue(slow.promise);
        fireEvent.click(screen.getByText('restore version'));
        fireEvent.click(screen.getByRole('button', {name: 'Title d2'}));
        await act(async () => {
            slow.reject(new client.ApiError('conflict', 409));
            await ticks();
        });
        expect(screen.queryByRole('alert')).toBeNull();
    });

    // FINDING: DocsMain calls applyDocSaved directly, without the store's team-epoch guard, so a restore
    // resolving after a team switch writes the old team's doc into the new team's store.
    test('a restore resolving after a team switch does not write into the new team store', async () => {
        await openHistory();
        const slow = deferred<Awaited<ReturnType<typeof client.patchDoc>>>();
        mocked.patchDoc.mockReturnValue(slow.promise);
        fireEvent.click(screen.getByText('restore version'));
        mocked.listTeamDocs.mockResolvedValue({teamspaces: [ts('tsu', 'u')], docs: [], starred: []});
        await switchTeam('u');
        await act(async () => {
            slow.resolve(saved('d1'));
            await ticks();
        });
        expect(getDocs().teamId).toBe('u');
        expect(Object.keys(getDocs().docs)).not.toContain('d1');
    });
});

describe('deleting from the navigator', () => {
    test('deleting an ancestor of the open doc clears the selection, the URL and the editor', async () => {
        await mount('?doc=c&keep=1', [doc('p', {title: 'Parent'}), doc('c', {title: 'Child', parent_id: 'p'})]);
        mocked.deleteDoc.mockResolvedValue({deleted_ids: ['c']});
        fireEvent.click(screen.getByRole('button', {name: 'Delete Parent'}));
        await flush();
        expect(mocked.deleteDoc).toHaveBeenCalledWith('p');
        expect(editor()).toBeNull();
        expect(window.location.search).toBe('?keep=1');
    });

    test('a failed delete keeps the open doc and the URL', async () => {
        await mount('?doc=c', [doc('p', {title: 'Parent'}), doc('c', {title: 'Child', parent_id: 'p'})]);
        mocked.deleteDoc.mockRejectedValue(new Error('nope'));
        fireEvent.click(screen.getByRole('button', {name: 'Delete Parent'}));
        await flush();
        expect(editor()?.getAttribute('data-doc')).toBe('c');
        expect(window.location.search).toBe('?doc=c');
        expect(screen.getByRole('alert').textContent).toContain('nope');
    });
});

describe('product registration', () => {
    test('/docs is registered after Tracker and before Drive, Calendar, Planner, Inbox and Contacts, team scoped, with DocsMain as its main component', () => {
        (window as unknown as {registerPlugin: unknown}).registerPlugin = jest.fn();
        const {Plugin} = require('../index');
        const registerProduct = jest.fn();
        new Plugin().initialize({registerProduct});
        expect(registerProduct.mock.calls.map((c) => c[0])).toEqual(['/tracker', '/docs', '/drive', '/calendar', '/planner', '/inbox', '/contacts', '/crm', '/recruiting', '/inventory', '/office', '/cards', '/surveys']);
        const docs = registerProduct.mock.calls[1];
        expect(docs[2]).toBe('Documents');
        expect(docs[3]).toBe('/docs');
        expect(docs[4]).toBe(DocsMain);
        expect(docs[11]).toBe(true);
        expect(docs).toHaveLength(12);
        expect((docs[1] as React.ReactElement).type).toBeInstanceOf(Function);
    });
});

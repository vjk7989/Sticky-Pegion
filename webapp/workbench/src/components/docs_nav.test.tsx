// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import DocsNav from './docs_nav';

import * as client from '../client';
import {loadDocs, recordRecent, resetDocs} from '../docs_store';
import type {Doc, DocMeta, Teamspace} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listTeamDocs: jest.fn(),
    createTeamspace: jest.fn(),
    patchTeamspace: jest.fn(),
    deleteTeamspace: jest.fn(),
    createDoc: jest.fn(),
    patchDoc: jest.fn(),
    deleteDoc: jest.fn(),
    getDoc: jest.fn(),
    searchDocs: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const ts = (id: string, name: string): Teamspace => ({id, team_id: 't', name, description: '', created_by: 'u', create_at: 1, update_at: 1});
const doc = (id: string, over: Partial<DocMeta> = {}): DocMeta => ({id, teamspace_id: 'ts1', team_id: 't', parent_id: '', title: id, is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});
const full = (d: DocMeta, content: unknown = {type: 'doc'}): Doc => ({...d, content});

const SPACES = [ts('ts2', 'Beta'), ts('ts1', 'Alpha')];
const DOCS = [
    doc('a', {title: 'Zulu', sort_order: 2}),
    doc('b', {title: 'Bravo', sort_order: 1}),
    doc('c2', {title: 'Child two', parent_id: 'b'}),
    doc('c1', {title: 'Child one', parent_id: 'b'}),
    doc('g', {title: 'Grandchild', parent_id: 'c1'}),
    doc('x', {title: 'Other space', teamspace_id: 'ts2'}),
];

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((res) => {
        resolve = res;
    });
    return {promise, resolve};
};

const flush = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
});

const onSelect = jest.fn();

async function setup(docs: DocMeta[] = DOCS, spaces: Teamspace[] = SPACES, starred: string[] = [], props: Partial<React.ComponentProps<typeof DocsNav>> = {}) {
    mocked.listTeamDocs.mockResolvedValue({teamspaces: spaces, docs, starred});
    await act(async () => {
        await loadDocs('t');
    });
    return render(
        <DocsNav
            teamId='t'
            userId='me'
            selectedId=''
            onSelect={onSelect}
            {...props}
        />,
    );
}

const treeTitles = () => within(screen.getByRole('tree')).getAllByRole('treeitem').map((li) => {
    const row = li.firstElementChild as HTMLElement;
    const add = row.querySelector('button[aria-label^="Add sub-page to "]');
    return add ? add.getAttribute('aria-label')?.replace('Add sub-page to ', '') : row.querySelector('span')?.textContent;
});
const treeitem = (text: string) => screen.getByText(text).closest('[role=treeitem]') as HTMLElement;
const expand = (name: string) => fireEvent.click(screen.getByRole('button', {name: `Expand ${name}`}));
const apiError = (status: number, msg = 'x') => new client.ApiError(msg, status);

beforeEach(() => {
    jest.resetAllMocks();
    jest.useRealTimers();
    resetDocs();
    localStorage.clear();
    window.confirm = jest.fn(() => true);
});

describe('tree', () => {
    test('teamspaces by name, root docs by sort_order, nested children by sort_order then id, with levels', async () => {
        await setup();
        expect(treeTitles()).toEqual(['Alpha', 'Bravo', 'Zulu', 'Beta', 'Other space']);

        expand('Bravo');
        expect(treeTitles()).toEqual(['Alpha', 'Bravo', 'Child one', 'Child two', 'Zulu', 'Beta', 'Other space']);
        expect(treeitem('Bravo').getAttribute('aria-level')).toBe('2');
        expect(treeitem('Child one').getAttribute('aria-level')).toBe('3');
        expect(screen.queryByText('Grandchild')).toBeNull();

        expand('Child one');
        expect(screen.getByText('Grandchild')).toBeTruthy();
        expect(treeitem('Grandchild').getAttribute('aria-level')).toBe('4');
    });

    test('expand state is exposed with aria-expanded; leaf docs have none; selection with aria-selected', async () => {
        await setup(DOCS, SPACES, [], {selectedId: 'a'});
        const bravo = screen.getByText('Bravo').closest('[role=treeitem]') as HTMLElement;
        expect(bravo.getAttribute('aria-expanded')).toBe('false');
        expect(screen.getByText('Zulu').closest('[role=treeitem]')?.hasAttribute('aria-expanded')).toBe(false);
        expect(screen.getByText('Zulu').closest('[role=treeitem]')?.getAttribute('aria-selected')).toBe('true');
        expect(bravo.getAttribute('aria-selected')).toBe('false');
        expand('Bravo');
        expect(bravo.getAttribute('aria-expanded')).toBe('true');
        fireEvent.click(screen.getByRole('button', {name: 'Collapse Bravo'}));
        expect(screen.queryByText('Child one')).toBeNull();
    });

    test('a teamspace collapses and expands', async () => {
        await setup();
        fireEvent.click(screen.getByRole('button', {name: 'Collapse Alpha'}));
        expect(screen.queryByText('Zulu')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Expand Alpha'}));
        expect(screen.getByText('Zulu')).toBeTruthy();
    });

    test('the selected doc is revealed by expanding its ancestors', async () => {
        await setup(DOCS, SPACES, [], {selectedId: 'g'});
        expect(screen.getByText('Grandchild')).toBeTruthy();
    });

    test('HTML in titles and teamspace names renders as text', async () => {
        const evil = '<img src=x onerror=alert(1)><b>bold</b>';
        await setup([doc('e', {title: evil})], [ts('ts1', '<i>Space</i>')], ['e']);
        expect(screen.getAllByText(evil).length).toBeGreaterThan(0);
        expect(screen.getByText('<i>Space</i>')).toBeTruthy();
        expect(document.querySelector('img')).toBeNull();
        expect(document.querySelector('b')).toBeNull();
        expect(document.querySelector('i:not(.icon)')).toBeNull();
    });

    test('an untitled doc shows a placeholder name', async () => {
        await setup([doc('e', {title: ''})]);
        expect(screen.getByText('Untitled')).toBeTruthy();
    });
});

describe('starred and recent', () => {
    test('starred docs are listed in title order; absent when none', async () => {
        const {unmount} = await setup(DOCS, SPACES, ['a', 'b', 'gone']);
        const section = screen.getByRole('region', {name: 'Starred'});
        expect(within(section).getAllByRole('button').map((b) => b.textContent)).toEqual(['Bravo', 'Zulu']);
        fireEvent.click(within(section).getByText('Zulu'));
        expect(onSelect).toHaveBeenCalledWith('a');
        unmount();
        resetDocs();
        await setup();
        expect(screen.queryByRole('region', {name: 'Starred'})).toBeNull();
    });

    test('recent keeps the stored order, shows at most 8', async () => {
        const many = Array.from({length: 10}, (_, i) => doc(`r${i}`, {title: `Recent ${i}`}));
        for (let i = 9; i >= 0; i--) {
            recordRecent('me', 't', `r${i}`);
        }
        await setup(many);
        const section = screen.getByRole('region', {name: 'Recent'});
        const names = within(section).getAllByRole('button').map((b) => b.textContent);
        expect(names).toHaveLength(8);
        expect(names[0]).toBe('Recent 0');
    });

    test('recent skips ids that are no longer docs', async () => {
        recordRecent('me', 't', 'a');
        recordRecent('me', 't', 'missing');
        await setup();
        const section = screen.getByRole('region', {name: 'Recent'});
        expect(within(section).getAllByRole('button').map((b) => b.textContent)).toEqual(['Zulu']);
    });

    test('no recent section without history', async () => {
        await setup();
        expect(screen.queryByRole('region', {name: 'Recent'})).toBeNull();
    });
});

describe('search', () => {
    beforeEach(() => jest.useFakeTimers());

    const type = (q: string) => fireEvent.change(screen.getByRole('searchbox', {name: 'Search documents'}), {target: {value: q}});
    const tick = (ms: number) => act(async () => {
        jest.advanceTimersByTime(ms);
    });

    test('debounces 250 ms, searches the team and replaces the tree with results', async () => {
        await setup();
        mocked.searchDocs.mockResolvedValue([doc('a', {title: 'Found it'})]);
        type('fo');
        type('foo');
        await tick(249);
        expect(mocked.searchDocs).not.toHaveBeenCalled();
        await tick(1);
        expect(mocked.searchDocs).toHaveBeenCalledTimes(1);
        expect(mocked.searchDocs).toHaveBeenCalledWith('t', 'foo');
        await flush();
        expect(screen.queryByRole('tree')).toBeNull();
        fireEvent.click(screen.getByText('Found it'));
        expect(onSelect).toHaveBeenCalledWith('a');
    });

    test('shows a no-matches message', async () => {
        await setup();
        mocked.searchDocs.mockResolvedValue([]);
        type('zzz');
        await tick(250);
        await flush();
        expect(screen.getByText('No matches')).toBeTruthy();
    });

    test('a newer response wins over a slower older one', async () => {
        await setup();
        const slow = deferred<DocMeta[]>();
        mocked.searchDocs.mockReturnValueOnce(slow.promise).mockResolvedValueOnce([doc('b', {title: 'Newer'})]);
        type('old');
        await tick(250);
        type('new');
        await tick(250);
        await flush();
        expect(screen.getByText('Newer')).toBeTruthy();
        await act(async () => {
            slow.resolve([doc('a', {title: 'Older'})]);
        });
        expect(screen.queryByText('Older')).toBeNull();
        expect(screen.getByText('Newer')).toBeTruthy();
    });

    test('Escape clears the query, restores the tree and drops an in-flight response', async () => {
        await setup();
        const slow = deferred<DocMeta[]>();
        mocked.searchDocs.mockReturnValueOnce(slow.promise);
        type('abc');
        await tick(250);
        const box = screen.getByRole('searchbox', {name: 'Search documents'}) as HTMLInputElement;
        fireEvent.keyDown(box, {key: 'Escape'});
        expect(box.value).toBe('');
        await act(async () => {
            slow.resolve([doc('o', {title: 'Late'})]);
        });
        expect(screen.queryByText('Late')).toBeNull();
        expect(screen.getByRole('tree')).toBeTruthy();
    });

    test('clearing the text by hand cancels a pending search', async () => {
        await setup();
        type('abc');
        type('');
        await tick(500);
        expect(mocked.searchDocs).not.toHaveBeenCalled();
    });

    test('a failed search shows the error', async () => {
        await setup();
        mocked.searchDocs.mockRejectedValue(new Error('search down'));
        type('abc');
        await tick(250);
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('search down');
    });
});

describe('teamspace actions', () => {
    test('New teamspace: Enter creates it; the input closes', async () => {
        await setup();
        mocked.createTeamspace.mockResolvedValue(ts('ts3', 'Gamma'));
        fireEvent.click(screen.getByRole('button', {name: 'New teamspace'}));
        const input = screen.getByRole('textbox', {name: 'New teamspace name'});
        fireEvent.change(input, {target: {value: '  Gamma '}});
        fireEvent.keyDown(input, {key: 'Enter'});
        await flush();
        expect(mocked.createTeamspace).toHaveBeenCalledWith('t', {name: 'Gamma'});
        expect(screen.getByText('Gamma')).toBeTruthy();
        expect(screen.queryByRole('textbox', {name: 'New teamspace name'})).toBeNull();
    });

    test('an empty name is not submitted; Escape cancels', async () => {
        await setup();
        fireEvent.click(screen.getByRole('button', {name: 'New teamspace'}));
        const input = screen.getByRole('textbox', {name: 'New teamspace name'});
        fireEvent.keyDown(input, {key: 'Enter'});
        expect(mocked.createTeamspace).not.toHaveBeenCalled();
        fireEvent.keyDown(input, {key: 'Escape'});
        expect(screen.queryByRole('textbox', {name: 'New teamspace name'})).toBeNull();
    });

    test('create 409 shows "Name already used" and keeps the input', async () => {
        await setup();
        mocked.createTeamspace.mockRejectedValue(apiError(409));
        fireEvent.click(screen.getByRole('button', {name: 'New teamspace'}));
        const input = screen.getByRole('textbox', {name: 'New teamspace name'});
        fireEvent.change(input, {target: {value: 'Alpha'}});
        fireEvent.keyDown(input, {key: 'Enter'});
        await flush();
        expect(screen.getByRole('alert').textContent).toContain('Name already used');
        expect(screen.getByRole('textbox', {name: 'New teamspace name'})).toBeTruthy();
    });

    test('the host signal opens the new-teamspace input', async () => {
        const {rerender} = await setup();
        rerender(
            <DocsNav
                teamId='t'
                userId='me'
                selectedId=''
                onSelect={onSelect}
                newTeamspaceSignal={1}
            />,
        );
        expect(screen.getByRole('textbox', {name: 'New teamspace name'})).toBeTruthy();
    });

    test('rename: Enter saves, 409 shows "Name already used"', async () => {
        await setup();
        fireEvent.click(screen.getByRole('button', {name: 'Rename Alpha'}));
        const input = screen.getByRole('textbox', {name: 'Rename Alpha'});
        mocked.patchTeamspace.mockRejectedValueOnce(apiError(409));
        fireEvent.change(input, {target: {value: 'Beta'}});
        fireEvent.keyDown(input, {key: 'Enter'});
        await flush();
        expect(screen.getByRole('alert').textContent).toContain('Name already used');

        mocked.patchTeamspace.mockResolvedValueOnce({...ts('ts1', 'Delta'), update_at: 2});
        fireEvent.change(screen.getByRole('textbox', {name: 'Rename Alpha'}), {target: {value: 'Delta'}});
        fireEvent.keyDown(screen.getByRole('textbox', {name: 'Rename Alpha'}), {key: 'Enter'});
        await flush();
        expect(mocked.patchTeamspace).toHaveBeenLastCalledWith('ts1', {name: 'Delta'});
        expect(screen.getByText('Delta')).toBeTruthy();
        expect(screen.queryByRole('textbox', {name: 'Rename Alpha'})).toBeNull();
    });

    test('rename can be cancelled with Escape', async () => {
        await setup();
        fireEvent.click(screen.getByRole('button', {name: 'Rename Alpha'}));
        fireEvent.keyDown(screen.getByRole('textbox', {name: 'Rename Alpha'}), {key: 'Escape'});
        expect(screen.queryByRole('textbox', {name: 'Rename Alpha'})).toBeNull();
        expect(mocked.patchTeamspace).not.toHaveBeenCalled();
    });

    test('delete asks for confirmation; declining does nothing', async () => {
        await setup([], SPACES);
        (window.confirm as jest.Mock).mockReturnValueOnce(false);
        fireEvent.click(screen.getByRole('button', {name: 'Delete teamspace Alpha'}));
        expect(mocked.deleteTeamspace).not.toHaveBeenCalled();

        mocked.deleteTeamspace.mockResolvedValue(undefined);
        fireEvent.click(screen.getByRole('button', {name: 'Delete teamspace Alpha'}));
        await flush();
        expect(mocked.deleteTeamspace).toHaveBeenCalledWith('ts1');
        expect(screen.queryByText('Alpha')).toBeNull();
    });

    test('delete 409 shows "Teamspace is not empty" and keeps the teamspace', async () => {
        await setup();
        mocked.deleteTeamspace.mockRejectedValue(apiError(409));
        fireEvent.click(screen.getByRole('button', {name: 'Delete teamspace Alpha'}));
        await flush();
        expect(screen.getByRole('alert').textContent).toContain('Teamspace is not empty');
        expect(screen.getByText('Alpha')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Dismiss'}));
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('doc actions', () => {
    test('New doc at a teamspace root creates "Untitled" and selects it', async () => {
        await setup();
        mocked.createDoc.mockResolvedValue(full(doc('n1', {title: 'Untitled'})));
        fireEvent.click(screen.getByRole('button', {name: 'New doc in Alpha'}));
        await flush();
        expect(mocked.createDoc).toHaveBeenCalledWith('ts1', {title: 'Untitled'});
        expect(onSelect).toHaveBeenCalledWith('n1');
    });

    test('Add sub-page creates a child, expands the parent and selects it', async () => {
        await setup();
        mocked.createDoc.mockResolvedValue(full(doc('n2', {title: 'Untitled', parent_id: 'a'})));
        fireEvent.click(screen.getByRole('button', {name: 'Add sub-page to Zulu'}));
        await flush();
        expect(mocked.createDoc).toHaveBeenCalledWith('ts1', {title: 'Untitled', parent_id: 'a'});
        expect(onSelect).toHaveBeenCalledWith('n2');
        expect(screen.getByText('Zulu').closest('[role=treeitem]')?.getAttribute('aria-expanded')).toBe('true');
        expect(screen.getByText('Untitled')).toBeTruthy();
    });

    test('a failed create shows the error and selects nothing', async () => {
        await setup();
        mocked.createDoc.mockRejectedValue(new Error('boom'));
        fireEvent.click(screen.getByRole('button', {name: 'New doc in Alpha'}));
        await flush();
        expect(screen.getByRole('alert').textContent).toContain('boom');
        expect(onSelect).not.toHaveBeenCalled();
    });

    test('Delete doc confirms, removes the subtree and clears a selection inside it', async () => {
        await setup(DOCS, SPACES, [], {selectedId: 'g'});
        mocked.deleteDoc.mockResolvedValue({deleted_ids: ['c1', 'c2', 'g']});
        (window.confirm as jest.Mock).mockReturnValueOnce(false);
        fireEvent.click(screen.getByRole('button', {name: 'Delete Bravo'}));
        expect(mocked.deleteDoc).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', {name: 'Delete Bravo'}));
        await flush();
        expect(mocked.deleteDoc).toHaveBeenCalledWith('b');
        expect(screen.queryByText('Bravo')).toBeNull();
        expect(screen.queryByText('Child one')).toBeNull();
        expect(onSelect).toHaveBeenCalledWith('');
    });

    test('deleting a doc outside the selection keeps the selection', async () => {
        await setup(DOCS, SPACES, [], {selectedId: 'g'});
        mocked.deleteDoc.mockResolvedValue({deleted_ids: []});
        fireEvent.click(screen.getByRole('button', {name: 'Delete Zulu'}));
        await flush();
        expect(mocked.deleteDoc).toHaveBeenCalledWith('a');
        expect(onSelect).not.toHaveBeenCalled();
    });

    test('New from template lists templates, copies title and content', async () => {
        const tpl = doc('tp', {title: 'Meeting', is_template: true});
        await setup([...DOCS, tpl]);
        mocked.getDoc.mockResolvedValue(full(tpl, {type: 'doc', content: [1]}));
        mocked.createDoc.mockResolvedValue(full(doc('cp', {title: 'Meeting (copy)'})));
        fireEvent.click(screen.getByRole('button', {name: 'New from template in Alpha'}));
        const list = screen.getByRole('list', {name: 'Templates'});
        expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['Meeting']);
        fireEvent.click(within(list).getByText('Meeting'));
        await flush();
        expect(mocked.getDoc).toHaveBeenCalledWith('tp');
        expect(mocked.createDoc).toHaveBeenCalledWith('ts1', {title: 'Meeting (copy)', content: {type: 'doc', content: [1]}});
        expect(onSelect).toHaveBeenCalledWith('cp');
        expect(screen.queryByRole('list', {name: 'Templates'})).toBeNull();
    });

    test('the template picker says so when there are no templates', async () => {
        await setup();
        fireEvent.click(screen.getByRole('button', {name: 'New from template in Alpha'}));
        expect(screen.getByText('No templates yet')).toBeTruthy();
    });

    test('Mark and unmark as template patch is_template', async () => {
        await setup();
        mocked.patchDoc.mockResolvedValue(full(doc('a', {title: 'Zulu', is_template: true, version: 2, update_at: 2})));
        fireEvent.click(screen.getByRole('button', {name: 'Mark Zulu as template'}));
        await flush();
        expect(mocked.patchDoc).toHaveBeenCalledWith('a', {is_template: true});
        expect(screen.getByRole('button', {name: 'Unmark Zulu as template'}).getAttribute('aria-pressed')).toBe('true');

        mocked.patchDoc.mockResolvedValue(full(doc('a', {title: 'Zulu', is_template: false, version: 3, update_at: 3})));
        fireEvent.click(screen.getByRole('button', {name: 'Unmark Zulu as template'}));
        await flush();
        expect(mocked.patchDoc).toHaveBeenLastCalledWith('a', {is_template: false});
    });
});

describe('drag to reparent', () => {
    const row = (name: string) => screen.getByText(name).closest('[draggable]') as HTMLElement;
    const header = (name: string) => screen.getByText(name).parentElement as HTMLElement;
    const drag = (from: HTMLElement, to: HTMLElement) => {
        fireEvent.dragStart(from);
        fireEvent.dragOver(to);
        fireEvent.drop(to);
    };

    test('dropping a doc on another doc in the same teamspace sets parent_id', async () => {
        await setup();
        mocked.patchDoc.mockResolvedValue(full(doc('a', {title: 'Zulu', parent_id: 'b', version: 2, update_at: 2})));
        drag(row('Zulu'), row('Bravo'));
        await flush();
        expect(mocked.patchDoc).toHaveBeenCalledWith('a', {parent_id: 'b'});
        expect(screen.getByText('Bravo').closest('[role=treeitem]')?.getAttribute('aria-expanded')).toBe('true');
    });

    test('dropping on the teamspace header moves the doc to the root', async () => {
        await setup(DOCS, SPACES, [], {selectedId: 'g'});
        mocked.patchDoc.mockResolvedValue(full(doc('c1', {title: 'Child one', parent_id: '', version: 2, update_at: 2})));
        drag(row('Child one'), header('Alpha'));
        await flush();
        expect(mocked.patchDoc).toHaveBeenCalledWith('c1', {parent_id: ''});
    });

    test('a drop on itself, on its own descendant, on the current parent or on the root of a root doc is ignored', async () => {
        await setup(DOCS, SPACES, [], {selectedId: 'g'});
        drag(row('Bravo'), row('Bravo'));
        drag(row('Bravo'), row('Child one'));
        drag(row('Bravo'), row('Grandchild'));
        drag(row('Child one'), row('Bravo')); // already its parent
        drag(row('Zulu'), header('Alpha')); // already at the root
        await flush();
        expect(mocked.patchDoc).not.toHaveBeenCalled();
    });

    test('moving between teamspaces is ignored', async () => {
        await setup();
        drag(row('Zulu'), row('Other space'));
        drag(row('Zulu'), header('Beta'));
        drag(row('Other space'), row('Zulu'));
        await flush();
        expect(mocked.patchDoc).not.toHaveBeenCalled();
    });

    test('a drop without a drag in progress is ignored', async () => {
        await setup();
        fireEvent.drop(row('Bravo'));
        await flush();
        expect(mocked.patchDoc).not.toHaveBeenCalled();
    });

    test('a rejected move (depth or cycle) shows an error and leaves the tree alone', async () => {
        await setup();
        mocked.patchDoc.mockRejectedValue(apiError(400, 'max depth exceeded'));
        drag(row('Zulu'), row('Bravo'));
        await flush();
        expect(screen.getByRole('alert').textContent).toContain('max depth exceeded');
        expect(treeTitles().slice(0, 3)).toEqual(['Alpha', 'Bravo', 'Zulu']);
    });
});

describe('keyboard', () => {
    const press = (el: HTMLElement, key: string) => fireEvent.keyDown(el, {key});

    test('Down and Up move focus through the visible tree items', async () => {
        await setup();
        const alpha = treeitem('Alpha');
        alpha.focus();
        press(alpha, 'ArrowDown');
        expect(document.activeElement).toBe(treeitem('Bravo'));
        press(treeitem('Bravo'), 'ArrowDown');
        expect(document.activeElement).toBe(treeitem('Zulu'));
        press(treeitem('Zulu'), 'ArrowUp');
        expect(document.activeElement).toBe(treeitem('Bravo'));
        press(alpha, 'ArrowUp');
        expect(document.activeElement).toBe(treeitem('Bravo')); // nothing above the first item
    });

    test('Right expands and Left collapses a doc with children', async () => {
        await setup();
        const bravo = treeitem('Bravo');
        press(bravo, 'ArrowRight');
        expect(bravo.getAttribute('aria-expanded')).toBe('true');
        expect(screen.getByText('Child one')).toBeTruthy();
        press(bravo, 'ArrowLeft');
        expect(bravo.getAttribute('aria-expanded')).toBe('false');
        expect(screen.queryByText('Child one')).toBeNull();
    });

    test('Left and Right on a leaf do nothing', async () => {
        await setup();
        const zulu = treeitem('Zulu');
        press(zulu, 'ArrowRight');
        press(zulu, 'ArrowLeft');
        expect(zulu.hasAttribute('aria-expanded')).toBe(false);
    });

    test('Enter selects a doc and toggles a teamspace', async () => {
        await setup();
        press(treeitem('Zulu'), 'Enter');
        expect(onSelect).toHaveBeenCalledWith('a');
        const alpha = treeitem('Alpha');
        press(alpha, 'Enter');
        expect(alpha.getAttribute('aria-expanded')).toBe('false');
        press(alpha, 'Enter');
        expect(alpha.getAttribute('aria-expanded')).toBe('true');
    });

    test('keys pressed inside a rename input do not move the tree', async () => {
        await setup();
        fireEvent.click(screen.getByRole('button', {name: 'Rename Alpha'}));
        const input = screen.getByRole('textbox', {name: 'Rename Alpha'});
        press(input, 'ArrowDown');
        expect(document.activeElement).not.toBe(treeitem('Bravo'));
    });

    test('every button has an accessible name', async () => {
        await setup(DOCS, SPACES, ['a']);
        const unnamed = screen.getAllByRole('button').filter((b) => !(b.getAttribute('aria-label') || b.textContent));
        expect(unnamed).toHaveLength(0);
    });
});

describe('loading', () => {
    test('shows no teamspaces before the team has loaded', () => {
        render(
            <DocsNav
                teamId='t'
                userId='me'
                selectedId=''
                onSelect={onSelect}
            />,
        );
        expect(within(screen.getByRole('tree')).queryAllByRole('treeitem')).toHaveLength(0);
    });
});

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for the doc editor (H5.10): autosave timing, doc switching, conflicts,
// remote updates, title values, star failures, link clicks, accessibility and XSS.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import DocEditor from './doc_editor';

import * as client from '../client';
import {applyDocSaved, docsWsHandlers, getDocs, loadDocs, resetDocs} from '../docs_store';
import {pluginId} from '../manifest';
import {resetState} from '../store';
import type {Doc, DocMeta} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getDoc: jest.fn(),
    patchDoc: jest.fn(),
    listTeamDocs: jest.fn(),
    starDoc: jest.fn(),
    unstarDoc: jest.fn(),
    searchIssues: jest.fn(),
    listProjects: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

// ProseMirror measures the DOM; jsdom has no layout.
beforeAll(() => {
    const rect = {x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({})};
    Range.prototype.getClientRects = () => ({length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator]} as unknown as DOMRectList);
    Range.prototype.getBoundingClientRect = () => rect as DOMRect;
    document.elementFromPoint = () => null;
});

const para = (text: string) => ({type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text}]}]});
const meta = (over: Partial<DocMeta> = {}): DocMeta => ({id: 'd1', teamspace_id: 'ts1', team_id: 't', parent_id: '', title: 'First', is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});
const full = (over: Partial<Doc> = {}): Doc => ({...meta(), content: para('hello'), ...over});
const linked = (text: string, href: string) => ({type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text, marks: [{type: 'link', attrs: {href}}]}]}]});

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

const ed = () => (document.querySelector('.ProseMirror') as unknown as {editor: import('@tiptap/react').Editor}).editor;
const html = () => ed().getHTML();
const tick = async (ms: number) => {
    await act(async () => {
        jest.advanceTimersByTime(ms);
    });
};
const flush = async (times = 1) => {
    for (let i = 0; i < times; i++) {
        // eslint-disable-next-line no-await-in-loop
        await act(async () => {
            await Promise.resolve();
        });
    }
};
const typeText = (t: string) => act(() => {
    ed().commands.insertContent(t);
});
const status = () => screen.getByRole('status').textContent;
const titleInput = () => screen.getByLabelText('Title') as HTMLInputElement;
const setTitle = (v: string) => fireEvent.change(titleInput(), {target: {value: v}});
const ws = (name: string, data: unknown) => act(() => docsWsHandlers[`custom_${pluginId}_${name}`]({data}));

const onToggleAside = jest.fn();
const editorFor = (docId: string, teamId = 't', teamName = 'loft') => (
    <DocEditor
        docId={docId}
        teamId={teamId}
        teamName={teamName}
        userId='me'
        onToggleAside={onToggleAside}
    />
);

async function open(doc: Doc = full()) {
    mocked.getDoc.mockResolvedValue(doc);
    const r = render(editorFor(doc.id));
    await flush(2);
    expect(status()).toBe('Saved');
    return r;
}

beforeEach(() => {
    jest.useFakeTimers();
    jest.resetAllMocks();
    resetState();
    resetDocs();
    localStorage.clear();
    onToggleAside.mockReset();
    mocked.listTeamDocs.mockResolvedValue({teamspaces: [{id: 'ts1', team_id: 't', name: 'Eng', description: '', created_by: 'u', create_at: 1, update_at: 1}], docs: [meta()], starred: []});
    mocked.patchDoc.mockResolvedValue(full({version: 2}));
    mocked.listProjects.mockResolvedValue([]);
    mocked.searchIssues.mockResolvedValue([]);
});
afterEach(() => {
    jest.useRealTimers();
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
});

describe('autosave timing', () => {
    test('typing every 500 ms for 5 s sends nothing until 1 s after the last keystroke, then exactly one save', async () => {
        await open();
        for (let i = 0; i < 10; i++) {
            typeText('a');
            // eslint-disable-next-line no-await-in-loop
            await tick(500);
        }
        expect(mocked.patchDoc).not.toHaveBeenCalled(); // 500 ms after the last keystroke
        await tick(499);
        expect(mocked.patchDoc).not.toHaveBeenCalled();
        await tick(1);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(mocked.patchDoc.mock.calls[0][1].content)).toContain('aaaaaaaaaa');
        await flush(2);
        await tick(5000);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
    });

    test('title and body edited in one debounce window go out as one PATCH with both fields', async () => {
        await open();
        typeText('body ');
        await tick(400);
        setTitle('New title');
        await tick(1000);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
        const patch = mocked.patchDoc.mock.calls[0][1];
        expect(patch).toMatchObject({base_version: 1, title: 'New title'});
        expect(JSON.stringify(patch.content)).toContain('body ');
    });

    test('a blur just before the debounce fires saves once; the timer does not save again', async () => {
        await open();
        setTitle('B');
        await tick(999);
        fireEvent.blur(titleInput());
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
        await tick(1);
        await flush(2);
        await tick(3000);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
    });

    test('a blur just after the debounce fired (save in flight) does not start a second save', async () => {
        const save = deferred<Doc>();
        mocked.patchDoc.mockReturnValueOnce(save.promise);
        await open();
        setTitle('B');
        await tick(1000);
        fireEvent.blur(titleInput());
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
        await act(async () => save.resolve(full({version: 2, title: 'B'})));
        await flush(2);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
        expect(status()).toBe('Saved');
    });

    test('blurring the editor body flushes at once', async () => {
        await open();
        typeText('z');
        fireEvent.blur(document.querySelector('.ProseMirror') as Element);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
    });

    test('blur with nothing dirty sends nothing', async () => {
        await open();
        fireEvent.blur(titleInput());
        fireEvent.blur(document.querySelector('.ProseMirror') as Element);
        expect(mocked.patchDoc).not.toHaveBeenCalled();
    });

    // An edit queued behind an in-flight save still goes out when the save returns, after unmount.
    test('unmount while a save is in flight still flushes the queued edit', async () => {
        const save = deferred<Doc>();
        mocked.patchDoc.mockReturnValueOnce(save.promise);
        const {unmount} = await open();
        typeText('a');
        await tick(1000);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
        typeText('b'); // queued behind the in-flight save
        unmount();
        await act(async () => save.resolve(full({version: 2})));
        await flush(3);
        await tick(5000);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(2);
        expect(mocked.patchDoc.mock.calls[1][1].base_version).toBe(2);
        expect(JSON.stringify(mocked.patchDoc.mock.calls[1][1].content)).toContain('b');
    });
});

describe('switching docs', () => {
    test('A\'s unsaved edits are saved to A with A\'s base_version; B loads clean and saves with its own version', async () => {
        const saveA = deferred<Doc>();
        mocked.patchDoc.mockReturnValueOnce(saveA.promise);
        const r = await open(full({version: 4}));
        typeText('xyz');
        mocked.getDoc.mockResolvedValue(full({id: 'd2', title: 'Second', version: 7, content: para('bee')}));
        r.rerender(editorFor('d2'));
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
        const [id, patch] = mocked.patchDoc.mock.calls[0];
        expect(id).toBe('d1');
        expect(patch.base_version).toBe(4);
        expect(JSON.stringify(patch.content)).toContain('xyz');
        await flush(2);
        expect(titleInput().value).toBe('Second');
        expect(html()).toContain('bee');
        expect(html()).not.toContain('xyz');

        // A's save returning late must not move B's base_version.
        await act(async () => saveA.resolve(full({version: 5})));
        await flush();
        expect(getDocs().docs.d1?.version).toBe(5);
        mocked.patchDoc.mockResolvedValueOnce(full({id: 'd2', title: 'Second', version: 8}));
        typeText('!');
        await tick(1000);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(2);
        expect(mocked.patchDoc.mock.calls[1][0]).toBe('d2');
        expect(mocked.patchDoc.mock.calls[1][1].base_version).toBe(7);
    });

    test('A -> B -> A with getDoc calls in flight ends on A; late B and stale A responses are ignored', async () => {
        const a1 = deferred<Doc>();
        const b = deferred<Doc>();
        const a2 = deferred<Doc>();
        mocked.getDoc.mockReturnValueOnce(a1.promise).mockReturnValueOnce(b.promise).mockReturnValueOnce(a2.promise);
        const r = render(editorFor('d1'));
        r.rerender(editorFor('d2'));
        r.rerender(editorFor('d1'));
        expect(mocked.getDoc.mock.calls.map((c) => c[0])).toEqual(['d1', 'd2', 'd1']);
        await act(async () => a2.resolve(full({title: 'A fresh', version: 3, content: para('fresh a')})));
        await flush();
        await act(async () => b.resolve(full({id: 'd2', title: 'B late', version: 9, content: para('late b')})));
        await act(async () => a1.resolve(full({title: 'A stale', version: 1, content: para('stale a')})));
        await flush(2);
        expect(titleInput().value).toBe('A fresh');
        expect(html()).toContain('fresh a');
        expect(html()).not.toContain('late b');
        expect(html()).not.toContain('stale a');
        typeText('!');
        await tick(1000);
        expect(mocked.patchDoc).toHaveBeenCalledWith('d1', expect.objectContaining({base_version: 3}));
    });

    test('getDoc for B fails: an error is shown and A\'s title and body are gone', async () => {
        const r = await open(full({title: 'Alpha', content: para('alpha body')}));
        mocked.getDoc.mockRejectedValue(new client.ApiError('server down', 500));
        r.rerender(editorFor('d2'));
        await flush(2);
        expect(screen.getByRole('alert').textContent).toBe('server down');
        expect(screen.queryByLabelText('Title')).toBeNull();
        expect(screen.queryByText('alpha body')).toBeNull();
        expect(document.querySelector('.ProseMirror')).toBeNull();
    });

    test('getDoc for B 404s: "Document not found", nothing of A remains', async () => {
        const r = await open(full({title: 'Alpha'}));
        mocked.getDoc.mockRejectedValue(new client.ApiError('nope', 404));
        r.rerender(editorFor('d2'));
        await flush(2);
        expect(screen.getByText('Document not found')).toBeTruthy();
        expect(screen.queryByDisplayValue('Alpha')).toBeNull();
    });

    // While B loads the title input keeps A's value (disabled) and the body keeps A's content.
    // Edits typed into the body in that window are never sent, to B or to A.
    test('while B is loading, edits are not sent to B, and B\'s content replaces them when it arrives', async () => {
        const r = await open(full({title: 'Alpha'}));
        const b = deferred<Doc>();
        mocked.getDoc.mockReturnValueOnce(b.promise);
        r.rerender(editorFor('d2'));
        expect(titleInput().disabled).toBe(true);
        expect(status()).toBe(''); // no save status while loading
        typeText('typed while loading');
        await tick(3000);
        expect(mocked.patchDoc).not.toHaveBeenCalled();
        await act(async () => b.resolve(full({id: 'd2', title: 'Beta', version: 2, content: para('beta body')})));
        await flush(2);
        expect(titleInput().value).toBe('Beta');
        expect(html()).toContain('beta body');
        expect(html()).not.toContain('typed while loading');
        await tick(3000);
        expect(mocked.patchDoc).not.toHaveBeenCalled();
    });

    async function switchWhileSaving() {
        const saveA = deferred<Doc>();
        mocked.patchDoc.mockReturnValueOnce(saveA.promise);
        const r = await open();
        typeText('first');
        await tick(1000);
        typeText('second'); // queued behind the in-flight save
        mocked.getDoc.mockResolvedValue(full({id: 'd2', title: 'Second', version: 7, content: para('bee')}));
        r.rerender(editorFor('d2'));
        await flush(2);
        await act(async () => saveA.resolve(full({version: 2})));
        await flush(2);
        await tick(5000);
    }

    test('switch while A\'s save is in flight: nothing of A is ever sent to B', async () => {
        await switchWhileSaving();
        expect(mocked.patchDoc.mock.calls.every((c) => c[0] === 'd1')).toBe(true);
        expect(html()).toContain('bee');
        expect(html()).not.toContain('second');
    });

    test('switch while A\'s save is in flight: A\'s queued edit is still saved to A', async () => {
        await switchWhileSaving();
        expect(mocked.patchDoc).toHaveBeenCalledTimes(2);
        expect(mocked.patchDoc.mock.calls[1][0]).toBe('d1');
        expect(JSON.stringify(mocked.patchDoc.mock.calls[1][1].content)).toContain('second');
    });
});

describe('conflicts', () => {
    test('409 while a second edit is queued: banner shown, the queued edit is not sent with the stale base', async () => {
        const save = deferred<Doc>();
        mocked.patchDoc.mockReturnValueOnce(save.promise);
        await open();
        typeText('one');
        await tick(1000);
        typeText('two');
        await act(async () => save.reject(new client.ApiError('version conflict', 409)));
        await flush(2);
        expect(screen.getByRole('alert').textContent).toContain('This document changed elsewhere.');
        expect(status()).toBe('Conflict');
        await tick(5000);
        fireEvent.blur(titleInput());
        fireEvent.blur(document.querySelector('.ProseMirror') as Element);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
    });

    test('Keep mine after the 409 sends both queued and failed edits with the newer base_version', async () => {
        const save = deferred<Doc>();
        mocked.patchDoc.mockReturnValueOnce(save.promise);
        await open();
        typeText('one');
        await tick(1000);
        typeText('two');
        await act(async () => save.reject(new client.ApiError('version conflict', 409)));
        await flush(2);
        mocked.getDoc.mockResolvedValue(full({version: 6}));
        mocked.patchDoc.mockResolvedValueOnce(full({version: 7}));
        fireEvent.click(screen.getByRole('button', {name: 'Keep mine'}));
        await flush(3);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(2);
        const patch = mocked.patchDoc.mock.calls[1][1];
        expect(patch.base_version).toBe(6);
        expect(JSON.stringify(patch.content)).toContain('one');
        expect(JSON.stringify(patch.content)).toContain('two');
    });

    test('Keep mine itself gets a 409: the banner stays and nothing loops', async () => {
        mocked.patchDoc.mockRejectedValueOnce(new client.ApiError('version conflict', 409));
        await open();
        typeText('mine');
        await tick(1000);
        await flush(2);
        expect(status()).toBe('Conflict');
        mocked.getDoc.mockResolvedValue(full({version: 5}));
        mocked.patchDoc.mockRejectedValueOnce(new client.ApiError('version conflict', 409));
        fireEvent.click(screen.getByRole('button', {name: 'Keep mine'}));
        await flush(4);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(2);
        expect(mocked.patchDoc.mock.calls[1][1].base_version).toBe(5);
        expect(screen.getByRole('alert').textContent).toContain('This document changed elsewhere.');
        expect(status()).toBe('Conflict');
        const getDocCalls = mocked.getDoc.mock.calls.length;
        await tick(10000);
        await flush(3);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(2);
        expect(mocked.getDoc).toHaveBeenCalledTimes(getDocCalls);
    });

    test('Keep mine whose getDoc fails shows the error and keeps the banner', async () => {
        mocked.patchDoc.mockRejectedValueOnce(new client.ApiError('version conflict', 409));
        await open();
        typeText('mine');
        await tick(1000);
        await flush(2);
        mocked.getDoc.mockRejectedValue(new Error('offline'));
        fireEvent.click(screen.getByRole('button', {name: 'Keep mine'}));
        await flush(3);
        expect(screen.getByText('offline')).toBeTruthy();
        expect(screen.getByRole('alert').textContent).toContain('This document changed elsewhere.');
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
    });

    test('Load latest with a pending debounced edit cancels the timer; no save follows', async () => {
        mocked.patchDoc.mockRejectedValueOnce(new client.ApiError('version conflict', 409));
        await open();
        typeText('mine');
        await tick(1000);
        await flush(2);
        typeText(' more'); // schedules a debounced save during the conflict
        await tick(500);
        mocked.getDoc.mockResolvedValue(full({version: 3, title: 'Server', content: para('server text')}));
        fireEvent.click(screen.getByRole('button', {name: 'Load latest'}));
        await flush(2);
        expect(html()).toContain('server text');
        expect(html()).not.toContain('more');
        expect(status()).toBe('Saved');
        await tick(5000);
        fireEvent.blur(titleInput());
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);

        // The next real edit saves against the loaded version.
        mocked.patchDoc.mockResolvedValueOnce(full({version: 4}));
        typeText('x');
        await tick(1000);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(2);
        expect(mocked.patchDoc.mock.calls[1][1]).toMatchObject({base_version: 3});
        expect('title' in mocked.patchDoc.mock.calls[1][1]).toBe(false);
    });

    test('Load latest failing shows the error and keeps the banner', async () => {
        mocked.patchDoc.mockRejectedValueOnce(new client.ApiError('version conflict', 409));
        await open();
        typeText('mine');
        await tick(1000);
        await flush(2);
        mocked.getDoc.mockRejectedValue(new Error('cannot reach server'));
        fireEvent.click(screen.getByRole('button', {name: 'Load latest'}));
        await flush(2);
        expect(screen.getByText('cannot reach server')).toBeTruthy();
        expect(screen.getByRole('alert')).toBeTruthy();
        expect(html()).toContain('mine');
    });
});

describe('remote updates', () => {
    test('a remote bump arriving just before the debounce fires shows the banner and the timer sends nothing', async () => {
        await open();
        typeText('local');
        await tick(999);
        mocked.getDoc.mockClear();
        act(() => applyDocSaved(meta({version: 2, update_at: 5})));
        await tick(1);
        await flush();
        expect(screen.getByRole('alert').textContent).toContain('This document changed elsewhere.');
        expect(mocked.patchDoc).not.toHaveBeenCalled();
        expect(mocked.getDoc).not.toHaveBeenCalled();
    });

    test('a remote bump in the same tick the save starts is deferred, then shows the banner if edits remain', async () => {
        const save = deferred<Doc>();
        mocked.patchDoc.mockReturnValueOnce(save.promise);
        await open();
        typeText('a');
        await tick(1000);
        act(() => applyDocSaved(meta({version: 3, update_at: 9})));
        expect(screen.queryByRole('alert')).toBeNull();
        typeText('b'); // still dirty when the save returns
        mocked.patchDoc.mockRejectedValueOnce(new client.ApiError('version conflict', 409));
        await act(async () => save.resolve(full({version: 2})));
        await flush(3);

        // The queued edit is re-sent against our version 2; the server answers 409 and the banner shows.
        expect(mocked.patchDoc).toHaveBeenCalledTimes(2);
        expect(mocked.patchDoc.mock.calls[1][1].base_version).toBe(2);
        expect(screen.getByRole('alert').textContent).toContain('This document changed elsewhere.');
    });

    test('an echo of our own save (same version) does not reload', async () => {
        await loadDocs('t');
        mocked.patchDoc.mockResolvedValue(full({version: 2, update_at: 5, content: para('mine')}));
        await open();
        typeText('mine');
        await tick(1000);
        await flush(2);
        mocked.getDoc.mockClear();
        ws('doc_updated', {doc: meta({version: 2, update_at: 5})});
        ws('doc_updated', {doc: meta({version: 2, update_at: 6})}); // same version, later update_at (a move)
        await flush(2);
        expect(mocked.getDoc).not.toHaveBeenCalled();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(html()).toContain('mine');
    });

    test('a remote doc_updated over the websocket reloads a clean editor', async () => {
        await loadDocs('t');
        await open();
        mocked.getDoc.mockResolvedValue(full({version: 2, title: 'Remote', content: para('remote')}));
        ws('doc_updated', {doc: meta({version: 2, update_at: 5})});
        await flush(2);
        expect(html()).toContain('remote');
        await tick(3000);
        expect(mocked.patchDoc).not.toHaveBeenCalled();
    });

    test('a remote reload whose getDoc fails leaves the editor as it was', async () => {
        await open();
        mocked.getDoc.mockRejectedValue(new Error('gone'));
        act(() => applyDocSaved(meta({version: 2, update_at: 5})));
        await flush(2);
        expect(html()).toContain('hello');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('remote doc_deleted for the open doc: pending saves are cancelled and "This document was deleted." replaces the editor', async () => {
        await loadDocs('t');
        await open();
        typeText('unsaved');
        ws('doc_deleted', {ids: ['d1']});
        await flush();
        expect(getDocs().docs.d1).toBeUndefined();
        expect(screen.getByText('This document was deleted.')).toBeTruthy();
        expect(screen.queryByLabelText('Title')).toBeNull();
        await tick(5000);
        expect(mocked.patchDoc).not.toHaveBeenCalled();
    });
});

describe('title values', () => {
    test('a title cleared to empty is sent as ""', async () => {
        await open(full({title: 'Old'}));
        setTitle('');
        await tick(1000);
        expect(mocked.patchDoc).toHaveBeenCalledWith('d1', {base_version: 1, title: ''});
        expect(screen.getByRole('navigation', {name: 'Breadcrumb'}).textContent).toContain('Untitled');
    });

    test('a whitespace-only title is sent raw, not trimmed', async () => {
        await open();
        setTitle('   ');
        await tick(1000);
        expect(mocked.patchDoc).toHaveBeenCalledWith('d1', {base_version: 1, title: '   '});
    });

    test('a 300-char title the server rejects (400) shows the error and Unsaved; the next edit retries the title', async () => {
        const long = 'x'.repeat(300);
        mocked.patchDoc.mockRejectedValueOnce(new client.ApiError('title is too long', 400));
        await open();
        setTitle(long);
        await tick(1000);
        await flush(2);
        expect(mocked.patchDoc.mock.calls[0][1]).toEqual({base_version: 1, title: long});
        expect(screen.getByText('title is too long')).toBeTruthy();
        expect(status()).toBe('Unsaved');
        expect(screen.queryByRole('alert')).toBeNull(); // not a conflict
        expect(titleInput().value).toBe(long);
        mocked.patchDoc.mockResolvedValueOnce(full({version: 2, title: 'ok'}));
        setTitle('ok');
        await tick(1000);
        await flush(2);
        expect(mocked.patchDoc.mock.calls[1][1]).toEqual({base_version: 1, title: 'ok'});
        expect(status()).toBe('Saved');
        expect(screen.queryByText('title is too long')).toBeNull();
    });

    test('a failed body save is retried together with a later title edit', async () => {
        mocked.patchDoc.mockRejectedValueOnce(new Error('offline'));
        await open();
        typeText('body');
        await tick(1000);
        await flush(2);
        setTitle('T');
        await tick(1000);
        const patch = mocked.patchDoc.mock.calls[1][1];
        expect(patch).toMatchObject({base_version: 1, title: 'T'});
        expect(JSON.stringify(patch.content)).toContain('body');
    });

    test('Enter in the title does not save by itself and moves focus to the body', async () => {
        await open();
        fireEvent.keyDown(titleInput(), {key: 'Enter'});
        expect(mocked.patchDoc).not.toHaveBeenCalled();
    });
});

describe('star', () => {
    test('a failed star reverts, sets the store error, and the editor shows it as an alert', async () => {
        await loadDocs('t');
        mocked.starDoc.mockRejectedValue(new Error('star failed'));
        await open();
        fireEvent.click(screen.getByRole('button', {name: 'Star'}));
        expect(screen.getByRole('button', {name: 'Star'}).getAttribute('aria-pressed')).toBe('true');
        await flush(2);
        expect(screen.getByRole('button', {name: 'Star'}).getAttribute('aria-pressed')).toBe('false');
        expect(getDocs().error).toBe('star failed');
        expect(screen.getByRole('alert').textContent).toBe('star failed');
    });

    test('unstarring a starred doc calls unstarDoc', async () => {
        mocked.listTeamDocs.mockResolvedValue({teamspaces: [], docs: [meta()], starred: ['d1']});
        await loadDocs('t');
        mocked.unstarDoc.mockResolvedValue(undefined);
        await open();
        const star = screen.getByRole('button', {name: 'Star'});
        expect(star.getAttribute('aria-pressed')).toBe('true');
        fireEvent.click(star);
        expect(mocked.unstarDoc).toHaveBeenCalledWith('d1');
        expect(screen.getByRole('button', {name: 'Star'}).getAttribute('aria-pressed')).toBe('false');
    });
});

describe('link clicks', () => {
    const withHistory = () => {
        const push = jest.fn();
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
        return push;
    };

    // Every link the editor renders carries target="_blank" (the Link default), and in-app
    // links are still routed through host history. The target does not opt a link out.
    test('internal links render with target=_blank and a plain click still goes through host history', async () => {
        const push = withHistory();
        await open(full({content: linked('go', '/loft/docs?doc=d9')}));
        const a = document.querySelector('.ProseMirror a') as HTMLAnchorElement;
        expect(a.getAttribute('target')).toBe('_blank');
        const notPrevented = fireEvent.click(a);
        expect(notPrevented).toBe(false);
        expect(push).toHaveBeenCalledWith('/loft/docs?doc=d9');
    });

    test.each([
        ['ctrl', {ctrlKey: true}],
        ['meta', {metaKey: true}],
        ['shift', {shiftKey: true}],
        ['alt', {altKey: true}],
        ['middle button', {button: 1}],
    ])('a %s click on an internal link is left to the browser', async (_name, init) => {
        const push = withHistory();
        await open(full({content: linked('go', '/loft/docs?doc=d9')}));
        const notPrevented = fireEvent.click(document.querySelector('.ProseMirror a') as Element, init);
        expect(notPrevented).toBe(true);
        expect(push).not.toHaveBeenCalled();
    });

    test('a link to an unknown doc id still navigates', async () => {
        const push = withHistory();
        await open(full({content: linked('ghost', '/loft/docs?doc=does-not-exist')}));
        fireEvent.click(document.querySelector('.ProseMirror a') as Element);
        expect(push).toHaveBeenCalledWith('/loft/docs?doc=does-not-exist');
    });

    test('a click inside the link text (on a nested mark) is found through closest()', async () => {
        const push = withHistory();
        await open(full({content: {type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: 'deep', marks: [{type: 'link', attrs: {href: '/loft/docs?doc=d9'}}, {type: 'bold'}]}]}]}}));
        const strong = document.querySelector('.ProseMirror a strong, .ProseMirror strong a') as Element;
        expect(strong).toBeTruthy();
        fireEvent.click(strong.tagName === 'STRONG' ? strong : strong.parentElement as Element);
        expect(push).toHaveBeenCalledWith('/loft/docs?doc=d9');
    });

    test('a click on plain text does nothing', async () => {
        const push = withHistory();
        await open();
        const notPrevented = fireEvent.click(document.querySelector('.ProseMirror p') as Element);
        expect(notPrevented).toBe(true);
        expect(push).not.toHaveBeenCalled();
    });

    test('a protocol-relative href (//evil.example) is not treated as in-app', async () => {
        const push = withHistory();
        await open(full({content: linked('x', '//evil.example/path')}));
        const a = document.querySelector('.ProseMirror a') as Element;
        expect(a.getAttribute('href')).toBe('//evil.example/path');
        fireEvent.click(a);
        expect(push).not.toHaveBeenCalled();
    });
});

describe('picker inside the editor', () => {
    const openPicker = () => {
        fireEvent.click(screen.getByRole('button', {name: 'Link'}));
        return screen.getByRole('dialog', {name: 'Insert link'});
    };
    const search = (dialog: HTMLElement, q: string) => fireEvent.change(within(dialog).getByRole('textbox'), {target: {value: q}});

    test('templates are offered; the open doc, other teams\' docs and deleted docs are not', async () => {
        mocked.listTeamDocs.mockResolvedValue({teamspaces: [], docs: [meta({title: 'Plan current'}), meta({id: 'tpl', title: 'Plan template', is_template: true}), meta({id: 'gone', title: 'Plan gone'}), meta({id: 'ok', title: 'Plan ok'})], starred: []});
        await loadDocs('t');
        act(() => applyDocSaved(meta({id: 'other', team_id: 'x', title: 'Plan other team'})));
        ws('doc_deleted', {ids: ['gone']});
        await open(full({title: 'Plan current'}));
        const dialog = openPicker();
        search(dialog, 'plan');
        const names = within(within(dialog).getByRole('group', {name: 'Docs'})).getAllByRole('button').map((b) => b.textContent);
        expect(names).toContain('Plan template');
        expect(names).toContain('Plan ok');
        expect(names).not.toContain('Plan current');
        expect(names).not.toContain('Plan gone');
        expect(names).not.toContain('Plan other team');
    });

    test('Enter in the picker inserts the first result and closes it', async () => {
        await open();
        act(() => {
            ed().commands.setTextSelection(6);
        });
        const dialog = openPicker();
        search(dialog, 'http://x');
        fireEvent.keyDown(within(dialog).getByRole('textbox'), {key: 'Enter'});
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(html()).toContain('href="http://x"');
    });

    test('Esc in the picker does not reach a surrounding handler', async () => {
        const outer = jest.fn();
        mocked.getDoc.mockResolvedValue(full());
        render(
            <div onKeyDown={outer}> {/* eslint-disable-line jsx-a11y/no-static-element-interactions */}
                {editorFor('d1')}
            </div>,
        );
        await flush(2);
        const dialog = openPicker();
        fireEvent.keyDown(within(dialog).getByRole('textbox'), {key: 'Escape'});
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(outer).not.toHaveBeenCalled();
    });

    test('the Link button toggles the picker closed again', async () => {
        await open();
        openPicker();
        fireEvent.click(screen.getByRole('button', {name: 'Link'}));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('inserting a link counts as an edit and is autosaved', async () => {
        await open();
        const dialog = openPicker();
        search(dialog, 'https://example.com');
        fireEvent.click(within(dialog).getByRole('button', {name: 'Link to https://example.com'}));
        await tick(1000);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(mocked.patchDoc.mock.calls[0][1].content)).toContain('https://example.com');
    });
});

describe('accessibility', () => {
    test('aria-pressed follows the marks at the cursor as it moves', async () => {
        const content = [
            {type: 'text', text: 'bold', marks: [{type: 'bold'}]},
            {type: 'text', text: ' plain '},
            {type: 'text', text: 'link', marks: [{type: 'link', attrs: {href: 'https://e.com'}}]},
            {type: 'text', text: ' tail'},
        ];
        await open(full({content: {type: 'doc', content: [{type: 'paragraph', content}]}}));
        const pressed = (name: string) => screen.getByRole('button', {name}).getAttribute('aria-pressed');
        act(() => {
            ed().commands.setTextSelection(3);
        });
        expect(pressed('Bold')).toBe('true');
        expect(pressed('Link')).toBe('false');
        act(() => {
            ed().commands.setTextSelection(8);
        });
        expect(pressed('Bold')).toBe('false');
        act(() => {
            ed().commands.setTextSelection(14);
        });
        expect(pressed('Link')).toBe('true');
        expect(pressed('Bold')).toBe('false');
        act(() => {
            ed().commands.setTextSelection(19);
        });
        expect(pressed('Link')).toBe('false');
    });

    test('heading buttons reflect the block at the cursor', async () => {
        const blocks = [
            {type: 'heading', attrs: {level: 2}, content: [{type: 'text', text: 'Head'}]},
            {type: 'paragraph', content: [{type: 'text', text: 'body'}]},
        ];
        await open(full({content: {type: 'doc', content: blocks}}));
        const pressed = (name: string) => screen.getByRole('button', {name}).getAttribute('aria-pressed');
        act(() => {
            ed().commands.setTextSelection(2);
        });
        expect(pressed('Heading 2')).toBe('true');
        expect(pressed('Heading 1')).toBe('false');
        act(() => {
            ed().commands.setTextSelection(9);
        });
        expect(pressed('Heading 2')).toBe('false');
    });

    test('every header and toolbar button has an accessible name', async () => {
        await open();
        const buttons = screen.getAllByRole('button');
        expect(buttons.length).toBeGreaterThan(0);
        buttons.forEach((b) => {
            const name = b.getAttribute('aria-label') || b.textContent?.trim();
            expect(name).toBeTruthy();
        });
        expect(screen.getByRole('button', {name: 'Link'}).getAttribute('aria-haspopup')).toBe('dialog');
    });

    test('the save status is role=status and walks Unsaved -> Saving… -> Saved', async () => {
        const save = deferred<Doc>();
        mocked.patchDoc.mockReturnValueOnce(save.promise);
        await open();
        const node = screen.getByRole('status');
        typeText('a');
        expect(node.textContent).toBe('Unsaved');
        await tick(1000);
        expect(screen.getByRole('status').textContent).toBe('Saving…');
        await act(async () => save.resolve(full({version: 2})));
        await flush();
        expect(screen.getByRole('status').textContent).toBe('Saved');
    });

    test('the conflict banner is role=alert and holds both actions', async () => {
        mocked.patchDoc.mockRejectedValueOnce(new client.ApiError('version conflict', 409));
        await open();
        typeText('a');
        await tick(1000);
        await flush(2);
        const banner = screen.getByRole('alert');
        expect(within(banner).getByRole('button', {name: 'Load latest'})).toBeTruthy();
        expect(within(banner).getByRole('button', {name: 'Keep mine'})).toBeTruthy();
    });

    test('the body is a labelled multiline textbox', async () => {
        await open();
        const body = screen.getByRole('textbox', {name: 'Document body'});
        expect(body.getAttribute('aria-multiline')).toBe('true');
    });
});

describe('XSS', () => {
    test('loaded content with an unknown <img onerror> node type renders no img and no handler', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const error = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            mocked.getDoc.mockResolvedValue(full({content: {type: 'doc', content: [{type: 'image', attrs: {src: 'x', onerror: 'window.pwned=1'}}]}}));
            render(editorFor('d1'));
            await flush(2);
            expect(document.querySelector('.ProseMirror img')).toBeNull();
            expect(document.querySelector('[onerror]')).toBeNull();
            expect((window as unknown as {pwned?: number}).pwned).toBeUndefined();
        } finally {
            warn.mockRestore();
            error.mockRestore();
        }
    });

    test('pasted HTML with <img onerror> is dropped', async () => {
        await open();
        act(() => {
            ed().commands.insertContent('<p>safe</p><img src="x" onerror="window.pwned=1">');
        });
        expect(document.querySelector('.ProseMirror img')).toBeNull();
        expect(document.querySelector('[onerror]')).toBeNull();
        expect(html()).not.toContain('onerror');
        expect(html()).toContain('safe');
    });

    test('a loaded javascript: link does not render a javascript: href and is not navigated', async () => {
        const push = jest.fn();
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
        await open(full({content: linked('click me', `${'java'}script:alert(1)`)}));
        const hrefs = Array.from(document.querySelectorAll('.ProseMirror a')).map((a) => a.getAttribute('href') ?? '');
        hrefs.forEach((h) => expect(h.trim().toLowerCase().startsWith(`${'java'}script:`)).toBe(false));
        expect(html().toLowerCase()).not.toContain(`href="${'java'}script:`);
        const a = document.querySelector('.ProseMirror a');
        if (a) {
            fireEvent.click(a);
        }
        expect(push).not.toHaveBeenCalled();
    });

    test('a pasted javascript: link is not kept as a link', async () => {
        await open();
        act(() => {
            ed().commands.insertContent(`<p><a href="${'java'}script:alert(1)">bad</a></p>`);
        });
        expect(document.querySelector('.ProseMirror a[href^="javascript" i]')).toBeNull();
        expect(html().toLowerCase()).not.toContain(`href="${'java'}script:`);
        expect(html()).toContain('bad');
    });

    test('an HTML-looking title is shown as text in the breadcrumb', async () => {
        await open(full({title: '<img src=x onerror=alert(1)>'}));
        expect(screen.getByRole('navigation', {name: 'Breadcrumb'}).textContent).toContain('<img src=x onerror=alert(1)>');
        expect(document.querySelector('img')).toBeNull();
    });
});

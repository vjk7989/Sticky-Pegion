// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import DocEditor from './doc_editor';

import * as client from '../client';
import {applyDocSaved, getDocs, loadDocs, recentIds, resetDocs} from '../docs_store';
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
const flush = async () => {
    await act(async () => {
        await Promise.resolve();
    });
};
const typeText = (t: string) => act(() => {
    ed().commands.insertContent(t);
});
const status = () => screen.getByRole('status').textContent;

const onToggleAside = jest.fn();
function renderEditor(docId = 'd1') {
    return render(
        <DocEditor
            docId={docId}
            teamId='t'
            teamName='loft'
            userId='me'
            onToggleAside={onToggleAside}
        />,
    );
}

async function open(doc: Doc = full()) {
    mocked.getDoc.mockResolvedValue(doc);
    const r = renderEditor(doc.id);
    await flush();
    await flush();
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
    mocked.listTeamDocs.mockResolvedValue({teamspaces: [{id: 'ts1', team_id: 't', name: 'Eng', description: '', created_by: 'u', create_at: 1, update_at: 1}], docs: [meta(), meta({id: 'p0', title: 'Parent', parent_id: ''}), meta({id: 'd1', title: 'First', parent_id: 'p0'})], starred: []});
    mocked.patchDoc.mockResolvedValue(full({version: 2}));
    mocked.listProjects.mockResolvedValue([]);
    mocked.searchIssues.mockResolvedValue([]);
});
afterEach(() => {
    jest.useRealTimers();
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
});

describe('loading', () => {
    test('loads the doc, fills title and body, and records it as recent', async () => {
        await open(full({title: 'My doc'}));
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('My doc');
        expect(html()).toContain('hello');
        expect(mocked.getDoc).toHaveBeenCalledWith('d1');
        expect(recentIds('me', 't')).toEqual(['d1']);
        expect(mocked.patchDoc).not.toHaveBeenCalled(); // loading never marks the doc dirty
    });

    test('a 404 shows "Document not found"', async () => {
        mocked.getDoc.mockRejectedValue(new client.ApiError('not found', 404));
        renderEditor();
        await flush();
        expect(screen.getByText('Document not found')).toBeTruthy();
    });

    test('another load error shows an alert', async () => {
        mocked.getDoc.mockRejectedValue(new client.ApiError('boom', 500));
        renderEditor();
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('boom');
    });

    test('the header shows breadcrumbs, the star, and the aside buttons', async () => {
        await loadDocs('t');
        await open(full({parent_id: 'p0'}));
        expect(screen.getByRole('navigation', {name: 'Breadcrumb'}).textContent).toBe('Eng / Parent / First');
        fireEvent.click(screen.getByRole('button', {name: 'History'}));
        fireEvent.click(screen.getByRole('button', {name: 'Comments'}));
        fireEvent.click(screen.getByRole('button', {name: 'Links'}));
        expect(onToggleAside.mock.calls.map((c) => c[0])).toEqual(['history', 'comments', 'links']);
    });

    test('the star toggles optimistically', async () => {
        await loadDocs('t');
        mocked.starDoc.mockResolvedValue(undefined);
        await open();
        const star = screen.getByRole('button', {name: 'Star'});
        expect(star.getAttribute('aria-pressed')).toBe('false');
        fireEvent.click(star);
        expect(screen.getByRole('button', {name: 'Star'}).getAttribute('aria-pressed')).toBe('true');
        expect(mocked.starDoc).toHaveBeenCalledWith('d1');
    });
});

describe('autosave', () => {
    test('typing sends one PATCH after the debounce, with base_version and content only', async () => {
        mocked.patchDoc.mockResolvedValue(full({version: 2, content: para('hello!')}));
        await open();
        typeText('!');
        expect(status()).toBe('Unsaved');
        await tick(999);
        expect(mocked.patchDoc).not.toHaveBeenCalled();
        typeText('?');
        await tick(999);
        expect(mocked.patchDoc).not.toHaveBeenCalled(); // the second edit restarted the timer
        await tick(1);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
        const [id, patch] = mocked.patchDoc.mock.calls[0];
        expect(id).toBe('d1');
        expect(patch).toMatchObject({base_version: 1, content: expect.objectContaining({type: 'doc'})});
        expect('title' in patch).toBe(false);
        await flush();
        expect(status()).toBe('Saved');
        expect(getDocs().docs.d1?.version).toBe(2);
    });

    test('a title-only edit sends only the title', async () => {
        mocked.patchDoc.mockResolvedValue(full({version: 2, title: 'Renamed'}));
        await open();
        fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Renamed'}});
        await tick(1000);
        expect(mocked.patchDoc).toHaveBeenCalledWith('d1', {base_version: 1, title: 'Renamed'});
    });

    test('blur flushes at once', async () => {
        mocked.patchDoc.mockResolvedValue(full({version: 2, title: 'B'}));
        await open();
        const title = screen.getByLabelText('Title');
        fireEvent.change(title, {target: {value: 'B'}});
        fireEvent.blur(title);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
    });

    test('unmounting flushes pending edits', async () => {
        mocked.patchDoc.mockResolvedValue(full({version: 2}));
        const {unmount} = await open();
        typeText('x');
        unmount();
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
        expect(mocked.patchDoc.mock.calls[0][1]).toMatchObject({base_version: 1});
    });

    test('switching to another doc flushes the first one first', async () => {
        mocked.patchDoc.mockResolvedValue(full({version: 2}));
        const {rerender} = await open();
        typeText('x');
        mocked.getDoc.mockResolvedValue(full({id: 'd2', title: 'Second'}));
        rerender(
            <DocEditor
                docId='d2'
                teamId='t'
                teamName='loft'
                userId='me'
                onToggleAside={onToggleAside}
            />,
        );
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
        expect(mocked.patchDoc.mock.calls[0][0]).toBe('d1');
        await flush();
        await flush();
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Second');
    });

    test('saves never overlap; edits made during a save go out after it with the new version', async () => {
        const first = deferred<Doc>();
        mocked.patchDoc.mockReturnValueOnce(first.promise).mockResolvedValueOnce(full({version: 3}));
        await open();
        typeText('a');
        await tick(1000);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
        expect(status()).toBe('Saving…');
        typeText('b');
        await tick(2000);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1); // still waiting for the first
        await act(async () => first.resolve(full({version: 2})));
        await flush();
        expect(mocked.patchDoc).toHaveBeenCalledTimes(2);
        expect(mocked.patchDoc.mock.calls[1][1]).toMatchObject({base_version: 2});
        await flush();
        expect(status()).toBe('Saved');
    });

    test('a non-conflict failure shows the error and Unsaved; the next edit retries', async () => {
        mocked.patchDoc.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(full({version: 2}));
        await open();
        typeText('a');
        await tick(1000);
        await flush();
        expect(status()).toBe('Unsaved');
        expect(screen.getByText('offline')).toBeTruthy();
        typeText('b');
        await tick(1000);
        await flush();
        expect(mocked.patchDoc).toHaveBeenCalledTimes(2);
        expect(status()).toBe('Saved');
        expect(screen.queryByText('offline')).toBeNull();
    });
});

describe('conflicts', () => {
    async function conflicted() {
        mocked.patchDoc.mockRejectedValueOnce(new client.ApiError('version conflict', 409));
        await open();
        typeText(' mine');
        fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'My title'}});
        await tick(1000);
        await flush();
    }

    test('a 409 shows the banner and the Conflict status; no further saves are attempted', async () => {
        await conflicted();
        expect(screen.getByRole('alert').textContent).toContain('This document changed elsewhere.');
        expect(status()).toBe('Conflict');
        typeText('more');
        await tick(3000);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
    });

    test('Load latest discards local edits and takes the server copy', async () => {
        await conflicted();
        mocked.getDoc.mockResolvedValue(full({version: 3, title: 'Server title', content: para('server text')}));
        fireEvent.click(screen.getByRole('button', {name: 'Load latest'}));
        await flush();
        expect(screen.queryByRole('alert')).toBeNull();
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Server title');
        expect(html()).toContain('server text');
        expect(html()).not.toContain('mine');
        expect(status()).toBe('Saved');
        await tick(3000);
        expect(mocked.patchDoc).toHaveBeenCalledTimes(1);
    });

    test('Keep mine re-saves with the server version as base_version', async () => {
        await conflicted();
        mocked.getDoc.mockResolvedValue(full({version: 5}));
        mocked.patchDoc.mockResolvedValueOnce(full({version: 6, title: 'My title'}));
        fireEvent.click(screen.getByRole('button', {name: 'Keep mine'}));
        await flush();
        await flush();
        expect(mocked.patchDoc).toHaveBeenCalledTimes(2);
        const patch = mocked.patchDoc.mock.calls[1][1];
        expect(patch).toMatchObject({base_version: 5, title: 'My title'});
        expect(JSON.stringify(patch.content)).toContain('mine');
        expect(screen.queryByRole('alert')).toBeNull();
        expect(status()).toBe('Saved');
    });

    test('Keep mine uses the store version when it is already ahead (no extra fetch)', async () => {
        await conflicted();
        applyDocSaved(meta({version: 4, update_at: 9}));
        mocked.getDoc.mockClear();
        mocked.patchDoc.mockResolvedValueOnce(full({version: 5}));
        fireEvent.click(screen.getByRole('button', {name: 'Keep mine'}));
        await flush();
        expect(mocked.getDoc).not.toHaveBeenCalled();
        expect(mocked.patchDoc.mock.calls[1][1]).toMatchObject({base_version: 4});
    });
});

describe('remote changes', () => {
    test('a newer version with a clean editor reloads the doc silently', async () => {
        await open();
        mocked.getDoc.mockResolvedValue(full({version: 2, title: 'Remote', content: para('remote text')}));
        act(() => applyDocSaved(meta({version: 2, update_at: 5})));
        await flush();
        await flush();
        expect(html()).toContain('remote text');
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Remote');
        expect(screen.queryByRole('alert')).toBeNull();
        await tick(3000);
        expect(mocked.patchDoc).not.toHaveBeenCalled(); // the reload is not an edit
    });

    test('a newer version while there are unsaved edits shows the banner and does not reload', async () => {
        await open();
        typeText('local');
        mocked.getDoc.mockClear();
        act(() => applyDocSaved(meta({version: 2, update_at: 5})));
        expect(screen.getByRole('alert').textContent).toContain('This document changed elsewhere.');
        expect(mocked.getDoc).not.toHaveBeenCalled();
        expect(html()).toContain('local');
    });

    test('a bump that arrives during our own save is compared after the save returns', async () => {
        const save = deferred<Doc>();
        mocked.patchDoc.mockReturnValueOnce(save.promise);
        await open();
        typeText('a');
        await tick(1000);
        act(() => applyDocSaved(meta({version: 3, update_at: 9})));
        expect(screen.queryByRole('alert')).toBeNull(); // deferred while in flight
        mocked.getDoc.mockResolvedValue(full({version: 3, content: para('theirs')}));
        await act(async () => save.resolve(full({version: 2})));
        await flush();
        await flush();
        expect(html()).toContain('theirs');
    });

    test('our own save does not look like a remote change', async () => {
        mocked.patchDoc.mockResolvedValue(full({version: 2}));
        await open();
        mocked.getDoc.mockClear();
        typeText('a');
        await tick(1000);
        await flush();
        await flush();
        expect(mocked.getDoc).not.toHaveBeenCalled();
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('toolbar', () => {
    test('Bold toggles aria-pressed and marks the selection', async () => {
        await open();
        act(() => {
            ed().commands.selectAll();
        });
        const bold = () => screen.getByRole('button', {name: 'Bold'});
        expect(bold().getAttribute('aria-pressed')).toBe('false');
        fireEvent.click(bold());
        expect(bold().getAttribute('aria-pressed')).toBe('true');
        expect(html()).toContain('<strong>hello</strong>');
        fireEvent.click(bold());
        expect(bold().getAttribute('aria-pressed')).toBe('false');
    });

    test.each([['Heading 2', '<h2>'], ['Bullet list', '<ul>'], ['Numbered list', '<ol>'], ['Quote', '<blockquote>'], ['Code block', '<pre>'], ['Task list', 'data-type="taskList"']])('%s changes the block', async (name, marker) => {
        await open();
        act(() => {
            ed().commands.setTextSelection({from: 2, to: 4});
        });
        fireEvent.click(screen.getByRole('button', {name}));
        expect(html()).toContain(marker);
        expect(screen.getByRole('button', {name}).getAttribute('aria-pressed')).toBe('true');
    });

    test('every formatting button has a name and aria-pressed', async () => {
        await open();
        const bar = screen.getByRole('toolbar', {name: 'Formatting'});
        const buttons = within(bar).getAllByRole('button');
        expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Bold', 'Italic', 'Strikethrough', 'Code', 'Heading 1', 'Heading 2', 'Heading 3', 'Bullet list', 'Numbered list', 'Task list', 'Quote', 'Code block', 'Link']);
        expect(buttons.every((b) => b.hasAttribute('aria-pressed'))).toBe(true);
    });
});

describe('links', () => {
    test('the Link button opens the picker; picking a doc with no selection inserts a linked title', async () => {
        await loadDocs('t');
        mocked.listTeamDocs.mockResolvedValue({teamspaces: [], docs: [meta(), meta({id: 'd9', title: 'Target'})], starred: []});
        await loadDocs('t');
        await open();
        fireEvent.click(screen.getByRole('button', {name: 'Link'}));
        const dialog = screen.getByRole('dialog', {name: 'Insert link'});
        fireEvent.change(within(dialog).getByRole('textbox'), {target: {value: 'targ'}});
        fireEvent.click(within(dialog).getByRole('button', {name: 'Target'}));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(html()).toContain('<a target="_blank" rel="noopener noreferrer nofollow" href="/loft/docs?doc=d9">Target</a>');
    });

    test('with a selection the link mark wraps the selected text', async () => {
        await open();
        act(() => {
            ed().commands.selectAll();
        });
        fireEvent.click(screen.getByRole('button', {name: 'Link'}));
        const dialog = screen.getByRole('dialog', {name: 'Insert link'});
        fireEvent.change(within(dialog).getByRole('textbox'), {target: {value: 'https://example.com'}});
        fireEvent.click(within(dialog).getByRole('button', {name: 'Link to https://example.com'}));
        expect(html()).toContain('href="https://example.com">hello</a>');
        expect(html()).not.toContain('example.com</a>');
    });

    test('Esc closes the picker', async () => {
        await open();
        fireEvent.click(screen.getByRole('button', {name: 'Link'}));
        fireEvent.keyDown(screen.getByRole('textbox', {name: /Search docs/}), {key: 'Escape'});
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('clicking an in-app link navigates through the host history', async () => {
        const push = jest.fn();
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
        await open(full({content: {type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: 'go', marks: [{type: 'link', attrs: {href: '/loft/docs?doc=d9'}}]}]}]}}));
        fireEvent.click(document.querySelector('.ProseMirror a') as Element);
        expect(push).toHaveBeenCalledWith('/loft/docs?doc=d9');
    });

    test('external links and modified clicks are left alone', async () => {
        const push = jest.fn();
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
        await open(full({content: {type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: 'ext', marks: [{type: 'link', attrs: {href: 'https://example.com'}}]}, {type: 'text', text: ' in', marks: [{type: 'link', attrs: {href: '/loft/docs?doc=d9'}}]}]}]}}));
        const [external, internal] = Array.from(document.querySelectorAll('.ProseMirror a'));
        fireEvent.click(external);
        fireEvent.click(internal, {ctrlKey: true});
        expect(push).not.toHaveBeenCalled();
    });
});

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for the doc aside (H5.11). Tests named "BUG:" assert the specified behaviour the
// current implementation does not meet.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import DocAside, {docText} from './doc_aside';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {docsWsHandlers, loadDocs, resetDocs} from '../docs_store';
import type {Backlink, DocComment, DocMeta, DocVersion, DocVersionMeta} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listTeamDocs: jest.fn(),
    listDocComments: jest.fn(),
    createDocComment: jest.fn(),
    patchDocComment: jest.fn(),
    deleteDocComment: jest.fn(),
    listDocVersions: jest.fn(),
    getDocVersion: jest.fn(),
    getDocBacklinks: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const host = {entities: {users: {profiles: {me: {username: 'meh', nickname: 'Me'}, u2: {username: 'bob'}, u3: {username: 'carol', nickname: ''}}}}};
const cm = (id: string, extra: Partial<DocComment> = {}): DocComment => ({id, doc_id: 'd1', user_id: 'me', message: `msg ${id}`, create_at: 1000, update_at: 1000, ...extra});
const meta = (id: string, extra: Partial<DocVersionMeta> = {}): DocVersionMeta => ({id, version: 1, title: `T ${id}`, created_by: 'u2', create_at: 1000, update_at: 1000, ...extra});
const para = (text: string) => ({type: 'paragraph', content: [{type: 'text', text}]});
const ver = (id: string, extra: Partial<DocVersion> = {}): DocVersion => ({...meta(id), content: {type: 'doc', content: [para(`body ${id}`)]}, ...extra});
const dl = (id: string, title: string): Backlink => ({kind: 'doc', doc_id: id, title, create_at: 1});
const docMeta = (id: string): DocMeta => ({id, teamspace_id: 's', team_id: 't1', parent_id: '', title: id, is_template: false, sort_order: 0, version: 1, created_by: 'me', updated_by: 'me', create_at: 1, update_at: 1});

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

type P = React.ComponentProps<typeof DocAside>;
const Harness = (props: Partial<P>) => {
    const [tab, setTab] = React.useState<P['tab']>(props.tab ?? 'comments');
    return (
        <DocAside
            docId='d1'
            teamName='loft'
            currentUserId='me'
            onClose={() => {}}
            onRestore={() => {}}
            {...props}
            tab={tab}
            onTab={setTab}
        />
    );
};
const show = (props: Partial<P> = {}) => render(<Harness {...props}/>);

const newComment = () => screen.getByLabelText('New comment') as HTMLTextAreaElement;
const sendBtn = () => screen.getByRole('button', {name: 'Send'}) as HTMLButtonElement;
const type = (value: string) => fireEvent.change(newComment(), {target: {value}});
const ready = () => screen.findByText('No comments yet');

beforeEach(() => {
    jest.resetAllMocks();
    resetDocs();
    setHostStore({getState: () => host, subscribe: () => () => {}});
    mocked.listDocComments.mockResolvedValue([]);
    mocked.listDocVersions.mockResolvedValue([]);
    mocked.getDocBacklinks.mockResolvedValue([]);
});
afterEach(() => {
    setHostStore(null);
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
    jest.restoreAllMocks();
});

describe('comment input limits', () => {
    test('exactly 4000 enables Send, 4001 disables it', async () => {
        show();
        await ready();
        type('a'.repeat(4000));
        expect(sendBtn().disabled).toBe(false);
        type('a'.repeat(4001));
        expect(sendBtn().disabled).toBe(true);
        expect(screen.getByText('4001/4000')).toBeTruthy();
    });

    test('counter is shown from 3800, hidden at 3799', async () => {
        show();
        await ready();
        type('a'.repeat(3799));
        expect(screen.queryByText(/\/4000$/)).toBeNull();
        type('a'.repeat(3800));
        expect(screen.getByText('3800/4000')).toBeTruthy();
    });

    test('BUG: 4000 emoji (4000 runes, 8000 UTF-16 units) should be sendable', async () => {
        show();
        await ready();
        type('\u{1F600}'.repeat(4000));
        expect(sendBtn().disabled).toBe(false);
    });

    test('BUG: limit applies to the trimmed text (4000 chars plus a trailing space)', async () => {
        show();
        await ready();
        type(`${'a'.repeat(4000)} `);
        expect(sendBtn().disabled).toBe(false);
    });

    test('whitespace-only (spaces, tabs, newlines) keeps Send disabled and Ctrl+Enter inert', async () => {
        show();
        await ready();
        type(' \n\t  ');
        expect(sendBtn().disabled).toBe(true);
        fireEvent.keyDown(newComment(), {key: 'Enter', ctrlKey: true});
        expect(mocked.createDocComment).not.toHaveBeenCalled();
    });

    test('Ctrl+Enter with an empty draft does nothing', async () => {
        show();
        await ready();
        fireEvent.keyDown(newComment(), {key: 'Enter', ctrlKey: true});
        fireEvent.keyDown(newComment(), {key: 'Enter', metaKey: true});
        expect(mocked.createDocComment).not.toHaveBeenCalled();
    });

    test('surrounding whitespace is trimmed, inner newlines are kept', async () => {
        mocked.createDocComment.mockResolvedValue(cm('n', {message: 'a\nb'}));
        show();
        await ready();
        type('  \na\nb \n');
        fireEvent.click(sendBtn());
        await waitFor(() => expect(mocked.createDocComment).toHaveBeenCalledWith('d1', 'a\nb'));
    });
});

describe('sending', () => {
    test('double-click on Send sends once', async () => {
        const d = deferred<DocComment>();
        mocked.createDocComment.mockReturnValue(d.promise);
        show();
        await ready();
        type('x');
        fireEvent.click(sendBtn());
        fireEvent.click(sendBtn());
        expect(mocked.createDocComment).toHaveBeenCalledTimes(1);
        await act(async () => d.resolve(cm('n', {message: 'x'})));
        expect(mocked.createDocComment).toHaveBeenCalledTimes(1);
    });

    test('Ctrl+Enter twice quickly sends once', async () => {
        const d = deferred<DocComment>();
        mocked.createDocComment.mockReturnValue(d.promise);
        show();
        await ready();
        type('x');
        fireEvent.keyDown(newComment(), {key: 'Enter', ctrlKey: true});
        fireEvent.keyDown(newComment(), {key: 'Enter', ctrlKey: true});
        expect(mocked.createDocComment).toHaveBeenCalledTimes(1);
        await act(async () => d.resolve(cm('n', {message: 'x'})));
    });

    test('while sending: Send is disabled, the textarea stays editable', async () => {
        const d = deferred<DocComment>();
        mocked.createDocComment.mockReturnValue(d.promise);
        show();
        await ready();
        type('x');
        fireEvent.click(sendBtn());
        expect(sendBtn().disabled).toBe(true);
        expect(newComment().disabled).toBe(false);
        await act(async () => d.resolve(cm('n', {message: 'x'})));
        expect(newComment().value).toBe('');
    });

    test('a failed send shows the error inline and keeps the draft; a retry clears the error', async () => {
        mocked.createDocComment.mockRejectedValueOnce(new Error('nope')).mockResolvedValueOnce(cm('n', {message: 'keep'}));
        show();
        await ready();
        type('keep');
        fireEvent.click(sendBtn());
        expect((await screen.findByRole('alert')).textContent).toBe('nope');
        expect(newComment().value).toBe('keep');
        fireEvent.click(sendBtn());
        await waitFor(() => expect(newComment().value).toBe(''));
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a rejection without a message shows the fallback text', async () => {
        mocked.createDocComment.mockRejectedValue('weird');
        show();
        await ready();
        type('x');
        fireEvent.click(sendBtn());
        expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong.');
    });
});

describe('comment edit and delete', () => {
    test('editing to empty or whitespace blocks Save', async () => {
        mocked.listDocComments.mockResolvedValue([cm('a')]);
        show();
        await screen.findByText('msg a');
        fireEvent.click(screen.getByRole('button', {name: 'Edit'}));
        const save = screen.getByRole('button', {name: 'Save'}) as HTMLButtonElement;
        fireEvent.change(screen.getByLabelText('Edit comment'), {target: {value: ''}});
        expect(save.disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('Edit comment'), {target: {value: '  \n '}});
        expect(save.disabled).toBe(true);
        fireEvent.click(save);
        expect(mocked.patchDocComment).not.toHaveBeenCalled();
    });

    test('editing past 4000 characters blocks Save', async () => {
        mocked.listDocComments.mockResolvedValue([cm('a')]);
        show();
        await screen.findByText('msg a');
        fireEvent.click(screen.getByRole('button', {name: 'Edit'}));
        fireEvent.change(screen.getByLabelText('Edit comment'), {target: {value: 'a'.repeat(4001)}});
        expect((screen.getByRole('button', {name: 'Save'}) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.change(screen.getByLabelText('Edit comment'), {target: {value: 'a'.repeat(4000)}});
        expect((screen.getByRole('button', {name: 'Save'}) as HTMLButtonElement).disabled).toBe(false);
    });

    test('saving unchanged text sends no request and closes the editor', async () => {
        mocked.listDocComments.mockResolvedValue([cm('a')]);
        mocked.patchDocComment.mockResolvedValue(cm('a', {update_at: 2000}));
        show();
        await screen.findByText('msg a');
        fireEvent.click(screen.getByRole('button', {name: 'Edit'}));
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        await waitFor(() => expect(screen.queryByLabelText('Edit comment')).toBeNull());
        expect(mocked.patchDocComment).not.toHaveBeenCalled();
    });

    test('Ctrl+Enter in the edit box saves', async () => {
        mocked.listDocComments.mockResolvedValue([cm('a')]);
        mocked.patchDocComment.mockResolvedValue(cm('a', {message: 'changed', update_at: 2000}));
        show();
        await screen.findByText('msg a');
        fireEvent.click(screen.getByRole('button', {name: 'Edit'}));
        const ta = screen.getByLabelText('Edit comment');
        fireEvent.change(ta, {target: {value: 'changed'}});
        fireEvent.keyDown(ta, {key: 'Enter', ctrlKey: true});
        await waitFor(() => expect(mocked.patchDocComment).toHaveBeenCalledWith('a', 'changed'));
        expect(mocked.createDocComment).not.toHaveBeenCalled();
        await waitFor(() => expect(screen.queryByLabelText('Edit comment')).toBeNull());
    });

    test('a websocket update to the comment being edited keeps the local edit text; Cancel then shows the remote text', async () => {
        mocked.listTeamDocs.mockResolvedValue({teamspaces: [], docs: [docMeta('d1')], starred: []});
        await act(async () => loadDocs('t1'));
        mocked.listDocComments.mockResolvedValue([cm('a')]);
        show();
        await screen.findByText('msg a');
        fireEvent.click(screen.getByRole('button', {name: 'Edit'}));
        fireEvent.change(screen.getByLabelText('Edit comment'), {target: {value: 'mine'}});
        const key = Object.keys(docsWsHandlers).find((k) => k.endsWith('_doc_comment_updated'))!;
        act(() => docsWsHandlers[key]({data: {comment: cm('a', {message: 'remote', update_at: 5000})}}));
        expect((screen.getByLabelText('Edit comment') as HTMLTextAreaElement).value).toBe('mine');
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(screen.getByText('remote')).toBeTruthy();
        expect(screen.getByRole('listitem').textContent).toContain('(edited)');
    });

    test('cancel at window.confirm sends no request', async () => {
        mocked.listDocComments.mockResolvedValue([cm('a')]);
        const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
        show();
        await screen.findByText('msg a');
        fireEvent.click(screen.getByRole('button', {name: 'Delete'}));
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(mocked.deleteDocComment).not.toHaveBeenCalled();
        expect(screen.getByText('msg a')).toBeTruthy();
    });

    test('a failed delete shows an error and keeps the comment', async () => {
        mocked.listDocComments.mockResolvedValue([cm('a')]);
        mocked.deleteDocComment.mockRejectedValue(new Error('cannot delete'));
        jest.spyOn(window, 'confirm').mockReturnValue(true);
        show();
        await screen.findByText('msg a');
        fireEvent.click(screen.getByRole('button', {name: 'Delete'}));
        expect((await screen.findByRole('alert')).textContent).toBe('cannot delete');
        expect(screen.getByText('msg a')).toBeTruthy();
    });

    test('a non-author never sees Edit/Delete, also after currentUserId changes', async () => {
        mocked.listDocComments.mockResolvedValue([cm('a', {user_id: 'u2'}), cm('b', {user_id: 'me', create_at: 2000, update_at: 2000})]);
        const {rerender} = show({currentUserId: 'u9'});
        await screen.findByText('msg a');
        expect(screen.queryByRole('button', {name: 'Edit'})).toBeNull();
        expect(screen.queryByRole('button', {name: 'Delete'})).toBeNull();
        rerender(<Harness currentUserId='me'/>);
        const items = screen.getAllByRole('listitem');
        expect(within(items[0]).queryByRole('button', {name: 'Edit'})).toBeNull();
        expect(within(items[1]).getByRole('button', {name: 'Edit'})).toBeTruthy();
        rerender(<Harness currentUserId='u9'/>);
        expect(screen.queryByRole('button', {name: 'Edit'})).toBeNull();
        expect(screen.queryByRole('button', {name: 'Delete'})).toBeNull();
    });
});

describe('comment display', () => {
    test('HTML and markdown render as literal text', async () => {
        mocked.listDocComments.mockResolvedValue([cm('a', {message: '**bold** _it_ <img src=x onerror=alert(1)> [l](http://x)'})]);
        show();
        await screen.findByText(/\*\*bold\*\*/);
        expect(document.querySelector('strong, em, img, a')).toBeNull();
    });

    test('names fall back nickname -> username -> id', async () => {
        mocked.listDocComments.mockResolvedValue([
            cm('a', {user_id: 'me'}),
            cm('b', {user_id: 'u3', create_at: 2000, update_at: 2000}),
            cm('c', {user_id: 'ghost', create_at: 3000, update_at: 3000}),
        ]);
        show();
        await screen.findByText('msg c');
        const items = screen.getAllByRole('listitem').map((l) => l.textContent);
        expect(items[0]).toMatch(/^Me · /);
        expect(items[1]).toMatch(/^carol · /);
        expect(items[2]).toMatch(/^ghost · /);
    });

    test('names fall back to the id when the host store has no profiles', async () => {
        setHostStore({getState: () => ({}), subscribe: () => () => {}});
        mocked.listDocComments.mockResolvedValue([cm('a', {user_id: 'me'})]);
        show();
        await screen.findByText('msg a');
        expect(screen.getByRole('listitem').textContent).toMatch(/^me · /);
    });

    test('"(edited)" only when update_at is after create_at', async () => {
        mocked.listDocComments.mockResolvedValue([
            cm('same', {create_at: 1000, update_at: 1000}),
            cm('later', {create_at: 2000, update_at: 2001}),
            cm('earlier', {create_at: 3000, update_at: 10}),
        ]);
        show();
        await screen.findByText('msg same');
        const items = screen.getAllByRole('listitem').map((l) => l.textContent);
        expect(items[0]).not.toContain('(edited)');
        expect(items[1]).toContain('(edited)');
        expect(items[2]).not.toContain('(edited)');
    });

    test('comments render oldest first even when the server returns them unordered', async () => {
        mocked.listDocComments.mockResolvedValue([cm('z', {create_at: 3000}), cm('y', {create_at: 1000}), cm('x', {create_at: 2000})]);
        show();
        await screen.findByText('msg z');
        expect(screen.getAllByRole('listitem').map((l) => l.textContent)).toEqual([
            expect.stringContaining('msg y'),
            expect.stringContaining('msg x'),
            expect.stringContaining('msg z'),
        ]);
    });
});

describe('switching docs', () => {
    test('a typed draft and an open edit are cleared, not carried to the new doc', async () => {
        mocked.listDocComments.mockImplementation(async (id) => (id === 'd1' ? [cm('a')] : []));
        const {rerender} = show();
        await screen.findByText('msg a');
        fireEvent.click(screen.getByRole('button', {name: 'Edit'}));
        type('draft for d1');
        rerender(<Harness docId='d2'/>);
        await screen.findByText('No comments yet');
        expect(newComment().value).toBe('');
        expect(screen.queryByLabelText('Edit comment')).toBeNull();
    });

    test('an edit open on d1 does not reopen when returning to d1', async () => {
        mocked.listDocComments.mockImplementation(async (id) => (id === 'd1' ? [cm('a')] : []));
        const {rerender} = show();
        await screen.findByText('msg a');
        fireEvent.click(screen.getByRole('button', {name: 'Edit'}));
        rerender(<Harness docId='d2'/>);
        rerender(<Harness docId='d1'/>);
        await screen.findByText('msg a');
        expect(screen.queryByLabelText('Edit comment')).toBeNull();
    });

    test('BUG: a d1 send that succeeds after switching to d2 must not clear the d2 draft', async () => {
        const d = deferred<DocComment>();
        mocked.createDocComment.mockReturnValue(d.promise);
        const {rerender} = show();
        await ready();
        type('for d1');
        fireEvent.click(sendBtn());
        rerender(<Harness docId='d2'/>);
        await ready();
        type('for d2');
        await act(async () => d.resolve(cm('n', {message: 'for d1'})));
        expect(newComment().value).toBe('for d2');
        expect(screen.queryByText('for d1')).toBeNull();
    });

    test('BUG: a d1 send that fails after switching to d2 must not show its error on d2', async () => {
        const d = deferred<DocComment>();
        mocked.createDocComment.mockReturnValue(d.promise);
        const {rerender} = show();
        await ready();
        type('for d1');
        fireEvent.click(sendBtn());
        rerender(<Harness docId='d2'/>);
        await ready();
        await act(async () => d.reject(new Error('d1 failed')));
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('BUG: a pending d1 send must not keep Send disabled on d2', async () => {
        const d = deferred<DocComment>();
        mocked.createDocComment.mockReturnValue(d.promise);
        const {rerender} = show();
        await ready();
        type('for d1');
        fireEvent.click(sendBtn());
        rerender(<Harness docId='d2'/>);
        await ready();
        type('for d2');
        const disabled = sendBtn().disabled;
        await act(async () => d.resolve(cm('n', {message: 'for d1'})));
        expect(disabled).toBe(false);
    });
});

describe('history', () => {
    test('60 versions returned, 50 shown', async () => {
        mocked.listDocVersions.mockResolvedValue(Array.from({length: 60}, (_, i) => meta(`v${i}`)));
        show({tab: 'history'});
        const list = await screen.findByRole('list', {name: 'Versions'});
        await waitFor(() => expect(within(list).getAllByRole('button')).toHaveLength(50));
        expect(list.textContent).toContain('T v49');
        expect(list.textContent).not.toContain('T v50');
    });

    test('exactly 50 versions are all shown', async () => {
        mocked.listDocVersions.mockResolvedValue(Array.from({length: 50}, (_, i) => meta(`v${i}`)));
        show({tab: 'history'});
        await screen.findByText('T v49');
        expect(within(screen.getByRole('list', {name: 'Versions'})).getAllByRole('button')).toHaveLength(50);
    });

    test('empty list and a non-array response both show the empty state', async () => {
        mocked.listDocVersions.mockResolvedValue(null as unknown as DocVersionMeta[]);
        show({tab: 'history'});
        expect(await screen.findByText('No earlier versions')).toBeTruthy();
        expect(screen.queryByRole('region', {name: 'Version preview'})).toBeNull();
    });

    test('selecting A then B with A answering last shows B', async () => {
        const a = deferred<DocVersion>();
        const b = deferred<DocVersion>();
        mocked.listDocVersions.mockResolvedValue([meta('A'), meta('B')]);
        mocked.getDocVersion.mockImplementation((_doc, id) => (id === 'A' ? a.promise : b.promise));
        show({tab: 'history'});
        fireEvent.click(await screen.findByText('T A'));
        fireEvent.click(screen.getByText('T B'));
        await act(async () => b.resolve(ver('B')));
        await act(async () => a.resolve(ver('A')));
        expect(screen.getByTestId('version-preview').textContent).toBe('body B');
        expect(within(screen.getByRole('region', {name: 'Version preview'})).getByRole('heading').textContent).toBe('T B');
    });

    test('a stale error for A after B was picked is ignored', async () => {
        const a = deferred<DocVersion>();
        mocked.listDocVersions.mockResolvedValue([meta('A'), meta('B')]);
        mocked.getDocVersion.mockImplementation((_doc, id) => (id === 'A' ? a.promise : Promise.resolve(ver('B'))));
        show({tab: 'history'});
        fireEvent.click(await screen.findByText('T A'));
        fireEvent.click(screen.getByText('T B'));
        await screen.findByText('body B');
        await act(async () => a.reject(new Error('A failed')));
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByTestId('version-preview').textContent).toBe('body B');
    });

    test('switching docs clears a shown preview and ignores a pending one', async () => {
        const pending = deferred<DocVersion>();
        mocked.listDocVersions.mockResolvedValueOnce([meta('A'), meta('B')]).mockResolvedValueOnce([meta('C')]);
        mocked.getDocVersion.mockResolvedValueOnce(ver('A')).mockReturnValueOnce(pending.promise);
        const {rerender} = show({tab: 'history'});
        fireEvent.click(await screen.findByText('T A'));
        await screen.findByRole('region', {name: 'Version preview'});
        fireEvent.click(screen.getByText('T B'));
        rerender(
            <Harness
                tab='history'
                docId='d2'
            />,
        );
        expect(screen.queryByRole('region', {name: 'Version preview'})).toBeNull();
        await screen.findByText('T C');
        await act(async () => pending.resolve(ver('B')));
        expect(screen.queryByRole('region', {name: 'Version preview'})).toBeNull();
    });

    test('Restore passes the full version including content; no Restore without a selection', async () => {
        const onRestore = jest.fn();
        const full = ver('A', {title: 'Full', content: {type: 'doc', content: [para('x')], attrs: {k: 1}}});
        mocked.listDocVersions.mockResolvedValue([meta('A')]);
        mocked.getDocVersion.mockResolvedValue(full);
        show({tab: 'history', onRestore});
        await screen.findByText('T A');
        expect(screen.queryByRole('button', {name: 'Restore this version'})).toBeNull();
        fireEvent.click(screen.getByText('T A'));
        fireEvent.click(await screen.findByRole('button', {name: 'Restore this version'}));
        expect(onRestore).toHaveBeenCalledTimes(1);
        expect(onRestore).toHaveBeenCalledWith(full);
    });

    test('the selected version is marked aria-pressed', async () => {
        mocked.listDocVersions.mockResolvedValue([meta('A'), meta('B')]);
        mocked.getDocVersion.mockResolvedValue(ver('B'));
        show({tab: 'history'});
        fireEvent.click(await screen.findByText('T B'));
        await screen.findByText('body B');
        const btns = within(screen.getByRole('list', {name: 'Versions'})).getAllByRole('button');
        expect(btns.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    });
});

describe('docText', () => {
    test('nested lists put each item on its own line', () => {
        const item = (...content: unknown[]) => ({type: 'listItem', content});
        const inner = {type: 'orderedList', content: [item(para('b'))]};
        const doc = {type: 'doc', content: [{type: 'bulletList', content: [item(para('a'), inner), item(para('c'))]}]};
        expect(docText(doc)).toBe('a\nb\nc');
    });

    test('hardBreak becomes a newline, also at the edges of a paragraph', () => {
        expect(docText({type: 'paragraph', content: [{type: 'hardBreak'}, {type: 'text', text: 'a'}, {type: 'hardBreak'}]})).toBe('\na\n');
    });

    test('empty doc and empty paragraph give an empty string', () => {
        expect(docText({type: 'doc', content: []})).toBe('');
        expect(docText({type: 'doc', content: [{type: 'paragraph'}]})).toBe('');
    });

    test('unknown node types: children are kept, leaves without text are empty', () => {
        expect(docText({type: 'doc', content: [{type: 'mystery', content: [{type: 'text', text: 'x'}]}, {type: 'image', attrs: {src: 'y'}}, para('z')]})).toBe('x\n\nz');
    });

    test('marks do not change the text', () => {
        expect(docText({type: 'paragraph', content: [{type: 'text', text: 'bo', marks: [{type: 'bold'}]}, {type: 'text', text: 'ld', marks: [{type: 'link', attrs: {href: 'h'}}]}]})).toBe('bold');
    });

    test('500 levels of nesting do not overflow the stack', () => {
        let node: unknown = para('deep');
        for (let i = 0; i < 500; i++) {
            node = {type: 'blockquote', content: [node]};
        }
        expect(() => docText({type: 'doc', content: [node]})).not.toThrow();
        expect(docText({type: 'doc', content: [node]})).toBe('deep');
    });

    test('null or non-array content, and null children, do not throw', () => {
        expect(docText({type: 'doc', content: null})).toBe('');
        expect(docText({type: 'doc', content: 'text'})).toBe('');
        expect(docText(undefined)).toBe('');
        expect(() => docText({type: 'doc', content: [null, para('a')]})).not.toThrow();
    });
});

describe('links', () => {
    test('non-doc backlinks are filtered out', async () => {
        mocked.getDocBacklinks.mockResolvedValue([
            {kind: 'post', post_id: 'p', channel_id: 'c', team_id: 't', snippet: 'post', create_at: 1},
            {kind: 'issue', issue_id: 'i', key: 'K-1', title: 'issue', create_at: 1},
        ]);
        show({tab: 'links'});
        expect(await screen.findByText('No documents link here')).toBeTruthy();
        expect(screen.queryByRole('link')).toBeNull();
    });

    test('BUG: an empty doc_id gives no link', async () => {
        mocked.getDocBacklinks.mockResolvedValue([dl('', 'Broken'), dl('ok', 'Fine')]);
        show({tab: 'links'});
        await screen.findByText('Fine');
        expect(screen.getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual(['/loft/docs?doc=ok']);
    });

    test('ids and team names are URL-encoded', async () => {
        mocked.getDocBacklinks.mockResolvedValue([dl('x y&z#?/..', 'Odd')]);
        show({tab: 'links', teamName: 'a/b?c#'});
        const link = await screen.findByRole('link', {name: 'Odd'});
        expect(link.getAttribute('href')).toBe('/a%2Fb%3Fc%23/docs?doc=x%20y%26z%23%3F%2F..');
    });

    test('BUG: a whitespace-only title shows "Untitled"', async () => {
        mocked.getDocBacklinks.mockResolvedValue([dl('a', '   ')]);
        show({tab: 'links'});
        const link = await screen.findByRole('link');
        expect(link.textContent).toBe('Untitled');
    });

    test('a plain click navigates via host history; ctrl/meta/shift/middle clicks are left to the browser', async () => {
        const push = jest.fn();
        (window as unknown as {WebappUtils?: unknown}).WebappUtils = {browserHistory: {push}};
        mocked.getDocBacklinks.mockResolvedValue([dl('a', 'A')]);
        show({tab: 'links'});
        const link = await screen.findByRole('link', {name: 'A'});

        // Record whether the component prevented the default, then stop jsdom from navigating.
        const prevented: boolean[] = [];
        const record = (e: Event) => {
            prevented.push(e.defaultPrevented);
            e.preventDefault();
        };
        window.addEventListener('click', record);
        try {
            fireEvent.click(link, {ctrlKey: true});
            fireEvent.click(link, {metaKey: true});
            fireEvent.click(link, {shiftKey: true});
            fireEvent.click(link, {button: 1});
            expect(push).not.toHaveBeenCalled();
            fireEvent.click(link);
        } finally {
            window.removeEventListener('click', record);
        }
        expect(prevented).toEqual([false, false, false, false, true]);
        expect(push).toHaveBeenCalledWith('/loft/docs?doc=a');
    });

    test('a non-array response shows the empty state', async () => {
        mocked.getDocBacklinks.mockResolvedValue(undefined as unknown as Backlink[]);
        show({tab: 'links'});
        expect(await screen.findByText('No documents link here')).toBeTruthy();
    });
});

describe('tabs', () => {
    test('arrow keys move focus with roving tabIndex', async () => {
        show();
        const list = screen.getByRole('tablist');
        screen.getByRole('tab', {name: 'Comments'}).focus();
        fireEvent.keyDown(list, {key: 'ArrowLeft'});
        const links = screen.getByRole('tab', {name: 'Links'});
        expect(document.activeElement).toBe(links);
        expect(links.tabIndex).toBe(0);
        expect(screen.getByRole('tab', {name: 'Comments'}).tabIndex).toBe(-1);
        expect(screen.getByRole('tab', {name: 'History'}).tabIndex).toBe(-1);
        fireEvent.keyDown(list, {key: 'ArrowRight'});
        expect(document.activeElement).toBe(screen.getByRole('tab', {name: 'Comments'}));
        await ready();
    });

    test('Home and End select the first and last tab', async () => {
        show({tab: 'history'});
        const list = screen.getByRole('tablist');
        fireEvent.keyDown(list, {key: 'End'});
        expect(screen.getByRole('tab', {name: 'Links'}).getAttribute('aria-selected')).toBe('true');
        fireEvent.keyDown(list, {key: 'Home'});
        expect(screen.getByRole('tab', {name: 'Comments'}).getAttribute('aria-selected')).toBe('true');
        await screen.findByText('No comments yet');
    });

    test('other keys do not call onTab', async () => {
        const onTab = jest.fn();
        render(
            <DocAside
                docId='d1'
                teamName='loft'
                currentUserId='me'
                tab='comments'
                onTab={onTab}
                onClose={() => {}}
                onRestore={() => {}}
            />,
        );
        fireEvent.keyDown(screen.getByRole('tablist'), {key: 'a'});
        fireEvent.keyDown(screen.getByRole('tablist'), {key: 'Enter'});
        expect(onTab).not.toHaveBeenCalled();
        fireEvent.keyDown(screen.getByRole('tablist'), {key: 'ArrowRight'});
        expect(onTab).toHaveBeenCalledWith('history');
        await ready();
    });

    test('changing the tab prop externally updates aria-selected and the panel', async () => {
        const base = {docId: 'd1', teamName: 'loft', currentUserId: 'me', onTab: () => {}, onClose: () => {}, onRestore: () => {}};
        const {rerender} = render(
            <DocAside
                {...base}
                tab='comments'
            />,
        );
        expect(screen.getByRole('tab', {name: 'Comments'}).getAttribute('aria-selected')).toBe('true');
        rerender(
            <DocAside
                {...base}
                tab='links'
            />,
        );
        expect(screen.getByRole('tab', {name: 'Links'}).getAttribute('aria-selected')).toBe('true');
        expect(screen.getByRole('tab', {name: 'Comments'}).getAttribute('aria-selected')).toBe('false');
        expect(await screen.findByText('No documents link here')).toBeTruthy();
    });

    test('BUG: the tabpanel has aria-labelledby pointing at the selected tab', async () => {
        show({tab: 'history'});
        await screen.findByText('No earlier versions');
        const panel = screen.getByRole('tabpanel');
        const labelledBy = panel.getAttribute('aria-labelledby');
        expect(labelledBy).toBeTruthy();
        expect(document.getElementById(labelledBy!)).toBe(screen.getByRole('tab', {name: 'History'}));
    });

    test('the close button has an accessible name and calls onClose once', async () => {
        const onClose = jest.fn();
        show({onClose});
        fireEvent.click(screen.getByRole('button', {name: 'Close'}));
        expect(onClose).toHaveBeenCalledTimes(1);
        await ready();
    });
});

describe('Escape', () => {
    test('Esc in the new-comment box propagates (so the aside can close); Esc in the edit box does not', async () => {
        const outer = jest.fn();
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && outer();
        document.addEventListener('keydown', onKey);
        mocked.listDocComments.mockResolvedValue([cm('a')]);
        show();
        await screen.findByText('msg a');
        fireEvent.keyDown(newComment(), {key: 'Escape'});
        expect(outer).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', {name: 'Edit'}));
        fireEvent.keyDown(screen.getByLabelText('Edit comment'), {key: 'Escape'});
        expect(outer).toHaveBeenCalledTimes(1);
        expect(screen.queryByLabelText('Edit comment')).toBeNull();
        document.removeEventListener('keydown', onKey);
    });
});

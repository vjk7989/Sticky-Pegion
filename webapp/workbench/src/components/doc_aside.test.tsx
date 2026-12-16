// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import DocAside, {docText} from './doc_aside';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetDocs} from '../docs_store';
import type {Backlink, DocComment, DocVersion} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listDocComments: jest.fn(),
    createDocComment: jest.fn(),
    patchDocComment: jest.fn(),
    deleteDocComment: jest.fn(),
    listDocVersions: jest.fn(),
    getDocVersion: jest.fn(),
    getDocBacklinks: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const host = {entities: {users: {profiles: {me: {username: 'meh', nickname: 'Me'}, u2: {username: 'bob'}}}}};
const cm = (id: string, extra: Partial<DocComment> = {}): DocComment => ({id, doc_id: 'd1', user_id: 'me', message: `msg ${id}`, create_at: 1000, update_at: 1000, ...extra});
const ver = (id: string, extra: Partial<DocVersion> = {}): DocVersion => ({id, version: 1, title: `T ${id}`, created_by: 'u2', create_at: 1000, update_at: 1000, content: {type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: 'hello'}]}, {type: 'paragraph', content: [{type: 'text', text: 'world'}]}]}, ...extra});
const dl = (id: string, title: string): Backlink => ({kind: 'doc', doc_id: id, title, create_at: 1});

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
});

describe('tabs', () => {
    test('tablist with selected state and tab switching', async () => {
        show();
        const tabs = screen.getAllByRole('tab');
        expect(tabs.map((t) => t.textContent)).toEqual(['Comments', 'History', 'Links']);
        expect(tabs[0].getAttribute('aria-selected')).toBe('true');
        fireEvent.click(tabs[2]);
        expect(screen.getByRole('tab', {name: 'Links'}).getAttribute('aria-selected')).toBe('true');
        await screen.findByText('No documents link here');
    });

    test('arrow keys move and wrap', () => {
        show();
        const list = screen.getByRole('tablist');
        fireEvent.keyDown(list, {key: 'ArrowRight'});
        expect(screen.getByRole('tab', {name: 'History'}).getAttribute('aria-selected')).toBe('true');
        fireEvent.keyDown(list, {key: 'ArrowLeft'});
        fireEvent.keyDown(list, {key: 'ArrowLeft'});
        expect(screen.getByRole('tab', {name: 'Links'}).getAttribute('aria-selected')).toBe('true');
        fireEvent.keyDown(list, {key: 'ArrowRight'});
        expect(screen.getByRole('tab', {name: 'Comments'}).getAttribute('aria-selected')).toBe('true');
    });

    test('close button', () => {
        const onClose = jest.fn();
        show({onClose});
        fireEvent.click(screen.getByRole('button', {name: 'Close'}));
        expect(onClose).toHaveBeenCalled();
    });
});

describe('comments', () => {
    test('loads and shows names', async () => {
        mocked.listDocComments.mockResolvedValue([cm('a'), cm('b', {user_id: 'u2', create_at: 2000, update_at: 2000})]);
        show();
        const list = await screen.findByRole('list', {name: 'Comments'});
        expect(mocked.listDocComments).toHaveBeenCalledWith('d1');
        expect(within(list).getAllByRole('listitem').map((l) => l.textContent)).toEqual([
            expect.stringContaining('msg a'),
            expect.stringContaining('msg b'),
        ]);
        expect(list.textContent).toContain('Me ·');
        expect(list.textContent).toContain('bob ·');
    });

    test('empty state', async () => {
        show();
        expect(await screen.findByText('No comments yet')).toBeTruthy();
    });

    test('load error', async () => {
        mocked.listDocComments.mockRejectedValue(new Error('boom'));
        show();
        expect((await screen.findByRole('alert')).textContent).toBe('boom');
    });

    test('add comment trims and clears the draft', async () => {
        mocked.createDocComment.mockResolvedValue(cm('n', {message: 'hi'}));
        show();
        await screen.findByText('No comments yet');
        fireEvent.change(screen.getByLabelText('New comment'), {target: {value: '  hi  '}});
        fireEvent.click(screen.getByRole('button', {name: 'Send'}));
        await screen.findByText('hi');
        expect(mocked.createDocComment).toHaveBeenCalledWith('d1', 'hi');
        expect((screen.getByLabelText('New comment') as HTMLTextAreaElement).value).toBe('');
    });

    test('ctrl+enter and cmd+enter send', async () => {
        mocked.createDocComment.mockResolvedValue(cm('n'));
        show();
        await screen.findByText('No comments yet');
        const ta = screen.getByLabelText('New comment');
        fireEvent.change(ta, {target: {value: 'x'}});
        fireEvent.keyDown(ta, {key: 'Enter', ctrlKey: true});
        await waitFor(() => expect(mocked.createDocComment).toHaveBeenCalledTimes(1));
        await waitFor(() => expect((ta as HTMLTextAreaElement).value).toBe(''));
        fireEvent.change(ta, {target: {value: 'y'}});
        fireEvent.keyDown(ta, {key: 'Enter', metaKey: true});
        await waitFor(() => expect(mocked.createDocComment).toHaveBeenCalledTimes(2));
    });

    test('plain enter does not send', async () => {
        show();
        await screen.findByText('No comments yet');
        const ta = screen.getByLabelText('New comment');
        fireEvent.change(ta, {target: {value: 'x'}});
        fireEvent.keyDown(ta, {key: 'Enter'});
        expect(mocked.createDocComment).not.toHaveBeenCalled();
    });

    test('send disabled when blank or over the limit, counter near limit', async () => {
        show();
        await screen.findByText('No comments yet');
        const send = screen.getByRole('button', {name: 'Send'}) as HTMLButtonElement;
        const ta = screen.getByLabelText('New comment');
        expect(send.disabled).toBe(true);
        fireEvent.change(ta, {target: {value: '   '}});
        expect(send.disabled).toBe(true);
        fireEvent.change(ta, {target: {value: 'a'.repeat(4000)}});
        expect(send.disabled).toBe(false);
        expect(screen.getByText('4000/4000')).toBeTruthy();
        fireEvent.change(ta, {target: {value: 'a'.repeat(4001)}});
        expect(send.disabled).toBe(true);
        fireEvent.keyDown(ta, {key: 'Enter', ctrlKey: true});
        expect(mocked.createDocComment).not.toHaveBeenCalled();
    });

    test('keeps the draft and shows the error on failure', async () => {
        mocked.createDocComment.mockRejectedValue(new Error('nope'));
        show();
        await screen.findByText('No comments yet');
        fireEvent.change(screen.getByLabelText('New comment'), {target: {value: 'keep me'}});
        fireEvent.click(screen.getByRole('button', {name: 'Send'}));
        expect((await screen.findByRole('alert')).textContent).toBe('nope');
        expect((screen.getByLabelText('New comment') as HTMLTextAreaElement).value).toBe('keep me');
    });

    test('edit and delete only on own comments', async () => {
        mocked.listDocComments.mockResolvedValue([cm('a'), cm('b', {user_id: 'u2'})]);
        show();
        await screen.findByText('msg a');
        expect(screen.getAllByRole('button', {name: 'Edit'})).toHaveLength(1);
        expect(screen.getAllByRole('button', {name: 'Delete'})).toHaveLength(1);
    });

    test('edit saves, cancel and Escape discard', async () => {
        mocked.listDocComments.mockResolvedValue([cm('a')]);
        mocked.patchDocComment.mockResolvedValue(cm('a', {message: 'new', update_at: 2000}));
        show();
        await screen.findByText('msg a');
        fireEvent.click(screen.getByRole('button', {name: 'Edit'}));
        let ta = screen.getByLabelText('Edit comment');
        fireEvent.change(ta, {target: {value: 'zzz'}});
        fireEvent.keyDown(ta, {key: 'Escape'});
        expect(screen.queryByLabelText('Edit comment')).toBeNull();
        expect(screen.getByText('msg a')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Edit'}));
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(screen.queryByLabelText('Edit comment')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Edit'}));
        ta = screen.getByLabelText('Edit comment');
        fireEvent.change(ta, {target: {value: ' new '}});
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        await screen.findByText('new');
        expect(mocked.patchDocComment).toHaveBeenCalledWith('a', 'new');
    });

    test('delete needs confirmation', async () => {
        mocked.listDocComments.mockResolvedValue([cm('a')]);
        mocked.deleteDocComment.mockResolvedValue(undefined as never);
        const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
        show();
        await screen.findByText('msg a');
        fireEvent.click(screen.getByRole('button', {name: 'Delete'}));
        expect(mocked.deleteDocComment).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', {name: 'Delete'}));
        await waitFor(() => expect(screen.queryByText('msg a')).toBeNull());
        expect(mocked.deleteDocComment).toHaveBeenCalledWith('a');
        confirm.mockRestore();
    });

    test('HTML renders as text', async () => {
        mocked.listDocComments.mockResolvedValue([cm('a', {message: '<b>x</b>\nline2'})]);
        show();
        const el = await screen.findByText(/<b>x<\/b>/);
        expect(el.textContent).toBe('<b>x</b>\nline2');
        expect(document.querySelector('b')).toBeNull();
    });
});

describe('history', () => {
    test('lists versions, previews, restores', async () => {
        const onRestore = jest.fn();
        mocked.listDocVersions.mockResolvedValue([ver('v1'), ver('v2', {title: ''})]);
        mocked.getDocVersion.mockResolvedValue(ver('v1'));
        show({tab: 'history', onRestore});
        const list = await screen.findByRole('list', {name: 'Versions'});
        expect(list.textContent).toContain('T v1');
        expect(list.textContent).toContain('Untitled');
        expect(list.textContent).toContain('bob');
        fireEvent.click(within(list).getAllByRole('button')[0]);
        await screen.findByRole('region', {name: 'Version preview'});
        expect(mocked.getDocVersion).toHaveBeenCalledWith('d1', 'v1');
        expect(screen.getByTestId('version-preview').textContent).toBe('hello\nworld');
        fireEvent.click(screen.getByRole('button', {name: 'Restore this version'}));
        expect(onRestore).toHaveBeenCalledWith(expect.objectContaining({id: 'v1'}));
    });

    test('empty state', async () => {
        show({tab: 'history'});
        expect(await screen.findByText('No earlier versions')).toBeTruthy();
    });

    test('list error', async () => {
        mocked.listDocVersions.mockRejectedValue(new Error('bad'));
        show({tab: 'history'});
        expect((await screen.findByRole('alert')).textContent).toBe('bad');
    });

    test('version fetch error', async () => {
        mocked.listDocVersions.mockResolvedValue([ver('v1')]);
        mocked.getDocVersion.mockRejectedValue(new Error('gone'));
        show({tab: 'history'});
        fireEvent.click(await screen.findByText('T v1'));
        expect((await screen.findByRole('alert')).textContent).toBe('gone');
    });

    test('preview text is not interpreted as HTML', async () => {
        mocked.listDocVersions.mockResolvedValue([ver('v1')]);
        mocked.getDocVersion.mockResolvedValue(ver('v1', {title: '<i>t</i>', content: {type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: '<u>x</u>'}]}]}}));
        show({tab: 'history'});
        fireEvent.click(await screen.findByText('T v1'));
        await screen.findByRole('region', {name: 'Version preview'});
        expect(screen.getByTestId('version-preview').textContent).toBe('<u>x</u>');
        expect(document.querySelector('u, i:not(.icon)')).toBeNull();
    });

    test('docText handles odd input', () => {
        expect(docText(null)).toBe('');
        expect(docText('x')).toBe('');
        expect(docText({type: 'doc'})).toBe('');
        expect(docText({type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: 'a'}, {type: 'hardBreak'}, {type: 'text', text: 'b'}]}]})).toBe('a\nb');
    });
});

describe('links', () => {
    test('lists doc links with encoding and navigates through host history', async () => {
        const push = jest.fn();
        (window as unknown as {WebappUtils?: unknown}).WebappUtils = {browserHistory: {push}};
        mocked.getDocBacklinks.mockResolvedValue([
            dl('a/b', 'Alpha'),
            dl('c', ''),
            {kind: 'issue', issue_id: 'i', key: 'K-1', title: 'ignored', create_at: 1},
        ]);
        show({tab: 'links', teamName: 'my team'});
        const links = await screen.findAllByRole('link');
        expect(links.map((l) => l.textContent)).toEqual(['Alpha', 'Untitled']);
        expect(links[0].getAttribute('href')).toBe('/my%20team/docs?doc=a%2Fb');
        fireEvent.click(links[0]);
        expect(push).toHaveBeenCalledWith('/my%20team/docs?doc=a%2Fb');
    });

    test('empty state', async () => {
        show({tab: 'links'});
        expect(await screen.findByText('No documents link here')).toBeTruthy();
    });

    test('error', async () => {
        mocked.getDocBacklinks.mockRejectedValue(new Error('x'));
        show({tab: 'links'});
        expect((await screen.findByRole('alert')).textContent).toBe('x');
    });
});

describe('stale responses', () => {
    test('links response for the previous doc is ignored', async () => {
        let first!: (v: Backlink[]) => void;
        mocked.getDocBacklinks.mockReturnValueOnce(new Promise<Backlink[]>((r) => {
            first = r;
        })).mockResolvedValueOnce([dl('n', 'New')]);
        const {rerender} = render(<Harness tab='links'/>);
        rerender(
            <Harness
                tab='links'
                docId='d2'
            />,
        );
        await screen.findByText('New');
        await act(async () => first([dl('o', 'Old')]));
        expect(screen.queryByText('Old')).toBeNull();
        expect(screen.getByText('New')).toBeTruthy();
    });

    test('version preview from the previous doc is ignored', async () => {
        let resolveV!: (v: DocVersion) => void;
        mocked.listDocVersions.mockResolvedValueOnce([ver('v1')]).mockResolvedValueOnce([]);
        mocked.getDocVersion.mockReturnValue(new Promise<DocVersion>((r) => {
            resolveV = r;
        }));
        const {rerender} = render(<Harness tab='history'/>);
        fireEvent.click(await screen.findByText('T v1'));
        rerender(
            <Harness
                tab='history'
                docId='d2'
            />,
        );
        await screen.findByText('No earlier versions');
        await act(async () => resolveV(ver('v1')));
        expect(screen.queryByRole('region', {name: 'Version preview'})).toBeNull();
    });

    test('comments reload for the new doc', async () => {
        mocked.listDocComments.mockImplementation(async (id) => [cm(`c-${id}`, {doc_id: id, message: `for ${id}`})]);
        const {rerender} = render(<Harness/>);
        await screen.findByText('for d1');
        rerender(<Harness docId='d2'/>);
        await screen.findByText('for d2');
        expect(screen.queryByText('for d1')).toBeNull();
    });
});

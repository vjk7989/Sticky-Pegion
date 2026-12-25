// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H20.T3 edge tests for issue comments, their live updates, and the inbox line about a comment.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import InboxMain from './inbox_main';
import IssueComments from './issue_comments';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {loadInbox, resetInbox} from '../inbox_store';
import {issueWsHandlers} from '../issue_events';
import {loadPeople} from '../people_store';
import type {InboxItem, IssueComment, TeamUser} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listIssueComments: jest.fn(),
    addIssueComment: jest.fn(),
    editIssueComment: jest.fn(),
    deleteIssueComment: jest.fn(),
    listTeamUsers: jest.fn(),
    getPeople: jest.fn(),
    listDepartments: jest.fn(),
    listInbox: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const EVENT = 'custom_com.stickypigeon.workbench_issue_detail_changed';
const changed = (issueId: string) => act(async () => issueWsHandlers[EVENT]({data: {issue_id: issueId}}));

const person = (id: string, first: string, over: Partial<TeamUser> = {}): TeamUser => ({id, username: id, first_name: first, last_name: '', nickname: '', position: '', ...over});
const comment = (over: Partial<IssueComment> = {}): IssueComment => ({id: 'c1', issue_id: 'i1', user_id: 'me', message: 'mine', create_at: 1, update_at: 1, ...over});
const theirs = comment({id: 'c2', user_id: 'bob', message: 'theirs'});

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}
const flush = () => act(async () => {});

let teams = 0;
let team = ''; // a fresh team per test: the people store is shared and remembers the last one

beforeEach(() => {
    jest.resetAllMocks();
    teams += 1;
    team = `team${teams}`;
    setHostStore(null);
    mocked.listIssueComments.mockResolvedValue([comment(), theirs]);
    mocked.listTeamUsers.mockResolvedValue([person('me', 'Mia'), person('bob', 'Bob')]);
    mocked.getPeople.mockResolvedValue({profiles: [], can_admin: false});
    mocked.listDepartments.mockResolvedValue([]);
    window.confirm = jest.fn(() => true);
});

const panel = (issueId = 'i1', currentUserId = 'me') => (
    <IssueComments
        issueId={issueId}
        teamId={team}
        currentUserId={currentUserId}
    />
);
const open = async (currentUserId = 'me') => {
    const view = render(panel('i1', currentUserId));
    await flush();
    return view;
};

const box = () => screen.getByRole('textbox', {name: 'New comment'}) as HTMLTextAreaElement;
const editBox = () => screen.getByRole('textbox', {name: 'Edit comment'}) as HTMLTextAreaElement;
const button = (name: string) => screen.getByRole('button', {name}) as HTMLButtonElement;
const write = (value: string) => fireEvent.change(box(), {target: {value}});
const click = (el: HTMLElement) => act(async () => fireEvent.click(el));
const row = (text: string) => within(screen.getByText(text).closest('li')!);
const messages = () => screen.getAllByRole('listitem').map((li) => li.children[1].textContent);

describe('loading', () => {
    test('a late list for the previous issue is not shown on the next one', async () => {
        const first = deferred<IssueComment[]>();
        const second = deferred<IssueComment[]>();
        mocked.listIssueComments.mockImplementation((id) => (id === 'i1' ? first.promise : second.promise));
        const view = await open();
        view.rerender(panel('i2'));
        await act(async () => first.resolve([comment({message: 'from i1'})]));
        expect(screen.queryByText('from i1')).toBeNull();
        expect(screen.queryByText('No comments yet')).toBeNull(); // still loading, not empty
        await act(async () => second.resolve([comment({message: 'from i2'})]));
        expect(messages()).toEqual(['from i2']);
        expect(mocked.listIssueComments.mock.calls).toEqual([['i1'], ['i2']]);
    });

    test('a late failure of the previous issue does not offer Retry on the next one', async () => {
        const first = deferred<IssueComment[]>();
        mocked.listIssueComments.mockImplementation((id) => (id === 'i1' ? first.promise : new Promise(() => {})));
        const view = await open();
        view.rerender(panel('i2'));
        await act(async () => first.reject(new Error('gone')));
        expect(screen.queryByRole('button', {name: 'Retry comments'})).toBeNull();
    });

    test('an event during the first load: the newer answer wins, in whichever order they arrive', async () => {
        const first = deferred<IssueComment[]>();
        const second = deferred<IssueComment[]>();
        mocked.listIssueComments.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        await open();
        await changed('i1');
        await act(async () => second.resolve([comment({message: 'new'})]));
        await act(async () => first.resolve([comment({message: 'old'})]));
        expect(messages()).toEqual(['new']);
    });

    test('the superseded load failing after the newer one succeeded changes nothing', async () => {
        const first = deferred<IssueComment[]>();
        mocked.listIssueComments.mockReturnValueOnce(first.promise);
        await open();
        await changed('i1');
        await act(async () => first.reject(new Error('late')));
        expect(messages()).toEqual(['mine', 'theirs']);
        expect(screen.queryByRole('button', {name: 'Retry comments'})).toBeNull();
    });

    test('a failed reload keeps what is shown, without an error or Retry, and the next event recovers', async () => {
        await open();
        mocked.listIssueComments.mockRejectedValueOnce(new Error('boom'));
        await changed('i1');
        expect(mocked.listIssueComments).toHaveBeenCalledTimes(2);
        expect(messages()).toEqual(['mine', 'theirs']);
        expect(screen.queryByRole('button', {name: 'Retry comments'})).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
        mocked.listIssueComments.mockResolvedValue([]);
        await changed('i1');
        expect(screen.getByText('No comments yet')).toBeTruthy();
    });

    test('a failed first load is not an empty list, and an event also recovers it', async () => {
        mocked.listIssueComments.mockRejectedValueOnce(new Error('boom'));
        await open();
        expect(screen.getByText('Could not load comments.')).toBeTruthy();
        expect(screen.queryByText('No comments yet')).toBeNull();
        await changed('i1');
        expect(messages()).toEqual(['mine', 'theirs']);
        expect(screen.queryByText('Could not load comments.')).toBeNull();
    });

    test('an event for another issue, without an id, or after closing fetches nothing', async () => {
        const view = await open();
        await changed('i2');
        await act(async () => issueWsHandlers[EVENT]({}));
        expect(mocked.listIssueComments).toHaveBeenCalledTimes(1);
        view.rerender(panel('i2'));
        await flush();
        await changed('i1');
        expect(mocked.listIssueComments.mock.calls).toEqual([['i1'], ['i2']]);
        view.unmount();
        await changed('i2');
        expect(mocked.listIssueComments).toHaveBeenCalledTimes(2);
    });

    test('index.tsx: the registered event and a reconnect both reload an open panel', async () => {
        const registerWebSocketEventHandler = jest.fn();
        const registerReconnectHandler = jest.fn();
        window.registerPlugin = jest.fn();
        const {Plugin} = require('../index') as typeof import('../index');
        new Plugin().initialize({registerProduct: jest.fn(), registerWebSocketEventHandler, registerReconnectHandler});
        await open();
        expect(mocked.listIssueComments).toHaveBeenCalledTimes(1);
        const handler = registerWebSocketEventHandler.mock.calls.find(([name]) => name === EVENT)?.[1];
        await act(async () => handler({data: {issue_id: 'i1'}}));
        expect(mocked.listIssueComments).toHaveBeenCalledTimes(2);
        await act(async () => registerReconnectHandler.mock.calls[0][0]());
        expect(mocked.listIssueComments).toHaveBeenCalledTimes(3);
    }, 60000); // index.tsx loads every screen
});

describe('sending', () => {
    test('a double click, or a key press while sending, sends once', async () => {
        const sent = deferred<IssueComment>();
        mocked.addIssueComment.mockReturnValue(sent.promise);
        await open();
        write('hello');
        const send = button('Send');
        await click(send);
        await click(send);
        await act(async () => fireEvent.keyDown(box(), {key: 'Enter', ctrlKey: true}));
        expect(send.disabled).toBe(true);
        expect(mocked.addIssueComment.mock.calls).toEqual([['i1', 'hello']]);
        await act(async () => sent.resolve(comment()));
        expect(box().value).toBe('');
        expect(mocked.listIssueComments).toHaveBeenCalledTimes(2);
        write('again');
        expect(button('Send').disabled).toBe(false);
    });

    test('a failure keeps the draft, reloads nothing, and the next try clears the message', async () => {
        mocked.addIssueComment.mockRejectedValueOnce(new client.ApiError('no access', 403)).mockReturnValue(new Promise(() => {}));
        await open();
        write('keep me');
        await click(button('Send'));
        expect(box().value).toBe('keep me');
        expect(screen.getByRole('alert').textContent).toBe('no access');
        expect(mocked.listIssueComments).toHaveBeenCalledTimes(1);
        await click(button('Send'));
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('text typed while a comment is being sent is not lost', async () => {
        const sent = deferred<IssueComment>();
        mocked.addIssueComment.mockReturnValue(sent.promise);
        await open();
        write('first');
        await click(button('Send'));
        write('second thought');
        await act(async () => sent.resolve(comment()));
        expect(box().value).toBe('second thought');
    });

    test('a draft or a late answer does not carry over to another issue', async () => {
        const sent = deferred<IssueComment>();
        mocked.addIssueComment.mockReturnValue(sent.promise);
        const view = await open();
        write('for i1');
        await click(button('Send'));
        view.rerender(panel('i2'));
        await flush();
        expect(box().value).toBe('');
        write('for i2');
        expect(button('Send').disabled).toBe(false);
        await act(async () => sent.reject(new Error('late failure')));
        expect(box().value).toBe('for i2');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('Enter alone is a new line, Ctrl or Cmd with Enter sends, other keys do not', async () => {
        mocked.addIssueComment.mockResolvedValue(comment());
        await open();
        write('a');
        const key = (init: object) => act(async () => fireEvent.keyDown(box(), init));
        await key({key: 'Enter'});
        await key({key: 'Enter', shiftKey: true});
        await key({key: 'a', ctrlKey: true});
        expect(mocked.addIssueComment).not.toHaveBeenCalled();
        await key({key: 'Enter', metaKey: true});
        expect(mocked.addIssueComment).toHaveBeenCalledTimes(1);
    });

    test.each(['', '   ', ' \n\t '])('blank text %j cannot be sent', async (text) => {
        await open();
        write(text);
        expect(button('Send').disabled).toBe(true);
        await act(async () => fireEvent.keyDown(box(), {key: 'Enter', ctrlKey: true}));
        expect(mocked.addIssueComment).not.toHaveBeenCalled();
    });

    // The server counts characters after trimming; an emoji is one character though it is two in UTF-16.
    test.each([
        ['4000 letters', 'a'.repeat(4000), true],
        ['4001 letters', 'a'.repeat(4001), false],
        ['4000 emoji', '🎉'.repeat(4000), true],
        ['4001 emoji', '🎉'.repeat(4001), false],
        ['4000 letters inside spaces', `  ${'a'.repeat(4000)}\n`, true],
    ])('the limit with %s, by button and by key, new and edited', async (_, text, ok) => {
        mocked.addIssueComment.mockRejectedValue(new Error('stop'));
        mocked.editIssueComment.mockRejectedValue(new Error('stop'));
        await open();
        write(text);
        expect(button('Send').disabled).toBe(!ok);
        await act(async () => fireEvent.keyDown(box(), {key: 'Enter', ctrlKey: true}));
        expect(mocked.addIssueComment.mock.calls).toEqual(ok ? [['i1', text.trim()]] : []);

        fireEvent.click(button('Edit'));
        fireEvent.change(editBox(), {target: {value: text}});
        expect(button('Save').disabled).toBe(!ok);
        await act(async () => fireEvent.keyDown(editBox(), {key: 'Enter', ctrlKey: true}));
        expect(mocked.editIssueComment.mock.calls).toEqual(ok ? [['c1', text.trim()]] : []);
    });

    test('the counter appears near the limit and counts emoji as one', async () => {
        await open();
        write('🎉'.repeat(3799));
        expect(screen.queryByText(/\/4000$/)).toBeNull();
        write('🎉'.repeat(3800));
        expect(screen.getByText('3800/4000')).toBeTruthy();
        write('a'.repeat(4001));
        expect(screen.getByText('4001/4000')).toBeTruthy();
    });
});

describe('text and names', () => {
    test.each([
        ['markup', '<b>bold</b><img src=x onerror=alert(1)>'],
        ['a script', '<script>alert(1)</script>'],
        ['a mention', '@channel @here @bob'],
        ['markdown and links', '**x** [a](javascript:alert(1)) https://example.com'],
        ['lines', 'one\n\n  two'],
        ['a very long word', 'x'.repeat(3000)],
    ])('%s is shown exactly as written, without elements', async (_, message) => {
        mocked.listIssueComments.mockResolvedValue([comment({message})]);
        await open();
        const shown = screen.getByRole('listitem').children[1] as HTMLElement;
        expect(shown.textContent).toBe(message);
        expect(shown.children).toHaveLength(0);
        expect(shown.style.whiteSpace).toBe('pre-wrap');
        expect(shown.style.overflowWrap).toBe('anywhere');
    });

    test('an unknown author is Someone until people load, then Former member, never an id', async () => {
        const people = deferred<TeamUser[]>();
        mocked.listTeamUsers.mockReturnValue(people.promise);
        mocked.listIssueComments.mockResolvedValue([comment({user_id: 'gone-id'})]);
        const view = await open();
        expect(screen.getByText(/^Someone · /)).toBeTruthy();
        await act(async () => people.resolve([person('bob', 'Bob')]));
        expect(screen.getByText(/^Former member · /)).toBeTruthy();
        expect(view.container.textContent).not.toContain('gone-id');
    });

    test('when people cannot load, authors stay Someone and the next panel tries once more', async () => {
        mocked.listTeamUsers.mockRejectedValueOnce(new Error('down'));
        const view = await open();
        expect(screen.getAllByText(/^Someone · /)).toHaveLength(2);
        expect(screen.queryByRole('alert')).toBeNull();
        view.unmount();
        await open();
        expect(screen.getByText(/^Bob · /)).toBeTruthy();
        expect(mocked.listTeamUsers).toHaveBeenCalledTimes(2);
        view.unmount();
        await open();
        expect(mocked.listTeamUsers).toHaveBeenCalledTimes(2); // loaded once, then shared
    });

    test('people of another team in the shared store give neither names nor admin rights', async () => {
        mocked.listTeamUsers.mockResolvedValueOnce([person('bob', 'Wrong Bob')]);
        mocked.getPeople.mockResolvedValueOnce({profiles: [], can_admin: true});
        await loadPeople('elsewhere');
        await open();
        expect(mocked.listTeamUsers).toHaveBeenLastCalledWith(team);
        expect(screen.getByText(/^Bob · /)).toBeTruthy();
        expect(row('theirs').queryByRole('button', {name: 'Delete'})).toBeNull();

        // Another screen switches the store away while the panel is open.
        mocked.listTeamUsers.mockResolvedValueOnce([person('bob', 'Wrong Bob')]);
        mocked.getPeople.mockResolvedValueOnce({profiles: [], can_admin: true});
        await act(async () => loadPeople('elsewhere'));
        expect(screen.queryByText(/Wrong Bob/)).toBeNull();
        expect(row('theirs').queryByRole('button', {name: 'Delete'})).toBeNull();
    });

    test('(edited) only when the update is later than the creation', async () => {
        mocked.listIssueComments.mockResolvedValue([comment({create_at: 5, update_at: 5}), comment({id: 'c2', message: 'changed', create_at: 5, update_at: 6})]);
        await open();
        expect(row('mine').queryByText(/\(edited\)/)).toBeNull();
        expect(row('changed').getByText(/ \(edited\)$/)).toBeTruthy();
    });
});

describe('editing and deleting', () => {
    test.each([
        ['the author', 'me', false, ['Edit', 'Delete'], []],
        ['an admin', 'boss', true, ['Delete'], ['Delete']],
        ['an admin who is the author', 'me', true, ['Edit', 'Delete'], ['Delete']],
        ['someone else', 'cy', false, [], []],
    ])('rights of %s', async (_, user, admin, onMine, onTheirs) => {
        mocked.getPeople.mockResolvedValue({profiles: [], can_admin: admin});
        await open(user);
        const names = (text: string) => row(text).queryAllByRole('button').map((b) => b.textContent);
        expect(names('mine')).toEqual(onMine);
        expect(names('theirs')).toEqual(onTheirs);
    });

    test('a failed save keeps the edited text open; the retry sends it trimmed', async () => {
        mocked.editIssueComment.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(comment());
        await open();
        fireEvent.click(button('Edit'));
        expect(editBox().value).toBe('mine');
        fireEvent.change(editBox(), {target: {value: ' better '}});
        await click(button('Save'));
        expect(screen.getByRole('alert').textContent).toBe('offline');
        expect(editBox().value).toBe(' better ');
        await click(button('Save'));
        expect(mocked.editIssueComment.mock.calls).toEqual([['c1', 'better'], ['c1', 'better']]);
        expect(screen.queryByRole('textbox', {name: 'Edit comment'})).toBeNull();
        expect(mocked.listIssueComments).toHaveBeenCalledTimes(2);
    });

    test('a double click on Save sends once, and blank text cannot be saved', async () => {
        mocked.editIssueComment.mockReturnValue(new Promise(() => {}));
        await open();
        fireEvent.click(button('Edit'));
        fireEvent.change(editBox(), {target: {value: ' \n '}});
        expect(button('Save').disabled).toBe(true);
        await act(async () => fireEvent.keyDown(editBox(), {key: 'Enter', ctrlKey: true}));
        expect(mocked.editIssueComment).not.toHaveBeenCalled();
        fireEvent.change(editBox(), {target: {value: 'x'}});
        await click(button('Save'));
        await click(button('Save'));
        await act(async () => fireEvent.keyDown(editBox(), {key: 'Enter', ctrlKey: true}));
        expect(mocked.editIssueComment).toHaveBeenCalledTimes(1);
    });

    test('saving unchanged text closes the box without a request', async () => {
        await open();
        fireEvent.click(button('Edit'));
        fireEvent.change(editBox(), {target: {value: 'mine  '}});
        await click(button('Save'));
        expect(mocked.editIssueComment).not.toHaveBeenCalled();
        expect(screen.getByText('mine')).toBeTruthy();
    });

    test('Escape and Cancel drop the edit; Escape does not reach the panel', async () => {
        const outer = jest.fn();
        document.addEventListener('keydown', outer);
        await open();
        for (const leave of [() => fireEvent.keyDown(editBox(), {key: 'Escape'}), () => fireEvent.click(button('Cancel'))]) {
            fireEvent.click(button('Edit'));
            expect(editBox().value).toBe('mine'); // not the text dropped before
            fireEvent.change(editBox(), {target: {value: 'dropped'}});
            leave();
            expect(messages()).toEqual(['mine', 'theirs']);
        }
        document.removeEventListener('keydown', outer);
        expect(outer).not.toHaveBeenCalled();
        expect(mocked.editIssueComment).not.toHaveBeenCalled();
    });

    test('a live reload keeps an open edit and its text', async () => {
        await open();
        fireEvent.click(button('Edit'));
        fireEvent.change(editBox(), {target: {value: 'half done'}});
        mocked.listIssueComments.mockResolvedValue([comment(), theirs, comment({id: 'c3', user_id: 'bob', message: 'new one'})]);
        await changed('i1');
        expect(screen.getByText('new one')).toBeTruthy();
        expect(editBox().value).toBe('half done');
    });

    test('an edit of a second comment opened while the first is being saved is not lost', async () => {
        const saved = deferred<IssueComment>();
        mocked.editIssueComment.mockReturnValue(saved.promise);
        mocked.listIssueComments.mockResolvedValue([comment(), comment({id: 'c3', message: 'other'})]);
        await open();
        fireEvent.click(row('mine').getByRole('button', {name: 'Edit'}));
        fireEvent.change(editBox(), {target: {value: 'mine 2'}});
        await click(button('Save'));
        const edit = row('other').queryByRole('button', {name: 'Edit'}) as HTMLButtonElement | null;
        if (edit && !edit.disabled) { // blocking the second edit would be fine too
            fireEvent.click(edit);
            fireEvent.change(editBox(), {target: {value: 'other 2'}});
            await act(async () => saved.resolve(comment()));
            expect(editBox().value).toBe('other 2');
        }
    });

    test('Delete asks first, deletes once, and a failure keeps the comment', async () => {
        const gone = deferred<void>();
        mocked.deleteIssueComment.mockReturnValue(gone.promise);
        (window.confirm as jest.Mock).mockReturnValueOnce(false);
        await open();
        await click(button('Delete'));
        expect(mocked.deleteIssueComment).not.toHaveBeenCalled();
        await click(button('Delete'));
        await click(button('Delete'));
        expect(window.confirm).toHaveBeenCalledTimes(2);
        expect(mocked.deleteIssueComment.mock.calls).toEqual([['c1']]);
        await act(async () => gone.reject(new Error('comment not found')));
        expect(screen.getByRole('alert').textContent).toBe('comment not found');
        expect(messages()).toEqual(['mine', 'theirs']);
        expect(button('Delete').disabled).toBe(false);
    });
});

describe('the inbox line', () => {
    const item: InboxItem = {id: 'n1', user_id: 'me', kind: 'issue', team_id: 't', channel_id: '', post_id: '', root_id: '', activity_id: 'a', actor_id: 'x', snippet: 'please look', create_at: 1, read_at: 0, activity_kind: 'comment', issue_key: 'ABC-12', issue_title: 'Fix login'} as InboxItem;

    test.each<[string, Partial<InboxItem>, string]>([
        ['with its first words', {snippet: ' please look '}, 'Someone: ABC-12 Fix login (commented: please look)'],
        ['without words', {snippet: ''}, 'Someone: ABC-12 Fix login (commented)'],
        ['with only spaces', {snippet: ' \n '}, 'Someone: ABC-12 Fix login (commented)'],
        ['with no snippet at all', {snippet: undefined}, 'Someone: ABC-12 Fix login (commented)'],
        ['with markup', {snippet: '<b>x</b> @channel'}, 'Someone: ABC-12 Fix login (commented: <b>x</b> @channel)'],
        ['but a single edit of an issue has no extra words', {activity_kind: 'updated', changes: {title: {}}, snippet: ''}, 'Someone: ABC-12 Fix login (renamed)'],
    ])('a comment %s', async (_, over, line) => {
        resetInbox();
        mocked.listInbox.mockResolvedValue({items: [{...item, ...over} as InboxItem], unread_count: 1});
        render(<InboxMain/>);
        await act(async () => loadInbox());
        expect(screen.getByText(line).children).toHaveLength(0);
    });
});

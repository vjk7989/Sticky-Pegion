// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import Backlinks from './backlinks';
import InboxMain from './inbox_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetInbox} from '../inbox_store';
import type {Backlink, InboxItem} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listInbox: jest.fn(),
    markInboxRead: jest.fn(),
    markAllInboxRead: jest.fn(),
    getBacklinks: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

type Host = {entities: {teams: {currentTeamId: string; teams: Record<string, {name: string}>}; users: {profiles: Record<string, {username: string; nickname: string}>}}};
const mkHost = (currentTeamId = 't'): Host => ({
    entities: {
        teams: {currentTeamId, teams: {t: {name: 'loft'}, u: {name: 'my team'}}},
        users: {profiles: {u1: {username: 'ann', nickname: 'Annie'}}},
    },
});

const base = {user_id: 'me', team_id: 't', channel_id: '', post_id: '', root_id: '', activity_id: 'a', actor_id: 'u1', snippet: 'mentioned you', create_at: Date.now() - 120000, read_at: 0};
const mkDoc = (extra: Partial<InboxItem> = {}): InboxItem => ({id: 'n1', kind: 'doc', ...base, doc_id: 'd1', doc_title: 'Plan', ...extra});
const mkIssue = (extra: Partial<InboxItem> = {}): InboxItem => ({id: 'i1', kind: 'issue', ...base, snippet: '', issue_key: 'ENG-1', issue_title: 'Bug', ...extra});
const mkPost = (extra: Partial<InboxItem> = {}): InboxItem => ({id: 'p1', kind: 'mention', ...base, post_id: 'post1', snippet: 'hey', ...extra});

const load = async (items: InboxItem[]) => {
    mocked.listInbox.mockResolvedValue({items, unread_count: items.filter((i) => !i.read_at).length});
    render(<InboxMain/>);
    await screen.findByRole('list', {name: 'Inbox items'});
};

// The row's text span: "Actor: text".
const rowText = (li: HTMLElement) => Array.from(li.querySelectorAll('span')).map((s) => s.textContent ?? '').find((t) => t.startsWith('Annie: ') || t.startsWith('Someone: '));

const installHistory = () => {
    const push = jest.fn();
    (window as unknown as {WebappUtils?: unknown}).WebappUtils = {browserHistory: {push}};
    return push;
};

beforeEach(() => {
    jest.resetAllMocks();
    resetInbox();
    const host = mkHost();
    setHostStore({getState: () => host, subscribe: () => () => {}});
    mocked.listInbox.mockResolvedValue({items: [], unread_count: 0});
    mocked.markInboxRead.mockResolvedValue(undefined as never);
});
afterEach(() => {
    setHostStore(null);
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
});

describe('doc inbox item shape', () => {
    test('unknown item team falls back to the current team', async () => {
        await load([mkDoc({team_id: 'gone'})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe('/loft/docs?doc=d1');
    });

    test('unknown item team and unknown current team gives plain text', async () => {
        const host = mkHost('nowhere');
        setHostStore({getState: () => host, subscribe: () => () => {}});
        await load([mkDoc({team_id: 'gone'})]);
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.getByText('Annie: Plan — mentioned you')).toBeTruthy();
    });

    test('empty team_id falls back to the current team', async () => {
        await load([mkDoc({team_id: ''})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe('/loft/docs?doc=d1');
    });

    test.each([
        ['a/b', 'a%2Fb'],
        ['a?b', 'a%3Fb'],
        ['a#b', 'a%23b'],
        ['a%b', 'a%25b'],
        ['a&doc=evil', 'a%26doc%3Devil'],
        ['/?#%', '%2F%3F%23%25'],
    ])('doc_id %p is fully encoded', async (id, enc) => {
        await load([mkDoc({doc_id: id})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe(`/loft/docs?doc=${enc}`);
    });

    test('empty-string doc_id (server sends "" without omitempty) gives no link', async () => {
        await load([mkDoc({doc_id: ''})]);
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.getByText('Annie: Plan — mentioned you')).toBeTruthy();
    });

    test('whitespace-only title falls back to Untitled', async () => {
        await load([mkDoc({doc_title: '   '})]);
        expect(rowText(screen.getByRole('listitem'))).toBe('Annie: Untitled — mentioned you');
    });

    test('empty or blank snippet leaves no dangling dash', async () => {
        await load([mkDoc({snippet: ''}), mkDoc({id: 'n2', snippet: '  '})]);
        expect(screen.getAllByRole('listitem').map(rowText)).toEqual(['Annie: Plan', 'Annie: Plan']);
    });

    test('missing snippet renders only the title', async () => {
        await load([mkDoc({snippet: undefined as unknown as string})]);
        expect(rowText(screen.getByRole('listitem'))).toBe('Annie: Plan');
    });

    test('very long title is rendered in full inside the row', async () => {
        const title = 'T'.repeat(5000);
        await load([mkDoc({doc_title: title})]);
        const link = screen.getByRole('link');
        expect(link.getAttribute('href')).toBe('/loft/docs?doc=d1');
        expect(rowText(screen.getByRole('listitem'))).toBe(`Annie: ${title} — mentioned you`);
        expect(within(link).getByText('Document')).toBeTruthy();
    });

    test('unknown actor shows Someone', async () => {
        await load([mkDoc({actor_id: 'nobody'})]);
        expect(screen.getByText('Someone: Plan — mentioned you')).toBeTruthy();
    });

    test('read doc item has no unread dot; unread has one', async () => {
        await load([mkDoc({id: 'a', read_at: 5}), mkDoc({id: 'b', doc_id: 'd2'})]);
        const [first, second] = screen.getAllByRole('listitem');
        expect(within(first).queryByTestId('unread-dot')).toBeNull();
        expect(within(second).getByTestId('unread-dot')).toBeTruthy();
    });
});

describe('doc inbox item kind precedence', () => {
    test('doc item with a post_id links to the doc', async () => {
        await load([mkDoc({post_id: 'post9'})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe('/loft/docs?doc=d1');
        expect(screen.getByText('Document')).toBeTruthy();
    });

    test('doc item with a post_id but no doc_id does not fall through to the permalink', async () => {
        await load([mkDoc({post_id: 'post9', doc_id: ''})]);
        expect(screen.queryByRole('link')).toBeNull();
    });

    test('mention item with a doc_id links to the post permalink', async () => {
        await load([mkPost({doc_id: 'd1', doc_title: 'Plan'})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe('/loft/pl/post1');
        expect(screen.getByText('Mention')).toBeTruthy();
        expect(screen.getByText('Annie: hey')).toBeTruthy();
    });

    test('reply item with a doc_id links to the post permalink', async () => {
        await load([mkPost({kind: 'reply', doc_id: 'd1'})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe('/loft/pl/post1');
        expect(screen.getByText('Reply')).toBeTruthy();
    });
});

describe('doc inbox item clicks', () => {
    test.each([
        ['ctrl', {ctrlKey: true}],
        ['meta', {metaKey: true}],
        ['shift', {shiftKey: true}],
        ['alt', {altKey: true}],
        ['middle button', {button: 1}],
    ])('%s click marks read but leaves navigation to the browser, same as issue items', async (_name, init) => {
        const push = installHistory();
        await load([mkDoc(), mkIssue()]);
        const [docLink, issueLink] = screen.getAllByRole('link');

        const docEvt = fireEvent.click(docLink, init);
        const issueEvt = fireEvent.click(issueLink, init);

        expect(mocked.markInboxRead).toHaveBeenNthCalledWith(1, ['n1']);
        expect(mocked.markInboxRead).toHaveBeenNthCalledWith(2, ['i1']);
        expect(push).not.toHaveBeenCalled();

        // Default not prevented, so the browser opens the href (new tab/window).
        expect(docEvt).toBe(true);
        expect(issueEvt).toBe(true);
    });

    test('plain click prevents default and pushes once', async () => {
        const push = installHistory();
        await load([mkDoc()]);
        const notPrevented = fireEvent.click(screen.getByRole('link'));
        expect(notPrevented).toBe(false);
        expect(push).toHaveBeenCalledTimes(1);
        expect(push).toHaveBeenCalledWith('/loft/docs?doc=d1');
    });

    test('no host history: click marks read and lets the browser follow the href', async () => {
        await load([mkDoc()]);
        const notPrevented = fireEvent.click(screen.getByRole('link'));
        expect(notPrevented).toBe(true);
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['n1']);
    });

    test('history.push throws: falls back without throwing out of the handler', async () => {
        (window as unknown as {WebappUtils?: unknown}).WebappUtils = {browserHistory: {push: () => {
            throw new Error('router gone');
        }}};
        await load([mkDoc()]);

        // jsdom does not implement navigation; location.assign may log but must not throw out of the click.
        const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
        expect(() => fireEvent.click(screen.getByRole('link'))).not.toThrow();
        spy.mockRestore();
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['n1']);
    });

    test('Enter on the focused link: link is focusable and the keyboard click marks read and navigates', async () => {
        const push = installHistory();
        await load([mkDoc()]);
        const link = screen.getByRole('link');
        link.focus();
        expect(document.activeElement).toBe(link);
        fireEvent.keyDown(link, {key: 'Enter', code: 'Enter'});

        // Browsers turn Enter on an <a href> into a click with detail 0; jsdom does not, so dispatch it.
        fireEvent.click(link, {detail: 0});
        expect(mocked.markInboxRead).toHaveBeenCalledTimes(1);
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['n1']);
        expect(push).toHaveBeenCalledWith('/loft/docs?doc=d1');
    });

    test('second click on the same item does not mark read again', async () => {
        const push = installHistory();
        await load([mkDoc()]);
        fireEvent.click(screen.getByRole('link'));
        await waitFor(() => expect(screen.queryByTestId('unread-dot')).toBeNull());
        fireEvent.click(screen.getByRole('link'));
        expect(mocked.markInboxRead).toHaveBeenCalledTimes(1);
        expect(push).toHaveBeenCalledTimes(2);
    });

    test('mark-read rejects: navigation still happens, no unhandled rejection, item rolls back to unread', async () => {
        const unhandled = jest.fn();
        process.on('unhandledRejection', unhandled);
        try {
            const push = installHistory();
            mocked.markInboxRead.mockRejectedValue(new Error('offline'));
            await load([mkDoc()]);
            fireEvent.click(screen.getByRole('link'));
            expect(push).toHaveBeenCalledWith('/loft/docs?doc=d1');
            await screen.findByText('offline');
            expect(screen.getByTestId('unread-dot')).toBeTruthy();
            await new Promise((r) => setTimeout(r, 0));
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.off('unhandledRejection', unhandled);
        }
    });
});

describe('mixed inbox list', () => {
    test('post, issue and doc items render in order with labels and hrefs', async () => {
        await load([
            mkPost(),
            mkIssue(),
            mkDoc(),
            mkPost({id: 'p2', kind: 'reply', post_id: 'post2', team_id: 'u', snippet: 'yo'}),
            mkDoc({id: 'n2', doc_id: 'd2', doc_title: '', team_id: 'u', snippet: 'edited'}),
        ]);
        const rows = screen.getAllByRole('listitem');
        expect(rows).toHaveLength(5);
        const expected = [
            ['Mention', '/loft/pl/post1', 'Annie: hey'],
            ['Issue', '/loft/tracker?issue=ENG-1', 'Annie: ENG-1 Bug'],
            ['Document', '/loft/docs?doc=d1', 'Annie: Plan — mentioned you'],
            ['Reply', '/my%20team/pl/post2', 'Annie: yo'],
            ['Document', '/my%20team/docs?doc=d2', 'Annie: Untitled — edited'],
        ];
        rows.forEach((row, i) => {
            const [label, href, text] = expected[i];
            expect(within(row).getByText(label)).toBeTruthy();
            expect(within(row).getByRole('link').getAttribute('href')).toBe(href);
            expect(rowText(row)).toBe(text);
        });
    });
});

describe('doc inbox accessibility', () => {
    test('link accessible name includes the label and the title', async () => {
        await load([mkDoc({doc_title: 'Roadmap Q3'})]);
        expect(screen.getByRole('link', {name: /Document.*Roadmap Q3/})).toBeTruthy();
    });

    test('untitled doc link accessible name includes Untitled', async () => {
        await load([mkDoc({doc_title: ''})]);
        expect(screen.getByRole('link', {name: /Untitled/})).toBeTruthy();
    });
});

describe('doc backlinks edges', () => {
    const teams = {t: {name: 'loft'}, u: {name: 'my team'}};
    const doc = (extra: Partial<Extract<Backlink, {kind: 'doc'}>> = {}): Backlink => ({kind: 'doc', doc_id: 'd1', title: 'Plan', create_at: 1, ...extra});
    const show = async (links: Backlink[], currentTeamId = 't') => {
        mocked.getBacklinks.mockResolvedValue(links);
        render(
            <Backlinks
                issueId='i1'
                currentTeamId={currentTeamId}
                teams={teams}
            />,
        );
        await waitFor(() => expect(screen.getByRole('list', {name: 'Mentioned in'})).toBeTruthy());
    };

    test('doc backlink between post and issue keeps order', async () => {
        await show([
            {kind: 'post', post_id: 'p1', channel_id: 'c', team_id: 'u', snippet: 'chat', create_at: 3},
            doc(),
            {kind: 'issue', issue_id: 'i9', key: 'ENG-9', title: 'Other', create_at: 1},
        ]);
        const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
        expect(hrefs).toEqual(['/my%20team/pl/p1', '/loft/docs?doc=d1', '/loft/tracker?issue=ENG-9']);
        expect(screen.getAllByRole('link')[1].textContent).toBe('Plan');
        expect(screen.getByText('Mentioned in (3)')).toBeTruthy();
    });

    test('HTML-like title renders as text, no element injected', async () => {
        await show([doc({title: '<img src=x onerror=alert(1)>'})]);
        expect(screen.getByRole('link').textContent).toBe('<img src=x onerror=alert(1)>');
        expect(document.querySelector('img')).toBeNull();
    });

    test('whitespace-only title falls back to Untitled', async () => {
        await show([doc({title: '  '})]);
        expect(screen.getByRole('link').textContent).toBe('Untitled');
    });

    test.each([['/?#%', '%2F%3F%23%25'], ['a&b=c', 'a%26b%3Dc']])('doc id %p is fully encoded', async (id, enc) => {
        await show([doc({doc_id: id})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe(`/loft/docs?doc=${enc}`);
    });

    test('empty doc_id renders as text without a link', async () => {
        await show([doc({doc_id: ''})]);
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.getByText('Plan')).toBeTruthy();
    });

    test('missing doc_id renders as text without a link', async () => {
        await show([doc({doc_id: undefined as unknown as string})]);
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.getByText('Plan')).toBeTruthy();
    });

    test('unknown current team: doc backlink renders as text, no link', async () => {
        await show([doc()], 'nowhere');
        expect(screen.queryByRole('link')).toBeNull();
        expect(screen.getByText('Plan')).toBeTruthy();
    });

    test('click navigates through host history; modified click does not', async () => {
        const push = installHistory();
        await show([doc()]);
        fireEvent.click(screen.getByRole('link'), {ctrlKey: true});
        expect(push).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('link'));
        expect(push).toHaveBeenCalledWith('/loft/docs?doc=d1');
    });

    test('accessible name is the title, or Untitled', async () => {
        await show([doc({title: 'Roadmap'}), doc({doc_id: 'd2', title: ''})]);
        expect(screen.getByRole('link', {name: 'Roadmap'})).toBeTruthy();
        expect(screen.getByRole('link', {name: 'Untitled'})).toBeTruthy();
    });
});

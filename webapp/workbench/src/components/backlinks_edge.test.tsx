// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import React from 'react';

import Backlinks from './backlinks';
import IssueAside from './issue_aside';

import * as client from '../client';
import {dispatch, resetState} from '../store';
import type {Backlink, Issue, Project} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    getProject: jest.fn(),
    getBacklinks: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

type Teams = Record<string, {name?: string}>;
type PostLink = Extract<Backlink, {kind: 'post'}>;
type IssueLink = Extract<Backlink, {kind: 'issue'}>;

const teams: Teams = {t: {name: 'loft'}, u: {name: 'other'}};
const post = (id: string, extra: Partial<PostLink> = {}): Backlink => ({kind: 'post', post_id: id, channel_id: 'c', team_id: 't', snippet: `snippet ${id}`, create_at: 1, ...extra});
const issueLink = (extra: Partial<IssueLink> = {}): Backlink => ({kind: 'issue', issue_id: 'i2', key: 'TSK-2', title: 'Other issue', create_at: 1, ...extra});

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

function renderBacklinks(props: Partial<React.ComponentProps<typeof Backlinks>> = {}) {
    const all = {issueId: 'i1', currentTeamId: 't', teams, ...props};
    const utils = render(<Backlinks {...all}/>);
    const rerenderWith = (next: Partial<React.ComponentProps<typeof Backlinks>>) => utils.rerender(
        <Backlinks
            {...all}
            {...next}
        />,
    );
    return {...utils, rerenderWith};
}

const list = () => screen.findByRole('list', {name: 'Mentioned in'});
const setHistory = (push: (p: string) => void) => {
    (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
};

beforeEach(() => {
    jest.resetAllMocks();
    mocked.getBacklinks.mockResolvedValue([]);
});
afterEach(() => {
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
});

describe('team names and ids', () => {
    test('a DM post with an empty team_id uses the current team', async () => {
        mocked.getBacklinks.mockResolvedValue([post('p1', {team_id: ''})]);
        renderBacklinks();
        const link = within(await list()).getByRole('link');
        expect(link.getAttribute('href')).toBe('/loft/pl/p1');
    });

    test('a DM post with no team_id field at all uses the current team', async () => {
        const dm = post('p1') as Partial<PostLink>;
        delete dm.team_id;
        mocked.getBacklinks.mockResolvedValue([dm as Backlink]);
        renderBacklinks();
        const link = within(await list()).getByRole('link');
        expect(link.getAttribute('href')).toBe('/loft/pl/p1');
    });

    test('a host team with an empty name falls back to the current team', async () => {
        mocked.getBacklinks.mockResolvedValue([post('p1', {team_id: 'e'})]);
        renderBacklinks({teams: {...teams, e: {name: ''}}});
        const ul = await list();
        expect(within(ul).getByRole('link').getAttribute('href')).toBe('/loft/pl/p1');
    });

    test('a host team entry without a name falls back to the current team', async () => {
        mocked.getBacklinks.mockResolvedValue([post('p1', {team_id: 'n'})]);
        renderBacklinks({teams: {...teams, n: {}}});
        const link = within(await list()).getByRole('link');
        expect(link.getAttribute('href')).toBe('/loft/pl/p1');
    });

    test('both teams unknown: entries render as plain text, not as fake links', async () => {
        mocked.getBacklinks.mockResolvedValue([post('p1', {team_id: 'x'}), issueLink()]);
        renderBacklinks({currentTeamId: 'missing', teams: {}});
        const ul = await list();
        expect(screen.getByText('Mentioned in (2)')).toBeTruthy();
        expect(within(ul).queryAllByRole('link')).toHaveLength(0);
        expect(ul.querySelectorAll('a')).toHaveLength(0);
        expect(ul.querySelectorAll('li > span')).toHaveLength(2);
        expect(ul.textContent).toContain('snippet p1');
        expect(ul.textContent).toContain('TSK-2');
    });

    test('a click on an href-less entry does not push and does not throw', async () => {
        const push = jest.fn();
        setHistory(push);
        mocked.getBacklinks.mockResolvedValue([post('p1', {team_id: 'x'})]);
        renderBacklinks({currentTeamId: 'missing', teams: {}});
        const a = (await list()).querySelector('li > span')!;
        expect(fireEvent.click(a)).toBe(true);
        expect(push).not.toHaveBeenCalled();
    });

    test.each([
        ['slash', 'a/b'],
        ['hash', 'a#b'],
        ['question mark', 'a?b'],
        ['unicode', 'équipe 東京'],
        ['percent', '100%'],
    ])('team name with %s is URL-encoded in post and issue hrefs', async (_label, name) => {
        mocked.getBacklinks.mockResolvedValue([post('p1'), issueLink()]);
        renderBacklinks({teams: {t: {name}}});
        const links = within(await list()).getAllByRole('link');
        const enc = encodeURIComponent(name);
        expect(links[0].getAttribute('href')).toBe(`/${enc}/pl/p1`);
        expect(links[1].getAttribute('href')).toBe(`/${enc}/tracker?issue=TSK-2`);
        expect(links[0].getAttribute('href')!.split('/')).toHaveLength(4);
    });

    test('a post_id with odd characters is URL-encoded', async () => {
        const id = 'a/b?c#d%e f';
        mocked.getBacklinks.mockResolvedValue([post(id)]);
        renderBacklinks();
        const link = within(await list()).getByRole('link');
        expect(link.getAttribute('href')).toBe(`/loft/pl/${encodeURIComponent(id)}`);
        expect(link.getAttribute('href')).not.toContain('#');
        expect(link.getAttribute('href')).not.toContain('?');
    });

    test('post links use the post team, issue links always use the current team', async () => {
        mocked.getBacklinks.mockResolvedValue([post('p1', {team_id: 'u'}), issueLink()]);
        renderBacklinks();
        const links = within(await list()).getAllByRole('link');
        expect(links[0].getAttribute('href')).toBe('/other/pl/p1');
        expect(links[1].getAttribute('href')).toBe('/loft/tracker?issue=TSK-2');
    });
});

describe('text and keys', () => {
    test('an issue key needing encoding is encoded in the href but shown raw', async () => {
        mocked.getBacklinks.mockResolvedValue([issueLink({key: 'T&K #1?'})]);
        renderBacklinks();
        const link = within(await list()).getByRole('link');
        expect(link.getAttribute('href')).toBe(`/loft/tracker?issue=${encodeURIComponent('T&K #1?')}`);
        expect(link.querySelector('strong')!.textContent).toBe('T&K #1?');
    });

    // Finding: there is no CSS class; truncation is an inline style.
    test('a very long snippet renders fully as text with the ellipsis style', async () => {
        const long = 'x'.repeat(5000);
        mocked.getBacklinks.mockResolvedValue([post('p1', {snippet: long})]);
        renderBacklinks();
        const link = within(await list()).getByRole('link');
        const span = link.querySelector('span')!;
        expect(span.textContent).toBe(long);
        expect(span.style.textOverflow).toBe('ellipsis');
        expect(span.style.whiteSpace).toBe('nowrap');
        expect(span.style.overflow).toBe('hidden');
    });

    test('a markdown/HTML-like snippet is literal text, no extra elements', async () => {
        const snippet = '**bold** [x](http://evil) <a href="http://evil">y</a> <script>z</script>';
        mocked.getBacklinks.mockResolvedValue([post('p1', {snippet})]);
        renderBacklinks();
        const ul = await list();
        expect(ul.querySelectorAll('a')).toHaveLength(1);
        expect(ul.querySelector('script')).toBeNull();
        expect(ul.querySelector('strong')).toBeNull();
        expect(within(ul).getByRole('link').textContent).toBe(snippet);
    });

    test('an empty snippet still renders a link entry', async () => {
        mocked.getBacklinks.mockResolvedValue([post('p1', {snippet: ''})]);
        renderBacklinks();
        const ul = await list();
        expect(screen.getByText('Mentioned in (1)')).toBeTruthy();
        const link = within(ul).getByRole('link');
        expect(link.getAttribute('href')).toBe('/loft/pl/p1');
        expect(link.textContent).toBe('');
    });

    test('an issue with an empty title shows only the key', async () => {
        mocked.getBacklinks.mockResolvedValue([issueLink({title: ''})]);
        renderBacklinks();
        const link = within(await list()).getByRole('link');
        expect(link.textContent).toBe('TSK-2');
    });
});

describe('loading and retry', () => {
    test('getBacklinks runs once on open, not on unrelated rerenders', async () => {
        mocked.getBacklinks.mockResolvedValue([post('p1')]);
        const {rerenderWith} = renderBacklinks();
        await list();
        rerenderWith({teams: {...teams}});
        rerenderWith({currentTeamId: 'u'});
        expect(mocked.getBacklinks).toHaveBeenCalledTimes(1);
        expect(mocked.getBacklinks).toHaveBeenCalledWith('i1');
    });

    test('changing issueId refetches and drops the stale response', async () => {
        const first = deferred<Backlink[]>();
        const second = deferred<Backlink[]>();
        mocked.getBacklinks.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const {rerenderWith} = renderBacklinks();
        rerenderWith({issueId: 'i2'});
        expect(mocked.getBacklinks).toHaveBeenLastCalledWith('i2');
        await act(async () => second.resolve([post('new')]));
        await act(async () => first.resolve([post('stale')]));
        const ul = await list();
        expect(ul.textContent).toBe('snippet new');
    });

    test('a stale rejection after switching issues does not show an error', async () => {
        const first = deferred<Backlink[]>();
        mocked.getBacklinks.mockReturnValueOnce(first.promise).mockResolvedValueOnce([post('ok')]);
        const {rerenderWith} = renderBacklinks();
        rerenderWith({issueId: 'i2'});
        await list();
        await act(async () => first.reject(new Error('late')));
        expect(screen.queryByText(/Could not load mentions/)).toBeNull();
        expect(screen.getByText('snippet ok')).toBeTruthy();
    });

    test('Retry double click while in flight sends a single extra request', async () => {
        const retry = deferred<Backlink[]>();
        mocked.getBacklinks.mockRejectedValueOnce(new Error('boom')).mockReturnValueOnce(retry.promise);
        renderBacklinks();
        const button = await screen.findByRole('button', {name: 'Retry'});
        fireEvent.click(button);
        fireEvent.click(button);
        expect(screen.getByText('Loading…')).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Retry'})).toBeNull();
        expect(mocked.getBacklinks).toHaveBeenCalledTimes(2);
        await act(async () => retry.resolve([post('p1')]));
        await list();
        expect(mocked.getBacklinks).toHaveBeenCalledTimes(2);
    });

    test('Retry that fails again shows the error and Retry again', async () => {
        mocked.getBacklinks.mockRejectedValueOnce(new Error('one')).mockRejectedValueOnce(new Error('two')).mockResolvedValueOnce([post('p1')]);
        renderBacklinks();
        fireEvent.click(await screen.findByRole('button', {name: 'Retry'}));
        expect(await screen.findByText(/Could not load mentions/)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
        await list();
        expect(mocked.getBacklinks).toHaveBeenCalledTimes(3);
    });

    test('a rejection with an empty message still shows the error state', async () => {
        mocked.getBacklinks.mockRejectedValueOnce(new Error(''));
        renderBacklinks();
        expect(await screen.findByText(/Could not load mentions/)).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Retry'})).toBeTruthy();
    });
});

describe('updates and lifecycle', () => {
    test('a team renamed after load updates hrefs without a refetch', async () => {
        mocked.getBacklinks.mockResolvedValue([post('p1'), issueLink()]);
        const {rerenderWith} = renderBacklinks();
        await list();
        rerenderWith({teams: {...teams, t: {name: 'renamed'}}});
        const links = within(screen.getByRole('list', {name: 'Mentioned in'})).getAllByRole('link');
        expect(links[0].getAttribute('href')).toBe('/renamed/pl/p1');
        expect(links[1].getAttribute('href')).toBe('/renamed/tracker?issue=TSK-2');
        expect(mocked.getBacklinks).toHaveBeenCalledTimes(1);
    });

    test('the issue is deleted while the aside is open: no crash, onClose called', async () => {
        const project: Project = {id: 'p', team_id: 't', identifier: 'TSK', name: 'Tasks', description: '', seq: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
        const issue: Issue = {id: 'i1', project_id: 'p', number: 1, title: 'Issue 1', description: '', status_id: 's', priority: 0, assignee_id: '', parent_id: '', sort_order: 0, created_by: 'u', create_at: 1, update_at: 1, delete_at: 0};
        resetState();
        dispatch({type: 'issuesLoaded', issues: [issue]});
        mocked.getProject.mockResolvedValue({project, statuses: []});
        const d = deferred<Backlink[]>();
        mocked.getBacklinks.mockReturnValue(d.promise);
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        const onClose = jest.fn();
        render(
            <IssueAside
                project={project}
                issueId='i1'
                currentUserId='me'
                currentTeamId='t'
                teams={teams}
                onClose={onClose}
            />,
        );
        expect(screen.getByText('Loading…')).toBeTruthy();
        act(() => dispatch({type: 'issueDeleted', issueId: 'i1'}));
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(screen.queryByText('Loading…')).toBeNull();
        await act(async () => d.resolve([post('p1')]));
        expect(screen.queryByRole('list', {name: 'Mentioned in'})).toBeNull();
        expect(errSpy).not.toHaveBeenCalled();
        errSpy.mockRestore();
    });

    test('getBacklinks resolving null shows the error state with Retry, not Loading… forever', async () => {
        mocked.getBacklinks.mockResolvedValue(null as unknown as Backlink[]);
        renderBacklinks();
        await act(async () => {});
        expect(screen.queryByText('Loading…')).toBeNull();
        expect(screen.getByText(/Could not load mentions/)).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Retry'})).toBeTruthy();
        expect(screen.queryByRole('list')).toBeNull();
    });

    // A non-array body is an error, never a crash.
    test.each([
        ['an object', {items: []}],
        ['a string', 'oops'],
    ])('getBacklinks resolving %s (bad server data) does not crash', async (_label, body) => {
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        mocked.getBacklinks.mockResolvedValue(body as unknown as Backlink[]);
        let thrown: unknown;
        try {
            renderBacklinks();
            await act(async () => {});
        } catch (e) {
            thrown = e;
        }
        errSpy.mockRestore();
        expect(thrown).toBeUndefined();
        expect(screen.queryByRole('list', {name: 'Mentioned in'})).toBeNull();
        expect(screen.getByRole('button', {name: 'Retry'})).toBeTruthy();
    });
});

describe('clicks', () => {
    test.each([
        ['middle click', {button: 1}],
        ['right click', {button: 2}],
        ['shift click', {shiftKey: true}],
        ['alt click', {altKey: true}],
        ['meta click', {metaKey: true}],
    ])('%s falls through to the browser', async (_label, init) => {
        const push = jest.fn();
        setHistory(push);
        mocked.getBacklinks.mockResolvedValue([post('p1')]);
        renderBacklinks();
        const link = within(await list()).getByRole('link');
        let prevented: boolean | undefined;
        const spy = (e: Event) => {
            prevented = e.defaultPrevented;
            e.preventDefault(); // keep jsdom from navigating
        };
        document.addEventListener('click', spy);
        fireEvent.click(link, init);
        document.removeEventListener('click', spy);
        expect(prevented).toBe(false);
        expect(push).not.toHaveBeenCalled();
    });

    test('keyboard Enter (native click, detail 0) uses push', async () => {
        const push = jest.fn();
        setHistory(push);
        mocked.getBacklinks.mockResolvedValue([issueLink()]);
        renderBacklinks();
        const link = within(await list()).getByRole('link');
        link.focus();
        expect(document.activeElement).toBe(link);
        expect(fireEvent.click(link, {detail: 0, button: 0})).toBe(false);
        expect(push).toHaveBeenCalledWith('/loft/tracker?issue=TSK-2');
    });

    test('a non-function push is ignored and the href is left to the browser', async () => {
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push: 'nope'}};
        mocked.getBacklinks.mockResolvedValue([post('p1')]);
        renderBacklinks();
        const link = within(await list()).getByRole('link');
        let prevented: boolean | undefined;
        const spy = (e: Event) => {
            prevented = e.defaultPrevented;
            e.preventDefault();
        };
        document.addEventListener('click', spy);
        fireEvent.click(link);
        document.removeEventListener('click', spy);
        expect(prevented).toBe(false);
    });

    test('push throwing falls back to window.location.assign(href) (navigation attempted)', async () => {
        const push = jest.fn(() => {
            throw new Error('router down');
        });
        setHistory(push);
        mocked.getBacklinks.mockResolvedValue([post('p1')]);
        renderBacklinks();
        const link = within(await list()).getByRole('link');

        // jsdom cannot navigate: window.location.assign reports "Not implemented: navigation" on the console.
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        expect(fireEvent.click(link)).toBe(false);
        const reported = errSpy.mock.calls.map((c) => String(c[0]?.message ?? c[0])).join('\n');
        errSpy.mockRestore();
        expect(push).toHaveBeenCalledTimes(1);
        expect(reported).toContain('navigation');
        expect(screen.getByRole('list', {name: 'Mentioned in'})).toBeTruthy();
    });
});

describe('scale and a11y', () => {
    test('50 entries render and the count shows 50', async () => {
        const many = Array.from({length: 50}, (_, i) => (i % 2 ? post(`p${i}`) : issueLink({issue_id: `i${i}`, key: `TSK-${i}`})));
        mocked.getBacklinks.mockResolvedValue(many);
        renderBacklinks();
        const ul = await list();
        expect(screen.getByText('Mentioned in (50)')).toBeTruthy();
        expect(within(ul).getAllByRole('listitem')).toHaveLength(50);
        expect(within(ul).getAllByRole('link')).toHaveLength(50);
    });

    test('heading count matches rendered entries, including href-less ones', async () => {
        mocked.getBacklinks.mockResolvedValue([post('p1'), post('p2', {team_id: 'x'}), issueLink()]);
        renderBacklinks({teams: {u: {name: 'other'}}, currentTeamId: 't'});
        const ul = await list();
        expect(screen.getByText('Mentioned in (3)')).toBeTruthy();
        expect(within(ul).getAllByRole('listitem')).toHaveLength(3);
    });

    test('the list is labelled and the heading is a real heading element', async () => {
        mocked.getBacklinks.mockResolvedValue([post('p1'), issueLink()]);
        renderBacklinks();
        const ul = await list();
        expect(ul.tagName).toBe('UL');
        expect(ul.getAttribute('aria-label')).toBe('Mentioned in');
        const heading = screen.getByRole('heading', {name: 'Mentioned in (2)'});
        expect(heading.tagName).toBe('H4');
        within(ul).getAllByRole('link').forEach((a) => expect(a.tagName).toBe('A'));
    });

    test('empty result renders nothing at all', async () => {
        mocked.getBacklinks.mockResolvedValue([]);
        const {container} = renderBacklinks();
        await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
        expect(container.innerHTML).toBe('');
    });
});

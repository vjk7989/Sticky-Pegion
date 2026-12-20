// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import InboxMain from './inbox_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetInbox} from '../inbox_store';
import type {InboxItem} from '../types';

// The component formats with the default locale (en-IN on the dev machine); pin it to en-US.
const RealDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new RealDateTimeFormat(locales ?? 'en-US', options);
} as unknown as typeof Intl.DateTimeFormat;

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listInbox: jest.fn(),
    markInboxRead: jest.fn(),
    markAllInboxRead: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const START = Date.UTC(2027, 1, 10, 14, 0); // Wed 2027-02-10 14:00Z
const whenIn = (tz: string, ms = START) => new RealDateTimeFormat('en-US', {timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23'}).format(ms);

const mk = (id: string, extra: Partial<InboxItem> = {}): InboxItem => ({id, user_id: 'me', kind: 'mention', team_id: 't', channel_id: 'c', post_id: `post-${id}`, root_id: '', activity_id: 'a', actor_id: 'u1', snippet: `snippet ${id}`, create_at: Date.now() - 120000, read_at: 0, ...extra});
const eventItem = (id: string, extra: Partial<InboxItem> = {}) => mk(id, {kind: 'event', channel_id: '', post_id: '', event_id: `ev-${id}`, event_title: 'Standup', event_start_at: START, activity_kind: 'invited', ...extra});

type Teams = Record<string, {name: string}>;
const hostWith = ({tz = 'UTC', teams = {t: {name: 'loft'}, u: {name: 'my team'}} as Teams, currentTeamId = 't', timezone}: {tz?: string; teams?: Teams; currentTeamId?: string; timezone?: Record<string, unknown>} = {}) => ({
    entities: {
        teams: {currentTeamId, teams},
        users: {currentUserId: 'me', profiles: {u1: {username: 'ann', nickname: 'Annie'}, u2: {username: 'bob'}, me: {timezone: timezone ?? {useAutomaticTimezone: false, manualTimezone: tz}}}},
    },
});
const useHost = (state: ReturnType<typeof hostWith>) => setHostStore({getState: () => state, subscribe: () => () => {}});

beforeEach(() => {
    jest.resetAllMocks();
    resetInbox();
    useHost(hostWith());
    mocked.listInbox.mockResolvedValue({items: [], unread_count: 0});
    mocked.markInboxRead.mockResolvedValue(undefined as never);
});
afterEach(() => {
    setHostStore(null);
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
    jest.restoreAllMocks();
});

const load = async (items: InboxItem[], unread = items.filter((i) => !i.read_at).length) => {
    mocked.listInbox.mockResolvedValue({items, unread_count: unread});
    render(<InboxMain/>);
    await screen.findByRole('list', {name: 'Inbox items'});
};
const rows = () => screen.getAllByRole('listitem');

describe('event start', () => {
    test('a missing start omits the time and the at param', async () => {
        await load([eventItem('a', {event_start_at: undefined})]);
        const link = screen.getByRole('link');
        expect(link.textContent).toContain('Annie: Standup (invited you)');
        expect(link.getAttribute('href')).toBe('/loft/calendar?event=ev-a');
    });

    test('a start of 0 is treated like a missing one (the server omits 0): no time, no at', async () => {
        await load([eventItem('a', {event_start_at: 0})]);
        const link = screen.getByRole('link');
        expect(link.textContent).toContain('Annie: Standup (invited you)');
        expect(link.textContent).not.toContain('1970');
        expect(link.textContent).not.toMatch(/Jan 1/);
        expect(link.getAttribute('href')).toBe('/loft/calendar?event=ev-a');
    });

    test('a start of 1 ms (the smallest non-zero) is shown and linked', async () => {
        await load([eventItem('a', {event_start_at: 1})]);
        const link = screen.getByRole('link');
        expect(link.textContent).toContain(`Standup, ${whenIn('UTC', 1)} (invited you)`);
        expect(link.getAttribute('href')).toBe('/loft/calendar?event=ev-a&at=1');
    });

    test('the start is formatted in the user zone, en-US, with the exact layout <actor>: <title>, <start> (<label>)', async () => {
        useHost(hostWith({tz: 'Asia/Kolkata'}));
        await load([eventItem('a')]);
        expect(whenIn('Asia/Kolkata')).toBe('Wed, Feb 10, 19:30');
        expect(screen.getByRole('link').textContent).toContain('Annie: Standup, Wed, Feb 10, 19:30 (invited you)');
    });

    test('an automatic timezone given as the string "true" is used', async () => {
        useHost(hostWith({timezone: {useAutomaticTimezone: 'true', automaticTimezone: 'Pacific/Kiritimati', manualTimezone: 'UTC'}}));
        await load([eventItem('a')]);
        expect(screen.getByRole('link').textContent).toContain(whenIn('Pacific/Kiritimati'));
    });

    test.each(['Not/AZone', 'UTC+5', '../../etc'])('an invalid host timezone %s falls back to UTC without crashing', async (tz) => {
        useHost(hostWith({tz}));
        await load([eventItem('a')]);
        expect(screen.getByRole('link').textContent).toContain(`Standup, ${whenIn('UTC')} (invited you)`);
    });
});

describe('title and labels', () => {
    test('a title with HTML renders as text and injects no element', async () => {
        const html = '<script>window.injected=1</script><b onclick="x()">bold</b>';
        await load([eventItem('a', {event_title: html})]);
        const link = screen.getByRole('link');
        expect(link.textContent).toContain(`Annie: ${html}, `);
        expect(link.querySelector('script, b')).toBeNull();
        expect((window as unknown as {injected?: number}).injected).toBeUndefined();
    });

    test('a very long title is kept whole in the text and the row truncates it with an ellipsis', async () => {
        const long = 'x'.repeat(5000);
        await load([eventItem('a', {event_title: long})]);
        const link = screen.getByRole('link');
        expect(link.textContent).toContain(`Annie: ${long}, ${whenIn('UTC')} (invited you)`);
        const text = Array.from(link.querySelectorAll('span')).find((s) => s.textContent?.includes(long))!;
        expect(text.getAttribute('style')).toContain('text-overflow: ellipsis');
        expect(text.getAttribute('style')).toContain('white-space: nowrap');
    });

    test.each([undefined, '', ' ', '\t\n'])('a blank title %j shows "(no title)"', async (title) => {
        await load([eventItem('a', {event_title: title})]);
        expect(screen.getByRole('link').textContent).toContain(`Annie: (no title), ${whenIn('UTC')} (invited you)`);
    });

    test('a title with surrounding spaces is trimmed', async () => {
        await load([eventItem('a', {event_title: '  Standup  '})]);
        expect(screen.getByRole('link').textContent).toContain('Annie: Standup, ');
    });

    test.each(['Invited', 'INVITED', ' invited', 'Updated', 'Cancelled', 'canceled', 'rsvp'])('an activity_kind %j with unexpected spelling or casing falls back to "Event"', async (kind) => {
        await load([eventItem('a', {activity_kind: kind as InboxItem['activity_kind']})]);
        expect(screen.getByRole('link').textContent).toContain(`Annie: Standup, ${whenIn('UTC')} (Event)`);
    });

    test.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])('an activity_kind %j naming an Object.prototype key falls back to "Event"', async (kind) => {
        await load([eventItem('a', {activity_kind: kind as InboxItem['activity_kind']})]);
        const text = screen.getByRole('link').textContent!;
        expect(text).toContain(`Annie: Standup, ${whenIn('UTC')} (Event)`);
        expect(text).not.toContain('function');
        expect(text).not.toContain('[object');
    });

    test('the kind column says Event', async () => {
        await load([eventItem('a')]);
        expect(screen.getByRole('link').textContent!.startsWith('Event')).toBe(true);
    });

    test.each([['', 'empty'], ['ghost', 'unknown']])('a %s actor (%s) reads "Someone"', async (actor) => {
        await load([eventItem('a', {actor_id: actor})]);
        expect(screen.getByRole('link').textContent).toContain('Someone: Standup, ');
    });
});

describe('link', () => {
    test.each([
        ['a&b', 'a%26b'],
        ['a#b', 'a%23b'],
        ['a?b=c', 'a%3Fb%3Dc'],
        ['../x/y', '..%2Fx%2Fy'],
        ['ünï cødé', '%C3%BCn%C3%AF%20c%C3%B8d%C3%A9'],
    ])('the event id %j is encoded as %s, so the URL keeps one event and one at', async (id, encoded) => {
        await load([eventItem('a', {event_id: id})]);
        const href = screen.getByRole('link').getAttribute('href')!;
        expect(href).toBe(`/loft/calendar?event=${encoded}&at=${START}`);
        const url = new URL(href, 'http://h');
        expect(url.hash).toBe('');
        expect(url.searchParams.getAll('event')).toEqual([id]);
        expect(url.searchParams.getAll('at')).toEqual([String(START)]);
    });

    test('the item\'s own team is used and its name is encoded', async () => {
        await load([eventItem('a', {team_id: 'u'})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe(`/my%20team/calendar?event=ev-a&at=${START}`);
    });

    test('an unknown item team falls back to the current team', async () => {
        await load([eventItem('a', {team_id: 'gone'})]);
        expect(screen.getByRole('link').getAttribute('href')).toBe(`/loft/calendar?event=ev-a&at=${START}`);
    });

    test('with no team name at all the item is text with no link, and it still renders', async () => {
        useHost(hostWith({teams: {}, currentTeamId: ''}));
        await load([eventItem('a')]);
        expect(screen.queryByRole('link')).toBeNull();
        expect(rows()[0].textContent).toContain(`Annie: Standup, ${whenIn('UTC')} (invited you)`);
    });

    test('a team entry with an empty name counts as missing', async () => {
        useHost(hostWith({teams: {t: {name: ''}}}));
        await load([eventItem('a')]);
        expect(screen.queryByRole('link')).toBeNull();
    });

    test('an empty event_id is text with no link, even with a start', async () => {
        await load([eventItem('a', {event_id: ''})]);
        expect(screen.queryByRole('link')).toBeNull();
        expect(rows()[0].textContent).toContain('Standup');
    });
});

describe('click and keyboard', () => {
    test('clicking an unread item marks it read exactly once, also when clicked again', async () => {
        const push = jest.fn();
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
        await load([eventItem('a')]);
        const link = screen.getByRole('link');
        fireEvent.click(link);
        fireEvent.click(screen.getByRole('link'));
        expect(mocked.markInboxRead).toHaveBeenCalledTimes(1);
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['a']);
        expect(push).toHaveBeenCalledTimes(2);
        expect(push).toHaveBeenCalledWith(`/loft/calendar?event=ev-a&at=${START}`);
    });

    test('clicking a read item does not mark it again', async () => {
        const push = jest.fn();
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
        await load([eventItem('a', {read_at: 5})]);
        fireEvent.click(screen.getByRole('link'));
        expect(mocked.markInboxRead).not.toHaveBeenCalled();
        expect(push).toHaveBeenCalledTimes(1);
    });

    test('a modifier click marks read but leaves navigation to the browser (new tab)', async () => {
        const push = jest.fn();
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
        await load([eventItem('a')]);
        const link = screen.getByRole('link');
        link.addEventListener('click', (e) => e.preventDefault()); // keep jsdom from navigating
        fireEvent.click(link, {ctrlKey: true});
        expect(mocked.markInboxRead).toHaveBeenCalledTimes(1);
        expect(push).not.toHaveBeenCalled();
    });

    test('keyboard: Tab reaches the item and Enter opens it and marks it read', async () => {
        const push = jest.fn();
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {push}};
        await load([eventItem('a')]);
        const user = userEvent.setup();
        const link = screen.getByRole('link');
        const stops: string[] = [];
        const tabOnce = async () => {
            await user.tab();
            stops.push(document.activeElement?.textContent ?? '');
        };
        await tabOnce();
        await tabOnce();
        await tabOnce();
        expect(document.activeElement).toBe(link);
        expect(stops.some((t) => t.includes('Telegram'))).toBe(true);
        await user.keyboard('{Enter}');
        expect(mocked.markInboxRead).toHaveBeenCalledWith(['a']);
        expect(push).toHaveBeenCalledWith(`/loft/calendar?event=ev-a&at=${START}`);
    });
});

describe('mixed lists', () => {
    test('event items keep the server order among other kinds (not re-sorted by event start)', async () => {
        await load([
            mk('m1', {snippet: 'first mention'}),
            eventItem('e1', {event_title: 'Later', event_start_at: START + 86400000}),
            mk('i1', {kind: 'issue', issue_key: 'TSK-1', issue_title: 'Bug'}),
            eventItem('e2', {event_title: 'Earlier', event_start_at: START - 86400000, activity_kind: 'cancelled'}),
            mk('d1', {kind: 'doc', doc_id: 'd', doc_title: 'Spec'}),
        ]);
        const texts = rows().map((r) => r.textContent ?? '');
        expect(texts).toHaveLength(5);
        expect(texts[0]).toContain('first mention');
        expect(texts[1]).toContain('Later');
        expect(texts[2]).toContain('TSK-1 Bug');
        expect(texts[3]).toContain('Earlier');
        expect(texts[3]).toContain('(cancelled)');
        expect(texts[4]).toContain('Spec');
    });

    test('labels of other kinds are not affected by event items', async () => {
        await load([mk('i1', {kind: 'issue', issue_key: 'TSK-1', issue_title: 'Bug', activity_kind: 'invited'}), eventItem('e1')]);
        const texts = rows().map((r) => r.textContent ?? '');
        expect(texts[0]).not.toContain('invited you');
        expect(texts[1]).toContain('(invited you)');
    });
});

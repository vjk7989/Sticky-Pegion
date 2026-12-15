// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {render, screen, within} from '@testing-library/react';
import React from 'react';

import * as client from './client';
import InboxMain from './components/inbox_main';
import {setHostStore} from './components/tracker_main';
import {resetInbox} from './inbox_store';
import type {AssignedIssue, EventPatch, InboxItem, NewEvent} from './types';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';
const AC = '/api/v4/users/autocomplete';

function mockFetch(status: number, body?: unknown, statusText = '') {
    const fn = jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText,
        json: async () => {
            if (body === undefined) {
                throw new SyntaxError('Unexpected end of JSON input');
            }
            return body;
        },
    });
    (global as unknown as {fetch: unknown}).fetch = fn;
    return fn;
}

const sentUrl = (f: jest.Mock, i = 0): string => f.mock.calls[i][0];
const sentBody = (f: jest.Mock, i = 0): string => f.mock.calls[i][1].body;
const setBasename = (b: string) => {
    (window as unknown as {basename?: string}).basename = b;
};

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

describe('listEvents range arguments', () => {
    test.each([
        ['zero', 0, 10, 'from=0&to=10'],
        ['negative', -86400000, 0, 'from=-86400000&to=0'],
    ])('%s values are serialized as is', async (_name, from, to, qs) => {
        const f = mockFetch(200, {events: [], occurrences: [], truncated: false});
        await client.listEvents('t', from, to);
        expect(sentUrl(f)).toBe(`${BASE}/teams/t/events?${qs}`);
    });

    test.each([
        ['NaN', NaN],
        ['Infinity', Infinity],
        ['-Infinity', -Infinity],
        ['a non-integer', 1.5],
        ['1e21', 1e21],
        ['above the safe range', Number.MAX_SAFE_INTEGER + 1],
    ])('%s is rejected with ApiError 400 for from and for to, without fetching', async (_name, v) => {
        const f = mockFetch(200, {});
        await expect(client.listEvents('t', v, 10)).rejects.toMatchObject({name: 'ApiError', status: 400});
        await expect(client.listEvents('t', 10, v)).rejects.toMatchObject({name: 'ApiError', status: 400});
        expect(f).not.toHaveBeenCalled();
    });

    test('from > to is passed through unchanged (the server validates)', async () => {
        const f = mockFetch(200, {});
        await client.listEvents('t', 2000, 1000);
        expect(sentUrl(f)).toBe(`${BASE}/teams/t/events?from=2000&to=1000`);
    });

    test('realistic large ms values (year 9999) serialize without exponent notation', async () => {
        const f = mockFetch(200, {});
        await client.listEvents('t', 253402300799000, Number.MAX_SAFE_INTEGER);
        expect(sentUrl(f)).toBe(`${BASE}/teams/t/events?from=253402300799000&to=9007199254740991`);
    });

    test('a negative zero is sent as 0', async () => {
        const f = mockFetch(200, {});
        await client.listEvents('t', -0, 1);
        expect(sentUrl(f)).toBe(`${BASE}/teams/t/events?from=0&to=1`);
    });
});

describe('ids in calendar paths', () => {
    test.each([
        ['slash', 'a/b', 'a%2Fb'],
        ['question mark', 'a?b', 'a%3Fb'],
        ['hash', 'a#b', 'a%23b'],
        ['percent', '100%', '100%25'],
        ['unicode', 'kalender-ü-日本', 'kalender-%C3%BC-%E6%97%A5%E6%9C%AC'],
        ['already-encoded', '%2F', '%252F'],
        ['three dots', '...', '...'],
        ['dot prefix', '.x', '.x'],
    ])('%s is encoded as one segment', async (_name, id, encoded) => {
        const f = mockFetch(200, {});
        await client.getEvent(id);
        await client.patchCalendar(id, {});
        await client.listEvents(id, 1, 2);
        expect(sentUrl(f, 0)).toBe(`${BASE}/events/${encoded}`);
        expect(sentUrl(f, 1)).toBe(`${BASE}/calendars/${encoded}`);
        expect(sentUrl(f, 2)).toBe(`${BASE}/teams/${encoded}/events?from=1&to=2`);
    });

    test.each(['', '.', '..'])('id %j rejects with ApiError 400 for createEvent and deleteEvent without fetching', async (id) => {
        const f = mockFetch(200, {});
        const err = await client.createEvent(id, {title: 't', start_at: 1, end_at: 2, tz: 'UTC'}).catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 400, message: 'invalid id'});
        await expect(client.deleteEvent(id)).rejects.toBeInstanceOf(client.ApiError);
        expect(f).not.toHaveBeenCalled();
    });

    test('an invalid id rejects (async), it does not throw synchronously', () => {
        mockFetch(200, {});
        let p: Promise<unknown> | undefined;
        expect(() => {
            p = client.getEvent('..');
        }).not.toThrow();
        return expect(p).rejects.toMatchObject({status: 400});
    });

    // Whitespace-only ids are not rejected: they are encoded and sent (the server answers 404/400).
    test.each([
        [' ', '%20'],
        ['\t', '%09'],
        [' . ', '%20.%20'],
    ])('whitespace id %j is encoded and sent', async (id, encoded) => {
        const f = mockFetch(200, {});
        await client.getEvent(id);
        expect(sentUrl(f)).toBe(`${BASE}/events/${encoded}`);
    });
});

describe('event request bodies', () => {
    const base: NewEvent = {title: 't', start_at: 1, end_at: 2, tz: 'Europe/Berlin'};

    test('createEvent omits undefined fields and keeps an empty participant_ids array', async () => {
        const f = mockFetch(200, {});
        await client.createEvent('c', {...base, participant_ids: [], description: undefined, issue_id: undefined});
        const raw = sentBody(f);
        const parsed = JSON.parse(raw);
        expect(parsed.participant_ids).toEqual([]);
        expect(parsed).not.toHaveProperty('description');
        expect(parsed).not.toHaveProperty('issue_id');
        expect(raw).not.toContain('undefined');
    });

    test('createEvent with participant_ids undefined omits the key entirely', async () => {
        const f = mockFetch(200, {});
        await client.createEvent('c', {...base, participant_ids: undefined});
        expect(JSON.parse(sentBody(f))).toEqual(base);
    });

    test('patchEvent with exdates [] sends an explicit empty array (full replace that clears)', async () => {
        const f = mockFetch(200, {});
        await client.patchEvent('e', {exdates: []});
        expect(sentBody(f)).toBe('{"exdates":[]}');
    });

    test('patchEvent with participant_ids [] sends an explicit empty array', async () => {
        const f = mockFetch(200, {});
        await client.patchEvent('e', {participant_ids: []});
        expect(sentBody(f)).toBe('{"participant_ids":[]}');
    });

    test('rrule "" is sent as "" (clearing the recurrence), not omitted', async () => {
        const f = mockFetch(200, {});
        await client.patchEvent('e', {rrule: ''});
        expect(sentBody(f)).toBe('{"rrule":""}');
        await client.createEvent('c', {...base, rrule: ''});
        expect(JSON.parse(sentBody(f, 1)).rrule).toBe('');
    });

    test('an empty patch sends "{}" with a JSON content type and CSRF', async () => {
        const f = mockFetch(200, {});
        await client.patchEvent('e', {});
        const init = f.mock.calls[0][1];
        expect(init.body).toBe('{}');
        expect(init.headers['Content-Type']).toBe('application/json');
        expect(init.headers['X-CSRF-Token']).toBe('tok123');
    });

    test('all_day false and start_at 0 are kept (falsy values are not dropped)', async () => {
        const f = mockFetch(200, {});
        await client.patchEvent('e', {all_day: false, start_at: 0});
        expect(JSON.parse(sentBody(f))).toEqual({all_day: false, start_at: 0});
    });
});

describe('autocompleteUsers', () => {
    test.each([
        ['ampersand', 'a&b', 'a%26b'],
        ['equals', 'a=b', 'a%3Db'],
        ['plus', 'a+b', 'a%2Bb'],
        ['space', 'ann lee', 'ann%20lee'],
        ['unicode', 'jürgen', 'j%C3%BCrgen'],
        ['leading @', '@ann', '%40ann'],
    ])('term with %s is encoded', async (_name, term, encoded) => {
        const f = mockFetch(200, {users: []});
        await client.autocompleteUsers('t', term);
        expect(sentUrl(f)).toBe(`${AC}?in_team=t&name=${encoded}`);
    });

    test('an empty term sends name= and returns the users', async () => {
        const users = [{id: 'u1', username: 'a', first_name: '', last_name: '', nickname: ''}];
        const f = mockFetch(200, {users, out_of_channel: []});
        await expect(client.autocompleteUsers('t', '')).resolves.toEqual(users);
        expect(sentUrl(f)).toBe(`${AC}?in_team=t&name=`);
    });

    test.each(['', '.', '..'])('team id %j rejects with ApiError 400 without fetching', async (id) => {
        const f = mockFetch(200, {users: []});
        await expect(client.autocompleteUsers(id, 'a')).rejects.toMatchObject({name: 'ApiError', status: 400, message: 'invalid id'});
        expect(f).not.toHaveBeenCalled();
    });

    test('a response without a users key resolves to []', async () => {
        mockFetch(200, {out_of_channel: []});
        await expect(client.autocompleteUsers('t', 'a')).resolves.toEqual([]);
    });

    test('an array body resolves to []', async () => {
        mockFetch(200, [{id: 'u1'}]);
        await expect(client.autocompleteUsers('t', 'a')).resolves.toEqual([]);
    });

    test('a null JSON body rejects with ApiError "invalid response"', async () => {
        mockFetch(200, null);
        await expect(client.autocompleteUsers('t', 'a')).rejects.toMatchObject({name: 'ApiError', message: 'invalid response'});
    });

    test('a non-JSON 200 body rejects with ApiError "invalid response"', async () => {
        mockFetch(200);
        await expect(client.autocompleteUsers('t', 'a')).rejects.toMatchObject({name: 'ApiError', message: 'invalid response'});
    });

    test('a non-JSON error body rejects with ApiError carrying the status and status text', async () => {
        mockFetch(502, undefined, 'Bad Gateway');
        const err = await client.autocompleteUsers('t', 'a').catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status: 502, message: 'Bad Gateway'});
    });

    test('an error with no status text falls back to "request failed (status)"', async () => {
        mockFetch(500, undefined, '');
        await expect(client.autocompleteUsers('t', 'a')).rejects.toMatchObject({name: 'ApiError', status: 500, message: 'request failed (500)'});
    });

    test('a JSON error body message overrides the status text, as in request()', async () => {
        mockFetch(403, {message: 'no permission', error: 'nope'}, 'Forbidden');
        await expect(client.autocompleteUsers('t', 'a')).rejects.toMatchObject({status: 403, message: 'nope'});
    });

    test('a network error is rethrown as is', async () => {
        const netErr = new TypeError('Failed to fetch');
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockRejectedValue(netErr);
        await expect(client.autocompleteUsers('t', 'a')).rejects.toBe(netErr);
    });

    test.each([
        ['subpath with trailing slash', '/mm/', '/mm'],
        ['subpath without trailing slash', '/mm', '/mm'],
        ['multiple trailing slashes', '/a/b//', '/a/b'],
        ['root slash only', '/', ''],
    ])('basename %s is honored', async (_name, b, prefix) => {
        setBasename(b);
        const f = mockFetch(200, {users: []});
        await client.autocompleteUsers('t', 'a');
        expect(sentUrl(f)).toBe(`${prefix}${AC}?in_team=t&name=a`);
    });

    test('sends no CSRF header, no content type and no body on the GET', async () => {
        const f = mockFetch(200, {users: []});
        await client.autocompleteUsers('t', 'a');
        const init = f.mock.calls[0][1];
        expect(init.headers['X-CSRF-Token']).toBeUndefined();
        expect(init.headers['Content-Type']).toBeUndefined();
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
        expect(init.credentials).toBe('include');
        expect(init.body).toBeUndefined();
    });
});

describe('hostBase/baseUrl refactor keeps plugin URLs', () => {
    test.each([
        ['no basename', undefined, ''],
        ['subpath', '/mm/', '/mm'],
        ['subpath, many slashes', '/mm///', '/mm'],
    ])('existing routes with %s', async (_name, b, prefix) => {
        if (b !== undefined) {
            setBasename(b);
        }
        const f = mockFetch(200, {items: [], unread_count: 0});
        await client.listProjects('t1');
        await client.getIssueByKey('t1', 'ABC-1');
        await client.listInbox(2, 50);
        expect(sentUrl(f, 0)).toBe(`${prefix}${BASE}/teams/t1/projects`);
        expect(sentUrl(f, 1)).toBe(`${prefix}${BASE}/teams/t1/issues/key/ABC-1`);
        expect(sentUrl(f, 2)).toBe(`${prefix}${BASE}/inbox?page=2&per_page=50`);
    });

    test('the plugin prefix is not added to the host API, and the host prefix is not doubled', async () => {
        setBasename('/mm/');
        const f = mockFetch(200, {users: []});
        await client.autocompleteUsers('t', 'a');
        await client.listCalendars('t');
        expect(sentUrl(f, 0)).toBe(`/mm${AC}?in_team=t&name=a`);
        expect(sentUrl(f, 1)).toBe(`/mm${BASE}/teams/t/calendars`);
    });
});

describe('calendar error mapping', () => {
    test.each([
        ['getEvent 404', () => client.getEvent('e'), 404, 'event not found'],
        ['patchEvent 403', () => client.patchEvent('e', {title: 'x'}), 403, 'not the calendar owner'],
        ['deleteCalendar 403', () => client.deleteCalendar('c'), 403, 'forbidden'],
        ['listEvents 400', () => client.listEvents('t', 0, 1e12), 400, 'range too large'],
        ['listAssignedIssues 404', () => client.listAssignedIssues('t'), 404, 'team not found'],
    ])('%s becomes ApiError with status and server message', async (_name, run, status, msg) => {
        mockFetch(status, {error: msg});
        const err = await run().catch((e) => e);
        expect(err).toBeInstanceOf(client.ApiError);
        expect(err).toMatchObject({status, message: msg});
    });

    test('a 404 with a non-JSON body keeps the status text', async () => {
        mockFetch(404, undefined, 'Not Found');
        await expect(client.getEvent('e')).rejects.toMatchObject({name: 'ApiError', status: 404, message: 'Not Found'});
    });

    test('a 403 with a blank error string keeps the status text', async () => {
        mockFetch(403, {error: '   '}, 'Forbidden');
        await expect(client.patchCalendar('c', {name: 'n'})).rejects.toMatchObject({status: 403, message: 'Forbidden'});
    });

    test('204 on deletes resolves to undefined without reading the body', async () => {
        const json = jest.fn();
        (global as unknown as {fetch: unknown}).fetch = jest.fn().mockResolvedValue({ok: true, status: 204, statusText: '', json});
        await expect(client.deleteEvent('e')).resolves.toBeUndefined();
        await expect(client.deleteCalendar('c')).resolves.toBeUndefined();
        expect(json).not.toHaveBeenCalled();
    });
});

describe('calendar types (compile-time)', () => {
    test('inbox kind event, partial EventPatch, AssignedIssue key', () => {
        const item: InboxItem = {id: 'i', user_id: 'me', kind: 'event', team_id: 't', channel_id: '', post_id: '', root_id: '', activity_id: 'a', actor_id: 'u', snippet: 's', create_at: 1, read_at: 0, event_id: 'e', event_title: 'Standup', event_start_at: 1};

        // @ts-expect-error an unknown inbox kind is rejected
        const badKind: InboxItem = {...item, kind: 'events'};

        const emptyPatch: EventPatch = {};
        const partial: EventPatch = {exdates: []};

        // @ts-expect-error EventPatch keeps field types
        const badPatch: EventPatch = {start_at: '1'};

        // @ts-expect-error NewEvent requires tz
        const noTz: NewEvent = {title: 't', start_at: 1, end_at: 2};

        type HasKey = AssignedIssue['key'] extends string ? true : false;
        const hasKey: HasKey = true;

        expect([item, badKind, emptyPatch, partial, badPatch, noTz, hasKey]).toHaveLength(7);
    });
});

describe('InboxMain event label', () => {
    const host = {entities: {teams: {currentTeamId: 't', teams: {t: {name: 'loft'}}}, users: {profiles: {u1: {username: 'ann'}}}}};

    beforeEach(() => {
        resetInbox();
        setHostStore({getState: () => host, subscribe: () => () => {}});
    });
    afterEach(() => {
        setHostStore(null);
        resetInbox();
    });

    test('an inbox item of kind event is labelled "Event"', async () => {
        const item: InboxItem = {id: 'i1', user_id: 'me', kind: 'event', team_id: 't', channel_id: '', post_id: '', root_id: '', activity_id: 'a', actor_id: 'u1', snippet: 'invited you to Standup', create_at: Date.now(), read_at: 0, event_id: 'e1', event_title: 'Standup', event_start_at: Date.now()};
        mockFetch(200, {items: [item], unread_count: 1});
        render(React.createElement(InboxMain));
        const list = await screen.findByRole('list', {name: 'Inbox items'});
        expect(within(list).getByText('Event')).toBeTruthy();
    });
});

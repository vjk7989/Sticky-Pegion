// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as client from './client';

const BASE = '/plugins/com.stickypigeon.workbench/api/v1';
const WEIRD = 'a&b#c%d e/é';
const WEIRD_ENC = 'a%26b%23c%25d%20e%2F%C3%A9';

function mockFetch(status: number, body?: unknown, statusText = '') {
    const fn = jest.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText,
        json: async () => {
            if (body === undefined) {
                throw new Error('no body');
            }
            return body;
        },
    });
    (global as unknown as {fetch: unknown}).fetch = fn;
    return fn;
}

beforeEach(() => {
    delete (window as unknown as {basename?: string}).basename;
    document.cookie = 'MMCSRF=tok123';
});

const newEvent = {title: 't', description: 'd', location: 'l', start_at: 1000, end_at: 2000, all_day: true, tz: 'UTC', rrule: 'FREQ=DAILY', exdates: [1000], visibility: 'private' as const, issue_id: 'i', participant_ids: ['u1', 'u2']};

type Call = {name: string; run: () => Promise<unknown>; method: string; path: string; body?: unknown; status?: number};

const calls: Call[] = [
    {name: 'listCalendars', run: () => client.listCalendars(WEIRD), method: 'GET', path: `/teams/${WEIRD_ENC}/calendars`},
    {name: 'createCalendar', run: () => client.createCalendar(WEIRD, {name: 'n', color: '#fff'}), method: 'POST', path: `/teams/${WEIRD_ENC}/calendars`, body: {name: 'n', color: '#fff'}},
    {name: 'patchCalendar', run: () => client.patchCalendar(WEIRD, {name: 'n2'}), method: 'PATCH', path: `/calendars/${WEIRD_ENC}`, body: {name: 'n2'}},
    {name: 'deleteCalendar', run: () => client.deleteCalendar(WEIRD), method: 'DELETE', path: `/calendars/${WEIRD_ENC}`, status: 204},
    {name: 'listEvents', run: () => client.listEvents(WEIRD, 1700000000000, 1700086400000), method: 'GET', path: `/teams/${WEIRD_ENC}/events?from=1700000000000&to=1700086400000`},
    {name: 'createEvent', run: () => client.createEvent(WEIRD, newEvent), method: 'POST', path: `/calendars/${WEIRD_ENC}/events`, body: newEvent},
    {name: 'getEvent', run: () => client.getEvent(WEIRD), method: 'GET', path: `/events/${WEIRD_ENC}`},
    {name: 'patchEvent', run: () => client.patchEvent(WEIRD, {title: 'x', participant_ids: [], exdates: []}), method: 'PATCH', path: `/events/${WEIRD_ENC}`, body: {title: 'x', participant_ids: [], exdates: []}},
    {name: 'deleteEvent', run: () => client.deleteEvent(WEIRD), method: 'DELETE', path: `/events/${WEIRD_ENC}`, status: 204},
    {name: 'listAssignedIssues', run: () => client.listAssignedIssues(WEIRD), method: 'GET', path: `/teams/${WEIRD_ENC}/issues/assigned`},
];

describe.each(calls)('$name', (c) => {
    const ok = c.status ?? 200;
    const body = ok === 204 ? undefined : {};

    test('sends method, path, body, content type and CSRF correctly', async () => {
        const f = mockFetch(ok, body);
        await c.run();
        const [url, init] = f.mock.calls[0];
        expect(url).toBe(BASE + c.path);
        expect(init.method).toBe(c.method);
        expect(init.credentials).toBe('include');
        if (c.body === undefined) {
            expect(init.body).toBeUndefined();
            expect(init.headers['Content-Type']).toBeUndefined();
        } else {
            expect(JSON.parse(init.body)).toEqual(c.body);
            expect(init.headers['Content-Type']).toBe('application/json');
        }
        expect(init.headers['X-CSRF-Token']).toBe(c.method === 'GET' ? undefined : 'tok123');
    });

    test('applies the basename prefix', async () => {
        (window as unknown as {basename?: string}).basename = '/chat/';
        const f = mockFetch(ok, body);
        await c.run();
        expect(f.mock.calls[0][0]).toBe('/chat' + BASE + c.path);
    });

    test('maps an error response to ApiError with status and message', async () => {
        mockFetch(403, {error: 'nope'});
        await expect(c.run()).rejects.toMatchObject({name: 'ApiError', status: 403, message: 'nope'});
    });
});

describe('ids in paths', () => {
    test.each(['', '.', '..'])('id %j rejects with ApiError 400 and sends nothing', async (id) => {
        const f = mockFetch(200, {});
        const runs = [
            () => client.listCalendars(id),
            () => client.createCalendar(id, {name: 'n'}),
            () => client.patchCalendar(id, {}),
            () => client.deleteCalendar(id),
            () => client.listEvents(id, 1, 2),
            () => client.createEvent(id, newEvent),
            () => client.getEvent(id),
            () => client.patchEvent(id, {}),
            () => client.deleteEvent(id),
            () => client.listAssignedIssues(id),
        ];
        for (const run of runs) {
            // eslint-disable-next-line no-await-in-loop
            await expect(run()).rejects.toMatchObject({name: 'ApiError', status: 400, message: 'invalid id'});
        }
        expect(f).not.toHaveBeenCalled();
    });
});

describe('specifics', () => {
    test('listEvents sends from=0 rather than dropping it', async () => {
        const f = mockFetch(200, {});
        await client.listEvents('t', 0, 5);
        expect(f.mock.calls[0][0]).toBe(`${BASE}/teams/t/events?from=0&to=5`);
    });

    test('createEvent returns the created event and 204 deletes resolve undefined', async () => {
        mockFetch(200, {id: 'e1'});
        await expect(client.createEvent('c', newEvent)).resolves.toEqual({id: 'e1'});
        mockFetch(204);
        await expect(client.deleteEvent('e')).resolves.toBeUndefined();
        await expect(client.deleteCalendar('c')).resolves.toBeUndefined();
    });
});

describe('autocompleteUsers', () => {
    test('calls the host API with encoded query, credentials and no plugin prefix, returning users', async () => {
        const users = [{id: 'u1', username: 'bob'}];
        const f = mockFetch(200, {users, out_of_team: []});
        await expect(client.autocompleteUsers(WEIRD, WEIRD)).resolves.toEqual(users);
        const [url, init] = f.mock.calls[0];
        expect(url).toBe(`/api/v4/users/autocomplete?in_team=${WEIRD_ENC}&name=${WEIRD_ENC}`);
        expect(init.credentials).toBe('include');
        expect(init.headers['X-Requested-With']).toBe('XMLHttpRequest');
        expect(init.method).toBe('GET');
        expect(init.body).toBeUndefined();
    });

    test('applies the basename prefix', async () => {
        (window as unknown as {basename?: string}).basename = '/chat/';
        const f = mockFetch(200, {users: []});
        await client.autocompleteUsers('t', 'b');
        expect(f.mock.calls[0][0]).toBe('/chat/api/v4/users/autocomplete?in_team=t&name=b');
    });

    test('an empty term is still sent', async () => {
        const f = mockFetch(200, {users: []});
        await client.autocompleteUsers('t', '');
        expect(f.mock.calls[0][0]).toBe('/api/v4/users/autocomplete?in_team=t&name=');
    });

    test('a failed response rejects with ApiError', async () => {
        mockFetch(401, {}, 'Unauthorized');
        await expect(client.autocompleteUsers('t', 'b')).rejects.toMatchObject({name: 'ApiError', status: 401, message: 'Unauthorized'});
    });
});

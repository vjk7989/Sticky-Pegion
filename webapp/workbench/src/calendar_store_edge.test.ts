// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {calendarWsHandlers, createCalendar, createEvent, deleteCalendar, deleteEvent, getCalendar, loadCalendars, loadRange, patchCalendar, patchEvent, resetCalendar, subscribeCalendar, toggleHidden} from './calendar_store';
import * as client from './client';
import type {Calendar, CalendarEvent, EventRange} from './types';

jest.mock('./client', () => ({
    ...jest.requireActual('./client'),
    listCalendars: jest.fn(),
    createCalendar: jest.fn(),
    patchCalendar: jest.fn(),
    deleteCalendar: jest.fn(),
    listEvents: jest.fn(),
    createEvent: jest.fn(),
    patchEvent: jest.fn(),
    deleteEvent: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const ev = (n: string) => `custom_com.stickypigeon.workbench_${n}`;
const cal = (id: string, over: Partial<Calendar> = {}): Calendar => ({id, team_id: 't', owner_id: '', name: id, color: '#fff', created_by: 'u', create_at: 1, update_at: 1, ...over});
const event = (id: string, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c1', team_id: 't', title: id, description: '', location: '', start_at: 1500, end_at: 1800, all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});
const occ = (id: string, start = 1500, end = 1800) => ({event_id: id, start_at: start, end_at: end});
const range = (events: CalendarEvent[], occurrences = events.map((e) => occ(e.id, e.start_at, e.end_at)), truncated = false): EventRange => ({events, occurrences, truncated});

const deferred = <T >() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

// Calendars c1 and the given events loaded for team t, user u1, range [1000, 2000).
async function loaded(events: CalendarEvent[] = [event('e1')], occurrences?: EventRange['occurrences']) {
    mocked.listCalendars.mockResolvedValue([cal('c1')]);
    mocked.listEvents.mockResolvedValue(range(events, occurrences));
    await loadCalendars('t', 'u1');
    await loadRange('t', 1000, 2000);
}

const send = (name: string, data: unknown) => calendarWsHandlers[ev(name)]({data});

// Lets promise chains started by a fake timer settle.
const flush = async () => {
    for (let i = 0; i < 10; i++) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.resolve();
    }
};

// Counts notifications made while fn runs.
async function notifications(fn: () => unknown) {
    const listener = jest.fn();
    const off = subscribeCalendar(listener);
    try {
        await fn();
    } finally {
        off();
    }
    return listener.mock.calls.length;
}

// Switches the store to team t2 (user u1) with no calendars.
async function switchToT2() {
    mocked.listCalendars.mockResolvedValue([]);
    await loadCalendars('t2', 'u1');
}

beforeEach(() => {
    jest.resetAllMocks();
    resetCalendar();
    localStorage.clear();
});

afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describe('load races', () => {
    test('range A then B, A resolving last: B data and range stay', async () => {
        const a = deferred<EventRange>();
        const b = deferred<EventRange>();
        mocked.listEvents.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
        const pa = loadRange('t', 0, 10);
        const pb = loadRange('t', 10, 20);
        b.resolve(range([event('b1', {start_at: 12, end_at: 14})]));
        await pb;
        expect(getCalendar().loading).toBe(false);
        a.resolve(range([event('a1', {start_at: 2, end_at: 4})]));
        await pa;
        const s = getCalendar();
        expect(s.range).toEqual({from: 10, to: 20});
        expect(Object.keys(s.events)).toEqual(['b1']);
        expect(s.occurrences).toEqual([occ('b1', 12, 14)]);
        expect(s.loading).toBe(false);
    });

    test('range A then B, B failing and A succeeding late: A is dropped and B error is shown', async () => {
        await loaded();
        const a = deferred<EventRange>();
        const b = deferred<EventRange>();
        mocked.listEvents.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
        const pa = loadRange('t', 0, 10);
        const pb = loadRange('t', 10, 20);
        b.reject(new Error('B failed'));
        await pb;
        a.resolve(range([event('a1', {start_at: 2, end_at: 4})]));
        await pa;
        const s = getCalendar();
        expect(s.error).toBe('B failed');
        expect(s.loading).toBe(false);

        // The previous range's data is kept.
        expect(s.range).toEqual({from: 1000, to: 2000});
        expect(Object.keys(s.events)).toEqual(['e1']);
    });

    test('a non-Error rejection uses the fallback text', async () => {
        mocked.listEvents.mockRejectedValue('string reason');
        await loadRange('t', 0, 10);
        expect(getCalendar().error).toBe('Could not load events.');
        mocked.listCalendars.mockRejectedValue(undefined);
        await loadCalendars('t', 'u1');
        expect(getCalendar().error).toBe('Could not load calendars.');
    });

    test('loadCalendars during loadRange: loading stays true until both finish, in either order', async () => {
        for (const calsFirst of [true, false]) {
            resetCalendar();
            const r = deferred<EventRange>();
            const c = deferred<Calendar[]>();
            mocked.listEvents.mockReturnValueOnce(r.promise);
            mocked.listCalendars.mockResolvedValueOnce([]).mockReturnValueOnce(c.promise);
            // eslint-disable-next-line no-await-in-loop
            await loadCalendars('t', 'u1'); // sets the team first, so the next calls do not switch
            const pr = loadRange('t', 0, 10);
            const pc = loadCalendars('t', 'u1');
            expect(getCalendar().loading).toBe(true);
            if (calsFirst) {
                c.resolve([cal('c1')]);
                // eslint-disable-next-line no-await-in-loop
                await pc;
                expect(getCalendar().loading).toBe(true);
                r.resolve(range([]));
                // eslint-disable-next-line no-await-in-loop
                await pr;
            } else {
                r.resolve(range([]));
                // eslint-disable-next-line no-await-in-loop
                await pr;
                expect(getCalendar().loading).toBe(true);
                c.resolve([cal('c1')]);
                // eslint-disable-next-line no-await-in-loop
                await pc;
            }
            expect(getCalendar().loading).toBe(false);
        }
    });

    test('a failed range load while calendars load: loading stays true; a later calendars success keeps the range error', async () => {
        mocked.listCalendars.mockResolvedValue([]);
        await loadCalendars('t', 'u1');
        const c = deferred<Calendar[]>();
        mocked.listCalendars.mockReturnValueOnce(c.promise);
        mocked.listEvents.mockRejectedValue(new Error('range down'));
        const pc = loadCalendars('t', 'u1');
        await loadRange('t', 0, 10);
        expect(getCalendar()).toMatchObject({loading: true, error: 'range down'});
        c.resolve([cal('c1')]);
        await pc;

        // The range load owns the error: a calendars success does not clear it.
        expect(getCalendar()).toMatchObject({loading: false, error: 'range down'});
    });

    test('a failed range load keeps tombstones (only a success clears them)', async () => {
        await loaded();
        mocked.deleteEvent.mockResolvedValue(undefined as never);
        await deleteEvent('e1');
        mocked.listEvents.mockRejectedValue(new Error('down'));
        await loadRange('t', 1000, 2000);
        send('calendar_event_created', {event: event('e1', {update_at: 2})});
        expect(getCalendar().events).toEqual({});
    });
});

describe('team switch during actions', () => {
    test('createCalendar resolving after a switch writes nothing to the new team', async () => {
        await loaded();
        const d = deferred<Calendar>();
        mocked.createCalendar.mockReturnValue(d.promise);
        const p = createCalendar('t', {name: 'late'});
        await switchToT2();
        const before = getCalendar();
        d.resolve(cal('late'));
        await expect(p).resolves.toMatchObject({id: 'late'});
        expect(getCalendar()).toBe(before);
    });

    test('patchCalendar resolving after a switch writes nothing', async () => {
        await loaded();
        const d = deferred<Calendar>();
        mocked.patchCalendar.mockReturnValue(d.promise);
        const p = patchCalendar('c1', {name: 'x'});
        await switchToT2();
        const before = getCalendar();
        d.resolve(cal('c1', {name: 'x', update_at: 5}));
        await p;
        expect(getCalendar()).toBe(before);
    });

    test('deleteCalendar resolving after a switch neither writes nor tombstones in the new team', async () => {
        await loaded();
        const d = deferred<void>();
        mocked.deleteCalendar.mockReturnValue(d.promise as never);
        const p = deleteCalendar('c1');
        mocked.listCalendars.mockResolvedValue([]);
        await loadCalendars('t2', 'u1');
        mocked.listEvents.mockResolvedValue(range([]));
        await loadRange('t2', 1000, 2000);
        d.resolve();
        await p;
        send('calendar_created', {calendar: cal('c1', {team_id: 't2'})});
        expect(Object.keys(getCalendar().calendars)).toEqual(['c1']);
        expect(getCalendar().teamId).toBe('t2');
    });

    test('a failed action after a switch rethrows to the caller but sets no error in the new team', async () => {
        await loaded();
        const d = deferred<Calendar>();
        mocked.createCalendar.mockReturnValue(d.promise);
        const p = createCalendar('t', {name: 'x'});
        await switchToT2();
        const before = getCalendar();
        d.reject(new Error('late fail'));
        await expect(p).rejects.toThrow('late fail');
        expect(getCalendar()).toBe(before);
        expect(getCalendar().error).toBeUndefined();
    });

    test('createEvent (single and recurring) resolving after a switch writes nothing and does not reload', async () => {
        await loaded();
        const d1 = deferred<CalendarEvent>();
        const d2 = deferred<CalendarEvent>();
        mocked.createEvent.mockReturnValueOnce(d1.promise).mockReturnValueOnce(d2.promise);
        const p1 = createEvent('c1', {title: 'a', start_at: 1100, end_at: 1200, tz: 'UTC'});
        const p2 = createEvent('c1', {title: 'r', start_at: 1100, end_at: 1200, tz: 'UTC', rrule: 'FREQ=DAILY'});
        mocked.listCalendars.mockResolvedValue([]);
        await loadCalendars('t2', 'u1');
        mocked.listEvents.mockResolvedValue(range([]));
        await loadRange('t2', 1000, 2000);
        const calls = mocked.listEvents.mock.calls.length;
        const before = getCalendar();
        d1.resolve(event('a', {start_at: 1100, end_at: 1200}));
        d2.resolve(event('r', {rrule: 'FREQ=DAILY'}));
        await Promise.all([p1, p2]);
        expect(getCalendar()).toBe(before);
        expect(mocked.listEvents.mock.calls.length).toBe(calls);
    });

    test('patchEvent: neither the success nor the revert lands in the new team, even if the new team has the same id', async () => {
        await loaded();
        const ok = deferred<CalendarEvent>();
        const bad = deferred<CalendarEvent>();
        mocked.patchEvent.mockReturnValueOnce(ok.promise).mockReturnValueOnce(bad.promise);
        const p1 = patchEvent('e1', {title: 'ok'});
        const p2 = patchEvent('e1', {title: 'bad'});
        mocked.listCalendars.mockResolvedValue([cal('c1', {team_id: 't2'})]);
        await loadCalendars('t2', 'u1');
        mocked.listEvents.mockResolvedValue(range([event('e1', {team_id: 't2', title: 'other team'})]));
        await loadRange('t2', 1000, 2000);
        const before = getCalendar();
        ok.resolve(event('e1', {title: 'ok', update_at: 2}));
        bad.reject(new Error('nope'));
        await p1;
        await expect(p2).rejects.toThrow('nope');
        expect(getCalendar()).toBe(before);
        expect(getCalendar().events.e1.title).toBe('other team');
    });

    test('deleteEvent resolving after a switch neither drops nor tombstones in the new team', async () => {
        await loaded();
        const d = deferred<void>();
        mocked.deleteEvent.mockReturnValue(d.promise as never);
        const p = deleteEvent('e1');
        mocked.listCalendars.mockResolvedValue([cal('c1', {team_id: 't2'})]);
        await loadCalendars('t2', 'u1');
        mocked.listEvents.mockResolvedValue(range([]));
        await loadRange('t2', 1000, 2000);
        d.resolve();
        await p;
        send('calendar_event_created', {event: event('e1', {team_id: 't2'})});
        expect(Object.keys(getCalendar().events)).toEqual(['e1']);
    });

    test('toggleHidden after a switch writes only the new team key, and the old team hidden set does not carry over', async () => {
        await loaded();
        toggleHidden('c1');
        await switchToT2();
        expect(getCalendar().hidden.size).toBe(0);
        toggleHidden('cX');
        expect(JSON.parse(localStorage.getItem('workbench.calendarsHidden.u1.t')!)).toEqual(['c1']);
        expect(JSON.parse(localStorage.getItem('workbench.calendarsHidden.u1.t2')!)).toEqual(['cX']);
    });
});

describe('occurrence math', () => {
    test.each([
        ['ends exactly at from', 500, 1000, false],
        ['starts exactly at to', 2000, 2500, false],
        ['overlaps from by 1', 999, 1001, true],
        ['overlaps to by 1', 1999, 2001, true],
        ['spans the whole range (multi-day)', 0, 1_000_000, true],
        ['fills the range exactly', 1000, 2000, true],
    ])('an event that %s: occurrence %s', async (_name, start, end, inside) => {
        await loaded([]);
        send('calendar_event_created', {event: event('x', {start_at: start, end_at: end})});
        expect(getCalendar().events.x).toBeDefined();
        expect(getCalendar().occurrences).toEqual(inside ? [occ('x', start, end)] : []);
    });

    test('the same edges apply to a locally created event', async () => {
        await loaded([]);
        mocked.createEvent.mockResolvedValueOnce(event('a', {start_at: 500, end_at: 1000})).mockResolvedValueOnce(event('b', {start_at: 2000, end_at: 2100}));
        await createEvent('c1', {title: 'a', start_at: 500, end_at: 1000, tz: 'UTC'});
        await createEvent('c1', {title: 'b', start_at: 2000, end_at: 2100, tz: 'UTC'});
        expect(Object.keys(getCalendar().events).sort()).toEqual(['a', 'b']);
        expect(getCalendar().occurrences).toEqual([]);
    });

    test('zero-length events (finding): dropped at the from edge, but kept inside the range', async () => {
        await loaded([]);
        send('calendar_event_created', {event: event('z0', {start_at: 1000, end_at: 1000})});
        send('calendar_event_created', {event: event('z1', {start_at: 1500, end_at: 1500})});
        send('calendar_event_created', {event: event('z2', {start_at: 2000, end_at: 2000})});
        expect(getCalendar().occurrences).toEqual([occ('z1', 1500, 1500)]);
    });

    test('an event moved out of the range by a websocket update loses its occurrence; the event stays stored', async () => {
        await loaded();
        send('calendar_event_updated', {event: event('e1', {start_at: 5000, end_at: 6000, update_at: 2})});
        expect(getCalendar().occurrences).toEqual([]);
        expect(getCalendar().events.e1).toMatchObject({start_at: 5000});
    });

    test('an event moved into the range gains exactly one occurrence', async () => {
        await loaded([event('e1', {start_at: 5000, end_at: 6000})], []);
        send('calendar_event_updated', {event: event('e1', {start_at: 1200, end_at: 1300, update_at: 2})});
        send('calendar_event_updated', {event: event('e1', {start_at: 1250, end_at: 1350, update_at: 3})});
        expect(getCalendar().occurrences).toEqual([occ('e1', 1250, 1350)]);
    });
});

describe('recurring transitions', () => {
    test('single becomes recurring via websocket: the stale occurrence lingers until the reload, then is gone', async () => {
        await loaded();
        jest.useFakeTimers();
        const before = getCalendar();
        send('calendar_event_updated', {event: event('e1', {rrule: 'FREQ=DAILY', update_at: 2})});

        // Nothing changes locally until the reload (the old single event and occurrence stay).
        expect(getCalendar()).toBe(before);
        mocked.listEvents.mockResolvedValue(range([event('e1', {rrule: 'FREQ=DAILY', update_at: 2})], [occ('e1', 1100, 1200), occ('e1', 1600, 1700)]));
        jest.advanceTimersByTime(300);
        await flush();
        expect(getCalendar().occurrences).toEqual([occ('e1', 1100, 1200), occ('e1', 1600, 1700)]);
        expect(getCalendar().events.e1.rrule).toBe('FREQ=DAILY');
    });

    test('recurring becomes single via websocket: the series occurrences are replaced by the reload', async () => {
        const r = event('r1', {rrule: 'FREQ=DAILY'});
        await loaded([r], [occ('r1', 1100, 1200), occ('r1', 1500, 1600), occ('r1', 1900, 1950)]);
        jest.useFakeTimers();
        send('calendar_event_updated', {event: event('r1', {update_at: 2})});
        expect(getCalendar().occurrences).toHaveLength(3);
        mocked.listEvents.mockResolvedValue(range([event('r1', {update_at: 2})]));
        jest.advanceTimersByTime(300);
        await flush();
        expect(getCalendar().occurrences).toEqual([occ('r1')]);
    });

    test('three recurring websocket events within 300 ms trigger a single trailing reload', async () => {
        await loaded();
        jest.useFakeTimers();
        mocked.listEvents.mockResolvedValue(range([]));
        send('calendar_event_created', {event: event('r1', {rrule: 'FREQ=DAILY'})});
        jest.advanceTimersByTime(100);
        send('calendar_event_created', {event: event('r2', {rrule: 'FREQ=DAILY'})});
        jest.advanceTimersByTime(100);
        send('calendar_event_updated', {event: event('r3', {rrule: 'FREQ=DAILY'})});
        jest.advanceTimersByTime(299);
        expect(mocked.listEvents).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1);
        expect(mocked.listEvents).toHaveBeenCalledTimes(2);
        jest.advanceTimersByTime(5000);
        expect(mocked.listEvents).toHaveBeenCalledTimes(2);
    });

    test('a recurring local action reloads immediately, without waiting for the debounce', async () => {
        await loaded();
        jest.useFakeTimers();
        mocked.createEvent.mockResolvedValue(event('r1', {rrule: 'FREQ=DAILY'}));
        await createEvent('c1', {title: 'r', start_at: 1500, end_at: 1800, tz: 'UTC', rrule: 'FREQ=DAILY'});
        expect(mocked.listEvents).toHaveBeenCalledTimes(2);
    });

    test('a debounce pending at a team switch never reloads the old team', async () => {
        await loaded();
        jest.useFakeTimers();
        send('calendar_event_created', {event: event('r1', {rrule: 'FREQ=DAILY'})});
        await switchToT2();
        jest.advanceTimersByTime(1000);
        await flush();
        expect(mocked.listEvents).toHaveBeenCalledTimes(1); // only the initial load of team t
    });

    test('reset cancels the debounce and later recurring events before a load are ignored', async () => {
        await loaded();
        jest.useFakeTimers();
        send('calendar_event_updated', {event: event('r1', {rrule: 'FREQ=DAILY'})});
        resetCalendar();
        send('calendar_event_updated', {event: event('r2', {rrule: 'FREQ=DAILY'})});
        jest.advanceTimersByTime(1000);
        expect(mocked.listEvents).toHaveBeenCalledTimes(1);
    });
});

describe('optimistic patch', () => {
    test('two overlapping patches, the first failing after the second succeeded: the revert does not clobber the second', async () => {
        await loaded();
        const first = deferred<CalendarEvent>();
        const second = deferred<CalendarEvent>();
        mocked.patchEvent.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const p1 = patchEvent('e1', {title: 'A'});
        const p2 = patchEvent('e1', {title: 'B', start_at: 1100, end_at: 1200});
        second.resolve(event('e1', {title: 'B', start_at: 1100, end_at: 1200, update_at: 3}));
        await p2;
        first.reject(new Error('A failed'));
        await expect(p1).rejects.toThrow('A failed');
        expect(getCalendar().events.e1).toMatchObject({title: 'B', update_at: 3});
        expect(getCalendar().occurrences).toEqual([occ('e1', 1100, 1200)]);
    });

    test('a websocket update during an in-flight patch, then the patch fails: the websocket update wins', async () => {
        await loaded();
        const d = deferred<CalendarEvent>();
        mocked.patchEvent.mockReturnValue(d.promise);
        const p = patchEvent('e1', {title: 'mine'});
        expect(getCalendar().events.e1.title).toBe('mine');
        send('calendar_event_updated', {event: event('e1', {title: 'theirs', update_at: 5})});
        expect(getCalendar().events.e1.title).toBe('theirs');
        d.reject(new Error('conflict'));
        await expect(p).rejects.toThrow('conflict');
        expect(getCalendar().events.e1).toMatchObject({title: 'theirs', update_at: 5});
    });

    test('two successful patches resolving out of order: the newer server result stays', async () => {
        await loaded();
        const first = deferred<CalendarEvent>();
        const second = deferred<CalendarEvent>();
        mocked.patchEvent.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const p1 = patchEvent('e1', {title: 'A'});
        const p2 = patchEvent('e1', {title: 'B'});
        second.resolve(event('e1', {title: 'B', update_at: 3}));
        await p2;
        first.resolve(event('e1', {title: 'A', update_at: 2}));
        await p1;
        expect(getCalendar().events.e1).toMatchObject({title: 'B', update_at: 3});
    });

    test('the patch result echoed by the websocket is a no-op', async () => {
        await loaded();
        mocked.patchEvent.mockResolvedValue(event('e1', {title: 'x', update_at: 2}));
        await patchEvent('e1', {title: 'x'});
        expect(await notifications(() => send('calendar_event_updated', {event: event('e1', {title: 'x', update_at: 2})}))).toBe(0);
    });

    test('a patch that sets rrule is not optimistic and reloads on success', async () => {
        await loaded();
        const d = deferred<CalendarEvent>();
        mocked.patchEvent.mockReturnValue(d.promise);
        const before = getCalendar();
        const p = patchEvent('e1', {rrule: 'FREQ=DAILY'});
        expect(getCalendar()).toBe(before);
        d.resolve(event('e1', {rrule: 'FREQ=DAILY', update_at: 2}));
        await p;
        expect(mocked.listEvents).toHaveBeenCalledTimes(2);
    });

    test('patching an unknown event, or with no range loaded, is not optimistic and a failure changes nothing', async () => {
        await loaded();
        mocked.patchEvent.mockRejectedValue(new Error('404'));
        const before = getCalendar();
        await expect(patchEvent('ghost', {title: 'x'})).rejects.toThrow('404');
        expect(getCalendar()).toBe(before);

        resetCalendar();
        const empty = getCalendar();
        await expect(patchEvent('e1', {title: 'x'})).rejects.toThrow('404');
        expect(getCalendar()).toBe(empty);
    });

    test('a patch of a deleted (tombstoned) event: the success result does not bring it back', async () => {
        await loaded();
        const d = deferred<CalendarEvent>();
        mocked.patchEvent.mockReturnValue(d.promise);
        const p = patchEvent('e1', {title: 'x'});
        send('calendar_event_deleted', {event_id: 'e1'});
        d.resolve(event('e1', {title: 'x', update_at: 2}));
        await p;
        expect(getCalendar().events).toEqual({});
        expect(getCalendar().occurrences).toEqual([]);
    });

    test('a patch of a deleted event that fails: the revert does not bring it back', async () => {
        await loaded();
        const d = deferred<CalendarEvent>();
        mocked.patchEvent.mockReturnValue(d.promise);
        const p = patchEvent('e1', {title: 'x'});
        send('calendar_event_deleted', {event_id: 'e1'});
        d.reject(new Error('gone'));
        await expect(p).rejects.toThrow('gone');
        expect(getCalendar().events).toEqual({});
    });
});

describe('deletes and tombstones', () => {
    test('a websocket create after a local delete is ignored', async () => {
        await loaded();
        mocked.deleteEvent.mockResolvedValue(undefined as never);
        await deleteEvent('e1');
        send('calendar_event_created', {event: event('e1', {update_at: 9})});
        expect(getCalendar().events).toEqual({});
        expect(getCalendar().occurrences).toEqual([]);
    });

    test('a websocket update after a tombstone revives the event', async () => {
        await loaded();
        mocked.deleteEvent.mockResolvedValue(undefined as never);
        await deleteEvent('e1');
        send('calendar_event_updated', {event: event('e1', {update_at: 9})});
        expect(getCalendar().events.e1).toBeDefined();
        expect(getCalendar().occurrences).toEqual([occ('e1')]);
    });

    test('deleting an event not in the store still tombstones it, without notifying', async () => {
        await loaded();
        mocked.deleteEvent.mockResolvedValue(undefined as never);
        expect(await notifications(() => deleteEvent('far'))).toBe(0);
        send('calendar_event_created', {event: event('far')});
        expect(getCalendar().events.far).toBeUndefined();
    });

    test('separate tombstone sets: deleting a calendar does not block an event created with the same id', async () => {
        await loaded([]);
        mocked.deleteCalendar.mockResolvedValue(undefined as never);
        mocked.listCalendars.mockResolvedValue([cal('c1'), cal('same')]);
        await loadCalendars('t', 'u1');
        await deleteCalendar('same');
        send('calendar_event_created', {event: event('same', {calendar_id: 'c1'})});
        expect(getCalendar().events.same).toBeDefined();
    });

    test('a successful range load keeps calendar tombstones: a late calendar_created does not revive a deleted calendar', async () => {
        await loaded();
        mocked.deleteCalendar.mockResolvedValue(undefined as never);
        await deleteCalendar('c1');
        mocked.listEvents.mockResolvedValue(range([]));
        await loadRange('t', 1000, 2000);
        send('calendar_created', {calendar: cal('c1', {update_at: 2})});
        expect(getCalendar().calendars.c1).toBeUndefined();
    });

    test('calendar_deleted removes its events, occurrences and hidden entry, keeping other calendars', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c1'), cal('c2')]);
        mocked.listEvents.mockResolvedValue(range([event('e1'), event('e2', {calendar_id: 'c2'}), event('r1', {rrule: 'FREQ=DAILY'})], [occ('e1'), occ('e2'), occ('r1', 1100, 1200), occ('r1', 1300, 1400)]));
        await loadCalendars('t', 'u1');
        await loadRange('t', 1000, 2000);
        toggleHidden('c1');
        toggleHidden('c2');
        send('calendar_deleted', {calendar_id: 'c1'});
        const s = getCalendar();
        expect(Object.keys(s.calendars)).toEqual(['c2']);
        expect(Object.keys(s.events)).toEqual(['e2']);
        expect(s.occurrences).toEqual([occ('e2')]);
        expect([...s.hidden]).toEqual(['c2']);

        // The persisted hidden list forgets the deleted calendar too.
        expect(JSON.parse(localStorage.getItem('workbench.calendarsHidden.u1.t')!)).toEqual(['c2']);
    });

    test('calendar_deleted for a calendar known only through the hidden set still drops the hidden entry', async () => {
        localStorage.setItem('workbench.calendarsHidden.u1.t', JSON.stringify(['gone']));
        await loaded();
        expect(getCalendar().hidden.has('gone')).toBe(true);
        expect(await notifications(() => send('calendar_deleted', {calendar_id: 'gone'}))).toBe(1);
        expect(getCalendar().hidden.has('gone')).toBe(false);
    });

    test('an event arriving for a deleted calendar (not itself tombstoned) is stored (finding)', async () => {
        await loaded();
        send('calendar_deleted', {calendar_id: 'c1'});
        send('calendar_event_created', {event: event('late', {calendar_id: 'c1'})});
        expect(getCalendar().events.late).toBeDefined();
    });
});

describe('websocket ordering', () => {
    test('an older event update (lower update_at) is ignored', async () => {
        await loaded([event('e1', {title: 'new', update_at: 5})]);
        send('calendar_event_updated', {event: event('e1', {title: 'stale', update_at: 3})});
        expect(getCalendar().events.e1).toMatchObject({title: 'new', update_at: 5});
    });

    test('an older calendar update is ignored', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c1', {name: 'new', update_at: 5})]);
        await loadCalendars('t', 'u1');
        send('calendar_updated', {calendar: cal('c1', {name: 'stale', update_at: 3})});
        expect(getCalendar().calendars.c1.name).toBe('new');
    });

    test('calendar events apply before a range loads, event events do not; event deletes apply once calendars load', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c1')]);
        await loadCalendars('t', 'u1');
        send('calendar_created', {calendar: cal('c2')});
        expect(getCalendar().calendars.c2).toBeDefined();
        const before = getCalendar();
        send('calendar_event_created', {event: event('e1')});
        send('calendar_event_deleted', {event_id: 'e1'});
        expect(getCalendar()).toBe(before);
    });

    test('event events are ignored when a range is loaded but calendars are not', async () => {
        mocked.listEvents.mockResolvedValue(range([]));
        await loadRange('t', 1000, 2000);
        const before = getCalendar();
        send('calendar_event_created', {event: event('e1')});
        send('calendar_created', {calendar: cal('c9')});
        expect(getCalendar()).toBe(before);
    });
});

describe('payload hygiene', () => {
    test('payloads from another team are ignored', async () => {
        await loaded();
        const before = getCalendar();
        send('calendar_created', {calendar: cal('cx', {team_id: 'other'})});
        send('calendar_updated', {calendar: cal('c1', {team_id: 'other', update_at: 9})});
        send('calendar_event_created', {event: event('ex', {team_id: 'other'})});
        send('calendar_event_updated', {event: event('e1', {team_id: 'other', update_at: 9, rrule: 'FREQ=DAILY'})});
        send('calendar_event_created', {event: {...event('ey'), team_id: undefined}});
        expect(getCalendar()).toBe(before);
    });

    test.each([
        ['undefined message', undefined],
        ['null data', null],
        ['number data', 42],
        ['string data', 'garbage'],
        ['boolean data', true],
        ['array data', [1, 2]],
        ['null fields', {calendar: null, event: null, calendar_id: null, event_id: null}],
        ['number fields', {calendar: 7, event: 7, calendar_id: 7, event_id: 7}],
        ['object ids', {calendar_id: {id: 'c1'}, event_id: {id: 'e1'}}],
        ['bad JSON strings', {calendar: '{nope', event: '{nope'}],
        ['JSON null strings', {calendar: 'null', event: 'null'}],
        ['JSON number strings', {calendar: '5', event: '5'}],
        ['objects without id', {calendar: {team_id: 't'}, event: {team_id: 't', start_at: 1, end_at: 2}}],
        ['objects with a non-string id', {calendar: {id: 5, team_id: 't'}, event: {id: 5, team_id: 't'}}],
        ['empty ids', {calendar: {id: '', team_id: 't'}, event: {id: '', team_id: 't'}, calendar_id: '', event_id: ''}],
    ])('malformed payload (%s) is ignored without throwing', async (_name, data) => {
        await loaded();
        const before = getCalendar();
        for (const name of ['calendar_created', 'calendar_updated', 'calendar_deleted', 'calendar_event_created', 'calendar_event_updated', 'calendar_event_deleted']) {
            if (data === undefined) {
                expect(() => calendarWsHandlers[ev(name)](undefined as never)).not.toThrow();
            } else {
                expect(() => send(name, data)).not.toThrow();
            }
        }
        expect(getCalendar()).toBe(before);
    });

    test('JSON string payloads with a BOM are accepted', async () => {
        await loaded();
        send('calendar_created', {calendar: '﻿' + JSON.stringify(cal('c2'))});
        send('calendar_event_created', {event: '﻿' + JSON.stringify(event('e2', {start_at: 1100, end_at: 1200}))});
        expect(getCalendar().calendars.c2).toBeDefined();
        expect(getCalendar().occurrences).toContainEqual(occ('e2', 1100, 1200));
    });

    test('ids are never JSON-decoded: a quoted id string is taken literally', async () => {
        await loaded();
        const before = getCalendar();
        send('calendar_event_deleted', {event_id: '"e1"'});
        send('calendar_deleted', {calendar_id: '"c1"'});
        expect(getCalendar()).toBe(before);
    });

    test.each(['__proto__', 'constructor'])('calendar and event id %s are stored under their own key without touching prototypes', async (id) => {
        await loaded();
        send('calendar_created', {calendar: cal(id)});
        send('calendar_event_created', {event: event(id, {calendar_id: id, start_at: 1100, end_at: 1200})});
        const s = getCalendar();
        expect(Object.hasOwn(s.calendars, id)).toBe(true);
        expect(Object.hasOwn(s.events, id)).toBe(true);
        expect(Object.getPrototypeOf(s.calendars)).toBe(Object.prototype);
        expect(Object.getPrototypeOf(s.events)).toBe(Object.prototype);
        expect(({} as Record<string, unknown>).id).toBeUndefined();
        send('calendar_deleted', {calendar_id: id});
        expect(Object.hasOwn(getCalendar().calendars, id)).toBe(false);
        expect(Object.hasOwn(getCalendar().events, id)).toBe(false);
        expect(getCalendar().occurrences.some((o) => o.event_id === id)).toBe(false);
    });

    test.each(['__proto__', 'constructor'])('deleting unknown id %s does not notify', async (id) => {
        await loaded();
        expect(await notifications(() => {
            send('calendar_deleted', {calendar_id: id});
            send('calendar_event_deleted', {event_id: id});
        })).toBe(0);
    });

    test.each(['__proto__', 'constructor'])('hidden id %s toggles safely', async (id) => {
        await loaded();
        toggleHidden(id);
        expect(getCalendar().hidden.has(id)).toBe(true);
        toggleHidden(id);
        expect(getCalendar().hidden.has(id)).toBe(false);
    });

    test('an event whose calendar_id is unknown is stored (finding)', async () => {
        await loaded();
        send('calendar_event_created', {event: event('orphan', {calendar_id: 'nope', start_at: 1100, end_at: 1200})});
        expect(getCalendar().events.orphan).toBeDefined();
        expect(getCalendar().occurrences).toContainEqual(occ('orphan', 1100, 1200));
    });
});

describe('hidden storage', () => {
    const key = 'workbench.calendarsHidden.u1.t';

    test.each([
        ['corrupt JSON', '{bad', []],
        ['a JSON string', '"c1"', []],
        ['a JSON object', '{"0":"c1"}', []],
        ['JSON null', 'null', []],
        ['a JSON number', '3', []],
        ['mixed entries and duplicates', '[1,null,"c1","c1","",{"id":"c2"},"c3"]', ['c1', 'c3']],
        ['a BOM-prefixed array', '﻿["c1"]', []],
    ])('stored value with %s loads safely', async (_name, raw, expected) => {
        localStorage.setItem(key, raw);
        mocked.listCalendars.mockResolvedValue([cal('c1')]);
        await loadCalendars('t', 'u1');
        expect(getCalendar().loaded).toBe(true);
        expect([...getCalendar().hidden]).toEqual(expected);
    });

    test('toggling over a deduplicated set writes no duplicates', async () => {
        localStorage.setItem(key, '["c1","c1"]');
        mocked.listCalendars.mockResolvedValue([cal('c1')]);
        await loadCalendars('t', 'u1');
        toggleHidden('c2');
        expect(JSON.parse(localStorage.getItem(key)!)).toEqual(['c1', 'c2']);
        toggleHidden('c1');
        expect(JSON.parse(localStorage.getItem(key)!)).toEqual(['c2']);
    });

    test('hidden ids for deleted calendars load as stored', async () => {
        localStorage.setItem(key, '["deleted-long-ago"]');
        mocked.listCalendars.mockResolvedValue([cal('c1')]);
        await loadCalendars('t', 'u1');
        expect([...getCalendar().hidden]).toEqual(['deleted-long-ago']);
    });

    test('keys are per user and per team, without cross-leaks', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c1')]);
        await loadCalendars('t', 'u1');
        toggleHidden('c1');
        await loadCalendars('t', 'u2');
        expect(getCalendar().hidden.size).toBe(0);
        toggleHidden('c9');
        await loadCalendars('t2', 'u1');
        expect(getCalendar().hidden.size).toBe(0);
        await loadCalendars('t', 'u1');
        expect([...getCalendar().hidden]).toEqual(['c1']);
        await loadCalendars('t', 'u2');
        expect([...getCalendar().hidden]).toEqual(['c9']);
        expect(localStorage.getItem('workbench.calendarsHidden.u1.t2')).toBeNull();
    });

    test('ids with dots do not collide across user and team keys', async () => {
        mocked.listCalendars.mockResolvedValue([]);
        await loadCalendars('b.c', 'a');
        toggleHidden('x');
        await loadCalendars('c', 'a.b');

        // Finding candidate: user "a" + team "b.c" and user "a.b" + team "c" share one key.
        expect([...getCalendar().hidden]).toEqual(['x']);
    });

    test('a setItem that throws (quota) still toggles in memory and notifies once', async () => {
        await loaded();
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new DOMException('full', 'QuotaExceededError');
        });
        expect(await notifications(() => toggleHidden('c1'))).toBe(1);
        expect(getCalendar().hidden.has('c1')).toBe(true);
    });

    test('a getItem that throws loads an empty hidden set and the calendars still load', async () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        mocked.listCalendars.mockResolvedValue([cal('c1')]);
        await loadCalendars('t', 'u1');
        expect(getCalendar()).toMatchObject({loaded: true, error: undefined});
        expect(getCalendar().hidden.size).toBe(0);
    });

    test('toggleHidden before any load writes under an empty user and team key', () => {
        toggleHidden('c1');
        expect(localStorage.getItem('workbench.calendarsHidden..')).toBe('["c1"]');
    });
});

describe('notifications', () => {
    test('duplicate websocket events cause no notification', async () => {
        await loaded();
        expect(await notifications(() => {
            send('calendar_created', {calendar: cal('c1')});
            send('calendar_updated', {calendar: cal('c1')});
            send('calendar_event_created', {event: event('e1')});
            send('calendar_event_updated', {event: event('e1')});
        })).toBe(0);
    });

    test.each([
        ['calendar_created', () => send('calendar_created', {calendar: cal('c2')})],
        ['calendar_updated', () => send('calendar_updated', {calendar: cal('c1', {update_at: 2})})],
        ['calendar_deleted', () => send('calendar_deleted', {calendar_id: 'c1'})],
        ['calendar_event_created', () => send('calendar_event_created', {event: event('e2', {start_at: 1100, end_at: 1200})})],
        ['calendar_event_updated', () => send('calendar_event_updated', {event: event('e1', {update_at: 2})})],
        ['calendar_event_deleted', () => send('calendar_event_deleted', {event_id: 'e1'})],
    ])('%s notifies exactly once', async (_name, fn) => {
        await loaded();
        expect(await notifications(fn)).toBe(1);
    });

    test('a recurring websocket event notifies nothing until the reload', async () => {
        await loaded();
        jest.useFakeTimers();
        expect(await notifications(() => send('calendar_event_created', {event: event('r1', {rrule: 'FREQ=DAILY'})}))).toBe(0);
    });

    test('a failed optimistic patch notifies twice (apply, revert) and leaves the original object values', async () => {
        await loaded();
        mocked.patchEvent.mockRejectedValue(new Error('x'));
        const n = await notifications(async () => {
            await expect(patchEvent('e1', {title: 'y'})).rejects.toThrow('x');
        });
        expect(n).toBe(2);
        expect(getCalendar().events.e1).toEqual(event('e1'));
        expect(getCalendar().occurrences).toEqual([occ('e1')]);
    });
});

describe('scale', () => {
    test('a range with 2000 occurrences loads quickly with a single completion notification', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c1')]);
        await loadCalendars('t', 'u1');
        const singles = Array.from({length: 1000}, (_, i) => event(`s${i}`, {start_at: 1000 + i, end_at: 1001 + i}));
        const series = event('r1', {rrule: 'FREQ=MINUTELY'});
        const occurrences = [...singles.map((e) => occ(e.id, e.start_at, e.end_at)), ...Array.from({length: 1000}, (_, i) => occ('r1', 1000 + i, 1001 + i))];
        const d = deferred<EventRange>();
        mocked.listEvents.mockReturnValue(d.promise);
        const p = loadRange('t', 1000, 2000);
        const listener = jest.fn();
        const off = subscribeCalendar(listener);
        const started = Date.now();
        d.resolve(range([...singles, series], occurrences));
        await p;
        const elapsed = Date.now() - started;
        off();
        expect(listener).toHaveBeenCalledTimes(1);
        expect(getCalendar().occurrences).toHaveLength(2000);
        expect(Object.keys(getCalendar().events)).toHaveLength(1001);
        expect(elapsed).toBeLessThan(500);
    });

    test('a websocket update on a 2000-occurrence range stays fast', async () => {
        const singles = Array.from({length: 2000}, (_, i) => event(`s${i}`, {start_at: 1000 + (i % 999), end_at: 1001 + (i % 999)}));
        await loaded(singles);
        const started = Date.now();
        for (let i = 0; i < 100; i++) {
            send('calendar_event_updated', {event: event(`s${i}`, {start_at: 1500, end_at: 1600, update_at: 2})});
        }
        expect(Date.now() - started).toBeLessThan(1000);
        expect(getCalendar().occurrences).toHaveLength(2000);
    });
});

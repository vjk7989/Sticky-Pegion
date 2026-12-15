// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {calendarWsHandlers, createCalendar, createEvent, deleteCalendar, deleteEvent, getCalendar, loadCalendars, loadRange, patchCalendar, patchEvent, reloadCalendarIfLoaded, resetCalendar, subscribeCalendar, toggleHidden} from './calendar_store';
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

// Calendars c1 and event e1 loaded for team t, range [1000, 2000).
async function loaded() {
    mocked.listCalendars.mockResolvedValue([cal('c1')]);
    mocked.listEvents.mockResolvedValue(range([event('e1')]));
    await loadCalendars('t', 'u1');
    await loadRange('t', 1000, 2000);
}

const send = (name: string, data: unknown) => calendarWsHandlers[ev(name)]({data});

beforeEach(() => {
    jest.resetAllMocks();
    resetCalendar();
    localStorage.clear();
});

afterEach(() => {
    jest.useRealTimers();
});

describe('loading', () => {
    test('loads calendars, then the range', async () => {
        await loaded();
        const s = getCalendar();
        expect(s).toMatchObject({teamId: 't', userId: 'u1', loaded: true, loading: false, range: {from: 1000, to: 2000}, truncated: false});
        expect(Object.keys(s.calendars)).toEqual(['c1']);
        expect(Object.keys(s.events)).toEqual(['e1']);
        expect(s.occurrences).toEqual([occ('e1')]);
        expect(mocked.listEvents).toHaveBeenCalledWith('t', 1000, 2000);
    });

    test('keeps the truncated flag', async () => {
        mocked.listEvents.mockResolvedValue(range([], [], true));
        await loadRange('t', 1, 2);
        expect(getCalendar().truncated).toBe(true);
    });

    test('a failed load records the error and clears loading', async () => {
        mocked.listCalendars.mockRejectedValue(new Error('boom'));
        await loadCalendars('t', 'u1');
        expect(getCalendar()).toMatchObject({loaded: false, loading: false, error: 'boom'});
        mocked.listEvents.mockRejectedValue(new Error('bang'));
        await loadRange('t', 1, 2);
        expect(getCalendar().error).toBe('bang');
    });

    test('a stale range response is dropped', async () => {
        const first = deferred<EventRange>();
        const second = deferred<EventRange>();
        mocked.listEvents.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const a = loadRange('t', 0, 10);
        const b = loadRange('t', 10, 20);
        second.resolve(range([event('new', {start_at: 12, end_at: 14})]));
        await b;
        first.resolve(range([event('old', {start_at: 2, end_at: 4})]));
        await a;
        expect(Object.keys(getCalendar().events)).toEqual(['new']);
        expect(getCalendar().range).toEqual({from: 10, to: 20});
        expect(getCalendar().loading).toBe(false);
    });

    test('a stale range error is dropped', async () => {
        const first = deferred<EventRange>();
        mocked.listEvents.mockReturnValueOnce(first.promise).mockResolvedValueOnce(range([]));
        const a = loadRange('t', 0, 10);
        await loadRange('t', 10, 20);
        first.reject(new Error('late'));
        await a;
        expect(getCalendar().error).toBeUndefined();
    });

    test('loading stays true until both loads finish', async () => {
        const cals = deferred<Calendar[]>();
        mocked.listCalendars.mockReturnValue(cals.promise);
        mocked.listEvents.mockResolvedValue(range([]));
        const a = loadCalendars('t', 'u1');
        await loadRange('t', 1, 2);
        expect(getCalendar().loading).toBe(true);
        cals.resolve([]);
        await a;
        expect(getCalendar().loading).toBe(false);
    });

    test('switching team clears the data and drops the old team load', async () => {
        await loaded();
        const slow = deferred<Calendar[]>();
        mocked.listCalendars.mockReturnValueOnce(slow.promise);
        const old = loadCalendars('t', 'u1');
        mocked.listCalendars.mockResolvedValueOnce([cal('x', {team_id: 't2'})]);
        await loadCalendars('t2', 'u1');
        expect(getCalendar()).toMatchObject({teamId: 't2', loaded: true, events: {}, occurrences: []});
        expect(getCalendar().range).toBeUndefined();
        slow.resolve([cal('stale')]);
        await old;
        expect(Object.keys(getCalendar().calendars)).toEqual(['x']);
        expect(getCalendar().teamId).toBe('t2');
    });

    test('a range response for the previous team is dropped after a switch', async () => {
        const slow = deferred<EventRange>();
        mocked.listEvents.mockReturnValueOnce(slow.promise);
        const old = loadRange('t', 0, 10);
        mocked.listCalendars.mockResolvedValue([]);
        await loadCalendars('t2', 'u1');
        slow.resolve(range([event('stale', {start_at: 1, end_at: 2})]));
        await old;
        expect(getCalendar().events).toEqual({});
        expect(getCalendar().teamId).toBe('t2');
    });

    test('reloadCalendarIfLoaded reloads both, and does nothing before the first load', async () => {
        expect(reloadCalendarIfLoaded()).toBeUndefined();
        await loaded();
        await reloadCalendarIfLoaded();
        expect(mocked.listCalendars).toHaveBeenCalledTimes(2);
        expect(mocked.listEvents).toHaveBeenCalledTimes(2);
    });
});

describe('hidden calendars', () => {
    test('toggle persists per user and team and loads back', async () => {
        await loaded();
        toggleHidden('c1');
        expect([...getCalendar().hidden]).toEqual(['c1']);
        expect(JSON.parse(localStorage.getItem('workbench.calendarsHidden.u1.t')!)).toEqual(['c1']);
        resetCalendar();
        await loadCalendars('t', 'u1');
        expect([...getCalendar().hidden]).toEqual(['c1']);
        await loadCalendars('t', 'u2');
        expect(getCalendar().hidden.size).toBe(0);
        await loadCalendars('t', 'u1');
        toggleHidden('c1');
        expect(getCalendar().hidden.size).toBe(0);
        expect(JSON.parse(localStorage.getItem('workbench.calendarsHidden.u1.t')!)).toEqual([]);
    });

    test.each(['{not json', '"str"', '{"a":1}', '[1,"",null,"ok"]'])('tolerates stored %s', async (raw) => {
        localStorage.setItem('workbench.calendarsHidden.u1.t', raw);
        mocked.listCalendars.mockResolvedValue([]);
        await loadCalendars('t', 'u1');
        expect([...getCalendar().hidden]).toEqual(raw.includes('ok') ? ['ok'] : []);
    });

    test('toggling works when storage throws', async () => {
        await loaded();
        const spy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('full');
        });
        toggleHidden('c1');
        spy.mockRestore();
        expect([...getCalendar().hidden]).toEqual(['c1']);
    });
});

describe('calendar actions', () => {
    test('create and patch upsert; an older patch result does not win', async () => {
        await loaded();
        mocked.createCalendar.mockResolvedValue(cal('c2'));
        await expect(createCalendar('t', {name: 'c2'})).resolves.toMatchObject({id: 'c2'});
        expect(Object.keys(getCalendar().calendars)).toEqual(['c1', 'c2']);
        mocked.patchCalendar.mockResolvedValue(cal('c2', {name: 'new', update_at: 5}));
        await patchCalendar('c2', {name: 'new'});
        expect(getCalendar().calendars.c2.name).toBe('new');
        mocked.patchCalendar.mockResolvedValue(cal('c2', {name: 'older', update_at: 3}));
        await patchCalendar('c2', {name: 'older'});
        expect(getCalendar().calendars.c2.name).toBe('new');
    });

    test('delete removes the calendar, its events, occurrences and hidden entry', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c1'), cal('c2')]);
        mocked.listEvents.mockResolvedValue(range([event('e1'), event('e2', {calendar_id: 'c2'})]));
        await loadCalendars('t', 'u1');
        await loadRange('t', 1000, 2000);
        toggleHidden('c1');
        mocked.deleteCalendar.mockResolvedValue(undefined);
        await deleteCalendar('c1');
        const s = getCalendar();
        expect(Object.keys(s.calendars)).toEqual(['c2']);
        expect(Object.keys(s.events)).toEqual(['e2']);
        expect(s.occurrences).toEqual([occ('e2')]);
        expect(s.hidden.size).toBe(0);
    });

    test('a failed action rethrows and changes nothing', async () => {
        await loaded();
        const before = getCalendar();
        mocked.createCalendar.mockRejectedValue(new Error('no'));
        await expect(createCalendar('t', {name: 'x'})).rejects.toThrow('no');
        mocked.deleteCalendar.mockRejectedValue(new Error('no'));
        await expect(deleteCalendar('c1')).rejects.toThrow('no');
        expect(getCalendar()).toBe(before);
    });

    test('a team switch during an action stops it writing', async () => {
        await loaded();
        const d = deferred<Calendar>();
        mocked.createCalendar.mockReturnValue(d.promise);
        const p = createCalendar('t', {name: 'late'});
        mocked.listCalendars.mockResolvedValue([]);
        await loadCalendars('t2', 'u1');
        d.resolve(cal('late'));
        await expect(p).resolves.toMatchObject({id: 'late'});
        expect(getCalendar().calendars).toEqual({});
    });
});

describe('event actions', () => {
    test('create inserts a non-recurring event and its occurrence when inside the range', async () => {
        await loaded();
        mocked.createEvent.mockResolvedValue(event('e2', {start_at: 1100, end_at: 1200}));
        await createEvent('c1', {title: 'e2', start_at: 1100, end_at: 1200, tz: 'UTC'});
        expect(Object.keys(getCalendar().events)).toEqual(['e1', 'e2']);
        expect(getCalendar().occurrences).toContainEqual(occ('e2', 1100, 1200));
    });

    test('create outside the range keeps the event but no occurrence', async () => {
        await loaded();
        mocked.createEvent.mockResolvedValue(event('e2', {start_at: 5000, end_at: 6000}));
        await createEvent('c1', {title: 'e2', start_at: 5000, end_at: 6000, tz: 'UTC'});
        expect(getCalendar().events.e2).toBeDefined();
        expect(getCalendar().occurrences.map((o) => o.event_id)).toEqual(['e1']);
    });

    test('create of a recurring event reloads the range instead', async () => {
        await loaded();
        mocked.createEvent.mockResolvedValue(event('r1', {rrule: 'FREQ=DAILY'}));
        mocked.listEvents.mockResolvedValue(range([event('e1'), event('r1', {rrule: 'FREQ=DAILY'})], [occ('e1'), occ('r1', 1500, 1800), occ('r1', 1600, 1900)]));
        await createEvent('c1', {title: 'r', start_at: 1500, end_at: 1800, tz: 'UTC', rrule: 'FREQ=DAILY'});
        await Promise.resolve();
        await Promise.resolve();
        expect(mocked.listEvents).toHaveBeenCalledTimes(2);
        expect(mocked.listEvents).toHaveBeenLastCalledWith('t', 1000, 2000);
    });

    test('patch is optimistic for a non-recurring event and settles to the server result', async () => {
        await loaded();
        const d = deferred<CalendarEvent>();
        mocked.patchEvent.mockReturnValue(d.promise);
        const p = patchEvent('e1', {title: 'renamed', start_at: 1100, end_at: 1200});
        expect(getCalendar().events.e1).toMatchObject({title: 'renamed', start_at: 1100});
        expect(getCalendar().occurrences).toEqual([occ('e1', 1100, 1200)]);
        d.resolve(event('e1', {title: 'renamed', start_at: 1100, end_at: 1200, update_at: 2}));
        await p;
        expect(getCalendar().events.e1.update_at).toBe(2);
        expect(getCalendar().occurrences).toEqual([occ('e1', 1100, 1200)]);
    });

    test('a failed patch reverts, rethrows, and restores the occurrence', async () => {
        await loaded();
        const d = deferred<CalendarEvent>();
        mocked.patchEvent.mockReturnValue(d.promise);
        const p = patchEvent('e1', {title: 'renamed', start_at: 5000, end_at: 6000});
        expect(getCalendar().occurrences).toEqual([]);
        d.reject(new Error('conflict'));
        await expect(p).rejects.toThrow('conflict');
        expect(getCalendar().events.e1.title).toBe('e1');
        expect(getCalendar().occurrences).toEqual([occ('e1')]);
    });

    test('patching a recurring event is not optimistic and reloads on success', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c1')]);
        mocked.listEvents.mockResolvedValue(range([event('r1', {rrule: 'FREQ=DAILY'})], [occ('r1')]));
        await loadCalendars('t', 'u1');
        await loadRange('t', 1000, 2000);
        const before = getCalendar();
        mocked.patchEvent.mockResolvedValue(event('r1', {rrule: 'FREQ=DAILY', title: 'x', update_at: 2}));
        const p = patchEvent('r1', {title: 'x'});
        expect(getCalendar()).toBe(before);
        await p;
        await Promise.resolve();
        expect(mocked.listEvents).toHaveBeenCalledTimes(2);
    });

    test('a team switch during a patch stops both the result and the revert writing', async () => {
        await loaded();
        const d = deferred<CalendarEvent>();
        mocked.patchEvent.mockReturnValue(d.promise);
        const p = patchEvent('e1', {title: 'renamed'});
        mocked.listCalendars.mockResolvedValue([]);
        await loadCalendars('t2', 'u1');
        d.reject(new Error('x'));
        await expect(p).rejects.toThrow('x');
        expect(getCalendar().events).toEqual({});
    });

    test('delete drops the event and its occurrences, and a late create cannot bring it back', async () => {
        await loaded();
        mocked.deleteEvent.mockResolvedValue(undefined);
        await deleteEvent('e1');
        expect(getCalendar().events).toEqual({});
        expect(getCalendar().occurrences).toEqual([]);
        send('calendar_event_created', {event: event('e1')});
        expect(getCalendar().events).toEqual({});
    });

    test('a failed delete changes nothing', async () => {
        await loaded();
        const before = getCalendar();
        mocked.deleteEvent.mockRejectedValue(new Error('no'));
        await expect(deleteEvent('e1')).rejects.toThrow('no');
        expect(getCalendar()).toBe(before);
    });
});

describe('websocket calendars', () => {
    test('created and updated upsert; an older update is ignored', async () => {
        await loaded();
        send('calendar_created', {calendar: cal('c2')});
        send('calendar_updated', {calendar: cal('c2', {name: 'new', update_at: 4})});
        send('calendar_updated', {calendar: cal('c2', {name: 'old', update_at: 2})});
        expect(getCalendar().calendars.c2.name).toBe('new');
    });

    test('payload objects may arrive as JSON strings', async () => {
        await loaded();
        send('calendar_created', {calendar: JSON.stringify(cal('c2'))});
        expect(getCalendar().calendars.c2).toBeDefined();
    });

    test('deleted drops the calendar with its events and occurrences', async () => {
        await loaded();
        send('calendar_deleted', {calendar_id: 'c1'});
        const s = getCalendar();
        expect(s.calendars).toEqual({});
        expect(s.events).toEqual({});
        expect(s.occurrences).toEqual([]);
        send('calendar_created', {calendar: cal('c1')});
        expect(getCalendar().calendars).toEqual({});
    });

    test('ignores other teams, malformed payloads and anything before the load', async () => {
        send('calendar_created', {calendar: cal('early')});
        await loaded();
        const before = getCalendar();
        send('calendar_created', {calendar: cal('c9', {team_id: 'other'})});
        send('calendar_created', {calendar: {name: 'no id', team_id: 't'}});
        send('calendar_created', {calendar: 'not json{'});
        send('calendar_created', undefined);
        send('calendar_deleted', {calendar_id: ''});
        send('calendar_deleted', {calendar_id: 5});
        expect(getCalendar()).toBe(before);
    });
});

describe('websocket events', () => {
    test('created applies a non-recurring event in place with its occurrence', async () => {
        await loaded();
        send('calendar_event_created', {event: event('e2', {start_at: 1100, end_at: 1200})});
        expect(getCalendar().events.e2).toBeDefined();
        expect(getCalendar().occurrences).toContainEqual(occ('e2', 1100, 1200));
    });

    test('an event outside the range is stored without an occurrence', async () => {
        await loaded();
        send('calendar_event_created', {event: event('e2', {start_at: 2000, end_at: 3000})});
        send('calendar_event_created', {event: event('e3', {start_at: 100, end_at: 1000})});
        expect(getCalendar().occurrences.map((o) => o.event_id)).toEqual(['e1']);
    });

    test('updated moves the occurrence out of the range', async () => {
        await loaded();
        send('calendar_event_updated', {event: event('e1', {start_at: 5000, end_at: 6000, update_at: 2})});
        expect(getCalendar().occurrences).toEqual([]);
        expect(getCalendar().events.e1.start_at).toBe(5000);
    });

    test('a duplicate (same update_at) is a no-op without notifying', async () => {
        await loaded();
        const listener = jest.fn();
        const off = subscribeCalendar(listener);
        send('calendar_event_updated', {event: event('e1')});
        send('calendar_event_created', {event: event('e1')});
        off();
        expect(listener).not.toHaveBeenCalled();
    });

    test('a recurring event schedules one debounced range reload', async () => {
        await loaded();
        jest.useFakeTimers();
        mocked.listEvents.mockResolvedValue(range([]));
        send('calendar_event_created', {event: event('r1', {rrule: 'FREQ=DAILY'})});
        send('calendar_event_updated', {event: event('r2', {rrule: 'FREQ=WEEKLY'})});
        jest.advanceTimersByTime(299);
        expect(mocked.listEvents).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1);
        expect(mocked.listEvents).toHaveBeenCalledTimes(2);
        expect(mocked.listEvents).toHaveBeenLastCalledWith('t', 1000, 2000);
        jest.advanceTimersByTime(1000);
        expect(mocked.listEvents).toHaveBeenCalledTimes(2);
    });

    test('an event that was recurring (stored) and becomes single also reloads', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c1')]);
        mocked.listEvents.mockResolvedValue(range([event('r1', {rrule: 'FREQ=DAILY'})], [occ('r1')]));
        await loadCalendars('t', 'u1');
        await loadRange('t', 1000, 2000);
        jest.useFakeTimers();
        send('calendar_event_updated', {event: event('r1', {rrule: '', update_at: 2})});
        jest.advanceTimersByTime(300);
        expect(mocked.listEvents).toHaveBeenCalledTimes(2);
    });

    test('a reset cancels a pending reload', async () => {
        await loaded();
        jest.useFakeTimers();
        send('calendar_event_created', {event: event('r1', {rrule: 'FREQ=DAILY'})});
        resetCalendar();
        jest.advanceTimersByTime(1000);
        expect(mocked.listEvents).toHaveBeenCalledTimes(1);
    });

    test('deleted tombstones the event and drops it with its occurrences; updated clears the tombstone', async () => {
        await loaded();
        send('calendar_event_deleted', {event_id: 'e1'});
        expect(getCalendar().events).toEqual({});
        expect(getCalendar().occurrences).toEqual([]);
        send('calendar_event_created', {event: event('e1', {update_at: 2})});
        expect(getCalendar().events).toEqual({});
        send('calendar_event_updated', {event: event('e1', {update_at: 3})});
        expect(getCalendar().events.e1).toBeDefined();
        expect(getCalendar().occurrences).toEqual([occ('e1')]);
    });

    test('ignores other teams, malformed payloads and anything before the load', async () => {
        send('calendar_event_created', {event: event('early')});
        await loaded();
        const before = getCalendar();
        send('calendar_event_created', {event: event('e9', {team_id: 'other'})});
        send('calendar_event_updated', {event: event('e1', {team_id: 'other', update_at: 9})});
        send('calendar_event_created', {event: {title: 'no id', team_id: 't'}});
        send('calendar_event_created', {event: 'nope{'});
        send('calendar_event_deleted', {event_id: ''});
        send('calendar_event_deleted', {});
        expect(getCalendar()).toBe(before);
    });

    test('an event is ignored until a range is loaded', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c1')]);
        await loadCalendars('t', 'u1');
        const before = getCalendar();
        send('calendar_event_created', {event: event('e1')});
        expect(getCalendar()).toBe(before);
    });

    test.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])('id %s does not crash or notify', async (id) => {
        await loaded();
        const listener = jest.fn();
        const off = subscribeCalendar(listener);
        send('calendar_deleted', {calendar_id: id});
        send('calendar_event_deleted', {event_id: id});
        send('calendar_event_updated', {event: event(id, {team_id: 'other'})});
        off();
        expect(listener).not.toHaveBeenCalled();
        expect(Object.keys(getCalendar().calendars)).toEqual(['c1']);
        expect(Object.keys(getCalendar().events)).toEqual(['e1']);
    });

    test.each(['constructor', 'toString'])('an event with id %s is stored under its own key', async (id) => {
        await loaded();
        send('calendar_event_created', {event: event(id, {start_at: 1100, end_at: 1200})});
        expect(Object.hasOwn(getCalendar().events, id)).toBe(true);
        send('calendar_event_created', {event: event(id, {start_at: 1100, end_at: 1200})});
        expect(getCalendar().occurrences.filter((o) => o.event_id === id)).toHaveLength(1);
    });
});

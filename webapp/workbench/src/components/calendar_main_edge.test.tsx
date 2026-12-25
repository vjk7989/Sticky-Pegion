// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import CalendarMain, {computeRange} from './calendar_main';
import {setHostStore} from './tracker_main';

import {calendarWsHandlers, getCalendar, resetCalendar} from '../calendar_store';
import {callsWsHandlers} from '../calls_presence';
import * as client from '../client';
import {docsWsHandlers} from '../docs_store';
import {issueWsHandlers} from '../issue_events';
import {pluginId} from '../manifest';
import {roomsWsHandlers} from '../rooms_store';
import {wsHandlers} from '../store';
import type {Calendar, CalendarEvent, EventRange} from '../types';
import {zonedParts, zonedTime} from '../tz';

// The components format with the default locale (en-IN on the dev machine); pin it to en-US.
const RealDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new RealDateTimeFormat(locales ?? 'en-US', options);
} as unknown as typeof Intl.DateTimeFormat;

// This jest environment has no PointerEvent: without it fireEvent drops clientX/clientY/button.
if (!('PointerEvent' in window)) {
    Object.defineProperty(window, 'PointerEvent', {
        configurable: true,
        value: class extends MouseEvent {
            pointerId: number;

            constructor(type: string, init: MouseEventInit & {pointerId?: number} = {}) {
                super(type, init);
                this.pointerId = init.pointerId ?? 0;
            }
        },
    });
}

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listCalendars: jest.fn(),
    createCalendar: jest.fn(),
    listEvents: jest.fn(),
    createEvent: jest.fn(),
    patchEvent: jest.fn(),
    deleteEvent: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const HOUR = 3600000;
const DAY = 24 * HOUR;
const NY = 'America/New_York';
const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);
const NOW = utc(2027, 2, 10, 12); // Wednesday; its week is Mon Feb 8 .. Sun Feb 14
const PX = 48 / 60;

const cal = (id: string, name: string, owner = '', color = '#336699'): Calendar => ({id, team_id: 't', owner_id: owner, name, color, created_by: 'u', create_at: 1, update_at: 1});
const CALS = [cal('c1', 'Team'), cal('c2', 'Mine', 'me', '#993366')];

const ev = (id: string, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c1', team_id: 't', title: id, description: '', location: '', start_at: utc(2027, 2, 10, 9), end_at: utc(2027, 2, 10, 10), all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

const E1 = ev('e1', {title: 'Standup'});
const E2 = ev('e2', {title: 'Focus', calendar_id: 'c2', start_at: utc(2027, 2, 11, 13), end_at: utc(2027, 2, 11, 14)});
const E3 = ev('e3', {title: 'Secret', calendar_id: 'c9', start_at: utc(2027, 2, 12, 10), end_at: utc(2027, 2, 12, 11)});
const R1 = ev('r1', {title: 'Daily', rrule: 'FREQ=DAILY', start_at: utc(2027, 2, 1, 8), end_at: utc(2027, 2, 1, 8, 30), exdates: [utc(2027, 2, 9, 8)]});
const R1_OCCS = [8, 9, 10, 11, 12, 13, 14].map((d) => ({event_id: 'r1', start_at: utc(2027, 2, d, 8), end_at: utc(2027, 2, d, 8, 30)}));

const occOf = (e: CalendarEvent) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at});
const rangeOf = (events: CalendarEvent[], extraOccs = R1_OCCS): EventRange => ({
    events,
    occurrences: events.filter((e) => !e.rrule).map(occOf).concat(events.some((e) => e.id === 'r1') ? extraOccs : []),
    truncated: false,
});
const range = (): EventRange => rangeOf([E1, E2, E3, R1]);
const EMPTY: EventRange = {events: [], occurrences: [], truncated: false};

type HostState = {entities: {teams: {currentTeamId: string; teams: Record<string, {name: string}>}; users: {currentUserId: string; profiles: Record<string, unknown>}}};
const hostFor = (teamId: string, tz = 'UTC'): HostState => ({
    entities: {
        teams: {currentTeamId: teamId, teams: {t: {name: 'loft'}, t2: {name: 'other'}}},
        users: {currentUserId: 'me', profiles: {me: {timezone: {useAutomaticTimezone: false, manualTimezone: tz}}}},
    },
});
let hostState = hostFor('t');
const hostListeners = new Set<() => void>();
const switchTeam = (teamId: string) => act(() => {
    hostState = {entities: {...hostState.entities, teams: {...hostState.entities.teams, currentTeamId: teamId}}};
    hostListeners.forEach((l) => l());
});

const flush = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
});

async function mount(props: {now?: number} = {now: NOW}) {
    const view = render(<CalendarMain {...props}/>);
    await flush();
    return view;
}

const lastRange = () => {
    const call = mocked.listEvents.mock.calls[mocked.listEvents.mock.calls.length - 1];
    return {team: call[0], from: call[1], to: call[2]};
};

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

const ws = (name: string) => calendarWsHandlers[`custom_${pluginId}_${name}`];

const mockGridRects = () => jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function(this: Element) {
    const w = this.getAttribute('data-testid') === 'tg-columns' ? 700 : 0;
    return {left: 0, top: 0, right: w, bottom: 1152, width: w, height: 1152, x: 0, y: 0, toJSON: () => ({})} as DOMRect;
});

// Drags a block down by the given minutes (48px per hour).
const dragDown = (block: HTMLElement, minutes: number) => {
    fireEvent.pointerDown(block, {clientX: 250, clientY: 500 * PX, button: 0, pointerId: 1});
    fireEvent.pointerMove(window, {clientX: 250, clientY: (500 + minutes) * PX, pointerId: 1});
    fireEvent.pointerUp(window, {clientX: 250, clientY: (500 + minutes) * PX, pointerId: 1});
};

const setView = (v: string) => localStorage.setItem('workbench.calendarView', v);
const pressed = (name: string) => screen.getByRole('button', {name}).getAttribute('aria-pressed');

beforeEach(() => {
    jest.resetAllMocks();
    resetCalendar();
    localStorage.clear();
    window.history.replaceState(null, '', '/loft/calendar');
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
    hostState = hostFor('t');
    hostListeners.clear();
    setHostStore({getState: () => hostState,
        subscribe: (cb: () => void) => {
            hostListeners.add(cb);
            return () => hostListeners.delete(cb);
        }});
    mocked.listCalendars.mockResolvedValue(CALS);
    mocked.listEvents.mockImplementation(async () => range());
});

afterEach(() => {
    setHostStore(null);
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
    jest.restoreAllMocks();
});

// ---------------------------------------------------------------------------------------------
describe('computeRange edges', () => {
    test('a Sunday maps to the week Monday..Sunday (UTC), and the next Monday starts the next week', () => {
        const sunday = computeRange('week', utc(2027, 2, 14, 23, 59), 'UTC');
        expect(sunday.from).toBe(utc(2027, 2, 8));
        expect(sunday.to).toBe(utc(2027, 2, 15));
        expect(sunday.days[0]).toBe(utc(2027, 2, 8));
        expect(sunday.days[6]).toBe(utc(2027, 2, 14));
        const monday = computeRange('week', utc(2027, 2, 15, 0, 0), 'UTC');
        expect(monday.from).toBe(utc(2027, 2, 15));
    });

    test('a late Sunday in New York stays in that zoned week, although UTC is already Monday', () => {
        const lateSunday = zonedTime(2027, 2, 14, 23, 30, NY); // Mon 04:30Z
        const r = computeRange('week', lateSunday, NY);
        expect(r.from).toBe(zonedTime(2027, 2, 8, 0, 0, NY));
        expect(r.to).toBe(zonedTime(2027, 2, 15, 0, 0, NY));
        expect(zonedParts(r.from, NY).weekday).toBe(0);
    });

    test('the day view on a DST day is 23 hours (spring) and 25 hours (autumn) in New York', () => {
        const spring = computeRange('day', zonedTime(2027, 3, 14, 12, 0, NY), NY);
        expect(spring.days).toHaveLength(1);
        expect(spring.to - spring.from).toBe(23 * HOUR);
        expect(spring.label).toBe('Sunday, March 14, 2027');
        const autumn = computeRange('day', zonedTime(2027, 11, 7, 12, 0, NY), NY);
        expect(autumn.to - autumn.from).toBe(25 * HOUR);
        const plain = computeRange('day', zonedTime(2027, 11, 8, 12, 0, NY), NY);
        expect(plain.to - plain.from).toBe(24 * HOUR);
    });

    test.each(Array.from({length: 12}, (_, i) => i + 1))('month %i of 2027 in New York: 42 days from a Monday midnight, within 50 days, covering the whole month', (m) => {
        const r = computeRange('month', zonedTime(2027, m, 15, 12, 0, NY), NY);
        expect(r.days).toHaveLength(42);
        expect(r.to - r.from).toBeLessThanOrEqual(50 * DAY);
        const start = zonedParts(r.from, NY);
        expect(start.weekday).toBe(0);
        expect([start.h, start.mi]).toEqual([0, 0]);
        expect(r.from).toBeLessThanOrEqual(zonedTime(2027, m, 1, 0, 0, NY));
        const next = m === 12 ? zonedTime(2028, 1, 1, 0, 0, NY) : zonedTime(2027, m + 1, 1, 0, 0, NY);
        expect(r.to).toBeGreaterThanOrEqual(next);
        expect([r.y, r.m]).toEqual([2027, m]);
    });

    test('the first and the last minute of a month both pick that month', () => {
        expect(computeRange('month', zonedTime(2027, 3, 1, 0, 0, NY), NY).m).toBe(3);
        expect(computeRange('month', zonedTime(2027, 3, 31, 23, 59, NY), NY).m).toBe(3);
        expect(computeRange('month', zonedTime(2027, 3, 31, 23, 59, NY), NY).label).toBe('March 2027');
    });
});

// ---------------------------------------------------------------------------------------------
describe('toolbar navigation edges', () => {
    test('Today in a +14 zone (Kiritimati) and a -11 zone (Pago Pago) uses the zoned date of now', async () => {
        const now = utc(2027, 2, 14, 11); // Kiritimati: Mon Feb 15 01:00; Pago Pago: Sun Feb 14 00:00
        hostState = hostFor('t', 'Pacific/Kiritimati');
        const a = await mount({now});
        expect(lastRange().from).toBe(utc(2027, 2, 14, 10)); // Mon Feb 15 00:00 +14
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await flush();
        fireEvent.click(screen.getByRole('button', {name: 'Today'}));
        await flush();
        expect(lastRange().from).toBe(utc(2027, 2, 14, 10));
        a.unmount();

        resetCalendar();
        hostState = hostFor('t', 'Pacific/Pago_Pago');
        await mount({now});
        expect(lastRange().from).toBe(utc(2027, 2, 8, 11)); // Sunday Feb 14 belongs to the week of Mon Feb 8, -11
        fireEvent.click(screen.getByRole('button', {name: 'Previous'}));
        await flush();
        fireEvent.click(screen.getByRole('button', {name: 'Today'}));
        await flush();
        expect(lastRange().from).toBe(utc(2027, 2, 8, 11));
    });

    test('day view: Previous and Next cross the year boundary', async () => {
        setView('day');
        await mount({now: utc(2027, 1, 1, 12)});
        expect(lastRange().from).toBe(utc(2027, 1, 1));
        fireEvent.click(screen.getByRole('button', {name: 'Previous'}));
        await flush();
        expect(lastRange()).toMatchObject({from: utc(2026, 12, 31), to: utc(2027, 1, 1)});
        expect(screen.getByRole('heading', {name: 'Thursday, December 31, 2026'})).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await flush();
        expect(lastRange().from).toBe(utc(2027, 1, 2));
    });

    test('week view: Previous and Next cross the year boundary', async () => {
        await mount({now: utc(2027, 1, 1, 12)}); // Friday; its week starts Mon Dec 28 2026
        expect(lastRange()).toMatchObject({from: utc(2026, 12, 28), to: utc(2027, 1, 4)});
        fireEvent.click(screen.getByRole('button', {name: 'Previous'}));
        await flush();
        expect(lastRange().from).toBe(utc(2026, 12, 21));
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await flush();
        expect(lastRange()).toMatchObject({from: utc(2027, 1, 4), to: utc(2027, 1, 11)});
    });

    test('month view: Next from December reaches January of the next year, and Previous comes back', async () => {
        setView('month');
        await mount({now: utc(2026, 12, 15, 12)});
        expect(lastRange().from).toBe(utc(2026, 11, 30)); // Dec 1 2026 is a Tuesday
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await flush();
        expect(screen.getByRole('heading', {name: 'January 2027'})).toBeTruthy();
        expect(lastRange().from).toBe(utc(2026, 12, 28));
        fireEvent.click(screen.getByRole('button', {name: 'Previous'}));
        await flush();
        expect(screen.getByRole('heading', {name: 'December 2026'})).toBeTruthy();
        expect(lastRange().from).toBe(utc(2026, 11, 30));
    });

    test('month view: Next from January 31 goes to February, not March', async () => {
        setView('month');
        await mount({now: utc(2027, 1, 31, 12)});
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await flush();
        expect(screen.getByRole('heading', {name: 'February 2027'})).toBeTruthy();
    });

    test('week view across the spring DST week in New York: 167h week, then whole 168h weeks, and back', async () => {
        hostState = hostFor('t', NY);
        await mount({now: utc(2027, 3, 10, 17)}); // Wed Mar 10 noon EST
        expect(lastRange()).toMatchObject({from: utc(2027, 3, 8, 5), to: utc(2027, 3, 15, 4)});
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await flush();
        expect(lastRange()).toMatchObject({from: utc(2027, 3, 15, 4), to: utc(2027, 3, 22, 4)});
        fireEvent.click(screen.getByRole('button', {name: 'Previous'}));
        fireEvent.click(screen.getByRole('button', {name: 'Previous'}));
        await flush();
        expect(lastRange()).toMatchObject({from: utc(2027, 3, 1, 5), to: utc(2027, 3, 8, 5)});
    });

    test('week view into the autumn DST week in New York gives a 169h range', async () => {
        hostState = hostFor('t', NY);
        await mount({now: utc(2027, 10, 27, 16)}); // Wed Oct 27 noon EDT
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await flush();
        const r = lastRange();
        expect(r.from).toBe(utc(2027, 11, 1, 4));
        expect(r.to - r.from).toBe(169 * HOUR);
    });

    test('switching view keeps the anchor date', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Next'})); // anchor Wed Feb 17
        await flush();
        fireEvent.click(screen.getByRole('button', {name: 'Day'}));
        await flush();
        expect(lastRange()).toMatchObject({from: utc(2027, 2, 17), to: utc(2027, 2, 18)});
        fireEvent.click(screen.getByRole('button', {name: 'Month'}));
        await flush();
        expect(screen.getByRole('heading', {name: 'February 2027'})).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Week'}));
        await flush();
        expect(lastRange().from).toBe(utc(2027, 2, 15));
    });
});

// ---------------------------------------------------------------------------------------------
describe('deep link edges', () => {
    const at = utc(2027, 2, 10, 9);

    test('an at in another year loads that year\'s week and opens the event', async () => {
        const old = utc(2025, 6, 4, 9); // Wednesday
        mocked.listEvents.mockImplementation(async () => rangeOf([ev('old', {title: 'Retro', start_at: old, end_at: old + HOUR})]));
        window.history.replaceState(null, '', `/loft/calendar?event=old&at=${old}`);
        await mount({});
        expect(lastRange()).toMatchObject({from: utc(2025, 6, 2), to: utc(2025, 6, 9)});
        expect(screen.getByRole('heading', {name: /2025/})).toBeTruthy();
        expect((within(screen.getByRole('dialog', {name: 'Edit event'})).getByLabelText('Title') as HTMLInputElement).value).toBe('Retro');
    });

    test('at=0 is a valid instant: the week of 1970-01-01 loads, and a missing event is not found', async () => {
        mocked.listEvents.mockResolvedValue(EMPTY);
        window.history.replaceState(null, '', '/loft/calendar?event=e1&at=0');
        await mount({});
        expect(pressed('Week')).toBe('true');
        expect(lastRange()).toMatchObject({from: utc(1969, 12, 29), to: utc(1970, 1, 5)});
        expect(screen.getByRole('status').textContent).toContain('Event not found');
        expect(window.location.search).toBe('');
    });

    test('a negative at loads the week before 1970 holding it', async () => {
        const moon = utc(1969, 7, 20, 20, 17); // a Sunday
        mocked.listEvents.mockResolvedValue(EMPTY);
        window.history.replaceState(null, '', `/loft/calendar?event=e1&at=${moon}`);
        await mount({});
        expect(lastRange()).toMatchObject({from: utc(1969, 7, 14), to: utc(1969, 7, 21)});
        expect(screen.getByRole('status').textContent).toContain('Event not found');
    });

    test.each(['12.5', 'NaN', 'Infinity', '-Infinity', '9007199254740993', '1,000', 'abc123'])('a non-numeric or unsafe at=%s is ignored: the stored view and now are used', async (raw) => {
        setView('month');
        window.history.replaceState(null, '', `/loft/calendar?event=e1&at=${raw}`);
        await mount();
        expect(pressed('Month')).toBe('true');
        expect(lastRange().from).toBe(utc(2027, 2, 1));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('status')).toBeNull();
    });

    test.each(['%20', '%20%20', '+'])('a whitespace-only at=%s is ignored, not read as at=0 (1970)', async (raw) => {
        setView('month');
        window.history.replaceState(null, '', `/loft/calendar?event=e1&at=${raw}`);
        await mount();
        expect(pressed('Month')).toBe('true');
        expect(lastRange().from).toBe(utc(2027, 2, 1));
        expect(screen.queryByRole('status')).toBeNull();
    });

    test('OBSERVED: an event on a hidden calendar is opened by the deep link while it stays hidden in the grid', async () => {
        localStorage.setItem('workbench.calendarsHidden.me.t', JSON.stringify(['c1']));
        window.history.replaceState(null, '', `/loft/calendar?event=e1&at=${at}`);
        await mount({});
        expect(screen.getByRole('dialog', {name: 'Edit event'})).toBeTruthy();
        expect(screen.queryByRole('status')).toBeNull();
        expect(screen.queryByRole('button', {name: /^Standup, /})).toBeNull();
    });

    test('a deep link mounted while the store still loads an older range waits for its own range', async () => {
        const a = await mount();
        const slow = deferred<EventRange>();
        mocked.listEvents.mockReturnValueOnce(slow.promise);
        fireEvent.click(screen.getByRole('button', {name: 'Next'})); // week Feb 15, pending
        await flush();
        a.unmount();

        const mine = deferred<EventRange>();
        mocked.listEvents.mockReturnValueOnce(mine.promise);
        window.history.replaceState(null, '', `/loft/calendar?event=e1&at=${at}`);
        await mount({});
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('status')).toBeNull();
        await act(async () => {
            slow.resolve(EMPTY); // the older range answers first; it must be dropped
        });
        await flush();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('status')).toBeNull();
        await act(async () => {
            mine.resolve(range());
        });
        await flush();
        expect(screen.getByRole('dialog', {name: 'Edit event'})).toBeTruthy();
    });

    test('a deep link does not resolve against the cached range of an earlier visit before the fresh load', async () => {
        const a = await mount(); // caches week Feb 8 without e9
        a.unmount();
        const E9 = ev('e9', {title: 'Invite', start_at: utc(2027, 2, 11, 15), end_at: utc(2027, 2, 11, 16)});
        const fresh = deferred<EventRange>();
        mocked.listEvents.mockReturnValueOnce(fresh.promise);
        window.history.replaceState(null, '', `/loft/calendar?event=e9&at=${E9.start_at}`);
        await mount({});
        expect(screen.queryByRole('status')).toBeNull(); // "Event not found" here would be the stale cache talking
        await act(async () => {
            fresh.resolve(rangeOf([E1, E9]));
        });
        await flush();
        expect((within(screen.getByRole('dialog', {name: 'Edit event'})).getByLabelText('Title') as HTMLInputElement).value).toBe('Invite');
    });

    test('two deep links in a row (two visits) open each event in turn', async () => {
        window.history.replaceState(null, '', `/loft/calendar?event=e1&at=${at}`);
        const a = await mount({});
        expect((within(screen.getByRole('dialog')).getByLabelText('Title') as HTMLInputElement).value).toBe('Standup');
        a.unmount();
        window.history.replaceState(null, '', `/loft/calendar?event=e2&at=${E2.start_at}`);
        await mount({});
        const dialogs = screen.getAllByRole('dialog');
        expect(dialogs).toHaveLength(1);
        expect((within(dialogs[0]).getByLabelText('Title') as HTMLInputElement).value).toBe('Focus');
        expect(window.location.search).toBe('');
    });

    test('cleaning the URL keeps the other params, their order and the hash (replaceState fallback)', async () => {
        window.history.replaceState(null, '', `/loft/calendar?a=1&event=e1&b=x%20y&at=${at}#frag`);
        await mount({});
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(window.location.pathname).toBe('/loft/calendar');
        expect(new URLSearchParams(window.location.search).get('b')).toBe('x y');
        expect([...new URLSearchParams(window.location.search).keys()]).toEqual(['a', 'b']);
        expect(window.location.hash).toBe('#frag');
    });

    test('cleaning the URL goes through the host history when it is there, and falls back when it throws', async () => {
        const replace = jest.fn();
        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {replace}};
        window.history.replaceState(null, '', `/loft/calendar?event=e1&at=${at}&keep=1#h`);
        const a = await mount({});
        expect(replace).toHaveBeenCalledTimes(1);
        expect(replace).toHaveBeenCalledWith('/loft/calendar?keep=1#h');
        a.unmount();

        (window as unknown as {WebappUtils: unknown}).WebappUtils = {browserHistory: {replace: () => {
            throw new Error('router gone');
        }}};
        window.history.replaceState(null, '', `/loft/calendar?event=e1&at=${at}&keep=2`);
        await mount({});
        expect(window.location.search).toBe('?keep=2');
    });

    test('a repeated event param uses the first and strips all of them', async () => {
        window.history.replaceState(null, '', `/loft/calendar?event=e2&event=e1&at=${at}`);
        await mount({});
        expect((within(screen.getByRole('dialog')).getByLabelText('Title') as HTMLInputElement).value).toBe('Focus');
        expect(window.location.search).toBe('');
    });

    test('a deep link still loading when the team switches never opens or reports later', async () => {
        const slow = deferred<EventRange>();
        mocked.listEvents.mockReturnValueOnce(slow.promise);
        window.history.replaceState(null, '', `/loft/calendar?event=e1&at=${at}`);
        await mount({});
        switchTeam('t2');
        await flush();
        await act(async () => {
            slow.resolve(range());
        });
        await flush();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('status')).toBeNull();
    });

    test('a deep link on a page that has no current team yet opens once the team arrives', async () => {
        hostState = hostFor('');
        window.history.replaceState(null, '', `/loft/calendar?event=e1&at=${at}`);
        await mount({});
        expect(screen.getByText('Select a team to see its calendar.')).toBeTruthy();
        switchTeam('t');
        await flush();
        expect(screen.getByRole('dialog', {name: 'Edit event'})).toBeTruthy();
    });
});

// ---------------------------------------------------------------------------------------------
describe('races', () => {
    test('a team switch during a pending create closes the dialog; the late result neither errors nor lands', async () => {
        const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
        setView('month');
        await mount();
        fireEvent.doubleClick(screen.getByRole('gridcell', {name: 'Friday, February 19, 2027'}));
        const pending = deferred<CalendarEvent>();
        mocked.createEvent.mockReturnValue(pending.promise);
        fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Planning'}});
        fireEvent.submit(screen.getByRole('dialog'));
        await flush();
        expect(mocked.createEvent).toHaveBeenCalledTimes(1);
        switchTeam('t2');
        expect(screen.queryByRole('dialog')).toBeNull();
        await act(async () => {
            pending.resolve(ev('new', {title: 'Planning', start_at: utc(2027, 2, 19, 9), end_at: utc(2027, 2, 19, 10)}));
        });
        await flush();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(Object.hasOwn(getCalendar().events, 'new')).toBe(false);
        expect(errors).not.toHaveBeenCalled();
    });

    test('a failed first move after a successful second move shows a notice but keeps the second position', async () => {
        mockGridRects();
        await mount();
        const first = deferred<CalendarEvent>();
        mocked.patchEvent.mockReturnValueOnce(first.promise);
        mocked.patchEvent.mockResolvedValueOnce({...E1, start_at: utc(2027, 2, 10, 11), end_at: utc(2027, 2, 10, 12), update_at: 3});
        dragDown(screen.getByRole('button', {name: /^Standup, /}), 60);
        await flush();
        expect(mocked.patchEvent).toHaveBeenNthCalledWith(1, 'e1', {start_at: utc(2027, 2, 10, 10), end_at: utc(2027, 2, 10, 11)});
        dragDown(screen.getByRole('button', {name: /^Standup, /}), 60);
        await flush();
        expect(mocked.patchEvent).toHaveBeenNthCalledWith(2, 'e1', {start_at: utc(2027, 2, 10, 11), end_at: utc(2027, 2, 10, 12)});
        await act(async () => {
            first.reject(new Error('conflict'));
        });
        await flush();
        expect(screen.getByRole('status').textContent).toContain('conflict');
        expect(getCalendar().events.e1.start_at).toBe(utc(2027, 2, 10, 11));
        expect(screen.getByRole('button', {name: 'Standup, 11:00 to 12:00'})).toBeTruthy();
    });

    test('a move that rejects with a non-Error shows the fallback notice', async () => {
        mockGridRects();
        await mount();
        mocked.patchEvent.mockRejectedValue('boom');
        dragDown(screen.getByRole('button', {name: /^Standup, /}), 60);
        await flush();
        expect(screen.getByRole('status').textContent).toContain('Could not move the event.');
        expect(getCalendar().events.e1.start_at).toBe(E1.start_at);
    });

    test('Retry while loading: the alert and its Retry are gone until the reload ends, so it cannot be pressed twice', async () => {
        mocked.listEvents.mockRejectedValueOnce(new Error('server down'));
        await mount();
        expect(screen.getByRole('alert').textContent).toContain('server down');
        const again = deferred<EventRange>();
        mocked.listEvents.mockReturnValueOnce(again.promise);
        fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
        await flush();
        expect(screen.queryByRole('button', {name: 'Retry'})).toBeNull();
        expect(mocked.listCalendars).toHaveBeenCalledTimes(2);
        expect(mocked.listEvents).toHaveBeenCalledTimes(2);
        await act(async () => {
            again.resolve(range());
        });
        await flush();
        expect(screen.getByRole('button', {name: /^Standup, /})).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('a Retry that fails again shows the alert and Retry once more', async () => {
        mocked.listCalendars.mockRejectedValueOnce(new Error('no calendars'));
        await mount();
        mocked.listCalendars.mockRejectedValueOnce(new Error('still no calendars'));
        fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
        await flush();
        expect(screen.getAllByRole('alert')).toHaveLength(1);
        expect(screen.getByRole('alert').textContent).toContain('still no calendars');
        fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
        await flush();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(within(screen.getByRole('region', {name: 'Calendars'})).getByText('Team')).toBeTruthy();
    });
});

// ---------------------------------------------------------------------------------------------
describe('delete edges', () => {
    test('deleting an occurrence already listed in exdates does not add a duplicate', async () => {
        await mount();
        const occ = R1_OCCS[1]; // Tuesday Feb 9, already an exdate of R1
        expect(R1.exdates).toContain(occ.start_at);
        fireEvent.click(within(screen.getByTestId('tg-day-1')).getByRole('button', {name: /^Daily, /}));
        mocked.patchEvent.mockResolvedValue({...R1, update_at: 2});
        fireEvent.click(screen.getByRole('button', {name: 'Delete this occurrence'}));
        await flush();
        expect(mocked.patchEvent).toHaveBeenCalledTimes(1);
        const sent = mocked.patchEvent.mock.calls[0][1].exdates!;
        expect(new Set(sent).size).toBe(sent.length);
        expect(sent).toEqual([utc(2027, 2, 9, 8)]);
    });

    test('a non-recurring event offers only a series Delete, which calls deleteEvent and never patches exdates', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: /^Standup, /}));
        expect(screen.queryByRole('button', {name: 'Delete this occurrence'})).toBeNull();
        expect(screen.queryByRole('button', {name: 'Delete all events'})).toBeNull();
        mocked.deleteEvent.mockResolvedValue(undefined);
        fireEvent.click(screen.getByRole('button', {name: 'Delete'}));
        await flush();
        expect(mocked.deleteEvent).toHaveBeenCalledWith('e1');
        expect(mocked.patchEvent).not.toHaveBeenCalled();
    });

    test('a failed series delete keeps the dialog open with the message and the event in the grid', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: /^Standup, /}));
        mocked.deleteEvent.mockRejectedValue(new Error('gone already'));
        fireEvent.click(screen.getByRole('button', {name: 'Delete'}));
        await flush();
        expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toBe('gone already');
        expect(screen.getByRole('button', {name: /^Standup, /})).toBeTruthy();
    });
});

// ---------------------------------------------------------------------------------------------
describe('editable matrix edges', () => {
    test('when a websocket deletes the calendar of the open event, the dialog closes with a notice', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: /^Standup, /}));
        expect(screen.getByRole('dialog', {name: 'Edit event'})).toBeTruthy();
        act(() => ws('calendar_deleted')({data: {calendar_id: 'c1'}}));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByRole('status').textContent).toContain('This event\'s calendar was deleted.');
        expect(screen.queryByRole('button', {name: /^Standup, /})).toBeNull();
        expect(within(screen.getByRole('region', {name: 'Calendars'})).queryByText('Team')).toBeNull();
    });

    test('a read-only event on a calendar the user never saw stays open when other calendars are deleted', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: /^Secret, /}));
        expect(screen.getByRole('dialog', {name: 'Event'})).toBeTruthy();
        act(() => ws('calendar_deleted')({data: {calendar_id: 'c1'}}));
        expect(screen.getByRole('dialog', {name: 'Event'})).toBeTruthy();
        expect(screen.queryByRole('status')).toBeNull();
    });

    test('another user\'s personal calendar in the list is shown but never offered, and its events cannot be moved', async () => {
        mockGridRects();
        mocked.listCalendars.mockResolvedValue([...CALS, cal('c9', 'Theirs', 'other')]);
        await mount();
        expect(within(screen.getByRole('region', {name: 'Calendars'})).getByText('Theirs')).toBeTruthy();
        dragDown(screen.getByRole('button', {name: /^Secret, /}), 60);
        await flush();
        expect(mocked.patchEvent).not.toHaveBeenCalled();
        expect(screen.queryByRole('dialog', {name: 'Edit event'})).toBeNull();
        const stray = screen.queryByRole('dialog');
        if (stray) {
            fireEvent.click(within(stray).getByRole('button', {name: /^(Cancel|Close)$/}));
        }
        fireEvent.click(screen.getByRole('button', {name: /^Standup, /}));
        const options = Array.from((screen.getByLabelText('Calendar') as HTMLSelectElement).options).map((o) => o.text);
        expect(options).not.toContain('Theirs');
    });
});

// ---------------------------------------------------------------------------------------------
describe('new calendar form edges', () => {
    const openForm = () => fireEvent.click(screen.getByRole('button', {name: 'New calendar'}));
    const typeName = (v: string) => fireEvent.change(screen.getByLabelText('Calendar name'), {target: {value: v}});
    const add = () => fireEvent.click(screen.getByRole('button', {name: 'Add'}));

    test.each(['', '   ', '\t\n '])('a blank name %j is rejected without a request', async (name) => {
        await mount();
        openForm();
        typeName(name);
        add();
        await flush();
        expect(screen.getByText('Name is required.')).toBeTruthy();
        expect(mocked.createCalendar).not.toHaveBeenCalled();
    });

    test('a 64-rune name is sent and the form closes', async () => {
        await mount();
        const name = '🙂'.repeat(64);
        mocked.createCalendar.mockResolvedValue(cal('c3', name));
        openForm();
        typeName(name);
        add();
        await flush();
        expect(mocked.createCalendar).toHaveBeenCalledWith('t', {name});
        expect(screen.getByRole('button', {name: 'New calendar'})).toBeTruthy();
    });

    test('a 65-rune name reaches the server unchanged and its 400 is shown inline; the form stays', async () => {
        await mount();
        const name = '🙂'.repeat(65);
        mocked.createCalendar.mockRejectedValue(new client.ApiError('name must be at most 64 characters', 400));
        openForm();
        typeName(name);
        add();
        await flush();
        expect(mocked.createCalendar).toHaveBeenCalledWith('t', {name});
        const panel = screen.getByRole('region', {name: 'Calendars'});
        expect(within(panel).getByText('name must be at most 64 characters')).toBeTruthy();
        expect((screen.getByLabelText('Calendar name') as HTMLInputElement).value).toBe(name);
    });

    test('a 409 conflict is shown inline in the panel, and a later success clears it', async () => {
        await mount();
        mocked.createCalendar.mockRejectedValueOnce(new client.ApiError('a calendar named Team already exists', 409));
        openForm();
        typeName('Team');
        add();
        await flush();
        const panel = screen.getByRole('region', {name: 'Calendars'});
        expect(within(panel).getByText('a calendar named Team already exists')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull(); // not the page-level load error
        mocked.createCalendar.mockResolvedValueOnce(cal('c3', 'Team 2'));
        typeName('Team 2');
        add();
        await flush();
        expect(within(panel).queryByText('a calendar named Team already exists')).toBeNull();
        expect(within(panel).getByText('Team 2')).toBeTruthy();
    });

    test('a double submit sends one request', async () => {
        await mount();
        const pending = deferred<Calendar>();
        mocked.createCalendar.mockReturnValue(pending.promise);
        openForm();
        typeName('Ops');
        add();
        add();
        await flush();
        expect(mocked.createCalendar).toHaveBeenCalledTimes(1);
        await act(async () => {
            pending.resolve(cal('c3', 'Ops'));
        });
    });

    test('a rejection with a non-Error shows the fallback message', async () => {
        await mount();
        mocked.createCalendar.mockRejectedValue({status: 500});
        openForm();
        typeName('Ops');
        add();
        await flush();
        expect(screen.getByText('Could not create the calendar.')).toBeTruthy();
    });

    test('Cancel clears the error; a team switch closes the form', async () => {
        await mount();
        openForm();
        add();
        expect(screen.getByText('Name is required.')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        openForm();
        expect(screen.queryByText('Name is required.')).toBeNull();
        switchTeam('t2');
        await flush();
        expect(screen.queryByLabelText('Calendar name')).toBeNull();
    });
});

// ---------------------------------------------------------------------------------------------
describe('stored view edges', () => {
    test('a throwing setItem (quota) still switches the view', async () => {
        await mount();
        const setItem = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new DOMException('full', 'QuotaExceededError');
        });
        fireEvent.click(screen.getByRole('button', {name: 'Month'}));
        await flush();
        expect(setItem).toHaveBeenCalled();
        expect(pressed('Month')).toBe('true');
        expect(screen.getByRole('grid', {name: 'February 2027'})).toBeTruthy();
    });

    test('a throwing getItem falls back to week', async () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new DOMException('denied', 'SecurityError');
        });
        await mount();
        expect(pressed('Week')).toBe('true');
    });

    test.each(['__proto__', 'constructor', 'Month', ' week', 'null', '"month"'])('a stored value %j falls back to week', async (v) => {
        setView(v);
        await mount();
        expect(pressed('Week')).toBe('true');
        expect(lastRange().from).toBe(utc(2027, 2, 8));
    });
});

// ---------------------------------------------------------------------------------------------
describe('hidden calendars edges', () => {
    test('hiding every calendar gives an empty week grid and an empty month grid without crashing', async () => {
        mocked.listEvents.mockImplementation(async () => rangeOf([E1, E2, R1]));
        await mount();
        fireEvent.click(screen.getByLabelText('Show Team'));
        fireEvent.click(screen.getByLabelText('Show Mine'));
        const columns = screen.getByTestId('tg-columns');
        expect(within(columns).queryAllByRole('button')).toHaveLength(0);
        expect(screen.getAllByTestId(/^tg-day-/)).toHaveLength(7);
        fireEvent.click(screen.getByRole('button', {name: 'Month'}));
        await flush();
        const grid = screen.getByRole('grid', {name: 'February 2027'});
        expect(within(grid).queryByRole('button', {name: /^(Standup|Focus|Daily), /})).toBeNull();
        expect(within(grid).getAllByRole('gridcell')).toHaveLength(42);
    });
});

// ---------------------------------------------------------------------------------------------
describe('plugin registration edges (index)', () => {
    type IndexModule = typeof import('../index');
    let Plugin: IndexModule['Plugin'];

    beforeAll(() => {
        window.registerPlugin = jest.fn();
        Plugin = (require('../index') as IndexModule).Plugin;
    });

    test('no websocket event name collides between the tracker, docs, calendar, rooms, calls and issue handler maps', () => {
        const registerWebSocketEventHandler = jest.fn();
        new Plugin().initialize({registerProduct: jest.fn(), registerWebSocketEventHandler});
        const expected = Object.keys(wsHandlers).length + Object.keys(docsWsHandlers).length + Object.keys(calendarWsHandlers).length + Object.keys(roomsWsHandlers).length + Object.keys(callsWsHandlers).length + Object.keys(issueWsHandlers).length;
        expect(registerWebSocketEventHandler).toHaveBeenCalledTimes(expected);
    });

    test('initializing twice registers each event once per call with the same handler, so the host keeps one', () => {
        const registerWebSocketEventHandler = jest.fn();
        const plugin = new Plugin();
        plugin.initialize({registerProduct: jest.fn(), registerWebSocketEventHandler});
        const firstCalls = registerWebSocketEventHandler.mock.calls.slice();
        plugin.initialize({registerProduct: jest.fn(), registerWebSocketEventHandler});
        const secondCalls = registerWebSocketEventHandler.mock.calls.slice(firstCalls.length);
        expect(secondCalls.map((c) => c[0])).toEqual(firstCalls.map((c) => c[0]));
        expect(new Set(firstCalls.map((c) => c[0])).size).toBe(firstCalls.length);
        secondCalls.forEach((c, i) => expect(c[1]).toBe(firstCalls[i][1]));
        const calendarEvent = `custom_${pluginId}_calendar_event_created`;
        expect(registerWebSocketEventHandler.mock.calls.filter((c) => c[0] === calendarEvent)).toHaveLength(2);
        expect(registerWebSocketEventHandler.mock.calls.find((c) => c[0] === calendarEvent)![1]).toBe(calendarWsHandlers[calendarEvent]);
    });

    test('the reconnect handler does nothing for a calendar that was never loaded', async () => {
        resetCalendar();
        const registerReconnectHandler = jest.fn();
        new Plugin().initialize({registerProduct: jest.fn(), registerReconnectHandler});
        await act(async () => {
            await registerReconnectHandler.mock.calls[0][0]();
        });
        expect(mocked.listCalendars).not.toHaveBeenCalled();
        expect(mocked.listEvents).not.toHaveBeenCalled();
        expect(getCalendar().loaded).toBe(false);
    });

    test('the reconnect handler reloads the calendars and the loaded range once loaded', async () => {
        await mount();
        mocked.listCalendars.mockClear();
        mocked.listEvents.mockClear();
        const registerReconnectHandler = jest.fn();
        new Plugin().initialize({registerProduct: jest.fn(), registerReconnectHandler});
        await act(async () => {
            await registerReconnectHandler.mock.calls[0][0]();
        });
        expect(mocked.listCalendars).toHaveBeenCalledTimes(1);
        expect(mocked.listCalendars).toHaveBeenCalledWith('t');
        expect(mocked.listEvents).toHaveBeenCalledTimes(1);
        expect(mocked.listEvents).toHaveBeenCalledWith('t', utc(2027, 2, 8), utc(2027, 2, 15));
    });

    test('the calendar product is registered once, after Tracker and Documents and before Inbox, and mounts CalendarMain', () => {
        const registerProduct = jest.fn();
        new Plugin().initialize({registerProduct});
        const bases = registerProduct.mock.calls.map((c) => c[0]);
        expect(bases.filter((b) => b === '/calendar')).toHaveLength(1);
        expect(bases.indexOf('/tracker')).toBeLessThan(bases.indexOf('/docs'));
        expect(bases.indexOf('/docs')).toBeLessThan(bases.indexOf('/calendar'));
        expect(bases.indexOf('/calendar')).toBeLessThan(bases.indexOf('/inbox'));
        expect(registerProduct.mock.calls[bases.indexOf('/calendar')][4]).toBe(CalendarMain);
    });
});

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import CalendarMain from './calendar_main';
import PlannerMain, {nextFreeSlot} from './planner_main';
import {setHostStore} from './tracker_main';

import {getCalendar, resetCalendar} from '../calendar_store';
import * as client from '../client';
import type {AssignedIssue, Calendar, CalendarEvent, EventRange} from '../types';
import {zonedParts} from '../tz';

// The components format with the default locale; pin it so the expected English labels do not depend on the machine.
const RealDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new RealDateTimeFormat(locales ?? 'en-US', options);
} as unknown as typeof Intl.DateTimeFormat;

// This jest environment has no PointerEvent or DragEvent: without them fireEvent drops clientX/clientY/button.
for (const name of ['PointerEvent', 'DragEvent']) {
    if (!(name in window)) {
        Object.defineProperty(window, name, {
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
}

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listAssignedIssues: jest.fn(),
    getProject: jest.fn(),
    listCalendars: jest.fn(),
    listEvents: jest.fn(),
    createEvent: jest.fn(),
    patchEvent: jest.fn(),
    deleteEvent: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const utc = (y: number, m: number, d: number, h = 0, mi = 0, s = 0, ms = 0) => Date.UTC(y, m - 1, d, h, mi, s, ms);
const PX = 48 / 60;
const NOW = utc(2027, 2, 10, 10, 7); // Wednesday

const cal = (id: string, name: string, owner = ''): Calendar => ({id, team_id: 't', owner_id: owner, name, color: '#336699', created_by: 'u', create_at: 1, update_at: 1});
const CALS = [cal('c1', 'Team'), cal('c2', 'Mine', 'me')];

const ev = (id: string, startAt: number, endAt: number, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c2', team_id: 't', title: id, description: '', location: '', start_at: startAt, end_at: endAt, all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'private', issue_id: '', participant_ids: [], created_by: 'me', updated_by: 'me', create_at: 1, update_at: 1, ...over,
});

const issue = (id: string, key: string, title: string, over: Partial<AssignedIssue> = {}) => ({id, key, title, project_id: 'p1', status_id: 's1', ...over}) as AssignedIssue;
const ISSUES = [issue('i1', 'TSK-1', 'Fix login'), issue('i2', 'TSK-2', 'Write docs')];

let events: CalendarEvent[] = [];
const rangeFor = (from: number, to: number): EventRange => {
    const inside = events.filter((e) => e.start_at < to && e.end_at > from);
    return {events: inside, occurrences: inside.map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at})), truncated: false};
};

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
    hostState = hostFor(teamId);
    hostListeners.forEach((l) => l());
});

const flush = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
});

async function mount(props: {now?: number} = {now: NOW}) {
    const view = render(<PlannerMain {...props}/>);
    await flush();
    return view;
}

async function mountCalendar(props: {now?: number} = {now: NOW}) {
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

const mockRects = () => jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function(this: Element) {
    const w = this.getAttribute('data-testid') === 'tg-columns' ? 100 : 0;
    return {left: 0, top: 0, right: w, bottom: 1152, width: w, height: 1152, x: 0, y: 0, toJSON: () => ({})} as DOMRect;
});

const issueDrag = (id: string) => ({dataTransfer: {types: ['application/x-wb-issue'], getData: (t: string) => (t === 'application/x-wb-issue' ? id : '')}});
const created = () => mocked.createEvent.mock.calls;
const panel = () => screen.getByRole('region', {name: 'Assigned issues'});
const rowOf = (key: string) => within(panel()).getByText(key).closest('li')!;

// A create that the fake server remembers, so a later range load returns it.
let serial = 0;
const serverCreate = async (calendarId: string, e: Parameters<typeof client.createEvent>[1]) => {
    serial += 1;
    const saved = ev(`new${serial}`, e.start_at, e.end_at, {calendar_id: calendarId, title: e.title, issue_id: e.issue_id ?? ''});
    events.push(saved);
    return saved;
};

const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

beforeEach(() => {
    jest.resetAllMocks();
    resetCalendar();
    localStorage.clear();
    hostState = hostFor('t');
    hostListeners.clear();
    events = [];
    serial = 0;
    setHostStore({getState: () => hostState,
        subscribe: (cb: () => void) => {
            hostListeners.add(cb);
            return () => hostListeners.delete(cb);
        }});
    mocked.listAssignedIssues.mockResolvedValue(ISSUES);
    mocked.getProject.mockResolvedValue({statuses: [{id: 's1', name: 'In progress'}]} as never);
    mocked.listCalendars.mockResolvedValue(CALS);
    mocked.listEvents.mockImplementation(async (_t, from, to) => rangeFor(from, to));
    mocked.createEvent.mockImplementation(serverCreate);
});

afterEach(() => {
    setHostStore(null);
    jest.restoreAllMocks();
});

describe('nextFreeSlot edges', () => {
    const day = utc(2027, 2, 11);
    const today = utc(2027, 2, 10);
    const busy = (a: number, b: number) => ({start_at: a, end_at: b});

    // Spec: the Planner fills working hours (09:00-18:00). Before 09:00 today the search should start at 09:00.
    test('today before working hours starts at 09:00, not at the next half hour', () => {
        expect(nextFreeSlot(today, utc(2027, 2, 10, 3, 10), 'UTC', [])).toBe(utc(2027, 2, 10, 9));
    });

    test('today before working hours on the New York spring-forward day starts at 09:00 EDT', () => {
        expect(nextFreeSlot(utc(2027, 3, 14, 5), utc(2027, 3, 14, 6, 50), 'America/New_York', [])).toBe(utc(2027, 3, 14, 13));
    });

    test('today at 08:59:59.999 starts at 09:00', () => {
        expect(nextFreeSlot(today, utc(2027, 2, 10, 8, 59, 59, 999), 'UTC', [])).toBe(utc(2027, 2, 10, 9));
    });

    test('today at 17:30 exactly gives 17:30-18:00; any later gives nothing', () => {
        expect(nextFreeSlot(today, utc(2027, 2, 10, 17, 30), 'UTC', [])).toBe(utc(2027, 2, 10, 17, 30));
        expect(nextFreeSlot(today, utc(2027, 2, 10, 17, 30, 0, 1), 'UTC', [])).toBeUndefined();
        expect(nextFreeSlot(today, utc(2027, 2, 10, 17, 31), 'UTC', [])).toBeUndefined();
        expect(nextFreeSlot(today, utc(2027, 2, 10, 18), 'UTC', [])).toBeUndefined();
    });

    test('seconds and milliseconds just past a half hour round up; exactly on it does not', () => {
        expect(nextFreeSlot(today, utc(2027, 2, 10, 10, 30), 'UTC', [])).toBe(utc(2027, 2, 10, 10, 30));
        expect(nextFreeSlot(today, utc(2027, 2, 10, 10, 30, 0, 1), 'UTC', [])).toBe(utc(2027, 2, 10, 11));
        expect(nextFreeSlot(today, utc(2027, 2, 10, 10, 30, 1), 'UTC', [])).toBe(utc(2027, 2, 10, 11));
        expect(nextFreeSlot(today, utc(2027, 2, 10, 10, 29, 59, 999), 'UTC', [])).toBe(utc(2027, 2, 10, 10, 30));
    });

    test('a one-minute event at either end of a slot blocks it; one that only touches does not', () => {
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 11, 9), utc(2027, 2, 11, 9, 1))])).toBe(utc(2027, 2, 11, 9, 30));
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 11, 9, 29), utc(2027, 2, 11, 9, 30))])).toBe(utc(2027, 2, 11, 9, 30));
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 11, 9, 30), utc(2027, 2, 11, 9, 31))])).toBe(utc(2027, 2, 11, 9));
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 11, 8, 59), utc(2027, 2, 11, 9, 0, 0, 1))])).toBe(utc(2027, 2, 11, 9, 30));
    });

    test('an all-day occurrence is a day marker and does not block any slot; the same range as a timed event does', () => {
        expect(nextFreeSlot(day, NOW, 'UTC', [{...busy(utc(2027, 2, 11), utc(2027, 2, 12)), all_day: true}])).toBe(utc(2027, 2, 11, 9));
        expect(nextFreeSlot(day, NOW, 'UTC', [{...busy(utc(2027, 2, 11), utc(2027, 2, 12)), all_day: false}])).toBeUndefined();
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 11), utc(2027, 2, 12))])).toBeUndefined();
    });

    test('an event spanning midnight into the day blocks the morning only', () => {
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 10, 22), utc(2027, 2, 11, 10))])).toBe(utc(2027, 2, 11, 10));
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 10, 22), utc(2027, 2, 11, 9, 0, 0, 1))])).toBe(utc(2027, 2, 11, 9, 30));
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 11, 9), utc(2027, 2, 11, 17)), busy(utc(2027, 2, 11, 17, 45), utc(2027, 2, 12, 2))])).toBe(utc(2027, 2, 11, 17));
    });

    test('New York spring-forward day: today after 09:00 rounds on the local half hour, the last slot ends 18:00 EDT', () => {
        const ny = utc(2027, 3, 14, 5);
        const tz = 'America/New_York';
        expect(nextFreeSlot(ny, utc(2027, 3, 14, 14, 7), tz, [])).toBe(utc(2027, 3, 14, 14, 30)); // 10:07 -> 10:30 EDT
        expect(nextFreeSlot(ny, NOW, tz, [busy(utc(2027, 3, 14, 13), utc(2027, 3, 14, 21, 30))])).toBe(utc(2027, 3, 14, 21, 30)); // 17:30 EDT
        expect(nextFreeSlot(ny, NOW, tz, [busy(utc(2027, 3, 14, 13), utc(2027, 3, 14, 21, 31))])).toBeUndefined();
    });

    test('New York fall-back day: slots stay on local half hours of EST', () => {
        const ny = utc(2027, 11, 7, 4);
        const tz = 'America/New_York';
        expect(nextFreeSlot(ny, utc(2027, 11, 7, 15, 10), tz, [])).toBe(utc(2027, 11, 7, 15, 30)); // 10:10 -> 10:30 EST
        const slot = nextFreeSlot(ny, NOW, tz, [busy(utc(2027, 11, 7, 14), utc(2027, 11, 7, 22, 30))]);
        expect(slot).toBe(utc(2027, 11, 7, 22, 30)); // 17:30 EST
        expect(nextFreeSlot(ny, NOW, tz, [busy(utc(2027, 11, 7, 14), utc(2027, 11, 7, 22, 31))])).toBeUndefined();
    });

    test('Kathmandu (+05:45): slots fall on local half hours, not UTC ones', () => {
        const tz = 'Asia/Kathmandu';
        const ktm = utc(2027, 2, 10, 18, 15); // midnight NPT of Feb 11
        expect(nextFreeSlot(ktm, NOW, tz, [])).toBe(utc(2027, 2, 11, 3, 15)); // 09:00 NPT
        expect(nextFreeSlot(ktm, NOW, tz, [busy(utc(2027, 2, 11, 3, 15), utc(2027, 2, 11, 3, 45))])).toBe(utc(2027, 2, 11, 3, 45));
        const slot = nextFreeSlot(ktm, NOW, tz, [busy(utc(2027, 2, 11, 3, 15), utc(2027, 2, 11, 11, 45))]);
        expect(slot).toBe(utc(2027, 2, 11, 11, 45)); // 17:30 NPT
        expect(zonedParts(slot!, tz)).toMatchObject({h: 17, mi: 30});
        const todayKtm = utc(2027, 2, 9, 18, 15);
        expect(nextFreeSlot(todayKtm, utc(2027, 2, 10, 4, 22), tz, [])).toBe(utc(2027, 2, 10, 4, 45)); // 10:07 -> 10:30 NPT
    });

    test('the occurrence order does not matter', () => {
        const list = [
            busy(utc(2027, 2, 11, 12), utc(2027, 2, 11, 12, 30)),
            busy(utc(2027, 2, 11, 9), utc(2027, 2, 11, 10)),
            busy(utc(2027, 2, 11, 10), utc(2027, 2, 11, 12)),
        ];
        expect(nextFreeSlot(day, NOW, 'UTC', list)).toBe(utc(2027, 2, 11, 12, 30));
        expect(nextFreeSlot(day, NOW, 'UTC', [...list].reverse())).toBe(utc(2027, 2, 11, 12, 30));
    });

    test('an empty day with the day start not at midnight still starts at 09:00 of that civil day', () => {
        expect(nextFreeSlot(utc(2027, 2, 11, 15), NOW, 'UTC', [])).toBe(utc(2027, 2, 11, 9));
    });
});

describe('scheduling edges', () => {
    test('an issue id with characters that need escaping round-trips through dataTransfer to createEvent', async () => {
        const odd = 'i"<&>\'\\ /x%20é';
        mocked.listAssignedIssues.mockResolvedValue([issue(odd, 'TSK-7', 'Odd')]);
        mockRects();
        await mount();
        const setData = jest.fn();
        fireEvent.dragStart(within(panel()).getByText('Odd').closest('[draggable]')!, {dataTransfer: {setData, effectAllowed: ''}});
        expect(setData).toHaveBeenCalledWith('application/x-wb-issue', odd);
        fireEvent.drop(screen.getByTestId('tg-day-0'), {...issueDrag(odd), clientX: 50, clientY: 600 * PX});
        await flush();
        expect(created()).toHaveLength(1);
        expect(created()[0][1]).toMatchObject({issue_id: odd, title: 'TSK-7 Odd', start_at: utc(2027, 2, 10, 10)});
    });

    test('a drop with an unknown or prototype-like issue id creates no event and says the issue is not in the backlog', async () => {
        mockRects();
        await mount();
        for (const id of ['i404', 'constructor', '__proto__', 'toString']) {
            fireEvent.drop(screen.getByTestId('tg-day-0'), {...issueDrag(id), clientX: 50, clientY: 600 * PX});
        }
        await flush();
        expect(created()).toHaveLength(0);
        expect(screen.getByRole('status').textContent).toContain('That issue isn\'t in your backlog.');
    });

    test('a drop before the calendars have loaded creates nothing, and works once they load', async () => {
        const cals = deferred<Calendar[]>();
        mocked.listCalendars.mockReturnValueOnce(cals.promise);
        mockRects();
        await mount();
        fireEvent.drop(screen.getByTestId('tg-day-0'), {...issueDrag('i1'), clientX: 50, clientY: 600 * PX});
        await flush();
        expect(created()).toHaveLength(0);
        expect(screen.getByRole('status').textContent).toContain('Calendars are still loading'); // not "no personal calendar"
        await act(async () => {
            cals.resolve(CALS);
        });
        fireEvent.drop(screen.getByTestId('tg-day-0'), {...issueDrag('i1'), clientX: 50, clientY: 600 * PX});
        await flush();
        expect(created()).toHaveLength(1);
        expect(created()[0][0]).toBe('c2');
    });

    // Expected: a double click must not book the same slot twice.
    test('double-clicking Schedule does not book the same slot twice', async () => {
        const pending = deferred<CalendarEvent>();
        mocked.createEvent.mockReturnValue(pending.promise);
        await mount();
        const button = screen.getByRole('button', {name: 'Schedule TSK-1'});
        fireEvent.click(button);
        fireEvent.click(button);
        const starts = created().map((c) => c[1].start_at);
        expect(new Set(starts).size).toBe(starts.length);
    });

    test('the title is kept at exactly 200 runes and cut at 201, emoji stay whole', async () => {
        mocked.listAssignedIssues.mockResolvedValue([
            issue('a', 'TSK-1', 'x'.repeat(194)), // 6 + 194 = 200
            issue('b', 'TSK-2', 'x'.repeat(195)), // 201
            issue('c', 'TSK-3', '😀'.repeat(194)), // 200 runes, 394 UTF-16 units
            issue('d', 'TSK-4', `${'x'.repeat(193)}😀😀`), // 201, the cut falls between two emoji
        ]);
        await mount();
        for (const key of ['TSK-1', 'TSK-2', 'TSK-3', 'TSK-4']) {
            fireEvent.click(screen.getByRole('button', {name: `Schedule ${key}`}));
        }
        await flush();
        const titles = created().map((c) => c[1].title);
        expect(titles[0]).toBe(`TSK-1 ${'x'.repeat(194)}`);
        expect(titles[1]).toBe(`TSK-2 ${'x'.repeat(194)}`);
        expect(titles[2]).toBe(`TSK-3 ${'😀'.repeat(194)}`);
        expect(titles[3]).toBe(`TSK-4 ${'x'.repeat(193)}😀`);
        for (const t of titles) {
            expect(Array.from(t)).toHaveLength(200);
            expect(lone.test(t)).toBe(false);
        }
    });

    test('combining characters count as separate runes, as on the server', async () => {
        mocked.listAssignedIssues.mockResolvedValue([issue('a', 'TSK-10', 'é'.repeat(100))]); // 7 + 200 = 207 runes
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-10'}));
        await flush();
        const title = created()[0][1].title;
        expect(Array.from(title)).toHaveLength(200);
        expect(title).toBe(`TSK-10 ${'é'.repeat(96)}e`);
    });

    test('the day changing during a pending create neither shows the block on the new day nor loses it', async () => {
        const pending = deferred<CalendarEvent>();
        mocked.createEvent.mockReturnValueOnce(pending.promise);
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        expect(created()[0][1].start_at).toBe(utc(2027, 2, 10, 10, 30));
        fireEvent.click(screen.getByRole('button', {name: 'Next day'}));
        await flush();
        const saved = ev('blk', utc(2027, 2, 10, 10, 30), utc(2027, 2, 10, 11), {issue_id: 'i1', title: 'TSK-1 Fix login'});
        events.push(saved);
        await act(async () => {
            pending.resolve(saved);
        });
        expect(screen.queryByRole('button', {name: /^TSK-1 Fix login, /})).toBeNull();
        expect(within(rowOf('TSK-1')).queryByText('scheduled')).toBeNull();
        expect(screen.queryByRole('status')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Previous day'}));
        await flush();
        expect(screen.getByRole('button', {name: /^TSK-1 Fix login, /})).toBeTruthy();
        expect(within(rowOf('TSK-1')).getByText('scheduled')).toBeTruthy();
    });

    test('a create failing after a team switch shows no notice in the new team', async () => {
        const pending = deferred<CalendarEvent>();
        mocked.createEvent.mockReturnValueOnce(pending.promise);
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        switchTeam('t2');
        await flush();
        await act(async () => {
            pending.reject(new Error('issue not found'));
        });
        expect(screen.queryByRole('status')).toBeNull();
    });

    test('a create succeeding after a team switch does not land in the new team\'s store', async () => {
        const pending = deferred<CalendarEvent>();
        mocked.createEvent.mockReturnValueOnce(pending.promise);
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        switchTeam('t2');
        await flush();
        await act(async () => {
            pending.resolve(ev('late', utc(2027, 2, 10, 10, 30), utc(2027, 2, 10, 11), {issue_id: 'i1'}));
        });
        expect(getCalendar().teamId).toBe('t2');
        expect(Object.hasOwn(getCalendar().events, 'late')).toBe(false);
    });

    // Finding: all-day dates are floating UTC dates (ADR-037), but nextFreeSlot sees them as instants. East of UTC an
    // all-day event of Feb 11 then blocks the morning of Feb 12 in the user's zone.
    test('an all-day event does not block the morning of the next local day east of UTC', async () => {
        hostState = hostFor('t', 'Pacific/Auckland');
        events = [ev('holiday', utc(2027, 2, 11), utc(2027, 2, 12), {all_day: true, calendar_id: 'c1', visibility: 'team'})];
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Next day'}));
        fireEvent.click(screen.getByRole('button', {name: 'Next day'}));
        await flush();
        expect(screen.getByRole('heading', {name: 'Friday, February 12, 2027'})).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        await flush();
        expect(created()[0][1].start_at).toBe(utc(2027, 2, 11, 20)); // 09:00 NZDT on Feb 12
    });
});

describe('backlog edges', () => {
    test('200 issues across 30 projects make 30 project lookups, one per project', async () => {
        const many = Array.from({length: 200}, (_, n) => issue(`i${n}`, `K-${n}`, `Issue ${n}`, {project_id: `p${n % 30}`, status_id: `s${n % 30}`}));
        mocked.listAssignedIssues.mockResolvedValue(many);
        mocked.getProject.mockImplementation(async (id: string) => ({statuses: [{id: `s${id.slice(1)}`, name: `Status of ${id}`}]}) as never);
        await mount();
        expect(mocked.getProject).toHaveBeenCalledTimes(30);
        expect(new Set(mocked.getProject.mock.calls.map((c) => c[0])).size).toBe(30);
        expect(within(panel()).getAllByRole('listitem')).toHaveLength(200);
        expect(within(rowOf('K-29')).getByText('Status of p29')).toBeTruthy();
    });

    test('one failed project lookup leaves the other projects\' statuses in place', async () => {
        mocked.listAssignedIssues.mockResolvedValue([
            issue('a', 'A-1', 'One', {project_id: 'p1', status_id: 's1'}),
            issue('b', 'B-1', 'Two', {project_id: 'p2', status_id: 's2'}),
            issue('c', 'C-1', 'Three', {project_id: 'p3', status_id: 's3'}),
        ]);
        mocked.getProject.mockImplementation(async (id: string) => {
            if (id === 'p2') {
                throw new Error('forbidden');
            }
            return {statuses: [{id: `s${id.slice(1)}`, name: `Open-${id.slice(1)}`}]} as never;
        });
        await mount();
        expect(within(rowOf('A-1')).getByText('Open-1')).toBeTruthy();
        expect(within(rowOf('C-1')).getByText('Open-3')).toBeTruthy();
        expect(within(panel()).queryByText('Open-2')).toBeNull();
        expect(within(rowOf('B-1')).getByText('Two')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('the scheduled badge only shows on the day that holds the block', async () => {
        events = [ev('b1', utc(2027, 2, 11, 14), utc(2027, 2, 11, 14, 30), {issue_id: 'i1', title: 'TSK-1 Fix login'})];
        await mount();
        expect(within(rowOf('TSK-1')).queryByText('scheduled')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Next day'}));
        await flush();
        expect(within(rowOf('TSK-1')).getByText('scheduled')).toBeTruthy();
        expect(within(rowOf('TSK-2')).queryByText('scheduled')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Next day'}));
        await flush();
        expect(within(rowOf('TSK-1')).queryByText('scheduled')).toBeNull();
    });

    test('Retry after an error loads the list and clears the error; a non-Error rejection gets a generic text', async () => {
        mocked.listAssignedIssues.mockRejectedValueOnce('boom');
        await mount();
        const alert = within(panel()).getByRole('alert');
        expect(alert.textContent).toContain('Could not load your issues.');
        expect(within(panel()).queryByText('No open issues assigned to you')).toBeNull();
        mocked.listAssignedIssues.mockRejectedValueOnce(new Error('still down'));
        fireEvent.click(within(alert).getByRole('button', {name: 'Retry'}));
        await flush();
        expect(within(panel()).getByRole('alert').textContent).toContain('still down');
        fireEvent.click(within(panel()).getByRole('button', {name: 'Retry'}));
        expect(within(panel()).getByText('Loading…')).toBeTruthy();
        await flush();
        expect(within(panel()).queryByRole('alert')).toBeNull();
        expect(within(panel()).getByText('Fix login')).toBeTruthy();
        expect(mocked.listAssignedIssues).toHaveBeenCalledTimes(3);
    });

    test('an older answer for the same team arriving after a newer one is ignored', async () => {
        const first = deferred<AssignedIssue[]>();
        const other = deferred<AssignedIssue[]>();
        mocked.listAssignedIssues.mockReturnValueOnce(first.promise).mockReturnValueOnce(other.promise).mockResolvedValueOnce([issue('x', 'NEW-1', 'Fresh')]);
        await mount();
        switchTeam('t2');
        await flush();
        switchTeam('t');
        await flush();
        expect(within(panel()).getByText('Fresh')).toBeTruthy();
        await act(async () => {
            first.resolve(ISSUES);
            other.resolve([issue('o', 'OPS-1', 'Other team')]);
        });
        expect(within(panel()).getByText('Fresh')).toBeTruthy();
        expect(within(panel()).queryByText('Fix login')).toBeNull();
        expect(within(panel()).queryByText('Other team')).toBeNull();
    });

    test('a late failure of an older fetch does not replace a newer list with an error', async () => {
        const first = deferred<AssignedIssue[]>();
        mocked.listAssignedIssues.mockReturnValueOnce(first.promise).mockResolvedValueOnce([issue('o', 'OPS-1', 'Other team')]);
        await mount();
        switchTeam('t2');
        await flush();
        await act(async () => {
            first.reject(new Error('old failure'));
        });
        expect(screen.queryByRole('alert')).toBeNull();
        expect(within(panel()).getByText('Other team')).toBeTruthy();
    });

    test('a late project lookup of the old team does not label the new team\'s issues', async () => {
        const oldProject = deferred<never>();
        mocked.getProject.mockReturnValueOnce(oldProject.promise).mockReturnValue(new Promise(() => undefined));
        await mount();
        mocked.listAssignedIssues.mockResolvedValueOnce([issue('x1', 'OPS-1', 'Rotate keys', {project_id: 'p9', status_id: 's1'})]);
        switchTeam('t2');
        await flush();
        await act(async () => {
            oldProject.resolve({statuses: [{id: 's1', name: 'In progress'}]} as never);
        });
        expect(within(panel()).getByText('Rotate keys')).toBeTruthy();
        expect(within(panel()).queryByText('In progress')).toBeNull();
    });

    test('an empty array and null both show the empty state', async () => {
        mocked.listAssignedIssues.mockResolvedValueOnce([]);
        const a = await mount();
        expect(within(panel()).getByText('No open issues assigned to you')).toBeTruthy();
        expect(mocked.getProject).not.toHaveBeenCalled();
        a.unmount();
        mocked.listAssignedIssues.mockResolvedValueOnce(null as never);
        await mount();
        expect(within(panel()).getByText('No open issues assigned to you')).toBeTruthy();
        expect(within(panel()).queryAllByRole('listitem')).toHaveLength(0);
        expect(mocked.getProject).not.toHaveBeenCalled();
    });

    // Expected: a malformed (non-array) answer is treated like an empty list, not a crash.
    test('a non-array response shows the empty state instead of crashing', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        mocked.listAssignedIssues.mockResolvedValueOnce({issues: ISSUES} as never);
        await mount();
        expect(within(panel()).getByText('No open issues assigned to you')).toBeTruthy();
    });

    test('HTML in key, title and status name renders as text', async () => {
        mocked.listAssignedIssues.mockResolvedValue([issue('h', '<b>K-1</b>', '<img src=x onerror=alert(1)>')]);
        mocked.getProject.mockResolvedValue({statuses: [{id: 's1', name: '<script>alert(2)</script>'}]} as never);
        const {container} = await mount();
        expect(within(panel()).getByText('<b>K-1</b>')).toBeTruthy();
        expect(within(panel()).getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
        expect(within(panel()).getByText('<script>alert(2)</script>')).toBeTruthy();
        expect(container.querySelector('b, img, script')).toBeNull();
        expect(screen.getByRole('button', {name: 'Schedule <b>K-1</b>'})).toBeTruthy();
    });

    test('Schedule buttons are focusable buttons with a distinct accessible name per issue', async () => {
        await mount();
        const buttons = within(panel()).getAllByRole('button', {name: /^Schedule /});
        expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Schedule TSK-1', 'Schedule TSK-2']);
        for (const b of buttons) {
            expect(b.tagName).toBe('BUTTON');
            expect(b.getAttribute('type')).toBe('button');
            expect((b as HTMLButtonElement).disabled).toBe(false);
            expect(b.tabIndex).toBeGreaterThanOrEqual(0);
            b.focus();
            expect(document.activeElement).toBe(b);
        }
    });

    test('without a team nothing loads; losing the team shows the prompt', async () => {
        hostState = hostFor('');
        const a = await mount();
        expect(screen.getByText('Select a team to plan your day.')).toBeTruthy();
        expect(mocked.listAssignedIssues).not.toHaveBeenCalled();
        expect(mocked.listCalendars).not.toHaveBeenCalled();
        expect(mocked.listEvents).not.toHaveBeenCalled();
        a.unmount();
        hostState = hostFor('t');
        await mount();
        expect(within(panel()).getByText('Fix login')).toBeTruthy();
        switchTeam('');
        expect(screen.getByText('Select a team to plan your day.')).toBeTruthy();
        expect(screen.queryByRole('region', {name: 'Assigned issues'})).toBeNull();
    });
});

describe('state shared with the Calendar', () => {
    test('Planner -> Calendar -> Planner reloads the right range each time and shows the day again', async () => {
        events = [ev('mine', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10))];
        const p1 = await mount();
        expect(lastRange()).toEqual({team: 't', from: utc(2027, 2, 10), to: utc(2027, 2, 11)});
        p1.unmount();
        const c = await mountCalendar();
        expect(lastRange()).toEqual({team: 't', from: utc(2027, 2, 8), to: utc(2027, 2, 15)}); // the default week view
        c.unmount();
        await mount();
        expect(lastRange()).toEqual({team: 't', from: utc(2027, 2, 10), to: utc(2027, 2, 11)});
        expect(getCalendar().range).toEqual({from: utc(2027, 2, 10), to: utc(2027, 2, 11)});
        expect(screen.getByRole('button', {name: /^mine, /})).toBeTruthy();
    });

    test('a block created on the Planner is in the shared store and shows on the Calendar', async () => {
        const p = await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        await flush();
        const stored = Object.values(getCalendar().events).find((e) => e.issue_id === 'i1');
        expect(stored).toMatchObject({calendar_id: 'c2', title: 'TSK-1 Fix login', start_at: utc(2027, 2, 10, 10, 30)});
        expect(getCalendar().occurrences.some((o) => o.event_id === stored!.id)).toBe(true);
        p.unmount();
        await mountCalendar();
        expect(screen.getByRole('button', {name: /^TSK-1 Fix login, /})).toBeTruthy();
    });
});

describe('grid edges', () => {
    const MATRIX_CALS = [cal('c1', 'Team'), cal('c2', 'Mine', 'me'), cal('c3', 'Theirs', 'other')];
    const matrixEvents = () => [
        ev('eT', utc(2027, 2, 10, 8), utc(2027, 2, 10, 9), {calendar_id: 'c1', visibility: 'team'}),
        ev('eM', utc(2027, 2, 10, 10), utc(2027, 2, 10, 11)),
        ev('eO', utc(2027, 2, 10, 12), utc(2027, 2, 10, 13), {calendar_id: 'c3'}),
        ev('eU', utc(2027, 2, 10, 14), utc(2027, 2, 10, 15), {calendar_id: 'c9'}),
        ev('eR', utc(2027, 2, 10, 16), utc(2027, 2, 10, 17), {rrule: 'FREQ=DAILY'}),
    ];
    const draggable = () => Object.fromEntries(['eT', 'eM', 'eO', 'eU', 'eR'].map((id) => [id, Boolean(screen.queryByTestId(`tg-resize-${id}`))]));

    test('the editable matrix matches the Calendar\'s', async () => {
        mocked.listCalendars.mockResolvedValue(MATRIX_CALS);
        events = matrixEvents();
        const p = await mount();
        const planner = draggable();
        expect(planner).toEqual({eT: true, eM: true, eO: false, eU: false, eR: false});
        p.unmount();
        localStorage.setItem('workbench.calendarView', 'day');
        await mountCalendar();
        expect(draggable()).toEqual(planner);
    });

    test('moving my block patches it and keeps the new time; a read-only block cannot be moved', async () => {
        mocked.listCalendars.mockResolvedValue(MATRIX_CALS);
        events = matrixEvents();
        mockRects();
        await mount();
        mocked.patchEvent.mockResolvedValue(ev('eM', utc(2027, 2, 10, 11), utc(2027, 2, 10, 12), {update_at: 2}));
        fireEvent.pointerDown(screen.getByRole('button', {name: /^eM, /}), {clientX: 50, clientY: 610 * PX, button: 0, pointerId: 1});
        fireEvent.pointerMove(window, {clientX: 50, clientY: 670 * PX, pointerId: 1});
        fireEvent.pointerUp(window, {clientX: 50, clientY: 670 * PX, pointerId: 1});
        await flush();
        expect(mocked.patchEvent).toHaveBeenCalledWith('eM', {start_at: utc(2027, 2, 10, 11), end_at: utc(2027, 2, 10, 12)});
        expect(getCalendar().events.eM.start_at).toBe(utc(2027, 2, 10, 11));
        expect(screen.queryByRole('status')).toBeNull();
        mocked.patchEvent.mockClear();
        fireEvent.pointerDown(screen.getByRole('button', {name: /^eO, /}), {clientX: 50, clientY: 730 * PX, button: 0, pointerId: 2});
        fireEvent.pointerMove(window, {clientX: 50, clientY: 790 * PX, pointerId: 2});
        fireEvent.pointerUp(window, {clientX: 50, clientY: 790 * PX, pointerId: 2});
        await flush();
        expect(mocked.patchEvent).not.toHaveBeenCalled();
    });

    test('an event of a calendar hidden on the Calendar page still shows and opens in the dialog', async () => {
        localStorage.setItem('workbench.calendarsHidden.me.t', JSON.stringify(['c1']));
        events = [ev('standup', utc(2027, 2, 10, 9), utc(2027, 2, 10, 9, 30), {calendar_id: 'c1', visibility: 'team'})];
        await mount();
        expect(getCalendar().hidden.has('c1')).toBe(true);
        fireEvent.click(screen.getByRole('button', {name: /^standup, /}));
        const dialog = screen.getByRole('dialog', {name: 'Edit event'});
        expect((within(dialog).getByLabelText('Title') as HTMLInputElement).value).toBe('standup');
        fireEvent.click(within(dialog).getByRole('button', {name: 'Cancel'}));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    const dragCreate = () => {
        fireEvent.pointerDown(screen.getByTestId('tg-day-0'), {clientX: 50, clientY: 840 * PX, button: 0, pointerId: 1});
        fireEvent.pointerMove(window, {clientX: 50, clientY: 900 * PX, pointerId: 1});
        fireEvent.pointerUp(window, {clientX: 50, clientY: 900 * PX, pointerId: 1});
    };

    test('drag-create preselects the personal calendar whatever the list order, and offers only editable calendars', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c4', 'Ops'), cal('c3', 'Theirs', 'other'), cal('c1', 'Team'), cal('c2', 'Mine', 'me')]);
        mockRects();
        await mount();
        dragCreate();
        const select = screen.getByLabelText('Calendar') as HTMLSelectElement;
        expect(select.value).toBe('c2');
        expect(Array.from(select.options).map((o) => o.value).sort()).toEqual(['c1', 'c2', 'c4']);
    });

    test('drag-create without a personal calendar falls back to the first editable calendar', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c3', 'Theirs', 'other'), cal('c4', 'Ops'), cal('c1', 'Team')]);
        mockRects();
        await mount();
        dragCreate();
        expect((screen.getByLabelText('Calendar') as HTMLSelectElement).value).toBe('c4');
    });
});

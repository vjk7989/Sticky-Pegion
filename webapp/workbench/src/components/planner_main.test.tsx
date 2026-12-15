// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import PlannerMain, {nextFreeSlot} from './planner_main';
import {setHostStore} from './tracker_main';

import {getCalendar, resetCalendar} from '../calendar_store';
import * as client from '../client';
import type {AssignedIssue, Calendar, CalendarEvent, EventRange} from '../types';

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

const utc = (y: number, m: number, d: number, h = 0, mi = 0, s = 0) => Date.UTC(y, m - 1, d, h, mi, s);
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

beforeEach(() => {
    jest.resetAllMocks();
    resetCalendar();
    localStorage.clear();
    hostState = hostFor('t');
    hostListeners.clear();
    events = [];
    setHostStore({getState: () => hostState,
        subscribe: (cb: () => void) => {
            hostListeners.add(cb);
            return () => hostListeners.delete(cb);
        }});
    mocked.listAssignedIssues.mockResolvedValue(ISSUES);
    mocked.getProject.mockResolvedValue({statuses: [{id: 's1', name: 'In progress'}]} as never);
    mocked.listCalendars.mockResolvedValue(CALS);
    mocked.listEvents.mockImplementation(async (_t, from, to) => rangeFor(from, to));
    mocked.createEvent.mockImplementation(async (calendarId, e) => ev('new', e.start_at, e.end_at, {calendar_id: calendarId, title: e.title, issue_id: e.issue_id ?? ''}));
});

afterEach(() => {
    setHostStore(null);
    jest.restoreAllMocks();
});

describe('nextFreeSlot', () => {
    const day = utc(2027, 2, 11); // Thursday
    const busy = (a: number, b: number) => ({start_at: a, end_at: b});

    test('another day starts at 09:00 and skips busy slots, touching ends do not overlap', () => {
        expect(nextFreeSlot(day, NOW, 'UTC', [])).toBe(utc(2027, 2, 11, 9));
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 11, 9), utc(2027, 2, 11, 9, 30))])).toBe(utc(2027, 2, 11, 9, 30));
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 11, 9, 10), utc(2027, 2, 11, 9, 50))])).toBe(utc(2027, 2, 11, 10));
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 11, 8), utc(2027, 2, 11, 9))])).toBe(utc(2027, 2, 11, 9));
    });

    test('today starts at the next half hour after now', () => {
        const today = utc(2027, 2, 10);
        expect(nextFreeSlot(today, utc(2027, 2, 10, 10, 7), 'UTC', [])).toBe(utc(2027, 2, 10, 10, 30));
        expect(nextFreeSlot(today, utc(2027, 2, 10, 10, 0), 'UTC', [])).toBe(utc(2027, 2, 10, 10));
        expect(nextFreeSlot(today, utc(2027, 2, 10, 10, 0, 30), 'UTC', [])).toBe(utc(2027, 2, 10, 10, 30));
        expect(nextFreeSlot(today, utc(2027, 2, 10, 10, 31), 'UTC', [])).toBe(utc(2027, 2, 10, 11));
        expect(nextFreeSlot(today, utc(2027, 2, 10, 3, 10), 'UTC', [])).toBe(utc(2027, 2, 10, 9)); // never before working hours
    });

    test('the last slot ends at 18:00; later or a full day gives nothing', () => {
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 11, 9), utc(2027, 2, 11, 17, 30))])).toBe(utc(2027, 2, 11, 17, 30));
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 11, 9), utc(2027, 2, 11, 17, 31))])).toBeUndefined();
        expect(nextFreeSlot(utc(2027, 2, 10), utc(2027, 2, 10, 17, 40), 'UTC', [])).toBeUndefined();
        expect(nextFreeSlot(utc(2027, 2, 10), utc(2027, 2, 10, 17, 20), 'UTC', [])).toBe(utc(2027, 2, 10, 17, 30));
        expect(nextFreeSlot(utc(2027, 2, 10), utc(2027, 2, 10, 23, 0), 'UTC', [])).toBeUndefined();
    });

    test('the working hours are wall-clock in the zone, also on a DST day', () => {
        const ny = utc(2027, 3, 14, 5); // midnight EST of the spring-forward Sunday
        expect(nextFreeSlot(ny, NOW, 'America/New_York', [])).toBe(utc(2027, 3, 14, 13)); // 09:00 EDT
        expect(nextFreeSlot(utc(2027, 11, 7, 4), NOW, 'America/New_York', [])).toBe(utc(2027, 11, 7, 14)); // fall back day: 09:00 EST
    });

    test('a slot is only free if nothing overlaps it, a long busy block hides all its slots', () => {
        expect(nextFreeSlot(day, NOW, 'UTC', [busy(utc(2027, 2, 10), utc(2027, 2, 11, 12)), busy(utc(2027, 2, 11, 12), utc(2027, 2, 11, 12, 30))])).toBe(utc(2027, 2, 11, 12, 30));
    });
});

describe('backlog', () => {
    test('lists the assigned issues with key, title and status', async () => {
        await mount();
        expect(mocked.listAssignedIssues).toHaveBeenCalledWith('t');
        const panel = screen.getByRole('region', {name: 'Assigned issues'});
        expect(within(panel).getByText('TSK-1')).toBeTruthy();
        expect(within(panel).getByText('Fix login')).toBeTruthy();
        expect(within(panel).getByText('TSK-2')).toBeTruthy();
        expect(within(panel).getAllByText('In progress')).toHaveLength(2);
        expect(mocked.getProject).toHaveBeenCalledTimes(1); // one lookup per project
        expect(mocked.getProject).toHaveBeenCalledWith('p1');
    });

    test('a failed project lookup only leaves the status out', async () => {
        mocked.getProject.mockRejectedValue(new Error('no'));
        await mount();
        expect(screen.getByText('Fix login')).toBeTruthy();
        expect(screen.queryByText('In progress')).toBeNull();
    });

    test('an issue already scheduled that day shows a badge and can still be scheduled', async () => {
        events = [ev('b1', utc(2027, 2, 10, 14), utc(2027, 2, 10, 14, 30), {issue_id: 'i1', title: 'TSK-1 Fix login'})];
        await mount();
        const first = screen.getByText('TSK-1').closest('li')!;
        const second = screen.getByText('TSK-2').closest('li')!;
        expect(within(first).getByText('scheduled')).toBeTruthy();
        expect(within(second).queryByText('scheduled')).toBeNull();
        fireEvent.click(within(first).getByRole('button', {name: 'Schedule TSK-1'}));
        expect(created()).toHaveLength(1);
    });

    test('the badge follows the selected day', async () => {
        events = [ev('b1', utc(2027, 2, 11, 14), utc(2027, 2, 11, 14, 30), {issue_id: 'i1'})];
        await mount();
        expect(screen.queryByText('scheduled')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Next day'}));
        await flush();
        expect(screen.getByText('scheduled')).toBeTruthy();
    });

    test('empty backlog, loading and no-team states', async () => {
        mocked.listAssignedIssues.mockResolvedValue([]);
        const a = await mount();
        expect(screen.getByText('No open issues assigned to you')).toBeTruthy();
        a.unmount();
        const slow = deferred<AssignedIssue[]>();
        mocked.listAssignedIssues.mockReturnValue(slow.promise);
        const b = await mount();
        expect(screen.getByText('Loading…')).toBeTruthy();
        expect(screen.queryByText('No open issues assigned to you')).toBeNull();
        b.unmount();
        hostState = hostFor('');
        await mount();
        expect(screen.getByText('Select a team to plan your day.')).toBeTruthy();
        expect(mocked.listAssignedIssues).toHaveBeenCalledTimes(2);
    });

    test('a fetch error shows the message with Retry, which loads again', async () => {
        mocked.listAssignedIssues.mockRejectedValueOnce(new Error('assigned down'));
        await mount();
        const alert = screen.getByRole('alert');
        expect(alert.textContent).toContain('assigned down');
        expect(screen.queryByText('No open issues assigned to you')).toBeNull();
        fireEvent.click(within(alert).getByRole('button', {name: 'Retry'}));
        await flush();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByText('Fix login')).toBeTruthy();
        expect(mocked.listAssignedIssues).toHaveBeenCalledTimes(2);
    });

    test('an HTML title renders as text', async () => {
        const title = '<img src=x onerror=alert(1)>';
        mocked.listAssignedIssues.mockResolvedValue([issue('i9', 'TSK-9', title)]);
        const {container} = await mount();
        expect(screen.getByText(title)).toBeTruthy();
        expect(container.querySelector('img')).toBeNull();
    });
});

describe('scheduling by drag and drop', () => {
    test('the backlog item is draggable and carries the issue id', async () => {
        await mount();
        const handle = screen.getByText('Fix login').closest('[draggable]') as HTMLElement;
        expect(handle.getAttribute('draggable')).toBe('true');
        const setData = jest.fn();
        fireEvent.dragStart(handle, {dataTransfer: {setData, effectAllowed: ''}});
        expect(setData).toHaveBeenCalledWith('application/x-wb-issue', 'i1');
    });

    test('a drop creates a 30-minute private block on the personal calendar with the exact payload', async () => {
        mockRects();
        await mount();
        fireEvent.drop(screen.getByTestId('tg-day-0'), {...issueDrag('i1'), clientX: 50, clientY: 607 * PX}); // 10:07 -> 10:00
        await flush();
        expect(created()).toEqual([['c2', {title: 'TSK-1 Fix login', start_at: utc(2027, 2, 10, 10), end_at: utc(2027, 2, 10, 10, 30), all_day: false, tz: 'UTC', issue_id: 'i1', visibility: 'private'}]]);
        expect(screen.getByRole('button', {name: /^TSK-1 Fix login, /})).toBeTruthy();
        expect(screen.getByText('scheduled')).toBeTruthy();
    });

    test('the block is created in the user timezone', async () => {
        hostState = hostFor('t', 'America/New_York');
        mockRects();
        await mount();
        fireEvent.drop(screen.getByTestId('tg-day-0'), {...issueDrag('i2'), clientX: 50, clientY: 540 * PX}); // 09:00 local
        await flush();
        expect(created()[0][1]).toMatchObject({title: 'TSK-2 Write docs', start_at: utc(2027, 2, 10, 14), end_at: utc(2027, 2, 10, 14, 30), tz: 'America/New_York', issue_id: 'i2'});
    });

    test('a drop of an unknown id or of another type creates nothing', async () => {
        mockRects();
        await mount();
        fireEvent.drop(screen.getByTestId('tg-day-0'), {...issueDrag('nope'), clientX: 50, clientY: 300});
        fireEvent.drop(screen.getByTestId('tg-day-0'), {dataTransfer: {types: ['text/plain'], getData: (type: string) => (type === 'text/plain' ? 'i1' : '')}, clientX: 50, clientY: 300});
        await flush();
        expect(created()).toHaveLength(0);
    });

    test('a drop without a personal calendar says so', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c1', 'Team')]);
        mockRects();
        await mount();
        fireEvent.drop(screen.getByTestId('tg-day-0'), {...issueDrag('i1'), clientX: 50, clientY: 300});
        expect(screen.getByRole('status').textContent).toContain('no personal calendar');
        expect(created()).toHaveLength(0);
    });

    test('a failed create shows the server message in a dismissible notice', async () => {
        mocked.createEvent.mockRejectedValue(new Error('issue not found'));
        mockRects();
        await mount();
        fireEvent.drop(screen.getByTestId('tg-day-0'), {...issueDrag('i1'), clientX: 50, clientY: 300});
        await flush();
        expect(screen.getByRole('status').textContent).toContain('issue not found');
        fireEvent.click(screen.getByRole('button', {name: 'Dismiss'}));
        expect(screen.queryByRole('status')).toBeNull();
    });

    test('the title is cut to 200 characters', async () => {
        mocked.listAssignedIssues.mockResolvedValue([issue('i9', 'TSK-9', '😀'.repeat(300))]);
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-9'}));
        await flush();
        expect(Array.from(created()[0][1].title)).toHaveLength(200);
        expect(created()[0][1].title.startsWith('TSK-9 😀')).toBe(true);
    });
});

describe('Schedule button', () => {
    test('today it takes the next free half hour after now, around the day\'s events', async () => {
        events = [
            ev('a', utc(2027, 2, 10, 10, 30), utc(2027, 2, 10, 11)),
            ev('b', utc(2027, 2, 10, 11), utc(2027, 2, 10, 11, 30), {calendar_id: 'c1', visibility: 'team'}),
            ev('c', utc(2027, 2, 10, 14), utc(2027, 2, 10, 14, 30)),
        ];
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-2'}));
        await flush();
        expect(created()).toEqual([['c2', {title: 'TSK-2 Write docs', start_at: utc(2027, 2, 10, 11, 30), end_at: utc(2027, 2, 10, 12), all_day: false, tz: 'UTC', issue_id: 'i2', visibility: 'private'}]]);
    });

    test('scheduling twice puts the second block after the first', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        await flush();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-2'}));
        await flush();
        expect(created().map((c) => c[1].start_at)).toEqual([utc(2027, 2, 10, 10, 30), utc(2027, 2, 10, 11)]);
    });

    test('another day starts at 09:00', async () => {
        events = [ev('f', utc(2027, 2, 11, 9), utc(2027, 2, 11, 9, 30))];
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Next day'}));
        await flush();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        await flush();
        expect(created()[0][1]).toMatchObject({start_at: utc(2027, 2, 11, 9, 30), end_at: utc(2027, 2, 11, 10)});
    });

    test('a day with no free slot shows a notice and creates nothing', async () => {
        events = [ev('full', utc(2027, 2, 11, 8), utc(2027, 2, 11, 19))];
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Next day'}));
        await flush();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        expect(screen.getByRole('status').textContent).toContain('No free 30-minute slot');
        expect(created()).toHaveLength(0);
    });

    test('late today there is no slot either', async () => {
        await mount({now: utc(2027, 2, 10, 17, 50)});
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        expect(screen.getByRole('status').textContent).toContain('No free 30-minute slot');
        expect(created()).toHaveLength(0);
    });

    test('without a personal calendar it says so', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c1', 'Team')]);
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        expect(screen.getByRole('status').textContent).toContain('no personal calendar');
    });

    test('scheduling clears an earlier notice', async () => {
        events = [ev('full', utc(2027, 2, 11, 8), utc(2027, 2, 11, 19))];
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Next day'}));
        await flush();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        expect(screen.getByRole('status')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Previous day'}));
        await flush();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        expect(screen.queryByRole('status')).toBeNull();
    });
});

describe('the day', () => {
    test('loads the calendars and the selected day only', async () => {
        await mount();
        expect(mocked.listCalendars).toHaveBeenCalledWith('t');
        expect(lastRange()).toEqual({team: 't', from: utc(2027, 2, 10), to: utc(2027, 2, 11)});
        expect(screen.getAllByTestId(/^tg-day-/)).toHaveLength(1);
        expect(screen.getByRole('heading', {name: 'Wednesday, February 10, 2027'})).toBeTruthy();
    });

    test('Previous, Next and Today move by a day and reload the range', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Next day'}));
        await flush();
        expect(lastRange().from).toBe(utc(2027, 2, 11));
        expect(screen.getByRole('heading', {name: 'Thursday, February 11, 2027'})).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Previous day'}));
        fireEvent.click(screen.getByRole('button', {name: 'Previous day'}));
        await flush();
        expect(lastRange().from).toBe(utc(2027, 2, 9));
        fireEvent.click(screen.getByRole('button', {name: 'Today'}));
        await flush();
        expect(lastRange().from).toBe(utc(2027, 2, 10));
    });

    test('a day in New York with a DST change is 23 hours', async () => {
        hostState = hostFor('t', 'America/New_York');
        await mount({now: utc(2027, 3, 14, 16)});
        expect(lastRange().to - lastRange().from).toBe(23 * 3600000);
    });

    test('shows the day\'s events from every calendar, including the other calendars\' ones', async () => {
        events = [ev('mine', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10)), ev('team', utc(2027, 2, 10, 13), utc(2027, 2, 10, 14), {calendar_id: 'c1', visibility: 'team'})];
        await mount();
        expect(screen.getByRole('button', {name: /^mine, /})).toBeTruthy();
        expect(screen.getByRole('button', {name: /^team, /})).toBeTruthy();
    });

    test('a calendar load error is shown with Retry', async () => {
        mocked.listEvents.mockRejectedValueOnce(new Error('events down'));
        await mount();
        const alerts = screen.getAllByRole('alert');
        expect(alerts.some((a) => a.textContent?.includes('events down'))).toBe(true);
        fireEvent.click(screen.getAllByRole('button', {name: 'Retry'})[0]);
        await flush();
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('editing events', () => {
    test('opening one of my blocks edits it; a team event of a calendar I cannot see is read-only', async () => {
        events = [ev('mine', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10)), ev('theirs', utc(2027, 2, 10, 13), utc(2027, 2, 10, 14), {calendar_id: 'c9'})];
        await mount();
        fireEvent.click(screen.getByRole('button', {name: /^mine, /}));
        expect(screen.getByRole('dialog', {name: 'Edit event'})).toBeTruthy();
        mocked.patchEvent.mockResolvedValue(ev('mine', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10), {title: 'Renamed', update_at: 2}));
        fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Renamed'}});
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        await flush();
        expect(mocked.patchEvent).toHaveBeenCalledWith('mine', {title: 'Renamed'});
        fireEvent.click(screen.getByRole('button', {name: /^theirs, /}));
        expect(screen.getByRole('dialog', {name: 'Event'})).toBeTruthy();
    });

    test('dragging across empty time opens the dialog on the personal calendar with the snapped range', async () => {
        mockRects();
        await mount();
        fireEvent.pointerDown(screen.getByTestId('tg-day-0'), {clientX: 50, clientY: 840 * PX, button: 0, pointerId: 1});
        fireEvent.pointerMove(window, {clientX: 50, clientY: 900 * PX, pointerId: 1});
        fireEvent.pointerUp(window, {clientX: 50, clientY: 900 * PX, pointerId: 1});
        expect(screen.getByRole('dialog', {name: 'New event'})).toBeTruthy();
        expect((screen.getByLabelText('Calendar') as HTMLSelectElement).value).toBe('c2');
        expect((screen.getByLabelText('Start time') as HTMLInputElement).value).toBe('14:00');
        expect((screen.getByLabelText('End time') as HTMLInputElement).value).toBe('15:00');
    });

    test('moving a block patches start and end; a failed move shows a notice', async () => {
        events = [ev('mine', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10))];
        mockRects();
        await mount();
        mocked.patchEvent.mockRejectedValue(new Error('not allowed'));
        const block = screen.getByRole('button', {name: /^mine, /});
        fireEvent.pointerDown(block, {clientX: 50, clientY: 550 * PX, button: 0, pointerId: 1});
        fireEvent.pointerMove(window, {clientX: 50, clientY: 610 * PX, pointerId: 1});
        fireEvent.pointerUp(window, {clientX: 50, clientY: 610 * PX, pointerId: 1});
        await flush();
        expect(mocked.patchEvent).toHaveBeenCalledWith('mine', {start_at: utc(2027, 2, 10, 10), end_at: utc(2027, 2, 10, 11)});
        expect(screen.getByRole('status').textContent).toContain('not allowed');
        expect(getCalendar().events.mine.start_at).toBe(utc(2027, 2, 10, 9));
    });
});

describe('team switch', () => {
    test('switching team clears the backlog, the day\'s events, the dialog and the notice and loads the new team', async () => {
        events = [ev('mine', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10))];
        await mount();
        fireEvent.click(screen.getByRole('button', {name: /^mine, /}));
        expect(screen.getByRole('dialog')).toBeTruthy();
        const slow = deferred<AssignedIssue[]>();
        mocked.listAssignedIssues.mockReturnValueOnce(slow.promise);
        switchTeam('t2');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByText('Fix login')).toBeNull();
        expect(screen.queryByRole('button', {name: /^mine, /})).toBeNull();
        expect(mocked.listAssignedIssues).toHaveBeenLastCalledWith('t2');
        expect(mocked.listCalendars).toHaveBeenLastCalledWith('t2');
        expect(lastRange().team).toBe('t2');
        expect(getCalendar().teamId).toBe('t2');
        await act(async () => {
            slow.resolve([issue('x1', 'OPS-1', 'Rotate keys')]);
        });
        expect(screen.getByText('Rotate keys')).toBeTruthy();
        expect(screen.queryByText('Fix login')).toBeNull();
    });

    test('the old team\'s backlog answering late is ignored', async () => {
        const slow = deferred<AssignedIssue[]>();
        mocked.listAssignedIssues.mockReturnValueOnce(slow.promise);
        await mount();
        mocked.listAssignedIssues.mockResolvedValueOnce([issue('x1', 'OPS-1', 'Rotate keys')]);
        switchTeam('t2');
        await flush();
        await act(async () => {
            slow.resolve(ISSUES);
        });
        expect(screen.queryByText('Fix login')).toBeNull();
        expect(screen.getByText('Rotate keys')).toBeTruthy();
    });

    test('a notice does not follow the team switch', async () => {
        mocked.listCalendars.mockResolvedValue([cal('c1', 'Team')]);
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        expect(screen.getByRole('status')).toBeTruthy();
        switchTeam('t2');
        expect(screen.queryByRole('status')).toBeNull();
    });
});

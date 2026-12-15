// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import CalendarMain, {computeRange} from './calendar_main';
import {setHostStore} from './tracker_main';

import {getCalendar, resetCalendar} from '../calendar_store';
import * as client from '../client';
import type {Calendar, CalendarEvent, EventRange} from '../types';

// The components format with the default locale; pin it so the expected English labels do not depend on the machine.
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

const range = (): EventRange => ({
    events: [E1, E2, E3, R1],
    occurrences: [E1, E2, E3].map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at})).concat(R1_OCCS),
    truncated: false,
});

type HostState = {entities: {teams: {currentTeamId: string; teams: Record<string, {name: string}>}; users: {currentUserId: string; profiles: Record<string, unknown>}}};
const hostFor = (teamId: string): HostState => ({
    entities: {
        teams: {currentTeamId: teamId, teams: {t: {name: 'loft'}, t2: {name: 'other'}}},
        users: {currentUserId: 'me', profiles: {me: {timezone: {useAutomaticTimezone: false, manualTimezone: 'UTC'}}}},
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
    const promise = new Promise<T>((res) => {
        resolve = res;
    });
    return {promise, resolve};
};

beforeEach(() => {
    jest.resetAllMocks();
    resetCalendar();
    localStorage.clear();
    window.history.replaceState(null, '', '/loft/calendar');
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
    jest.restoreAllMocks();
});

describe('computeRange', () => {
    test('day, week and month ranges, in the zone', () => {
        const day = computeRange('day', NOW, 'UTC');
        expect(day).toMatchObject({from: utc(2027, 2, 10), to: utc(2027, 2, 11)});
        expect(day.days).toEqual([utc(2027, 2, 10)]);
        const week = computeRange('week', NOW, 'UTC');
        expect(week).toMatchObject({from: utc(2027, 2, 8), to: utc(2027, 2, 15)});
        expect(week.days).toHaveLength(7);
        const month = computeRange('month', NOW, 'UTC');
        expect(month).toMatchObject({from: utc(2027, 2, 1), to: utc(2027, 3, 15), y: 2027, m: 2});
        expect(month.days).toHaveLength(42);
        expect((month.to - month.from) / 86400000).toBe(42);
    });

    test('the month range never exceeds the server limit of 62 days, also across DST', () => {
        for (const tz of ['UTC', 'America/New_York', 'Australia/Lord_Howe']) {
            for (let m = 1; m <= 12; m++) {
                const r = computeRange('month', utc(2027, m, 15, 12), tz);
                expect((r.to - r.from) / 86400000).toBeLessThanOrEqual(43);
            }
        }
    });

    test('the week of a DST change is 7 zoned days (a 167-hour range in New York)', () => {
        const r = computeRange('week', utc(2027, 3, 12, 12), 'America/New_York');
        expect(r.days).toHaveLength(7);
        expect(r.to - r.from).toBe(167 * 3600000);
    });

    test('labels', () => {
        expect(computeRange('month', NOW, 'UTC').label).toBe('February 2027');
        expect(computeRange('day', NOW, 'UTC').label).toBe('Wednesday, February 10, 2027');
        expect(computeRange('week', NOW, 'UTC').label.replace(/[\u2009\u202f\u00a0]/g, ' ')).toBe('Feb 8 – 14, 2027'); // ICU puts thin spaces round the dash
    });
});

describe('loading and views', () => {
    test('loads the calendars, then the visible week', async () => {
        await mount();
        expect(mocked.listCalendars).toHaveBeenCalledWith('t');
        expect(lastRange()).toEqual({team: 't', from: utc(2027, 2, 8), to: utc(2027, 2, 15)});
        expect(screen.getByRole('heading', {name: /^Feb 8\s*–\s*14, 2027$/})).toBeTruthy();
        expect(screen.getByRole('button', {name: /^Standup, /})).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Week'}).getAttribute('aria-pressed')).toBe('true');
    });

    test('the view switch loads each range, shows the right grid, and persists the choice', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Month'}));
        await flush();
        expect(lastRange()).toEqual({team: 't', from: utc(2027, 2, 1), to: utc(2027, 3, 15)});
        expect(screen.getByRole('grid', {name: 'February 2027'})).toBeTruthy();
        expect(localStorage.getItem('workbench.calendarView')).toBe('month');
        fireEvent.click(screen.getByRole('button', {name: 'Day'}));
        await flush();
        expect(lastRange()).toEqual({team: 't', from: utc(2027, 2, 10), to: utc(2027, 2, 11)});
        expect(screen.getAllByTestId(/^tg-day-/)).toHaveLength(1);
        expect(localStorage.getItem('workbench.calendarView')).toBe('day');
    });

    test('the stored view is used on the next visit, and a corrupt value falls back to week', async () => {
        localStorage.setItem('workbench.calendarView', 'month');
        const a = await mount();
        expect(screen.getByRole('grid', {name: 'February 2027'})).toBeTruthy();
        a.unmount();
        resetCalendar();
        localStorage.setItem('workbench.calendarView', 'yearly');
        await mount();
        expect(screen.getByRole('button', {name: 'Week'}).getAttribute('aria-pressed')).toBe('true');
    });

    test('Previous, Next and Today move the range by the view unit', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await flush();
        expect(lastRange().from).toBe(utc(2027, 2, 15));
        fireEvent.click(screen.getByRole('button', {name: 'Previous'}));
        fireEvent.click(screen.getByRole('button', {name: 'Previous'}));
        await flush();
        expect(lastRange().from).toBe(utc(2027, 2, 1));
        fireEvent.click(screen.getByRole('button', {name: 'Today'}));
        await flush();
        expect(lastRange().from).toBe(utc(2027, 2, 8));
        fireEvent.click(screen.getByRole('button', {name: 'Month'}));
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await flush();
        expect(lastRange().from).toBe(utc(2027, 3, 1));
        fireEvent.click(screen.getByRole('button', {name: 'Previous'}));
        fireEvent.click(screen.getByRole('button', {name: 'Previous'}));
        await flush();
        expect(lastRange().from).toBe(utc(2026, 12, 28)); // January 2027 starts on a Friday, so its grid starts on Monday Dec 28
        expect(screen.getByRole('heading', {name: 'January 2027'})).toBeTruthy();
    });

    test('a stale range response is not shown after moving on', async () => {
        await mount();
        const slow = deferred<EventRange>();
        mocked.listEvents.mockReturnValueOnce(slow.promise);
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        mocked.listEvents.mockResolvedValueOnce({events: [], occurrences: [], truncated: false});
        fireEvent.click(screen.getByRole('button', {name: 'Next'}));
        await flush();
        await act(async () => {
            slow.resolve(range());
        });
        expect(screen.queryByRole('button', {name: /^Standup, /})).toBeNull();
    });

    test('shows no team message without a current team', async () => {
        hostState = hostFor('');
        await mount();
        expect(screen.getByText('Select a team to see its calendar.')).toBeTruthy();
        expect(mocked.listCalendars).not.toHaveBeenCalled();
    });

    test('says so when the server cut the range short', async () => {
        mocked.listEvents.mockImplementation(async () => ({...range(), truncated: true}));
        await mount();
        expect(screen.getByText(/Too many events/)).toBeTruthy();
    });
});

describe('calendars panel', () => {
    test('lists the calendars with a show checkbox each; hiding drops that calendar\'s events and persists', async () => {
        await mount();
        const panel = screen.getByRole('region', {name: 'Calendars'});
        expect(within(panel).getByText('Team')).toBeTruthy();
        expect(within(panel).getByText('Mine')).toBeTruthy();
        expect((screen.getByLabelText('Show Team') as HTMLInputElement).checked).toBe(true);
        fireEvent.click(screen.getByLabelText('Show Team'));
        expect((screen.getByLabelText('Show Team') as HTMLInputElement).checked).toBe(false);
        expect(screen.queryByRole('button', {name: /^Standup, /})).toBeNull();
        expect(screen.queryByRole('button', {name: /^Daily, /})).toBeNull();
        expect(screen.getByRole('button', {name: /^Focus, /})).toBeTruthy();
        expect(screen.getByRole('button', {name: /^Secret, /})).toBeTruthy(); // a calendar the user cannot see is not hidden
        expect(JSON.parse(localStorage.getItem('workbench.calendarsHidden.me.t')!)).toEqual(['c1']);
        fireEvent.click(screen.getByLabelText('Show Team'));
        expect(screen.getByRole('button', {name: /^Standup, /})).toBeTruthy();
    });

    test('hidden calendars are applied in the month view too', async () => {
        localStorage.setItem('workbench.calendarView', 'month');
        localStorage.setItem('workbench.calendarsHidden.me.t', JSON.stringify(['c1']));
        await mount();
        expect(screen.queryByRole('button', {name: /^Standup, /})).toBeNull();
        expect(screen.getByRole('button', {name: /^Focus, /})).toBeTruthy();
    });

    test('New calendar creates one named by the user', async () => {
        await mount();
        mocked.createCalendar.mockResolvedValue(cal('c3', 'Ops', '', '#111111'));
        fireEvent.click(screen.getByRole('button', {name: 'New calendar'}));
        fireEvent.click(screen.getByRole('button', {name: 'Add'}));
        expect(screen.getByText('Name is required.')).toBeTruthy();
        expect(mocked.createCalendar).not.toHaveBeenCalled();
        fireEvent.change(screen.getByLabelText('Calendar name'), {target: {value: '  Ops '}});
        fireEvent.click(screen.getByRole('button', {name: 'Add'}));
        await flush();
        expect(mocked.createCalendar).toHaveBeenCalledWith('t', {name: 'Ops'});
        expect(screen.getByText('Ops')).toBeTruthy();
        expect(screen.getByRole('button', {name: 'New calendar'})).toBeTruthy();
    });

    test('a failed calendar creation shows the message and keeps the form', async () => {
        await mount();
        mocked.createCalendar.mockRejectedValue(new Error('name taken'));
        fireEvent.click(screen.getByRole('button', {name: 'New calendar'}));
        fireEvent.change(screen.getByLabelText('Calendar name'), {target: {value: 'Ops'}});
        fireEvent.click(screen.getByRole('button', {name: 'Add'}));
        await flush();
        expect(screen.getByText('name taken')).toBeTruthy();
        expect((screen.getByLabelText('Calendar name') as HTMLInputElement).value).toBe('Ops');
    });
});

describe('creating events', () => {
    test('a double-click on a month day opens the dialog at 09:00 on that day, and Create calls the client with the chosen calendar', async () => {
        localStorage.setItem('workbench.calendarView', 'month');
        await mount();
        fireEvent.doubleClick(screen.getByRole('gridcell', {name: 'Friday, February 19, 2027'}));
        expect(screen.getByRole('dialog', {name: 'New event'})).toBeTruthy();
        expect((screen.getByLabelText('Start date') as HTMLInputElement).value).toBe('2027-02-19');
        expect((screen.getByLabelText('Start time') as HTMLInputElement).value).toBe('09:00');
        expect(Array.from((screen.getByLabelText('Calendar') as HTMLSelectElement).options).map((o) => o.text)).toEqual(['Team', 'Mine']);
        mocked.createEvent.mockResolvedValue(ev('new', {title: 'Planning', start_at: utc(2027, 2, 19, 9), end_at: utc(2027, 2, 19, 10)}));
        fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Planning'}});
        fireEvent.change(screen.getByLabelText('Calendar'), {target: {value: 'c2'}});
        fireEvent.submit(screen.getByRole('dialog'));
        await flush();
        expect(mocked.createEvent).toHaveBeenCalledWith('c2', {title: 'Planning', start_at: utc(2027, 2, 19, 9), end_at: utc(2027, 2, 19, 10), all_day: false, tz: 'UTC'});
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('dragging on the week grid opens the dialog with the snapped range', async () => {
        jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function(this: Element) {
            const w = this.getAttribute('data-testid') === 'tg-columns' ? 700 : 0;
            return {left: 0, top: 0, right: w, bottom: 1152, width: w, height: 1152, x: 0, y: 0, toJSON: () => ({})} as DOMRect;
        });
        await mount();
        const col = screen.getByTestId('tg-day-4'); // Friday Feb 12
        fireEvent.pointerDown(col, {clientX: 450, clientY: 600 * PX, button: 0, pointerId: 1});
        fireEvent.pointerMove(window, {clientX: 450, clientY: 660 * PX, pointerId: 1});
        fireEvent.pointerUp(window, {clientX: 450, clientY: 660 * PX, pointerId: 1});
        expect(screen.getByRole('dialog', {name: 'New event'})).toBeTruthy();
        expect((screen.getByLabelText('Start date') as HTMLInputElement).value).toBe('2027-02-12');
        expect((screen.getByLabelText('Start time') as HTMLInputElement).value).toBe('10:00');
        expect((screen.getByLabelText('End time') as HTMLInputElement).value).toBe('11:00');
    });

    test('only calendars the user may edit are offered', async () => {
        mocked.listCalendars.mockResolvedValue([...CALS, cal('c5', 'Someone else', 'other')]);
        localStorage.setItem('workbench.calendarView', 'month');
        await mount();
        fireEvent.doubleClick(screen.getByRole('gridcell', {name: 'Friday, February 19, 2027'}));
        expect(Array.from((screen.getByLabelText('Calendar') as HTMLSelectElement).options).map((o) => o.text)).toEqual(['Team', 'Mine']);
    });

    test('a failed create keeps the dialog open with the server message', async () => {
        localStorage.setItem('workbench.calendarView', 'month');
        await mount();
        fireEvent.doubleClick(screen.getByRole('gridcell', {name: 'Friday, February 19, 2027'}));
        mocked.createEvent.mockRejectedValue(new Error('calendar not found'));
        fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'x'}});
        fireEvent.submit(screen.getByRole('dialog'));
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('calendar not found');
        expect(screen.getByRole('dialog')).toBeTruthy();
    });

    test('the "+N more" link of a month day switches to that day', async () => {
        localStorage.setItem('workbench.calendarView', 'month');
        const many = ['a', 'b', 'c', 'd', 'f'].map((id, i) => ev(id, {start_at: utc(2027, 2, 17, 8 + i), end_at: utc(2027, 2, 17, 9 + i)}));
        mocked.listEvents.mockImplementation(async () => ({events: many, occurrences: many.map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at})), truncated: false}));
        await mount();
        fireEvent.click(screen.getByRole('button', {name: '+2 more'}));
        await flush();
        expect(screen.getByRole('button', {name: 'Day'}).getAttribute('aria-pressed')).toBe('true');
        expect(lastRange()).toEqual({team: 't', from: utc(2027, 2, 17), to: utc(2027, 2, 18)});
        expect(localStorage.getItem('workbench.calendarView')).toBe('day');
    });
});

describe('editing events', () => {
    test('opening an event of a team calendar edits it and saves only the changes through patchEvent', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: /^Standup, /}));
        expect(screen.getByRole('dialog', {name: 'Edit event'})).toBeTruthy();
        mocked.patchEvent.mockResolvedValue({...E1, title: 'Renamed', update_at: 2});
        fireEvent.change(screen.getByLabelText('Title'), {target: {value: 'Renamed'}});
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        await flush();
        expect(mocked.patchEvent).toHaveBeenCalledWith('e1', {title: 'Renamed'});
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByRole('button', {name: /^Renamed, /})).toBeTruthy();
    });

    test('an event on my personal calendar is editable; one on a calendar I cannot see opens read-only', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: /^Focus, /}));
        expect(screen.getByRole('dialog', {name: 'Edit event'})).toBeTruthy();
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        fireEvent.click(screen.getByRole('button', {name: /^Secret, /}));
        expect(screen.getByRole('dialog', {name: 'Event'})).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Save'})).toBeNull();
        expect(screen.queryByRole('button', {name: /Delete/})).toBeNull();
        expect((screen.getByLabelText('Title') as HTMLInputElement).disabled).toBe(true);
    });

    test('another user\'s personal calendar is read-only even if it is listed', async () => {
        mocked.listCalendars.mockResolvedValue([...CALS, cal('c9', 'Theirs', 'other')]);
        await mount();
        fireEvent.click(screen.getByRole('button', {name: /^Secret, /}));
        expect(screen.getByRole('dialog', {name: 'Event'})).toBeTruthy();
    });

    test('deleting a single event calls deleteEvent and removes it', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: /^Standup, /}));
        mocked.deleteEvent.mockResolvedValue(undefined);
        fireEvent.click(screen.getByRole('button', {name: 'Delete'}));
        await flush();
        expect(mocked.deleteEvent).toHaveBeenCalledWith('e1');
        expect(screen.queryByRole('button', {name: /^Standup, /})).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('this occurrence of a repeating event adds an exdate for that occurrence and keeps the earlier ones', async () => {
        await mount();
        const occ = R1_OCCS[3]; // Thursday Feb 11
        fireEvent.click(within(screen.getByTestId('tg-day-3')).getByRole('button', {name: /^Daily, /}));
        expect(screen.getByText(/changes apply to the whole series/)).toBeTruthy();
        mocked.patchEvent.mockResolvedValue({...R1, exdates: [...R1.exdates, occ.start_at]});
        fireEvent.click(screen.getByRole('button', {name: 'Delete this occurrence'}));
        await flush();
        expect(mocked.patchEvent).toHaveBeenCalledWith('r1', {exdates: [utc(2027, 2, 9, 8), occ.start_at]});
        expect(mocked.deleteEvent).not.toHaveBeenCalled();
    });

    test('all events of a repeating event calls deleteEvent', async () => {
        await mount();
        fireEvent.click(within(screen.getByTestId('tg-day-3')).getByRole('button', {name: /^Daily, /}));
        mocked.deleteEvent.mockResolvedValue(undefined);
        fireEvent.click(screen.getByRole('button', {name: 'Delete all events'}));
        await flush();
        expect(mocked.deleteEvent).toHaveBeenCalledWith('r1');
        expect(mocked.patchEvent).not.toHaveBeenCalled();
    });

    test('dragging a block patches start_at and end_at', async () => {
        jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function(this: Element) {
            const w = this.getAttribute('data-testid') === 'tg-columns' ? 700 : 0;
            return {left: 0, top: 0, right: w, bottom: 1152, width: w, height: 1152, x: 0, y: 0, toJSON: () => ({})} as DOMRect;
        });
        await mount();
        mocked.patchEvent.mockResolvedValue({...E1, start_at: utc(2027, 2, 10, 10), end_at: utc(2027, 2, 10, 11), update_at: 2});
        const block = screen.getByRole('button', {name: /^Standup, /});
        fireEvent.pointerDown(block, {clientX: 250, clientY: 550 * PX, button: 0, pointerId: 1});
        fireEvent.pointerMove(window, {clientX: 250, clientY: 610 * PX, pointerId: 1});
        fireEvent.pointerUp(window, {clientX: 250, clientY: 610 * PX, pointerId: 1});
        await flush();
        expect(mocked.patchEvent).toHaveBeenCalledWith('e1', {start_at: utc(2027, 2, 10, 10), end_at: utc(2027, 2, 10, 11)});
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('a failed move shows a notice that can be dismissed, and the event is back where it was', async () => {
        jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function(this: Element) {
            const w = this.getAttribute('data-testid') === 'tg-columns' ? 700 : 0;
            return {left: 0, top: 0, right: w, bottom: 1152, width: w, height: 1152, x: 0, y: 0, toJSON: () => ({})} as DOMRect;
        });
        await mount();
        mocked.patchEvent.mockRejectedValue(new Error('not allowed'));
        const block = screen.getByRole('button', {name: /^Standup, /});
        fireEvent.pointerDown(block, {clientX: 250, clientY: 550 * PX, button: 0, pointerId: 1});
        fireEvent.pointerMove(window, {clientX: 250, clientY: 610 * PX, pointerId: 1});
        fireEvent.pointerUp(window, {clientX: 250, clientY: 610 * PX, pointerId: 1});
        await flush();
        expect(screen.getByRole('status').textContent).toContain('not allowed');
        expect(getCalendar().events.e1.start_at).toBe(E1.start_at);
        fireEvent.click(screen.getByRole('button', {name: 'Dismiss'}));
        expect(screen.queryByRole('status')).toBeNull();
    });
});

describe('deep link', () => {
    const at = utc(2027, 2, 10, 9);

    test('?event=<id>&at=<ms> shows the week of at, opens the event once loaded, and cleans the URL', async () => {
        localStorage.setItem('workbench.calendarView', 'month');
        window.history.replaceState(null, '', `/loft/calendar?event=e1&at=${at}&keep=1`);
        await mount({});
        expect(screen.getByRole('button', {name: 'Week'}).getAttribute('aria-pressed')).toBe('true');
        expect(lastRange()).toEqual({team: 't', from: utc(2027, 2, 8), to: utc(2027, 2, 15)});
        const dialog = screen.getByRole('dialog', {name: 'Edit event'});
        expect((within(dialog).getByLabelText('Title') as HTMLInputElement).value).toBe('Standup');
        expect(window.location.search).toBe('?keep=1');
        expect(localStorage.getItem('workbench.calendarView')).toBe('month'); // the stored choice is not overwritten
    });

    test('a deep link to another week loads that week', async () => {
        window.history.replaceState(null, '', `/loft/calendar?event=zzz&at=${utc(2027, 3, 3, 9)}`);
        await mount({});
        expect(lastRange().from).toBe(utc(2027, 3, 1));
    });

    test('an event that is not there shows "Event not found" and no dialog', async () => {
        window.history.replaceState(null, '', `/loft/calendar?event=zzz&at=${at}`);
        await mount({});
        expect(screen.getByRole('status').textContent).toContain('Event not found');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(window.location.search).toBe('');
    });

    test('an event that exists but is in another range is not found, and an id like __proto__ does not crash', async () => {
        window.history.replaceState(null, '', `/loft/calendar?event=__proto__&at=${at}`);
        await mount({});
        expect(screen.getByRole('status').textContent).toContain('Event not found');
    });

    test('the event is not opened until the range has loaded', async () => {
        const slow = deferred<EventRange>();
        mocked.listEvents.mockReturnValue(slow.promise);
        window.history.replaceState(null, '', `/loft/calendar?event=e1&at=${at}`);
        await mount({});
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('status')).toBeNull();
        await act(async () => {
            slow.resolve(range());
        });
        expect(screen.getByRole('dialog', {name: 'Edit event'})).toBeTruthy();
    });

    test.each(['?event=e1', '?event=e1&at=abc', '?event=e1&at=', `?at=${at}`, `?event=&at=${at}`])('an incomplete deep link %s is ignored', async (search) => {
        window.history.replaceState(null, '', `/loft/calendar${search}`);
        await mount();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('status')).toBeNull();
    });
});

describe('team switch and errors', () => {
    test('switching team clears the old data, closes the dialog and loads the new team', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: /^Standup, /}));
        expect(screen.getByRole('dialog')).toBeTruthy();
        const slow = deferred<Calendar[]>();
        mocked.listCalendars.mockReturnValueOnce(slow.promise);
        switchTeam('t2');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('button', {name: /^Standup, /})).toBeNull();
        expect(mocked.listCalendars).toHaveBeenLastCalledWith('t2');
        expect(lastRange().team).toBe('t2');
        expect(getCalendar().teamId).toBe('t2');
        await act(async () => {
            slow.resolve([cal('x', 'Other team')]);
        });
        expect(screen.getByText('Other team')).toBeTruthy();
        expect(screen.queryByText('Team')).toBeNull();
    });

    test('a pending deep link and notice do not follow a team switch', async () => {
        window.history.replaceState(null, '', `/loft/calendar?event=zzz&at=${utc(2027, 2, 10, 9)}`);
        await mount({});
        expect(screen.getByRole('status')).toBeTruthy();
        switchTeam('t2');
        expect(screen.queryByRole('status')).toBeNull();
    });

    test('a load error is shown with Retry, which loads again', async () => {
        mocked.listEvents.mockRejectedValueOnce(new Error('server down'));
        await mount();
        expect(screen.getByRole('alert').textContent).toContain('server down');
        fireEvent.click(screen.getByRole('button', {name: 'Retry'}));
        await flush();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByRole('button', {name: /^Standup, /})).toBeTruthy();
        expect(mocked.listCalendars).toHaveBeenCalledTimes(2);
    });

    test('a calendars load error is shown too', async () => {
        mocked.listCalendars.mockRejectedValueOnce(new Error('no calendars'));
        await mount();
        expect(screen.getByRole('alert').textContent).toContain('no calendars');
    });
});

describe('time zone', () => {
    test('the week and the blocks follow the user timezone', async () => {
        hostState = {
            entities: {...hostFor('t').entities, users: {currentUserId: 'me', profiles: {me: {timezone: {useAutomaticTimezone: false, manualTimezone: 'America/New_York'}}}}},
        };
        await mount({now: NOW});
        expect(lastRange()).toEqual({team: 't', from: utc(2027, 2, 8, 5), to: utc(2027, 2, 15, 5)});
        expect(screen.getByRole('button', {name: 'Standup, 4:00 AM to 5:00 AM'})).toBeTruthy();
    });
});

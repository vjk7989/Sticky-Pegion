// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import PlannerMain from './planner_main';
import {setHostStore} from './tracker_main';

import {resetCalendar} from '../calendar_store';
import * as client from '../client';
import {sp} from '../style_tokens';
import type {AssignedIssue, Calendar, CalendarEvent, EventRange} from '../types';

// 3b.5.3: planner_main inline styles go through sp. Rendered checks of the real styles.

const RealDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new RealDateTimeFormat(locales ?? 'en-US', options);
} as unknown as typeof Intl.DateTimeFormat;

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

const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);
const NOW = utc(2027, 2, 10, 10, 7); // Wednesday

const cal = (id: string, name: string, owner = ''): Calendar => ({id, team_id: 't', owner_id: owner, name, color: '#336699', created_by: 'u', create_at: 1, update_at: 1});
const CALS = [cal('c1', 'Team'), cal('c2', 'Mine', 'me')];

const ev = (id: string, startAt: number, endAt: number, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c2', team_id: 't', title: id, description: '', location: '', start_at: startAt, end_at: endAt, all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'private', issue_id: '', participant_ids: [], created_by: 'me', updated_by: 'me', create_at: 1, update_at: 1, ...over,
});

const issue = (id: string, key: string, title: string) => ({id, key, title, project_id: 'p1', status_id: 's1'}) as AssignedIssue;
const ISSUES = [issue('i1', 'TSK-1', 'Fix login'), issue('i2', 'TSK-2', 'Write docs')];

let events: CalendarEvent[] = [];
const rangeFor = (from: number, to: number): EventRange => {
    const inside = events.filter((e) => e.start_at < to && e.end_at > from);
    return {events: inside, occurrences: inside.map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at})), truncated: false};
};

const hostState = {
    entities: {
        teams: {currentTeamId: 't', teams: {t: {name: 'loft'}}},
        users: {currentUserId: 'me', profiles: {me: {timezone: {useAutomaticTimezone: false, manualTimezone: 'UTC'}}}},
    },
};

const flush = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
});

async function mount() {
    const view = render(<PlannerMain now={NOW}/>);
    await flush();
    return view;
}

const collisions = (spy: jest.SpyInstance) => spy.mock.calls.filter((c) => String(c[0]).includes('conflicting property is set'));

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    resetCalendar();
    localStorage.clear();
    events = [];
    setHostStore({getState: () => hostState, subscribe: () => () => undefined});
    mocked.listAssignedIssues.mockResolvedValue(ISSUES);
    mocked.getProject.mockResolvedValue({statuses: [{id: 's1', name: 'In progress'}]} as never);
    mocked.listCalendars.mockResolvedValue(CALS);
    mocked.listEvents.mockImplementation(async (_t, from, to) => rangeFor(from, to));
    mocked.createEvent.mockImplementation(async (calendarId, e) => ev('new', e.start_at, e.end_at, {calendar_id: calendarId, title: e.title, issue_id: e.issue_id ?? ''}));
    consoleError = jest.spyOn(console, 'error');
});

afterEach(() => {
    setHostStore(null);
    jest.restoreAllMocks();
});

describe('nav and centre panels', () => {
    test('the assigned-issues sidebar is a navBg card with navText', async () => {
        await mount();
        const side = screen.getByRole('region', {name: 'Assigned issues'});
        expect(side.style.background).toBe(sp.navBg);
        expect(side.style.borderRadius).toBe(sp.radius8);
        expect(side.style.color).toBe(sp.navText);
        expect(side.style.padding).toBe(sp.space12);
    });

    test('the root is transparent with an 8px gap and centre text', async () => {
        await mount();
        const root = screen.getByRole('region', {name: 'Assigned issues'}).parentElement as HTMLElement;
        expect(root.style.background).toBe('transparent');
        expect(root.style.gap).toBe(sp.space8);
        expect(root.style.color).toBe(sp.text);
    });

    test('issue rows: key space4 margin, status fontSize12, item gap space6', async () => {
        await mount();
        const side = screen.getByRole('region', {name: 'Assigned issues'});
        const key = within(side).getByText('TSK-1');
        expect(key.style.marginRight).toBe(sp.space4);
        expect((key.closest('li') as HTMLElement).style.gap).toBe(sp.space6);
        const status = within(side).getAllByText('In progress')[0];
        expect(status.style.fontSize).toBe(sp.fontSize12);
    });

    test('the Schedule buttons use the border token, radius4 and space4/space12 padding', async () => {
        await mount();
        const b = screen.getByRole('button', {name: 'Schedule TSK-1'});
        expect(b.style.border).toBe(`1px solid ${sp.border}`);
        expect(b.style.borderRadius).toBe(sp.radius4);
        expect(b.style.padding).toBe(`${sp.space4} ${sp.space12}`);
        expect(b.style.background).toBe('transparent');
    });
});

describe('scheduled badge and chips', () => {
    test('scheduling an issue shows a border-filled badge (alpha .16) and a chip in the calendar colour with chipText', async () => {
        await mount();
        fireEvent.click(screen.getByRole('button', {name: 'Schedule TSK-1'}));
        await flush();
        const badge = screen.getByText('scheduled');
        expect(badge.style.background).toBe(sp.border);
        expect(badge.style.fontSize).toBe(sp.fontSize11);
        expect(badge.style.borderRadius).toBe(sp.radius8);
        expect(badge.style.padding).toBe(`0 ${sp.space6}`);
        const block = screen.getByRole('button', {name: /^TSK-1 Fix login, /});
        expect(block.style.background).toBe('rgb(51, 102, 153)');
        expect(block.style.color).toBe(sp.chipText);
        expect(collisions(consoleError)).toEqual([]);
    });

    test('an event in an unknown calendar falls back to sp.labelDefault with chipText', async () => {
        events = [ev('orphan', utc(2027, 2, 10, 13), utc(2027, 2, 10, 14), {calendar_id: 'c9'})];
        await mount();
        const block = screen.getByRole('button', {name: /^orphan, /});
        expect(block.style.background).toBe('var(--sp-label-grey)');
        expect(block.style.color).toBe(sp.chipText);
    });

    test('a backlog error is errorText and its Retry button keeps the button look', async () => {
        mocked.listAssignedIssues.mockRejectedValue(new Error('boom'));
        await mount();
        const alert = within(screen.getByRole('region', {name: 'Assigned issues'})).getByRole('alert');
        expect(alert.style.color).toBe(sp.errorText);
        const retry = within(alert).getByRole('button', {name: 'Retry'});
        expect(retry.style.border).toBe(`1px solid ${sp.border}`);
        mocked.listAssignedIssues.mockResolvedValue(ISSUES);
        fireEvent.click(retry);
        await flush();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(collisions(consoleError)).toEqual([]);
    });
});

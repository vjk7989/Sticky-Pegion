// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import EventDialog, {buildRrule, parseRrule} from './event_dialog';
import type {RepeatRule} from './event_dialog';

import * as client from '../client';
import type {Calendar, CalendarEvent} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    autocompleteUsers: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const NY = 'America/New_York';
const utc = (y: number, m: number, d: number, h = 0, mi = 0, s = 0) => Date.UTC(y, m - 1, d, h, mi, s);
const HOUR = 3600000;

const cal = (id: string, name: string): Calendar => ({id, team_id: 't', owner_id: '', name, color: '#fff', created_by: 'u', create_at: 1, update_at: 1});
const CALS = [cal('c1', 'Team'), cal('c2', 'Mine')];

const ev = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id: 'e1', calendar_id: 'c1', team_id: 't', title: 'Standup', description: 'daily', location: 'Room 1', start_at: utc(2027, 2, 10, 14), end_at: utc(2027, 2, 10, 15), all_day: false, tz: NY, rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

const user = (id: string, username: string, first = '', last = '') => ({id, username, first_name: first, last_name: last, nickname: ''});

type Props = React.ComponentProps<typeof EventDialog>;

function mount(over: Partial<Props> = {}) {
    const handlers = {
        onSave: jest.fn().mockResolvedValue(undefined),
        onDelete: jest.fn().mockResolvedValue(undefined),
        onClose: jest.fn(),
    };
    const props: Props = {
        mode: 'create',
        teamId: 't',
        tz: 'UTC',
        calendars: CALS,
        initial: {start: utc(2027, 2, 10, 9), end: utc(2027, 2, 10, 10)},
        ...handlers,
        ...over,
    };
    const view = render(<EventDialog {...props}/>);
    return {...handlers, ...view};
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), {target: {value}});
const submit = () => fireEvent.submit(screen.getByRole('dialog'));
const saveButton = (name = 'Create event') => screen.getByRole('button', {name}) as HTMLButtonElement;

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

const flush = () => act(async () => {
    await Promise.resolve();
    await Promise.resolve();
});

beforeEach(() => {
    jest.resetAllMocks();
});

afterEach(() => {
    jest.useRealTimers();
});

describe('create', () => {
    test('prefills the range in the zone and creates a timed event with the exact payload', async () => {
        const m = mount({tz: NY, initial: {start: utc(2027, 3, 14, 14), end: utc(2027, 3, 14, 15)}}); // 10:00-11:00 EDT
        expect(field('Start date').value).toBe('2027-03-14');
        expect(field('Start time').value).toBe('10:00');
        expect(field('End time').value).toBe('11:00');
        type('Title', '  Planning  ');
        fireEvent.click(saveButton());
        await flush();
        expect(m.onSave).toHaveBeenCalledWith({title: 'Planning', start_at: utc(2027, 3, 14, 14), end_at: utc(2027, 3, 14, 15), all_day: false, tz: NY}, 'c1');
        expect(m.onClose).toHaveBeenCalledTimes(1);
    });

    test('a New York range across the spring-forward gap converts each end with its own offset', async () => {
        const m = mount({tz: NY});
        type('Title', 'Overnight');
        type('Start date', '2027-03-13');
        type('Start time', '22:00'); // EST, UTC-5
        type('End date', '2027-03-14');
        type('End time', '04:00'); // EDT, UTC-4
        submit();
        await flush();
        const [data] = m.onSave.mock.calls[0];
        expect(data.start_at).toBe(utc(2027, 3, 14, 3));
        expect(data.end_at).toBe(utc(2027, 3, 14, 8));
        expect(data.end_at - data.start_at).toBe(5 * HOUR);
    });

    test('a local time inside the spring-forward gap moves forward, and an ambiguous fall-back time takes the earlier instant', async () => {
        const m = mount({tz: NY});
        type('Title', 'Gap');
        type('Start date', '2027-03-14');
        type('Start time', '02:30');
        type('End time', '04:00');
        type('End date', '2027-03-14');
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].start_at).toBe(utc(2027, 3, 14, 7, 30)); // 03:30 EDT
        m.onSave.mockClear();
        type('Start date', '2027-11-07');
        type('Start time', '01:30'); // happens twice; the earlier is EDT (UTC-4)
        type('End date', '2027-11-07');
        type('End time', '03:00');
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].start_at).toBe(utc(2027, 11, 7, 5, 30));
    });

    test('an all-day event uses UTC midnights with an exclusive end, not the zone', async () => {
        const m = mount({tz: NY});
        type('Title', 'Offsite');
        fireEvent.click(screen.getByLabelText('All day'));
        expect(screen.queryByLabelText('Start time')).toBeNull();
        type('Start date', '2027-02-10');
        type('End date', '2027-02-12'); // inclusive in the UI
        submit();
        await flush();
        expect(m.onSave).toHaveBeenCalledWith({title: 'Offsite', start_at: utc(2027, 2, 10), end_at: utc(2027, 2, 13), all_day: true, tz: NY}, 'c1');
    });

    test('a one-day all-day event ends the next UTC midnight', async () => {
        const m = mount();
        type('Title', 'Holiday');
        fireEvent.click(screen.getByLabelText('All day'));
        submit();
        await flush();
        const [data] = m.onSave.mock.calls[0];
        expect(data.end_at - data.start_at).toBe(24 * HOUR);
    });

    test('creating all-day from a zoned day start (Pacific/Kiritimati) keeps the civil date', async () => {
        const start = utc(2027, 2, 9, 10); // 2027-02-10 00:00 in +14
        const m = mount({tz: 'Pacific/Kiritimati', initial: {start, end: start + (24 * HOUR), allDay: true}});
        expect(field('Start date').value).toBe('2027-02-10');
        expect(field('End date').value).toBe('2027-02-10');
        type('Title', 'x');
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0]).toMatchObject({start_at: utc(2027, 2, 10), end_at: utc(2027, 2, 11), all_day: true});
    });

    test('optional fields are sent only when filled', async () => {
        const m = mount();
        type('Title', 'A');
        type('Location', 'Room 2');
        type('Description', 'Agenda');
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0]).toEqual({title: 'A', description: 'Agenda', location: 'Room 2', start_at: utc(2027, 2, 10, 9), end_at: utc(2027, 2, 10, 10), all_day: false, tz: 'UTC'});
        expect(m.onSave.mock.calls[0][0]).not.toHaveProperty('rrule');
        expect(m.onSave.mock.calls[0][0]).not.toHaveProperty('participant_ids');
    });

    test('the calendar is chosen with the select and passed as the second argument', async () => {
        const m = mount({initial: {start: utc(2027, 2, 10, 9), end: utc(2027, 2, 10, 10), calendarId: 'c2'}});
        expect(field('Calendar').value).toBe('c2');
        type('Calendar', 'c1');
        type('Title', 'A');
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][1]).toBe('c1');
    });

    test('an HTML title is sent as the same string', async () => {
        const title = '<img src=x onerror=alert(1)>';
        const m = mount();
        type('Title', title);
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].title).toBe(title);
    });
});

describe('validation', () => {
    test('a missing or blank title disables Save', () => {
        mount();
        expect(saveButton().disabled).toBe(true);
        type('Title', '   ');
        expect(saveButton().disabled).toBe(true);
        expect(screen.getByText('Title is required.')).toBeTruthy();
        type('Title', 'x');
        expect(saveButton().disabled).toBe(false);
    });

    test('the title is limited to 200 characters, counted as runes', () => {
        mount();
        type('Title', '😀'.repeat(200)); // 400 UTF-16 units, 200 runes
        expect(saveButton().disabled).toBe(false);
        type('Title', '😀'.repeat(201));
        expect(saveButton().disabled).toBe(true);
        expect(screen.getByText('Title must be at most 200 characters.')).toBeTruthy();
    });

    test('the location (200) and description (4000) limits', () => {
        mount();
        type('Title', 'x');
        type('Location', 'a'.repeat(200));
        type('Description', 'b'.repeat(4000));
        expect(saveButton().disabled).toBe(false);
        type('Location', 'a'.repeat(201));
        expect(screen.getByText('Location must be at most 200 characters.')).toBeTruthy();
        expect(saveButton().disabled).toBe(true);
        type('Location', '');
        type('Description', 'b'.repeat(4001));
        expect(screen.getByText('Description must be at most 4000 characters.')).toBeTruthy();
        expect(saveButton().disabled).toBe(true);
    });

    test('the end must be after the start (equal is not enough)', () => {
        mount();
        type('Title', 'x');
        type('End time', '09:00');
        expect(screen.getByText('The end must be after the start.')).toBeTruthy();
        expect(saveButton().disabled).toBe(true);
        type('End time', '08:00');
        expect(saveButton().disabled).toBe(true);
        type('End time', '09:01');
        expect(saveButton().disabled).toBe(false);
    });

    test('an end on an earlier date is an error, also for all-day', () => {
        mount();
        type('Title', 'x');
        type('End date', '2027-02-09');
        expect(screen.getByText('The end must be after the start.')).toBeTruthy();
        fireEvent.click(screen.getByLabelText('All day'));
        expect(screen.getByText('The end date must not be before the start date.')).toBeTruthy();
        expect(saveButton().disabled).toBe(true);
    });

    test('an empty or impossible date or time is an error', () => {
        mount();
        type('Title', 'x');
        type('Start date', '');
        expect(screen.getByText('Enter a valid start and end date.')).toBeTruthy();
        type('Start date', '2027-02-30');
        expect(saveButton().disabled).toBe(true);
        type('Start date', '2027-02-10');
        type('Start time', '');
        expect(screen.getByText('Enter a valid start and end time.')).toBeTruthy();
    });

    test('with no editable calendar nothing can be saved', () => {
        mount({calendars: []});
        type('Title', 'x');
        expect(screen.getByText('There is no calendar you can add events to.')).toBeTruthy();
        expect(saveButton().disabled).toBe(true);
    });

    test('repeat controls are validated', () => {
        mount();
        type('Title', 'x');
        type('Repeat', 'WEEKLY');
        fireEvent.click(screen.getByLabelText('Wed')); // the default weekday
        expect(screen.getByText('Pick at least one weekday.')).toBeTruthy();
        expect(saveButton().disabled).toBe(true);
        fireEvent.click(screen.getByLabelText('Wed'));
        expect(saveButton().disabled).toBe(false);
        type('Every', '0');
        expect(screen.getByText('Repeat interval must be 1 to 99.')).toBeTruthy();
        type('Every', '100');
        expect(saveButton().disabled).toBe(true);
        type('Every', '1.5');
        expect(saveButton().disabled).toBe(true);
        type('Every', '99');
        expect(saveButton().disabled).toBe(false);
        type('Ends', 'count');
        type('Occurrences', '0');
        expect(screen.getByText('The number of repeats must be 1 to 730.')).toBeTruthy();
        type('Occurrences', '731');
        expect(saveButton().disabled).toBe(true);
        type('Occurrences', '730');
        expect(saveButton().disabled).toBe(false);
        type('Ends', 'until');
        type('Repeat until', '2027-02-09');
        expect(screen.getByText('The repeat must end on or after the start date.')).toBeTruthy();
        type('Repeat until', '');
        expect(screen.getByText('Enter a valid end date for the repeat.')).toBeTruthy();
        type('Repeat until', '2027-02-10');
        expect(saveButton().disabled).toBe(false);
    });
});

describe('recurrence rules', () => {
    const rule = (over: Partial<RepeatRule> = {}): RepeatRule => ({freq: 'DAILY', interval: 1, weekdays: [], ends: 'never', count: 1, ...over});

    test('buildRrule is canonical: INTERVAL omitted when 1, BYDAY sorted Monday first, then COUNT or UNTIL', () => {
        expect(buildRrule(rule())).toBe('FREQ=DAILY');
        expect(buildRrule(rule({interval: 3}))).toBe('FREQ=DAILY;INTERVAL=3');
        expect(buildRrule(rule({freq: 'MONTHLY'}))).toBe('FREQ=MONTHLY');
        expect(buildRrule(rule({freq: 'WEEKLY', weekdays: [4, 0, 6]}))).toBe('FREQ=WEEKLY;BYDAY=MO,FR,SU');
        expect(buildRrule(rule({freq: 'WEEKLY', interval: 2, weekdays: [2], ends: 'count', count: 10}))).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=WE;COUNT=10');
        expect(buildRrule(rule({ends: 'until'}), utc(2027, 3, 21, 3, 59, 59))).toBe('FREQ=DAILY;UNTIL=20270321T035959Z');
        expect(buildRrule(rule({ends: 'until'}))).toBe('FREQ=DAILY');
    });

    test('BYDAY is ignored for daily and monthly rules', () => {
        expect(buildRrule(rule({weekdays: [1, 2]}))).toBe('FREQ=DAILY');
        expect(buildRrule(rule({freq: 'MONTHLY', weekdays: [1]}))).toBe('FREQ=MONTHLY');
    });

    test.each([
        'FREQ=DAILY',
        'FREQ=DAILY;INTERVAL=2',
        'FREQ=WEEKLY;BYDAY=MO,WE,FR',
        'FREQ=WEEKLY;INTERVAL=99;BYDAY=SU;COUNT=730',
        'FREQ=MONTHLY;COUNT=1',
        'FREQ=DAILY;UNTIL=20271231T235959Z',
        'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;UNTIL=20270321T035959Z',
    ])('parse then build round-trips %s', (text) => {
        const parsed = parseRrule(text)!;
        expect(parsed).toBeDefined();
        const untilMs = parsed.untilMs;
        const weekdays = parsed.rule.weekdays;
        expect(buildRrule({...parsed.rule, weekdays: parsed.rule.freq === 'WEEKLY' ? weekdays : []}, untilMs)).toBe(text);
    });

    test('parse reads each part', () => {
        expect(parseRrule('FREQ=WEEKLY;INTERVAL=2;BYDAY=WE,MO;COUNT=5')).toEqual({rule: {freq: 'WEEKLY', interval: 2, weekdays: [0, 2], ends: 'count', count: 5}, untilMs: undefined});
        expect(parseRrule('FREQ=DAILY;UNTIL=20270321T035959Z')).toEqual({rule: {freq: 'DAILY', interval: 1, weekdays: [], ends: 'until', count: 1}, untilMs: utc(2027, 3, 21, 3, 59, 59)});
    });

    test.each([
        '',
        'FREQ=YEARLY',
        'FREQ=HOURLY',
        'freq=daily',
        'FREQ=DAILY;',
        'FREQ=DAILY;FREQ=DAILY',
        'FREQ=DAILY;INTERVAL=0',
        'FREQ=DAILY;INTERVAL=100',
        'FREQ=DAILY;INTERVAL=x',
        'FREQ=DAILY;COUNT=0',
        'FREQ=DAILY;COUNT=731',
        'FREQ=DAILY;COUNT=2;UNTIL=20270321T035959Z',
        'FREQ=DAILY;BYDAY=MO',
        'FREQ=MONTHLY;BYDAY=MO',
        'FREQ=WEEKLY;BYDAY=XX',
        'FREQ=WEEKLY;BYDAY=MO,MO',
        'FREQ=WEEKLY;BYDAY=',
        'FREQ=DAILY;UNTIL=2027-03-21',
        'FREQ=DAILY;UNTIL=20270231T000000Z',
        'FREQ=DAILY;BYMONTH=1',
        'FREQ=DAILY;INTERVAL=1=2',
        'INTERVAL=2',
    ])('an unsupported rule %j parses to undefined', (text) => {
        expect(parseRrule(text)).toBeUndefined();
    });

    test('a weekly rule from the form defaults to the weekday of the start and follows it until changed by hand', async () => {
        const m = mount(); // 2027-02-10 is a Wednesday
        type('Title', 'x');
        type('Repeat', 'WEEKLY');
        expect((screen.getByLabelText('Wed') as HTMLInputElement).checked).toBe(true);
        type('Start date', '2027-02-12'); // a Friday
        expect((screen.getByLabelText('Fri') as HTMLInputElement).checked).toBe(true);
        expect((screen.getByLabelText('Wed') as HTMLInputElement).checked).toBe(false);
        fireEvent.click(screen.getByLabelText('Mon'));
        type('Start date', '2027-02-13');
        expect((screen.getByLabelText('Sat') as HTMLInputElement).checked).toBe(false); // hand-picked days stay
        type('End date', '2027-02-13');
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].rrule).toBe('FREQ=WEEKLY;BYDAY=MO,FR');
    });

    test.each([
        ['DAILY', {}, 'FREQ=DAILY'],
        ['MONTHLY', {}, 'FREQ=MONTHLY'],
    ])('creating a %s rule', async (freq, _o, expected) => {
        const m = mount();
        type('Title', 'x');
        type('Repeat', freq);
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].rrule).toBe(expected);
    });

    test('interval, weekdays and COUNT are combined in canonical order', async () => {
        const m = mount();
        type('Title', 'x');
        type('Repeat', 'WEEKLY');
        type('Every', '2');
        fireEvent.click(screen.getByLabelText('Fri'));
        fireEvent.click(screen.getByLabelText('Mon'));
        type('Ends', 'count');
        type('Occurrences', '12');
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].rrule).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE,FR;COUNT=12');
    });

    test('UNTIL is the last second of the chosen date in the zone, and in UTC for all-day', async () => {
        const m = mount({tz: NY});
        type('Title', 'x');
        type('Repeat', 'DAILY');
        type('Ends', 'until');
        type('Repeat until', '2027-03-20');
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].rrule).toBe('FREQ=DAILY;UNTIL=20270321T035959Z'); // 23:59:59 EDT
        m.onSave.mockClear();
        fireEvent.click(screen.getByLabelText('All day'));
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].rrule).toBe('FREQ=DAILY;UNTIL=20270320T235959Z');
    });

    test('a rule of "None" sends no rrule', async () => {
        const m = mount();
        type('Title', 'x');
        type('Repeat', 'DAILY');
        type('Repeat', 'none');
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0]).not.toHaveProperty('rrule');
    });
});

describe('edit', () => {
    const edit = (event: CalendarEvent, over: Partial<Props> = {}) => mount({mode: 'edit', tz: NY, initial: {event, occStart: event.start_at}, ...over});

    test('shows the event in the zone, and the calendar cannot be changed', () => {
        edit(ev());
        expect(field('Title').value).toBe('Standup');
        expect(field('Start date').value).toBe('2027-02-10');
        expect(field('Start time').value).toBe('09:00');
        expect(field('End time').value).toBe('10:00');
        expect(field('Location').value).toBe('Room 1');
        expect(field('Description').value).toBe('daily');
        expect(field('Calendar').disabled).toBe(true);
        expect(screen.getByRole('heading', {name: 'Edit event'})).toBeTruthy();
    });

    test('an all-day event shows its UTC dates with an inclusive end', () => {
        edit(ev({all_day: true, start_at: utc(2027, 2, 10), end_at: utc(2027, 2, 12)}));
        expect(field('All day').checked).toBe(true);
        expect(field('Start date').value).toBe('2027-02-10');
        expect(field('End date').value).toBe('2027-02-11');
    });

    test('with no change Save is disabled and a submit does not call onSave', async () => {
        const m = edit(ev());
        expect(saveButton('Save').disabled).toBe(true);
        submit();
        await flush();
        expect(m.onSave).not.toHaveBeenCalled();
        type('Title', 'Standup');
        expect(saveButton('Save').disabled).toBe(true);
        type('Title', 'Standup ');
        expect(saveButton('Save').disabled).toBe(true); // trimmed: unchanged
    });

    test('an event with seconds in its times is not "changed" just by opening it', () => {
        edit(ev({start_at: utc(2027, 2, 10, 14, 0, 30), end_at: utc(2027, 2, 10, 15, 0, 30)}));
        expect(saveButton('Save').disabled).toBe(true);
    });

    test('only the changed fields are sent', async () => {
        const m = edit(ev());
        type('Title', ' Renamed ');
        fireEvent.click(saveButton('Save'));
        await flush();
        expect(m.onSave).toHaveBeenCalledWith({id: 'e1', patch: {title: 'Renamed'}}, 'c1');
        m.onSave.mockClear();
        type('Title', 'Standup');
        type('Description', '');
        type('Location', 'Room 2');
        fireEvent.click(saveButton('Save'));
        await flush();
        expect(m.onSave.mock.calls[0][0]).toEqual({id: 'e1', patch: {description: '', location: 'Room 2'}});
    });

    test('changing a time sends start_at and end_at from the zone, and not all_day', async () => {
        const m = edit(ev());
        type('Start time', '09:30');
        fireEvent.click(saveButton('Save'));
        await flush();
        expect(m.onSave.mock.calls[0][0]).toEqual({id: 'e1', patch: {start_at: utc(2027, 2, 10, 14, 30), end_at: utc(2027, 2, 10, 15)}});
    });

    test('switching a timed event to all-day sends all_day with UTC dates', async () => {
        const m = edit(ev());
        fireEvent.click(screen.getByLabelText('All day'));
        fireEvent.click(saveButton('Save'));
        await flush();
        expect(m.onSave.mock.calls[0][0]).toEqual({id: 'e1', patch: {all_day: true, start_at: utc(2027, 2, 10), end_at: utc(2027, 2, 11)}});
    });

    test('participants are sent as the full list when they change, in any order unchanged', async () => {
        const m = edit(ev({participant_ids: ['u1', 'u2']}));
        expect(saveButton('Save').disabled).toBe(true);
        fireEvent.click(screen.getByRole('button', {name: 'Remove u1'}));
        fireEvent.click(saveButton('Save'));
        await flush();
        expect(m.onSave.mock.calls[0][0]).toEqual({id: 'e1', patch: {participant_ids: ['u2']}});
    });

    test('a repeating event: the note, the rule parsed into the controls, and an untouched rule is not sent', async () => {
        const m = edit(ev({rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=5'}));
        expect(screen.getByText(/changes apply to the whole series/)).toBeTruthy();
        expect(field('Repeat').value).toBe('WEEKLY');
        expect(field('Every').value).toBe('2');
        expect((screen.getByLabelText('Mon') as HTMLInputElement).checked).toBe(true);
        expect((screen.getByLabelText('Wed') as HTMLInputElement).checked).toBe(true);
        expect((screen.getByLabelText('Tue') as HTMLInputElement).checked).toBe(false);
        expect(field('Ends').value).toBe('count');
        expect(field('Occurrences').value).toBe('5');
        type('Title', 'Renamed');
        fireEvent.click(saveButton('Save'));
        await flush();
        expect(m.onSave.mock.calls[0][0]).toEqual({id: 'e1', patch: {title: 'Renamed'}});
    });

    test('changing the rule sends the whole canonical rule', async () => {
        const m = edit(ev({rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=5'}));
        type('Occurrences', '6');
        fireEvent.click(saveButton('Save'));
        await flush();
        expect(m.onSave.mock.calls[0][0]).toEqual({id: 'e1', patch: {rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=6'}});
        m.onSave.mockClear();
        type('Repeat', 'none');
        fireEvent.click(saveButton('Save'));
        await flush();
        expect(m.onSave.mock.calls[0][0].patch.rrule).toBe('');
    });

    test('an existing UNTIL is kept exactly while its date is untouched', async () => {
        const rrule = 'FREQ=DAILY;UNTIL=20270320T120000Z';
        const m = edit(ev({rrule}));
        expect(field('Repeat until').value).toBe('2027-03-20');
        type('Every', '2');
        fireEvent.click(saveButton('Save'));
        await flush();
        expect(m.onSave.mock.calls[0][0].patch.rrule).toBe('FREQ=DAILY;INTERVAL=2;UNTIL=20270320T120000Z');
    });

    test('an unsupported rule is shown as text, has no repeat controls, and is never sent', async () => {
        const m = edit(ev({rrule: 'FREQ=YEARLY;BYMONTH=2'}));
        expect(screen.getByText(/Repeats: FREQ=YEARLY;BYMONTH=2/)).toBeTruthy();
        expect(screen.queryByLabelText('Repeat')).toBeNull();
        expect(saveButton('Save').disabled).toBe(true);
        type('Title', 'Renamed');
        type('Start time', '09:30');
        fireEvent.click(saveButton('Save'));
        await flush();
        const patch = m.onSave.mock.calls[0][0].patch;
        expect(patch).not.toHaveProperty('rrule');
        expect(patch.title).toBe('Renamed');
    });

    test('a failed save shows the server message and keeps the input', async () => {
        const m = edit(ev());
        m.onSave.mockRejectedValue(new Error('event not found'));
        type('Title', 'Renamed');
        fireEvent.click(saveButton('Save'));
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('event not found');
        expect(field('Title').value).toBe('Renamed');
        expect(saveButton('Save').disabled).toBe(false);
        expect(m.onClose).not.toHaveBeenCalled();
        m.onSave.mockResolvedValue(undefined);
        fireEvent.click(saveButton('Save'));
        await flush();
        expect(m.onClose).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('create failure and double submit', () => {
    test('a failed create keeps everything the user typed', async () => {
        const m = mount();
        m.onSave.mockRejectedValue(new Error('title too long'));
        type('Title', 'Planning');
        type('Location', 'Room 3');
        type('Start time', '11:00');
        type('End time', '12:00');
        submit();
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('title too long');
        expect(field('Title').value).toBe('Planning');
        expect(field('Location').value).toBe('Room 3');
        expect(field('Start time').value).toBe('11:00');
        expect(m.onClose).not.toHaveBeenCalled();
    });

    test('a non-Error rejection shows a generic message', async () => {
        const m = mount();
        m.onSave.mockRejectedValue('nope');
        type('Title', 'x');
        submit();
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('Could not save the event.');
    });

    test('Save is disabled while saving and a second submit is ignored', async () => {
        const d = deferred<void>();
        const m = mount();
        m.onSave.mockReturnValue(d.promise);
        type('Title', 'x');
        submit();
        submit();
        expect(m.onSave).toHaveBeenCalledTimes(1);
        expect(saveButton().disabled).toBe(true);
        expect(field('Title').disabled).toBe(true);
        await act(async () => {
            d.resolve();
        });
        expect(m.onClose).toHaveBeenCalledTimes(1);
    });

    test('a save finishing after the dialog unmounted does not update state or close again', async () => {
        const d = deferred<void>();
        const m = mount();
        m.onSave.mockReturnValue(d.promise);
        type('Title', 'x');
        submit();
        m.unmount();
        await act(async () => {
            d.resolve();
        });
        expect(m.onClose).not.toHaveBeenCalled();
    });
});

describe('delete', () => {
    test('a single event has one Delete that deletes the whole event', async () => {
        const m = mount({mode: 'edit', tz: NY, initial: {event: ev(), occStart: ev().start_at}});
        expect(screen.queryByRole('button', {name: 'Delete this occurrence'})).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Delete'}));
        await flush();
        expect(m.onDelete).toHaveBeenCalledWith('series');
        expect(m.onClose).toHaveBeenCalledTimes(1);
    });

    test('a repeating event offers this occurrence and all events', async () => {
        const e = ev({rrule: 'FREQ=DAILY'});
        const m = mount({mode: 'edit', tz: NY, initial: {event: e, occStart: utc(2027, 2, 12, 14)}});
        fireEvent.click(screen.getByRole('button', {name: 'Delete this occurrence'}));
        await flush();
        expect(m.onDelete).toHaveBeenLastCalledWith('occurrence');
        fireEvent.click(screen.getByRole('button', {name: 'Delete all events'}));
        await flush();
        expect(m.onDelete).toHaveBeenLastCalledWith('series');
        expect(m.onDelete).toHaveBeenCalledTimes(2);
    });

    test('a failed delete shows the message and keeps the dialog open', async () => {
        const m = mount({mode: 'edit', tz: NY, initial: {event: ev(), occStart: ev().start_at}});
        m.onDelete.mockRejectedValue(new Error('not allowed'));
        fireEvent.click(screen.getByRole('button', {name: 'Delete'}));
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('not allowed');
        expect(m.onClose).not.toHaveBeenCalled();
    });

    test('there is no Delete when creating, without a handler, or read-only', () => {
        const a = mount();
        expect(screen.queryByRole('button', {name: /Delete/})).toBeNull();
        a.unmount();
        const b = mount({mode: 'edit', initial: {event: ev(), occStart: 0}, onDelete: undefined});
        expect(screen.queryByRole('button', {name: /Delete/})).toBeNull();
        b.unmount();
        mount({mode: 'edit', initial: {event: ev(), occStart: 0}, readOnly: true});
        expect(screen.queryByRole('button', {name: /Delete/})).toBeNull();
    });
});

describe('participants', () => {
    const typeTerm = (v: string) => fireEvent.change(screen.getByLabelText('Participants'), {target: {value: v}});
    const tick = (ms: number) => act(async () => {
        jest.advanceTimersByTime(ms);
        await Promise.resolve();
        await Promise.resolve();
    });

    test('the search is debounced by 250 ms and uses the last term', async () => {
        jest.useFakeTimers();
        mocked.autocompleteUsers.mockResolvedValue([user('u1', 'alice', 'Alice', 'Liddell')]);
        mount();
        typeTerm('a');
        await tick(100);
        typeTerm('al');
        await tick(100);
        typeTerm('ali');
        await tick(249);
        expect(mocked.autocompleteUsers).not.toHaveBeenCalled();
        await tick(1);
        expect(mocked.autocompleteUsers).toHaveBeenCalledTimes(1);
        expect(mocked.autocompleteUsers).toHaveBeenCalledWith('t', 'ali');
        expect(screen.getByRole('button', {name: '@alice (Alice Liddell)'})).toBeTruthy();
    });

    test('an empty or blank term does not search and clears the results', async () => {
        jest.useFakeTimers();
        mocked.autocompleteUsers.mockResolvedValue([user('u1', 'alice')]);
        mount();
        typeTerm('al');
        await tick(250);
        expect(screen.getByRole('button', {name: '@alice'})).toBeTruthy();
        typeTerm('  ');
        await tick(250);
        expect(screen.queryByRole('button', {name: '@alice'})).toBeNull();
        expect(mocked.autocompleteUsers).toHaveBeenCalledTimes(1);
    });

    test('a stale response that arrives after a newer one is ignored', async () => {
        jest.useFakeTimers();
        const slow = deferred<Array<ReturnType<typeof user>>>();
        mocked.autocompleteUsers.mockReturnValueOnce(slow.promise).mockResolvedValueOnce([user('u2', 'bob')]);
        mount();
        typeTerm('a');
        await tick(250);
        typeTerm('b');
        await tick(250);
        expect(screen.getByRole('button', {name: '@bob'})).toBeTruthy();
        await act(async () => {
            slow.resolve([user('u1', 'alice')]);
        });
        expect(screen.queryByRole('button', {name: '@alice'})).toBeNull();
        expect(screen.getByRole('button', {name: '@bob'})).toBeTruthy();
    });

    test('a response arriving after the term was cleared is ignored', async () => {
        jest.useFakeTimers();
        const slow = deferred<Array<ReturnType<typeof user>>>();
        mocked.autocompleteUsers.mockReturnValue(slow.promise);
        mount();
        typeTerm('a');
        await tick(250);
        typeTerm('');
        await act(async () => {
            slow.resolve([user('u1', 'alice')]);
        });
        expect(screen.queryByRole('button', {name: '@alice'})).toBeNull();
    });

    test('a failed search shows no results and no error', async () => {
        jest.useFakeTimers();
        mocked.autocompleteUsers.mockRejectedValue(new Error('down'));
        mount();
        typeTerm('a');
        await tick(250);
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByRole('button', {name: /^@/})).toBeNull();
    });

    test('picking a result adds a chip, clears the search, and is sent as participant_ids', async () => {
        jest.useFakeTimers();
        mocked.autocompleteUsers.mockResolvedValue([user('u1', 'alice'), user('u2', 'bob')]);
        const m = mount();
        typeTerm('a');
        await tick(250);
        fireEvent.click(screen.getByRole('button', {name: '@alice'}));
        expect((screen.getByLabelText('Participants') as HTMLInputElement).value).toBe('');
        expect(screen.getByRole('button', {name: 'Remove @alice'})).toBeTruthy();
        typeTerm('b');
        await tick(250);
        fireEvent.click(screen.getByRole('button', {name: '@bob'}));
        type('Title', 'x');
        jest.useRealTimers();
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].participant_ids).toEqual(['u1', 'u2']);
    });

    test('someone already chosen is not offered again, and a chip can be removed', async () => {
        jest.useFakeTimers();
        mocked.autocompleteUsers.mockResolvedValue([user('u1', 'alice')]);
        mount();
        typeTerm('a');
        await tick(250);
        fireEvent.click(screen.getByRole('button', {name: '@alice'}));
        typeTerm('al');
        await tick(250);
        expect(screen.queryByRole('button', {name: '@alice'})).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Remove @alice'}));
        expect(screen.queryByRole('button', {name: 'Remove @alice'})).toBeNull();
        typeTerm('alic');
        await tick(250);
        expect(screen.getByRole('button', {name: '@alice'})).toBeTruthy();
    });

    test('at most 50 participants: the search is disabled with a message', () => {
        const ids = Array.from({length: 50}, (_, i) => `u${i}`);
        mount({mode: 'edit', tz: NY, initial: {event: ev({participant_ids: ids}), occStart: 0}});
        expect((screen.getByLabelText('Participants') as HTMLInputElement).disabled).toBe(true);
        expect(screen.getByText('At most 50 participants.')).toBeTruthy();
        expect(screen.getAllByRole('button', {name: /^Remove /})).toHaveLength(50);
    });

    test('the 50th can be added and then the limit applies; removing one reopens it', async () => {
        jest.useFakeTimers();
        const ids = Array.from({length: 49}, (_, i) => `u${i}`);
        mocked.autocompleteUsers.mockResolvedValue([user('x1', 'last'), user('x2', 'extra')]);
        mount({mode: 'edit', tz: NY, initial: {event: ev({participant_ids: ids}), occStart: 0}});
        typeTerm('l');
        await tick(250);
        fireEvent.click(screen.getByRole('button', {name: '@last'}));
        expect(screen.getAllByRole('button', {name: /^Remove /})).toHaveLength(50);
        expect((screen.getByLabelText('Participants') as HTMLInputElement).disabled).toBe(true);
        fireEvent.click(screen.getByRole('button', {name: 'Remove u0'}));
        expect((screen.getByLabelText('Participants') as HTMLInputElement).disabled).toBe(false);
    });

    test('an HTML username renders as text', async () => {
        jest.useFakeTimers();
        const name = '<b>bold</b>';
        mocked.autocompleteUsers.mockResolvedValue([user('u1', name)]);
        const {container} = mount();
        typeTerm('b');
        await tick(250);
        expect(screen.getByRole('button', {name: `@${name}`})).toBeTruthy();
        expect(container.querySelector('b')).toBeNull();
    });

    test('unmounting before the debounce fires cancels the search', async () => {
        jest.useFakeTimers();
        const m = mount();
        typeTerm('a');
        m.unmount();
        await tick(500);
        expect(mocked.autocompleteUsers).not.toHaveBeenCalled();
    });
});

describe('read-only', () => {
    test('shows the details with nothing editable and no save or delete', () => {
        const e = ev({participant_ids: ['u1'], rrule: 'FREQ=DAILY'});
        const m = mount({mode: 'edit', tz: NY, readOnly: true, initial: {event: e, occStart: e.start_at}});
        expect(screen.getByRole('heading', {name: 'Event'})).toBeTruthy();
        expect(field('Title').value).toBe('Standup');
        for (const label of ['Title', 'Calendar', 'All day', 'Start date', 'Start time', 'End date', 'End time', 'Repeat', 'Location', 'Description']) {
            expect(field(label).disabled).toBe(true);
        }
        expect(screen.queryByRole('button', {name: 'Save'})).toBeNull();
        expect(screen.queryByLabelText('Participants')).toBeNull();
        expect(screen.queryByRole('button', {name: /^Remove /})).toBeNull();
        expect(screen.getByText('u1')).toBeTruthy();
        expect(screen.queryByText(/changes apply to the whole series/)).toBeNull();
        fireEvent.submit(screen.getByRole('dialog'));
        expect(m.onSave).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', {name: 'Close'}));
        expect(m.onClose).toHaveBeenCalledTimes(1);
    });
});

describe('dialog behaviour', () => {
    test('is a modal dialog labelled by its heading', () => {
        mount();
        const dialog = screen.getByRole('dialog', {name: 'New event'});
        expect(dialog.getAttribute('aria-modal')).toBe('true');
    });

    test('focus starts in the title, and returns to the opener when the dialog closes', () => {
        const opener = document.createElement('button');
        document.body.appendChild(opener);
        opener.focus();
        const m = mount();
        expect(document.activeElement).toBe(field('Title'));
        m.unmount();
        expect(document.activeElement).toBe(opener);
        opener.remove();
    });

    test('Tab on the last control wraps to the first and Shift+Tab on the first wraps to the last', () => {
        mount();
        const dialog = screen.getByRole('dialog');
        const items = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'));
        const first = items[0];
        const last = items[items.length - 1];
        expect(first).toBe(field('Title'));
        expect(last).toBe(screen.getByRole('button', {name: 'Cancel'})); // Create is disabled without a title
        last.focus();
        expect(fireEvent.keyDown(last, {key: 'Tab'})).toBe(false);
        expect(document.activeElement).toBe(first);
        expect(fireEvent.keyDown(first, {key: 'Tab', shiftKey: true})).toBe(false);
        expect(document.activeElement).toBe(last);
        const middle = field('Location');
        middle.focus();
        expect(fireEvent.keyDown(middle, {key: 'Tab'})).toBe(true); // the browser moves focus inside the dialog
    });

    test('Esc closes the dialog, also from inside a field, and the Cancel button too', () => {
        const m = mount();
        fireEvent.keyDown(field('Location'), {key: 'Escape'});
        expect(m.onClose).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(m.onClose).toHaveBeenCalledTimes(2);
        expect(m.onSave).not.toHaveBeenCalled();
    });

    test('an HTML title in an event renders as text, not markup', () => {
        const title = '<img src=x onerror=alert(1)>';
        const {container} = mount({mode: 'edit', tz: NY, initial: {event: ev({title, location: '<b>x</b>'}), occStart: 0}});
        expect(field('Title').value).toBe(title);
        expect(container.querySelector('img')).toBeNull();
        expect(container.querySelector('b')).toBeNull();
    });

    test('the dialog does not call the server on mount', () => {
        mount();
        expect(mocked.autocompleteUsers).not.toHaveBeenCalled();
        expect(within(screen.getByRole('dialog')).getAllByRole('combobox').length).toBeGreaterThan(0);
    });
});

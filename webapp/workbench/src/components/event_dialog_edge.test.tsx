// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import EventDialog from './event_dialog';

import * as client from '../client';
import type {AutocompleteUser, Calendar, CalendarEvent} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    autocompleteUsers: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const NY = 'America/New_York';
const utc = (y: number, m: number, d: number, h = 0, mi = 0, s = 0) => Date.UTC(y, m - 1, d, h, mi, s);

const cal = (id: string, name: string): Calendar => ({id, team_id: 't', owner_id: '', name, color: '#fff', created_by: 'u', create_at: 1, update_at: 1});
const CALS = [cal('c1', 'Team'), cal('c2', 'Mine')];

const ev = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id: 'e1', calendar_id: 'c1', team_id: 't', title: 'Standup', description: 'daily', location: 'Room 1', start_at: utc(2027, 2, 10, 14), end_at: utc(2027, 2, 10, 15), all_day: false, tz: NY, rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

const user = (id: string, username: string): AutocompleteUser => ({id, username, first_name: '', last_name: '', nickname: ''});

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

const mountEdit = (e: CalendarEvent, over: Partial<Props> = {}) => mount({mode: 'edit', tz: NY, initial: {event: e, occStart: e.start_at}, ...over});

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), {target: {value}});
const submit = () => fireEvent.submit(screen.getByRole('dialog'));
const button = (name: string | RegExp) => screen.getByRole('button', {name}) as HTMLButtonElement;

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

const tick = (ms: number) => act(async () => {
    jest.advanceTimersByTime(ms);
    await Promise.resolve();
    await Promise.resolve();
});

const typeTerm = (v: string) => fireEvent.change(screen.getByLabelText('Participants'), {target: {value: v}});

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
    jest.useRealTimers();
    consoleError.mockRestore();
});

describe('saving', () => {
    test('an Enter submit followed by a click on Save calls onSave once', async () => {
        const d = deferred<void>();
        const m = mount();
        m.onSave.mockReturnValue(d.promise);
        type('Title', 'Planning');
        submit(); // what Enter in a field does
        fireEvent.click(button('Create event'));
        submit();
        expect(m.onSave).toHaveBeenCalledTimes(1);
        await act(async () => {
            d.resolve();
        });
        expect(m.onClose).toHaveBeenCalledTimes(1);
    });

    test('a failed save shows the server message, keeps the input, and a second save after editing works', async () => {
        const m = mountEdit(ev());
        m.onSave.mockRejectedValueOnce(new Error('Title is taken.'));
        type('Title', 'New');
        submit();
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('Title is taken.');
        expect(field('Title').value).toBe('New');
        expect(field('Title').disabled).toBe(false);
        expect(m.onClose).not.toHaveBeenCalled();

        type('Title', 'Newer');
        submit();
        expect(screen.queryByRole('alert')).toBeNull(); // cleared when the second save starts
        await flush();
        expect(m.onSave).toHaveBeenCalledTimes(2);
        expect(m.onSave).toHaveBeenLastCalledWith({id: 'e1', patch: {title: 'Newer'}}, 'c1');
        expect(m.onClose).toHaveBeenCalledTimes(1);
    });

    test('the same unchanged values can be saved again after a failure', async () => {
        const m = mount();
        m.onSave.mockRejectedValueOnce(new Error('offline'));
        type('Title', 'x');
        submit();
        await flush();
        expect(button('Create event').disabled).toBe(false);
        submit();
        await flush();
        expect(m.onSave).toHaveBeenCalledTimes(2);
        expect(m.onSave.mock.calls[0]).toEqual(m.onSave.mock.calls[1]);
    });

    test('unmounting during a pending save gives no React warning and no close', async () => {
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
        expect(consoleError).not.toHaveBeenCalled();
    });

    test('unmounting during a pending save that then fails gives no React warning', async () => {
        const d = deferred<void>();
        const m = mount();
        m.onSave.mockReturnValue(d.promise);
        type('Title', 'x');
        submit();
        m.unmount();
        await act(async () => {
            d.reject(new Error('late'));
        });
        expect(m.onClose).not.toHaveBeenCalled();
        expect(consoleError).not.toHaveBeenCalled();
    });

    test('the create payload omits empty optional fields and a None repeat', async () => {
        const m = mount();
        type('Title', 'x');
        type('Location', '');
        type('Description', '');
        submit();
        await flush();
        expect(m.onSave).toHaveBeenCalledWith({title: 'x', start_at: utc(2027, 2, 10, 9), end_at: utc(2027, 2, 10, 10), all_day: false, tz: 'UTC'}, 'c1');
    });

    test('a whitespace-only description is sent as typed (it is not empty)', async () => {
        const m = mount();
        type('Title', 'x');
        type('Description', '  ');
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].description).toBe('  ');
    });
});

describe('repeat controls', () => {
    test('editing the start date of a weekly rule with several days keeps its days', async () => {
        const e = ev({rrule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR'}); // starts Wed 2027-02-10
        const m = mountEdit(e);
        expect((screen.getByLabelText('Mon') as HTMLInputElement).checked).toBe(true);
        type('Start date', '2027-02-11');
        type('End date', '2027-02-11');
        submit();
        await flush();
        const patch = m.onSave.mock.calls[0][0].patch;
        expect(patch.rrule).toBeUndefined();
    });

    test('BYDAY follows the start until a day is picked by hand, then stays', async () => {
        const m = mount({tz: NY, initial: {start: utc(2027, 2, 15, 4, 30), end: utc(2027, 2, 15, 5, 30)}}); // Sun 23:30 EST
        type('Title', 'x');
        fireEvent.change(field('Repeat'), {target: {value: 'WEEKLY'}});
        expect((screen.getByLabelText('Sun') as HTMLInputElement).checked).toBe(true);
        expect((screen.getByLabelText('Mon') as HTMLInputElement).checked).toBe(false);
        type('Start date', '2027-02-16'); // Tuesday
        expect((screen.getByLabelText('Tue') as HTMLInputElement).checked).toBe(true);
        expect((screen.getByLabelText('Sun') as HTMLInputElement).checked).toBe(false);
        fireEvent.click(screen.getByLabelText('Thu'));
        type('Start date', '2027-02-17');
        type('End date', '2027-02-18'); // 23:30 to 00:30 the next day
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].rrule).toBe('FREQ=WEEKLY;BYDAY=TU,TH');
    });

    test('an invalid start date does not move the weekdays', () => {
        mount({tz: NY});
        fireEvent.change(field('Repeat'), {target: {value: 'WEEKLY'}});
        expect((screen.getByLabelText('Wed') as HTMLInputElement).checked).toBe(true);
        type('Start date', '');
        expect((screen.getByLabelText('Wed') as HTMLInputElement).checked).toBe(true);
    });

    test('Every 0 and 100 disable Save; 99 is accepted', async () => {
        const m = mount();
        type('Title', 'x');
        fireEvent.change(field('Repeat'), {target: {value: 'DAILY'}});
        type('Every', '0');
        expect(button('Create event').disabled).toBe(true);
        type('Every', '100');
        expect(button('Create event').disabled).toBe(true);
        type('Every', '');
        expect(button('Create event').disabled).toBe(true);
        type('Every', '99');
        expect(button('Create event').disabled).toBe(false);
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].rrule).toBe('FREQ=DAILY;INTERVAL=99');
    });

    test('After 731 disables Save; 730 is accepted', async () => {
        const m = mount();
        type('Title', 'x');
        fireEvent.change(field('Repeat'), {target: {value: 'MONTHLY'}});
        fireEvent.change(field('Ends'), {target: {value: 'count'}});
        type('Occurrences', '731');
        expect(button('Create event').disabled).toBe(true);
        type('Occurrences', '730');
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].rrule).toBe('FREQ=MONTHLY;COUNT=730');
    });

    test('an UNTIL date before the start disables Save', () => {
        mount();
        type('Title', 'x');
        fireEvent.change(field('Repeat'), {target: {value: 'DAILY'}});
        fireEvent.change(field('Ends'), {target: {value: 'until'}});
        type('Repeat until', '2027-02-09');
        expect(button('Create event').disabled).toBe(true);
        expect(screen.getByText('The repeat must end on or after the start date.')).toBeTruthy();
    });

    test('an unsupported rule is shown as text, and editing other fields does not send rrule', async () => {
        const m = mountEdit(ev({rrule: 'FREQ=MONTHLY;BYMONTHDAY=15'}));
        expect(screen.getByText(/Repeats: FREQ=MONTHLY;BYMONTHDAY=15/)).toBeTruthy();
        expect(screen.queryByLabelText('Repeat')).toBeNull();
        type('Title', 'Renamed');
        type('Start time', '09:30');
        submit();
        await flush();
        const patch = m.onSave.mock.calls[0][0].patch;
        expect(patch).not.toHaveProperty('rrule');
        expect(patch.title).toBe('Renamed');
    });

    test('an unsupported rule offers the occurrence/series delete choice', () => {
        mountEdit(ev({rrule: 'FREQ=YEARLY'}));
        expect(button('Delete this occurrence')).toBeTruthy();
        expect(button('Delete all events')).toBeTruthy();
    });
});

describe('participants', () => {
    test('a slow response for "al" arriving after the one for "ali" is dropped', async () => {
        jest.useFakeTimers();
        const slow = deferred<AutocompleteUser[]>();
        const fast = deferred<AutocompleteUser[]>();
        mocked.autocompleteUsers.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise);
        mount();
        typeTerm('al');
        await tick(250);
        typeTerm('ali');
        await tick(250);
        expect(mocked.autocompleteUsers.mock.calls.map((c) => c[1])).toEqual(['al', 'ali']);
        await act(async () => {
            fast.resolve([user('u2', 'alice')]);
        });
        await act(async () => {
            slow.resolve([user('u1', 'albert')]);
        });
        expect(screen.getByRole('button', {name: '@alice'})).toBeTruthy();
        expect(screen.queryByRole('button', {name: '@albert'})).toBeNull();
    });

    test('clearing the term drops the in-flight response', async () => {
        jest.useFakeTimers();
        const d = deferred<AutocompleteUser[]>();
        mocked.autocompleteUsers.mockReturnValueOnce(d.promise);
        mount();
        typeTerm('al');
        await tick(250);
        typeTerm('');
        await act(async () => {
            d.resolve([user('u1', 'albert')]);
        });
        expect(screen.queryByRole('button', {name: '@albert'})).toBeNull();
    });

    test('a search error is silent: no crash, no message, no console error', async () => {
        jest.useFakeTimers();
        mocked.autocompleteUsers.mockRejectedValueOnce(new Error('boom'));
        mount();
        typeTerm('al');
        await tick(250);
        await flush();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByText(/boom/)).toBeNull();
        expect(consoleError).not.toHaveBeenCalled();
        expect(screen.getByRole('dialog')).toBeTruthy();
    });

    test('a search error drops earlier results, and the next search works', async () => {
        jest.useFakeTimers();
        mocked.autocompleteUsers.
            mockResolvedValueOnce([user('u1', 'albert')]).
            mockRejectedValueOnce(new Error('boom')).
            mockResolvedValueOnce([user('u2', 'alice')]);
        mount();
        typeTerm('al');
        await tick(250);
        expect(screen.getByRole('button', {name: '@albert'})).toBeTruthy();
        typeTerm('alb');
        await tick(250);
        expect(screen.queryByRole('button', {name: '@albert'})).toBeNull();
        typeTerm('ali');
        await tick(250);
        expect(screen.getByRole('button', {name: '@alice'})).toBeTruthy();
    });

    test('with 50 participants the 51st cannot be added: the input is disabled with a message', () => {
        const ids = Array.from({length: 50}, (_, i) => `u${i}`);
        mountEdit(ev({participant_ids: ids}));
        expect(field('Participants').disabled).toBe(true);
        expect(screen.getByText('At most 50 participants.')).toBeTruthy();
    });

    test('49 participants: the 50th is added, then the input is disabled', async () => {
        jest.useFakeTimers();
        mocked.autocompleteUsers.mockResolvedValue([user('new', 'newbie'), user('other', 'other')]);
        const ids = Array.from({length: 49}, (_, i) => `u${i}`);
        const m = mountEdit(ev({participant_ids: ids}));
        typeTerm('n');
        await tick(250);
        fireEvent.click(button('@newbie'));
        expect(field('Participants').disabled).toBe(true);
        expect(screen.queryByRole('button', {name: '@other'})).toBeNull();
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].patch.participant_ids).toHaveLength(50);
    });

    test('adding the same person twice is a no-op', async () => {
        jest.useFakeTimers();
        mocked.autocompleteUsers.mockResolvedValue([user('u1', 'alice')]);
        const m = mount();
        type('Title', 'x');
        typeTerm('al');
        await tick(250);
        const pick = button('@alice');
        fireEvent.click(pick);
        fireEvent.click(pick);
        typeTerm('al');
        await tick(250);
        expect(screen.queryByRole('button', {name: '@alice'})).toBeNull(); // already chosen: not offered
        expect(screen.getAllByRole('button', {name: 'Remove @alice'})).toHaveLength(1);
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0].participant_ids).toEqual(['u1']);
    });

    test('a participant already on the event is not offered again', async () => {
        jest.useFakeTimers();
        mocked.autocompleteUsers.mockResolvedValue([user('u1', 'alice'), user('u2', 'bob')]);
        mountEdit(ev({participant_ids: ['u1']}));
        typeTerm('a');
        await tick(250);
        expect(screen.queryByRole('button', {name: '@alice'})).toBeNull();
        expect(button('@bob')).toBeTruthy();
    });

    test('removing a chip removes it from the payload; removing the only one omits participant_ids', async () => {
        jest.useFakeTimers();
        mocked.autocompleteUsers.mockResolvedValue([user('u1', 'alice')]);
        const m = mount();
        type('Title', 'x');
        typeTerm('al');
        await tick(250);
        fireEvent.click(button('@alice'));
        fireEvent.click(button('Remove @alice'));
        expect(screen.queryByText('@alice')).toBeNull();
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][0]).not.toHaveProperty('participant_ids');
    });

    test('removing then re-adding the same participant on an edit gives no change', async () => {
        jest.useFakeTimers();
        mocked.autocompleteUsers.mockResolvedValue([user('u1', 'alice')]);
        mountEdit(ev({participant_ids: ['u1']}));
        fireEvent.click(button('Remove u1'));
        expect(button('Save').disabled).toBe(false);
        typeTerm('al');
        await tick(250);
        fireEvent.click(button('@alice'));
        expect(button('Save').disabled).toBe(true);
    });
});

describe('read-only', () => {
    test('every input is disabled and there is no delete or save', () => {
        const e = ev({participant_ids: ['u1'], rrule: 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4'});
        mountEdit(e, {readOnly: true});
        const dialog = screen.getByRole('dialog');
        const controls = Array.from(dialog.querySelectorAll<HTMLInputElement>('input, select, textarea'));
        expect(controls.length).toBeGreaterThan(5);
        for (const c of controls) {
            expect(c.disabled).toBe(true);
        }
        expect(screen.queryByRole('button', {name: /Delete|Save|Remove/})).toBeNull();
        expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Close']);
    });

    test('Esc closes, pressed where focus is after opening', () => {
        const m = mountEdit(ev(), {readOnly: true});
        const target = document.activeElement ?? document.body;
        fireEvent.keyDown(target, {key: 'Escape'});
        expect(m.onClose).toHaveBeenCalledTimes(1);
    });

    test('focus moves into the dialog on open even though the title is disabled', () => {
        mountEdit(ev(), {readOnly: true});
        expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    });

    test('an HTML title and description render as text', () => {
        const title = '<img src=x onerror=alert(1)>';
        const description = '<script>alert(1)</script><b>bold</b>';
        const {container} = mountEdit(ev({title, description}), {readOnly: true});
        expect(field('Title').value).toBe(title);
        expect((screen.getByLabelText('Description') as HTMLTextAreaElement).value).toBe(description);
        expect(container.querySelector('img, script, b')).toBeNull();
    });

    test('Tab on the only control (Close) stays on it', () => {
        mountEdit(ev(), {readOnly: true});
        const close = button('Close');
        close.focus();
        expect(fireEvent.keyDown(close, {key: 'Tab'})).toBe(false);
        expect(document.activeElement).toBe(close);
        expect(fireEvent.keyDown(close, {key: 'Tab', shiftKey: true})).toBe(false);
        expect(document.activeElement).toBe(close);
    });
});

describe('focus', () => {
    test('initial focus is on the title in create and edit', () => {
        const a = mount();
        expect(document.activeElement).toBe(field('Title'));
        a.unmount();
        mountEdit(ev());
        expect(document.activeElement).toBe(field('Title'));
    });

    test('in edit with no change, Tab wraps from Cancel (Save is disabled) to the title and Shift+Tab goes back', () => {
        mountEdit(ev({rrule: 'FREQ=DAILY'}));
        const cancel = button('Cancel');
        expect(button('Save').disabled).toBe(true);
        cancel.focus();
        expect(fireEvent.keyDown(cancel, {key: 'Tab'})).toBe(false);
        expect(document.activeElement).toBe(field('Title'));
        expect(fireEvent.keyDown(field('Title'), {key: 'Tab', shiftKey: true})).toBe(false);
        expect(document.activeElement).toBe(cancel);
    });

    test('once Save is enabled it becomes the last control', () => {
        mountEdit(ev());
        type('Title', 'Changed');
        const save = button('Save');
        save.focus();
        expect(fireEvent.keyDown(save, {key: 'Tab'})).toBe(false);
        expect(document.activeElement).toBe(field('Title'));
    });

    test('focus returns to the opener on close', () => {
        const opener = document.createElement('button');
        document.body.appendChild(opener);
        opener.focus();
        const m = mount();
        m.unmount();
        expect(document.activeElement).toBe(opener);
        opener.remove();
    });

    test('closing after the opener was removed from the DOM does not throw', () => {
        const opener = document.createElement('button');
        document.body.appendChild(opener);
        opener.focus();
        const m = mount();
        opener.remove();
        expect(() => m.unmount()).not.toThrow();
        expect(consoleError).not.toHaveBeenCalled();
    });
});

describe('delete', () => {
    test('a non-recurring event has a single Delete with the series scope', async () => {
        const m = mountEdit(ev());
        expect(screen.queryByRole('button', {name: /occurrence/})).toBeNull();
        fireEvent.click(button('Delete'));
        await flush();
        expect(m.onDelete).toHaveBeenCalledTimes(1);
        expect(m.onDelete).toHaveBeenCalledWith('series');
        expect(m.onSave).not.toHaveBeenCalled();
    });

    test('a recurring event deletes one occurrence or the series', async () => {
        const e = ev({rrule: 'FREQ=WEEKLY;BYDAY=WE'});
        const a = mountEdit(e);
        expect(screen.queryByRole('button', {name: 'Delete'})).toBeNull();
        fireEvent.click(button('Delete this occurrence'));
        await flush();
        expect(a.onDelete).toHaveBeenCalledWith('occurrence');
        a.unmount();
        const b = mountEdit(e);
        fireEvent.click(button('Delete all events'));
        await flush();
        expect(b.onDelete).toHaveBeenCalledWith('series');
    });

    test('a pending delete disables both choices and ignores a second click', async () => {
        const d = deferred<void>();
        const m = mountEdit(ev({rrule: 'FREQ=DAILY'}));
        m.onDelete.mockReturnValue(d.promise);
        fireEvent.click(button('Delete this occurrence'));
        fireEvent.click(button('Delete all events'));
        expect(m.onDelete).toHaveBeenCalledTimes(1);
        expect(button('Delete this occurrence').disabled).toBe(true);
        expect(button('Delete all events').disabled).toBe(true);
        await act(async () => {
            d.resolve();
        });
        expect(m.onClose).toHaveBeenCalledTimes(1);
    });

    test('a delete failure shows the error, keeps the dialog open, and allows a retry', async () => {
        const m = mountEdit(ev({rrule: 'FREQ=DAILY'}));
        m.onDelete.mockRejectedValueOnce(new Error('Forbidden.'));
        fireEvent.click(button('Delete all events'));
        await flush();
        expect(screen.getByRole('alert').textContent).toBe('Forbidden.');
        expect(m.onClose).not.toHaveBeenCalled();
        expect(button('Delete all events').disabled).toBe(false);
        fireEvent.click(button('Delete all events'));
        await flush();
        expect(m.onDelete).toHaveBeenCalledTimes(2);
        expect(m.onClose).toHaveBeenCalledTimes(1);
    });
});

describe('calendars list', () => {
    test('no calendars in create mode: a message shows and Save stays disabled', async () => {
        const m = mount({calendars: []});
        type('Title', 'x');
        expect(screen.getByText('There is no calendar you can add events to.')).toBeTruthy();
        expect(button('Create event').disabled).toBe(true);
        submit();
        await flush();
        expect(m.onSave).not.toHaveBeenCalled();
    });

    test('no calendars in edit mode still allows saving to the event calendar', async () => {
        const m = mountEdit(ev(), {calendars: []});
        expect(screen.queryByText('There is no calendar you can add events to.')).toBeNull();
        type('Title', 'Renamed');
        submit();
        await flush();
        expect(m.onSave).toHaveBeenCalledWith({id: 'e1', patch: {title: 'Renamed'}}, 'c1');
    });

    test('a single calendar is preselected and used', async () => {
        const m = mount({calendars: [cal('only', 'Only')]});
        expect((screen.getByLabelText('Calendar') as HTMLSelectElement).value).toBe('only');
        type('Title', 'x');
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][1]).toBe('only');
    });

    test('initial.calendarId not in the list is shown as its id and used as given', async () => {
        const m = mount({initial: {start: utc(2027, 2, 10, 9), end: utc(2027, 2, 10, 10), calendarId: 'gone'}});
        const select = screen.getByLabelText('Calendar') as HTMLSelectElement;
        expect(select.value).toBe('gone');
        expect(Array.from(select.options).map((o) => o.value)).toEqual(['c1', 'c2', 'gone']);
        type('Title', 'x');
        submit();
        await flush();
        expect(m.onSave.mock.calls[0][1]).toBe('gone');
    });

    test('the calendar select is disabled in edit mode', () => {
        mountEdit(ev({calendar_id: 'c2'}));
        const select = screen.getByLabelText('Calendar') as HTMLSelectElement;
        expect(select.disabled).toBe(true);
        expect(select.value).toBe('c2');
    });
});

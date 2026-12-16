// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import MonthGrid from './month_grid';

import {sp} from '../style_tokens';
import type {CalendarEvent} from '../types';

const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);

const ev = (id: string, startAt: number, endAt: number, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c', team_id: 't', title: id, description: '', location: '', start_at: startAt, end_at: endAt, all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

// The component formats with the default locale; pin it so the expected English labels do not depend on the machine.
// (Replaced directly, not with jest.spyOn, so a test can still spy on it to try another default.)
const RealDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new RealDateTimeFormat(locales ?? 'en-US', options);
} as unknown as typeof Intl.DateTimeFormat;

type Over = Partial<React.ComponentProps<typeof MonthGrid>>;

function mount(events: CalendarEvent[], over: Over = {}) {
    const handlers = {onOpen: jest.fn(), onCreateDay: jest.fn(), onShowDay: jest.fn()};
    const view = render(
        <MonthGrid
            y={2027}
            m={2}
            tz='UTC'
            occurrences={events.map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at}))}
            eventsById={Object.fromEntries(events.map((e) => [e.id, e]))}
            colorOf={() => '#123456'}
            now={utc(2027, 2, 10, 12)}
            {...handlers}
            {...over}
        />,
    );
    return {...handlers, ...view};
}

const cellOf = (label: string) => screen.getByRole('gridcell', {name: label});
const cells = () => screen.getAllByRole('gridcell');

describe('structure', () => {
    test('has a header of Monday..Sunday and 6 rows of 7 cells', () => {
        mount([]);
        const fmt = new Intl.DateTimeFormat(undefined, {timeZone: 'UTC', weekday: 'short'});
        const expected = [1, 2, 3, 4, 5, 6, 7].map((d) => fmt.format(Date.UTC(2027, 1, d)));
        expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(expected);
        expect(screen.getAllByRole('row')).toHaveLength(7); // header + 6
        expect(cells()).toHaveLength(42);
        expect(screen.getByRole('grid', {name: 'February 2027'})).toBeTruthy();
    });

    test('February 2027 starts on a Monday: the first cell is Feb 1 and the 29th..42nd cells belong to March', () => {
        mount([]);
        const all = cells();
        expect(all[0].getAttribute('aria-label')).toBe('Monday, February 1, 2027');
        expect(all[27].getAttribute('aria-label')).toBe('Sunday, February 28, 2027');
        expect(all[28].getAttribute('aria-label')).toBe('Monday, March 1, 2027');
        expect(all[41].getAttribute('aria-label')).toBe('Sunday, March 14, 2027');
    });

    test('a month that needs six rows (August 2027) leads with July and fills the sixth row', () => {
        mount([], {m: 8});
        const all = cells();
        expect(all[0].getAttribute('aria-label')).toBe('Monday, July 26, 2027');
        expect(all[36].getAttribute('aria-label')).toBe('Tuesday, August 31, 2027');
        expect((all[36].querySelector('span') as HTMLElement).style.color).not.toBe(sp.textSecondary);
    });

    test('day numbers outside the month use textSecondary', () => {
        mount([]);
        const all = cells();
        expect(all.slice(0, 28).every((c) => (c.querySelector('span') as HTMLElement).style.color !== sp.textSecondary)).toBe(true);
        expect(all.slice(28).every((c) => (c.querySelector('span') as HTMLElement).style.color === sp.textSecondary)).toBe(true);
    });

    test('today is marked, using the zone and not the browser day', () => {
        // 2027-02-10 23:30Z is already Feb 11 in Pacific/Kiritimati (+14) and still Feb 10 in New York.
        const now = utc(2027, 2, 10, 23, 30);
        const kiri = mount([], {tz: 'Pacific/Kiritimati', now});
        expect(document.querySelector('[aria-current="date"]')!.getAttribute('aria-label')).toBe('Thursday, February 11, 2027');
        kiri.unmount();
        mount([], {tz: 'America/New_York', now});
        expect(document.querySelectorAll('[aria-current="date"]')).toHaveLength(1);
        expect(document.querySelector('[aria-current="date"]')!.getAttribute('aria-label')).toBe('Wednesday, February 10, 2027');
    });

    test('no cell is marked today when the month does not contain it', () => {
        mount([], {now: utc(2030, 1, 1)});
        expect(document.querySelector('[aria-current="date"]')).toBeNull();
    });
});

describe('chips', () => {
    const day = (h: number, mi = 0) => utc(2027, 2, 10, h, mi);

    test('sorted all-day first then by start; timed chips show the start time, all-day only the title', () => {
        mount([
            ev('late', day(15), day(16)),
            ev('early', day(9), day(10)),
            ev('holiday', utc(2027, 2, 10), utc(2027, 2, 11), {all_day: true}),
        ]);
        const buttons = within(cellOf('Wednesday, February 10, 2027')).getAllByRole('button');
        expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['holiday, all day', 'early, 09:00', 'late, 15:00']);
        expect(buttons[0].textContent).toBe('holiday');
        expect(buttons[1].textContent).toBe('09:00early');
        expect(buttons[0].style.background).toBe('rgb(18, 52, 86)');
    });

    test('shows at most three chips and "+N more" calls onShowDay with the day start', () => {
        const events = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ev(id, day(8 + i), day(9 + i)));
        const m = mount(events);
        const cell = cellOf('Wednesday, February 10, 2027');
        expect(within(cell).getAllByRole('button').filter((b) => !b.textContent!.includes('more'))).toHaveLength(3);
        expect(within(cell).queryByText('d')).toBeNull();
        fireEvent.click(within(cell).getByText('+2 more'));
        expect(m.onShowDay).toHaveBeenCalledWith(utc(2027, 2, 10));
        expect(m.onOpen).not.toHaveBeenCalled();
    });

    test('exactly three events show no "more" link', () => {
        mount(['a', 'b', 'c'].map((id, i) => ev(id, day(8 + i), day(9 + i))));
        expect(screen.queryByText(/more/)).toBeNull();
    });

    test('a click opens the event with the occurrence start', () => {
        const e = ev('a', utc(2027, 1, 1, 9), utc(2027, 1, 1, 10), {rrule: 'FREQ=DAILY'});
        const m = mount([e], {occurrences: [{event_id: 'a', start_at: day(9), end_at: day(10)}]});
        fireEvent.click(screen.getByRole('button', {name: 'a, 09:00'}));
        expect(m.onOpen).toHaveBeenCalledWith('a', day(9));
        expect(m.onCreateDay).not.toHaveBeenCalled();
    });

    test('a multi-day event shows on each day, with the time only on its first day', () => {
        mount([ev('trip', day(22), utc(2027, 2, 12, 2))]);
        expect(within(cellOf('Wednesday, February 10, 2027')).getByRole('button').textContent).toBe('22:00trip');
        expect(within(cellOf('Thursday, February 11, 2027')).getByRole('button').textContent).toBe('trip');
        expect(within(cellOf('Friday, February 12, 2027')).getByRole('button').textContent).toBe('trip');
        expect(within(cellOf('Saturday, February 13, 2027')).queryByRole('button')).toBeNull();
    });

    test('the time is shown in the zone', () => {
        mount([ev('a', day(14), day(15))], {tz: 'America/New_York'});
        expect(screen.getByRole('button', {name: 'a, 09:00'})).toBeTruthy();
    });

    test('an all-day event is not shifted by the zone', () => {
        mount([ev('d', utc(2027, 2, 10), utc(2027, 2, 11), {all_day: true})], {tz: 'Pacific/Kiritimati'});
        expect(within(cellOf('Wednesday, February 10, 2027')).getByRole('button', {name: 'd, all day'})).toBeTruthy();
        expect(screen.getAllByRole('button')).toHaveLength(1);
    });

    test('an HTML title renders as text', () => {
        const title = '<img src=x onerror=alert(1)>';
        const {container} = mount([ev('a', day(9), day(10), {title})]);
        expect(screen.getByText(title)).toBeTruthy();
        expect(container.querySelector('img')).toBeNull();
    });

    test('an occurrence of an unknown event is skipped', () => {
        mount([], {occurrences: [{event_id: 'ghost', start_at: day(9), end_at: day(10)}]});
        expect(screen.queryAllByRole('button')).toHaveLength(0);
    });
});

describe('creating a day event', () => {
    test('a double-click on a cell calls onCreateDay with the zoned day start', () => {
        const m = mount([], {tz: 'America/New_York'});
        fireEvent.doubleClick(cellOf('Wednesday, February 10, 2027'));
        expect(m.onCreateDay).toHaveBeenCalledWith(utc(2027, 2, 10, 5));
    });

    test('a double-click on a chip or a "more" link does not create', () => {
        const m = mount([ev('a', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10))]);
        fireEvent.doubleClick(screen.getByRole('button', {name: 'a, 09:00'}));
        expect(m.onCreateDay).not.toHaveBeenCalled();
    });

    test('Enter on a focused cell creates; Enter on a chip only opens', () => {
        const m = mount([ev('a', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10))]);
        fireEvent.keyDown(cellOf('Wednesday, February 10, 2027'), {key: 'Enter'});
        expect(m.onCreateDay).toHaveBeenCalledWith(utc(2027, 2, 10));
        m.onCreateDay.mockClear();
        fireEvent.keyDown(screen.getByRole('button', {name: 'a, 09:00'}), {key: 'Enter'});
        expect(m.onCreateDay).not.toHaveBeenCalled();
    });
});

describe('keyboard navigation', () => {
    const press = (label: string, key: string) => fireEvent.keyDown(cellOf(label), {key});
    const active = () => document.activeElement!.getAttribute('aria-label');

    test('only one cell is in the tab order, initially today', () => {
        mount([]);
        const tabbable = cells().filter((c) => c.tabIndex === 0);
        expect(tabbable.map((c) => c.getAttribute('aria-label'))).toEqual(['Wednesday, February 10, 2027']);
    });

    test('without today in the month, the first day of the month is tabbable', () => {
        mount([], {now: utc(2030, 1, 1), m: 8});
        expect(cells().filter((c) => c.tabIndex === 0).map((c) => c.getAttribute('aria-label'))).toEqual(['Sunday, August 1, 2027']);
    });

    test('arrows move by one cell and one week', () => {
        mount([]);
        press('Wednesday, February 10, 2027', 'ArrowRight');
        expect(active()).toBe('Thursday, February 11, 2027');
        press('Thursday, February 11, 2027', 'ArrowDown');
        expect(active()).toBe('Thursday, February 18, 2027');
        press('Thursday, February 18, 2027', 'ArrowLeft');
        expect(active()).toBe('Wednesday, February 17, 2027');
        press('Wednesday, February 17, 2027', 'ArrowUp');
        expect(active()).toBe('Wednesday, February 10, 2027');
    });

    test('Right at the end of a row wraps to the start of the next, Left to the end of the previous', () => {
        mount([]);
        press('Sunday, February 7, 2027', 'ArrowRight');
        expect(active()).toBe('Monday, February 8, 2027');
        press('Monday, February 8, 2027', 'ArrowLeft');
        expect(active()).toBe('Sunday, February 7, 2027');
    });

    test('Home and End go to the ends of the row', () => {
        mount([]);
        press('Wednesday, February 10, 2027', 'End');
        expect(active()).toBe('Sunday, February 14, 2027');
        press('Sunday, February 14, 2027', 'Home');
        expect(active()).toBe('Monday, February 8, 2027');
    });

    test('the first and last cells do not move further', () => {
        mount([]);
        cellOf('Monday, February 1, 2027').focus();
        press('Monday, February 1, 2027', 'ArrowUp');
        press('Monday, February 1, 2027', 'ArrowLeft');
        expect(active()).toBe('Monday, February 1, 2027');
        cellOf('Sunday, March 14, 2027').focus();
        press('Sunday, March 14, 2027', 'ArrowDown');
        press('Sunday, March 14, 2027', 'ArrowRight');
        expect(active()).toBe('Sunday, March 14, 2027');
    });

    test('the tab stop follows the focus', () => {
        mount([]);
        press('Wednesday, February 10, 2027', 'ArrowDown');
        expect(cells().filter((c) => c.tabIndex === 0).map((c) => c.getAttribute('aria-label'))).toEqual(['Wednesday, February 17, 2027']);
    });

    test('arrows pressed on a chip do not move cell focus', () => {
        mount([ev('a', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10))]);
        fireEvent.keyDown(screen.getByRole('button', {name: 'a, 09:00'}), {key: 'ArrowRight'});
        expect(document.activeElement).toBe(document.body);
    });
});

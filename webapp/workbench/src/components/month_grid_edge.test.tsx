// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import MonthGrid from './month_grid';

import {dayBounds} from '../calendar_layout';
import {sp} from '../style_tokens';
import type {CalendarEvent, Occurrence} from '../types';
import {zonedParts} from '../tz';

// The component formats with the default locale; pin it so the expected English labels do not depend on the machine.
// (Replaced directly, not with jest.spyOn, so a test can still spy on it to try another default.)
const RealDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new RealDateTimeFormat(locales ?? 'en-US', options);
} as unknown as typeof Intl.DateTimeFormat;

const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);

const ev = (id: string, startAt: number, endAt: number, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c', team_id: 't', title: id, description: '', location: '', start_at: startAt, end_at: endAt, all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

type Props = React.ComponentProps<typeof MonthGrid>;

const occOf = (events: CalendarEvent[]): Occurrence[] => events.map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at}));
const byId = (events: CalendarEvent[]) => Object.fromEntries(events.map((e) => [e.id, e]));

function props(events: CalendarEvent[], over: Partial<Props> = {}): Props {
    return {
        y: 2027,
        m: 2,
        tz: 'UTC',
        occurrences: occOf(events),
        eventsById: byId(events),
        colorOf: () => '#123456',
        onOpen: jest.fn(),
        onCreateDay: jest.fn(),
        onShowDay: jest.fn(),
        now: utc(2027, 2, 10, 12),
        ...over,
    };
}

function mount(events: CalendarEvent[], over: Partial<Props> = {}) {
    const p = props(events, over);
    const view = render(<MonthGrid {...p}/>);
    const rerender = (next: Partial<Props>) => view.rerender(
        <MonthGrid
            {...p}
            {...next}
        />,
    );
    return {...view, p, rerender};
}

// Intl output may use U+202F before AM/PM; compare with whitespace collapsed.
const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ');
const cellOf = (label: string) => screen.getByRole('gridcell', {name: label});
const cells = () => screen.getAllByRole('gridcell');
const labelOf = (el: Element) => el.getAttribute('aria-label');
const tabbable = () => cells().filter((c) => c.tabIndex === 0).map(labelOf);
const active = () => labelOf(document.activeElement!);
const focusCell = (label: string) => act(() => cellOf(label).focus());
const press = (label: string, key: string) => fireEvent.keyDown(cellOf(label), {key});
const today = () => cells().filter((c) => c.getAttribute('aria-current') === 'date').map(labelOf);

// Feb 2027 grid (UTC): cell 0 = Mon Feb 1, cell 27 = Sun Feb 28, cell 28 = Mon Mar 1, cell 41 = Sun Mar 14.
const FIRST = 'Monday, February 1, 2027';
const LAST = 'Sunday, March 14, 2027';

describe('focus edges', () => {
    test('Up from the first row keeps focus on the same cell', () => {
        mount([]);
        focusCell('Wednesday, February 3, 2027');
        press('Wednesday, February 3, 2027', 'ArrowUp');
        expect(active()).toBe('Wednesday, February 3, 2027');
    });

    test('Down from the last row keeps focus on the same cell', () => {
        mount([]);
        focusCell('Wednesday, March 10, 2027');
        press('Wednesday, March 10, 2027', 'ArrowDown');
        expect(active()).toBe('Wednesday, March 10, 2027');
    });

    test('cell 0: Left, Up and Home stay; Right moves to cell 1', () => {
        mount([]);
        focusCell(FIRST);
        for (const key of ['ArrowLeft', 'ArrowUp', 'Home']) {
            press(FIRST, key);
            expect(active()).toBe(FIRST);
        }
        press(FIRST, 'ArrowRight');
        expect(active()).toBe('Tuesday, February 2, 2027');
    });

    test('cell 41: Right, Down and End stay; Left moves to cell 40', () => {
        mount([]);
        focusCell(LAST);
        for (const key of ['ArrowRight', 'ArrowDown', 'End']) {
            press(LAST, key);
            expect(active()).toBe(LAST);
        }
        press(LAST, 'ArrowLeft');
        expect(active()).toBe('Saturday, March 13, 2027');
    });

    test('exactly one cell is tabbable after every move, including at the ends', () => {
        mount([]);
        focusCell(FIRST);
        press(FIRST, 'ArrowUp');
        expect(tabbable()).toHaveLength(1);
        focusCell(LAST);
        press(LAST, 'ArrowDown');
        expect(tabbable()).toHaveLength(1);
    });

    test('changing the month resets the roving index to the 1st when today is not in the new month', () => {
        const m = mount([]);
        focusCell('Wednesday, February 10, 2027');
        press('Wednesday, February 10, 2027', 'ArrowDown');
        expect(active()).toBe('Wednesday, February 17, 2027');
        m.rerender({m: 3});
        expect(tabbable()).toEqual(['Monday, March 1, 2027']);
    });

    test('changing the month back resets the roving index to today', () => {
        const m = mount([]);
        focusCell('Wednesday, February 10, 2027');
        press('Wednesday, February 10, 2027', 'End');
        m.rerender({m: 3});
        m.rerender({m: 2});
        expect(tabbable()).toEqual(['Wednesday, February 10, 2027']);
    });

    test('changing the year keeps exactly one tabbable cell within the 42', () => {
        const m = mount([]);
        focusCell(LAST);
        m.rerender({y: 2031, m: 12});
        expect(cells()).toHaveLength(42);
        expect(tabbable()).toHaveLength(1);
    });

    test('now crossing midnight in the zone moves the today highlight', () => {
        const tz = 'America/New_York';
        const midnight = dayBounds(2027, 2, 11, tz).start;
        const m = mount([], {tz, now: midnight - 1});
        expect(today()).toEqual(['Wednesday, February 10, 2027']);
        m.rerender({now: midnight});
        expect(today()).toEqual(['Thursday, February 11, 2027']);
    });

    test('Tab enters the grid on one cell (today) only', async () => {
        const user = userEvent.setup();
        mount([]);
        await user.tab();
        expect(active()).toBe('Wednesday, February 10, 2027');
        await user.tab();
        expect(document.activeElement).toBe(document.body);
    });

    test('chips are separate Tab stops after the entry cell (actual behaviour)', async () => {
        const user = userEvent.setup();
        mount([ev('a', utc(2027, 2, 20, 9), utc(2027, 2, 20, 10))]);
        await user.tab();
        expect(active()).toBe('Wednesday, February 10, 2027');
        await user.tab();
        expect(norm(active())).toBe('a, 09:00');
    });
});

describe('create edges', () => {
    const many = (n: number, d = 10) => Array.from({length: n}, (_, i) => ev(`e${String(i).padStart(3, '0')}`, utc(2027, 2, d, 0, i), utc(2027, 2, d, 0, i + 10)));

    test('double-click on "+N more" does not create', () => {
        const m = mount(many(4));
        fireEvent.doubleClick(screen.getByRole('button', {name: '+1 more'}));
        expect(m.p.onCreateDay).not.toHaveBeenCalled();
    });

    test('Enter on "+N more" does not create', () => {
        const m = mount(many(4));
        fireEvent.keyDown(screen.getByRole('button', {name: '+1 more'}), {key: 'Enter'});
        expect(m.p.onCreateDay).not.toHaveBeenCalled();
    });

    test('double-click on the day number counts as the background and creates', () => {
        const m = mount([]);
        fireEvent.doubleClick(within(cellOf('Wednesday, February 10, 2027')).getByText('10'));
        expect(m.p.onCreateDay).toHaveBeenCalledWith(utc(2027, 2, 10));
    });

    test('Space on a cell does not create (finding: only Enter creates)', () => {
        const m = mount([]);
        press('Wednesday, February 10, 2027', ' ');
        expect(m.p.onCreateDay).not.toHaveBeenCalled();
    });

    test('Enter on a dimmed out-of-month cell creates for that date', () => {
        const m = mount([]);
        press(LAST, 'Enter');
        expect(m.p.onCreateDay).toHaveBeenCalledWith(utc(2027, 3, 14));
    });

    test.each([
        ['America/New_York', 2027, 3, 14, 'Sunday, March 14, 2027'], // spring forward
        ['America/New_York', 2027, 11, 7, 'Sunday, November 7, 2027'], // fall back
        ['America/Santiago', 2027, 9, 5, 'Sunday, September 5, 2027'], // midnight falls in the gap
    ])('Enter on a DST day in %s passes dayBounds().start (%i-%i-%i)', (tz, y, mo, d, label) => {
        const m = mount([], {tz, y, m: mo});
        press(label, 'Enter');
        const start = dayBounds(y, mo, d, tz).start;
        expect(m.p.onCreateDay).toHaveBeenCalledWith(start);
        const p = zonedParts(start, tz);
        expect([p.y, p.m, p.d]).toEqual([y, mo, d]);
    });

    test('double-click on a DST day passes dayBounds().start', () => {
        const tz = 'America/New_York';
        const m = mount([], {tz, m: 3});
        fireEvent.doubleClick(cellOf('Sunday, March 14, 2027'));
        expect(m.p.onCreateDay).toHaveBeenCalledWith(dayBounds(2027, 3, 14, tz).start);
    });
});

describe('today edges', () => {
    test('now exactly at local midnight is that day, one ms before is the previous day', () => {
        const tz = 'Asia/Kolkata';
        const midnight = dayBounds(2027, 2, 10, tz).start;
        const m = mount([], {tz, now: midnight});
        expect(today()).toEqual(['Wednesday, February 10, 2027']);
        m.rerender({now: midnight - 1});
        expect(today()).toEqual(['Tuesday, February 9, 2027']);
    });

    test('+14 zone: today is the next month, shown on the other-month cell', () => {
        // Feb 28 12:00 UTC is Mar 1 02:00 in Kiritimati.
        mount([], {tz: 'Pacific/Kiritimati', now: utc(2027, 2, 28, 12)});
        expect(cellOf('Monday, March 1, 2027').style.opacity).toBe('');
        expect((cellOf('Monday, March 1, 2027').querySelector('span') as HTMLElement).style.color).toBe(sp.primaryText);
    });

    test('+14 zone: with today in the next month, the tab stop is the 1st of the shown month', () => {
        mount([], {tz: 'Pacific/Kiritimati', now: utc(2027, 2, 28, 12)});
        expect(tabbable()).toEqual([FIRST]);
    });

    test('-11 zone: today is the previous month, shown on the other-month cell; tab stop is the 1st', () => {
        // Apr 1 05:00 UTC is Mar 31 18:00 in Pago Pago. April 2027 starts on a Thursday.
        mount([], {tz: 'Pacific/Pago_Pago', now: utc(2027, 4, 1, 5), m: 4});
        expect(cellOf('Wednesday, March 31, 2027').style.opacity).toBe('');
        expect((cellOf('Wednesday, March 31, 2027').querySelector('span') as HTMLElement).style.color).toBe(sp.primaryText);
        expect(tabbable()).toEqual(['Thursday, April 1, 2027']);
    });
});

describe('chip edges', () => {
    test('an event over the whole grid shows on all 42 cells, the time only on the first', () => {
        mount([ev('a', utc(2027, 2, 1, 9), utc(2027, 3, 14, 23))]);
        const all = cells();
        expect(all.every((c) => within(c).queryByRole('button', {name: /^a, /}) !== null)).toBe(true);
        expect(screen.getAllByText('09:00')).toHaveLength(1);
        expect(within(all[0]).getByText('09:00')).toBeTruthy();
    });

    test('an event that started before the grid shows no time on any cell (finding)', () => {
        mount([ev('a', utc(2027, 1, 20, 9), utc(2027, 3, 20, 9))]);
        expect(screen.getAllByRole('button', {name: /^a, /})).toHaveLength(42);
        expect(screen.queryAllByText('09:00')).toHaveLength(0);
    });

    test('continuation-day chips say "continues" in the aria-label', () => {
        mount([ev('a', utc(2027, 2, 10, 9), utc(2027, 2, 12, 9))]);
        const chip = within(cellOf('Thursday, February 11, 2027')).getByRole('button');
        expect(chip.textContent).toBe('a');
        expect(norm(labelOf(chip))).toBe('a, continues');
    });

    test('recurring occurrences each render on their own day and open with their own start', () => {
        const r = ev('r', utc(2027, 1, 1, 9), utc(2027, 1, 1, 10), {rrule: 'FREQ=DAILY'});
        const occurrences = [10, 11, 12].map((d) => ({event_id: 'r', start_at: utc(2027, 2, d, 9), end_at: utc(2027, 2, d, 10)}));
        const m = mount([r], {occurrences});
        for (const d of ['Wednesday, February 10, 2027', 'Thursday, February 11, 2027', 'Friday, February 12, 2027']) {
            expect(within(cellOf(d)).getAllByRole('button')).toHaveLength(1);
        }
        expect(within(cellOf('Saturday, February 13, 2027')).queryAllByRole('button')).toHaveLength(0);
        fireEvent.click(within(cellOf('Thursday, February 11, 2027')).getByRole('button'));
        expect(m.p.onOpen).toHaveBeenCalledWith('r', utc(2027, 2, 11, 9));
    });

    const many = (n: number) => Array.from({length: n}, (_, i) => ev(`e${String(i).padStart(3, '0')}`, utc(2027, 2, 10, 0, i), utc(2027, 2, 10, 0, i + 10)));

    test('exactly 3 events: 3 chips, no "more"', () => {
        mount(many(3));
        const buttons = within(cellOf('Wednesday, February 10, 2027')).getAllByRole('button');
        expect(buttons).toHaveLength(3);
        expect(screen.queryByText(/more$/)).toBeNull();
    });

    test('4 events: 3 chips and "+1 more"', () => {
        mount(many(4));
        expect(within(cellOf('Wednesday, February 10, 2027')).getAllByRole('button').map((b) => b.textContent)).toContain('+1 more');
    });

    test('100 events in one cell: 3 chips and "+97 more", which shows that day', () => {
        const m = mount(many(100));
        const buttons = within(cellOf('Wednesday, February 10, 2027')).getAllByRole('button');
        expect(buttons).toHaveLength(4);
        expect(buttons[3].textContent).toBe('+97 more');
        fireEvent.click(buttons[3]);
        expect(m.p.onShowDay).toHaveBeenCalledWith(utc(2027, 2, 10));
    });

    test('an all-day event in a -11 zone stays on its civil dates', () => {
        const tz = 'Pacific/Pago_Pago';
        mount([ev('a', utc(2027, 2, 10), utc(2027, 2, 13), {all_day: true})], {tz});
        const withChip = cells().filter((c) => within(c).queryByRole('button', {name: 'a, all day'})).map(labelOf);
        expect(withChip).toEqual(['Wednesday, February 10, 2027', 'Thursday, February 11, 2027', 'Friday, February 12, 2027']);
    });

    test('colorOf returning an invalid string does not crash', () => {
        mount([ev('a', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10))], {colorOf: () => 'not a color; background: url(javascript:alert(1))'});
        expect(screen.getByRole('button', {name: /^a, /})).toBeTruthy();
    });

    test('unknown and prototype-named eventIds in occurrences are skipped', () => {
        const occurrences = ['ghost', 'toString', '__proto__', 'constructor'].map((id) => ({event_id: id, start_at: utc(2027, 2, 10, 9), end_at: utc(2027, 2, 10, 10)}));
        mount([], {occurrences});
        expect(screen.queryAllByRole('button')).toHaveLength(0);
    });

    test('an empty title is shown and labelled "(no title)"', () => {
        mount([ev('a', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10), {title: ''}), ev('b', utc(2027, 2, 11), utc(2027, 2, 12), {title: '', all_day: true})]);
        expect(norm(labelOf(within(cellOf('Wednesday, February 10, 2027')).getByRole('button')))).toBe('(no title), 09:00');
        expect(labelOf(within(cellOf('Thursday, February 11, 2027')).getByRole('button'))).toBe('(no title), all day');
        expect(within(cellOf('Thursday, February 11, 2027')).getByRole('button').textContent).toBe('(no title)');
    });
});

describe('locale', () => {
    afterEach(() => jest.restoreAllMocks());

    test('every string follows the default locale (de-DE)', () => {
        const Real = Intl.DateTimeFormat;
        const de = Array.from({length: 7}, (_, i) => new Real('de-DE', {timeZone: 'UTC', weekday: 'short'}).format(Date.UTC(2027, 1, 1 + i)));
        jest.spyOn(Intl, 'DateTimeFormat').mockImplementation((locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) => new Real(locales ?? 'de-DE', options));
        mount([ev('a', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10))]);
        expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(de);
        expect(de[0]).toMatch(/^Mo/);
        const deTime = new Real('de-DE', {timeZone: 'UTC', hour: 'numeric', minute: '2-digit'}).format(utc(2027, 2, 10, 9));
        const deMonth = new Real('de-DE', {timeZone: 'UTC', year: 'numeric', month: 'long'}).format(Date.UTC(2027, 1, 1));
        const deDay = new Real('de-DE', {timeZone: 'UTC', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'}).format(Date.UTC(2027, 1, 10));
        expect(norm(labelOf(screen.getByRole('button', {name: /^a, /})))).toBe(`a, ${deTime}`);
        expect(labelOf(screen.getByRole('grid'))).toBe(deMonth);
        expect(screen.getByRole('gridcell', {name: deDay})).toBeTruthy();
    });
});

describe('security', () => {
    test('an HTML title renders as text and the aria-label holds the raw string', () => {
        const title = '<img src=x onerror=alert(1)>';
        const {container} = mount([ev('a', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10), {title})]);
        expect(container.querySelector('img')).toBeNull();
        expect(screen.getByText(title)).toBeTruthy();
        expect(norm(labelOf(screen.getByRole('button', {name: /onerror/})))).toBe(`${title}, 09:00`);
    });
});

describe('props change and lifecycle', () => {
    test('Feb to Mar re-renders 42 cells with the March dates', () => {
        const m = mount([]);
        m.rerender({m: 3});
        const all = cells();
        expect(all).toHaveLength(42);
        expect(labelOf(all[0])).toBe('Monday, March 1, 2027');
        expect(labelOf(all[30])).toBe('Wednesday, March 31, 2027');
        expect(labelOf(all[41])).toBe('Sunday, April 11, 2027');
        expect((all[31].querySelector('span') as HTMLElement).style.color).toBe(sp.textSecondary);
        expect((all[30].querySelector('span') as HTMLElement).style.color).not.toBe(sp.textSecondary);
        expect(labelOf(screen.getByRole('grid'))).toBe('March 2027');
        expect(screen.queryByRole('gridcell', {name: 'Sunday, February 28, 2027'})).toBeNull();
    });

    test('unmount is clean', () => {
        const err = jest.spyOn(console, 'error').mockImplementation(() => {});
        const m = mount([ev('a', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10))]);
        m.unmount();
        expect(m.container.innerHTML).toBe('');
        expect(err).not.toHaveBeenCalled();
        err.mockRestore();
    });
});

describe('scale', () => {
    test('1000 occurrences render in under 1 s', () => {
        const events = Array.from({length: 1000}, (_, i) => ev(`e${i}`, utc(2027, 2, 1 + (i % 28), i % 24), utc(2027, 2, 1 + (i % 28), i % 24, 30)));
        const t0 = performance.now();
        mount(events);
        const elapsed = performance.now() - t0;
        expect(cells()).toHaveLength(42);
        expect(elapsed).toBeLessThan(1000);
    });
});

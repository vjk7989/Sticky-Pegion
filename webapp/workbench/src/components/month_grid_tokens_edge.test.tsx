// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import MonthGrid from './month_grid';

import {sp} from '../style_tokens';
import type {CalendarEvent} from '../types';

// 3b.5.3: month_grid inline styles go through sp. Rendered checks of the real styles.

const RealDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new RealDateTimeFormat(locales ?? 'en-US', options);
} as unknown as typeof Intl.DateTimeFormat;

const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);

const ev = (id: string, startAt: number, endAt: number, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c', team_id: 't', title: id, description: '', location: '', start_at: startAt, end_at: endAt, all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

type Props = React.ComponentProps<typeof MonthGrid>;

function props(events: CalendarEvent[], over: Partial<Props> = {}): Props {
    return {
        y: 2027,
        m: 2,
        tz: 'UTC',
        occurrences: events.map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at})),
        eventsById: Object.fromEntries(events.map((e) => [e.id, e])),
        colorOf: (id: string) => (id === 'grey' ? '#8a8a8a' : '#123456'),
        now: utc(2027, 2, 10, 12),
        onOpen: jest.fn(),
        onCreateDay: jest.fn(),
        onShowDay: jest.fn(),
        ...over,
    };
}

const dayNumber = (label: string) => screen.getByRole('gridcell', {name: label}).querySelector('span') as HTMLElement;
const collisions = (spy: jest.SpyInstance) => spy.mock.calls.filter((c) => String(c[0]).includes('conflicting property is set'));

let consoleError: jest.SpyInstance;

beforeEach(() => {
    consoleError = jest.spyOn(console, 'error');
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe('surface', () => {
    test('root is panelBg with centre text; header and cells use the border token', () => {
        render(<MonthGrid {...props([])}/>);
        const grid = screen.getByRole('grid', {name: 'February 2027'});
        expect(grid.style.background).toBe(sp.panelBg);
        expect(grid.style.color).toBe(sp.text);
        const cell = screen.getAllByRole('gridcell')[0];
        expect(cell.style.borderLeft).toBe(`1px solid ${sp.border}`);
        expect(cell.style.borderTop).toBe(`1px solid ${sp.border}`);
        expect(cell.style.padding).toBe(sp.space2);
        const headRow = screen.getAllByRole('row')[0];
        expect(headRow.style.borderBottom).toBe(`1px solid ${sp.border}`);
    });

    test('out-of-month day numbers use textSecondary and no cell dims', () => {
        render(<MonthGrid {...props([])}/>);
        const all = screen.getAllByRole('gridcell');
        expect(dayNumber('Monday, February 1, 2027').style.color).not.toBe(sp.textSecondary);
        expect(all[41].style.opacity).toBe('');
        expect(dayNumber('Sunday, March 14, 2027').style.color).toBe(sp.textSecondary);
    });
});

describe('today marker', () => {
    test('today is primary on primaryText; other days carry no fill', () => {
        render(<MonthGrid {...props([])}/>);
        const today = dayNumber('Wednesday, February 10, 2027');
        expect(today.style.background).toBe(sp.primary);
        expect(today.style.color).toBe(sp.primaryText);
        expect(today.style.fontSize).toBe(sp.fontSize12);
        const other = dayNumber('Tuesday, February 9, 2027');
        expect(other.style.background).toBe('');
        expect(other.style.color).toBe('');
    });

    test('moving today to another cell and out of the grid raises no style-collision warning', () => {
        const view = render(<MonthGrid {...props([])}/>);
        view.rerender(<MonthGrid {...props([], {now: utc(2027, 2, 11, 12)})}/>);
        expect(dayNumber('Thursday, February 11, 2027').style.background).toBe(sp.primary);
        expect(dayNumber('Wednesday, February 10, 2027').style.background).toBe('');
        view.rerender(<MonthGrid {...props([], {now: utc(2030, 1, 1)})}/>);
        expect(dayNumber('Thursday, February 11, 2027').style.background).toBe('');
        view.rerender(<MonthGrid {...props([])}/>);
        expect(collisions(consoleError)).toEqual([]);
    });
});

describe('chips (user colours unchanged)', () => {
    test('a timed chip keeps the calendar colour and uses chipText (was #fff)', () => {
        render(<MonthGrid {...props([ev('a', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10))])}/>);
        const chip = screen.getByRole('button', {name: /^a, /});
        expect(chip.style.background).toBe('rgb(18, 52, 86)');
        expect(chip.style.color).toBe(sp.chipText);
        expect(chip.style.color).not.toBe('rgb(255, 255, 255)');
        expect(chip.style.gap).toBe(sp.space4);
        expect(chip.style.padding).toBe(`0 ${sp.space4}`);
        expect(chip.style.fontSize).toBe(sp.fontSize12);
    });

    test('an all-day chip and a default-grey chip keep their data colour with chipText', () => {
        render(<MonthGrid {...props([ev('trip', utc(2027, 2, 2), utc(2027, 2, 4), {all_day: true}), ev('grey', utc(2027, 2, 12, 9), utc(2027, 2, 12, 10))])}/>);
        const trips = screen.getAllByRole('button', {name: 'trip, all day'});
        expect(trips.length).toBeGreaterThan(0);
        for (const t of trips) {
            expect(t.style.background).toBe('rgb(18, 52, 86)');
            expect(t.style.color).toBe(sp.chipText);
        }
        const grey = screen.getByRole('button', {name: /^grey, /});
        expect(grey.style.background).toBe('rgb(138, 138, 138)');
        expect(grey.style.color).toBe(sp.chipText);
    });

    test('the "+N more" link inherits the colour and uses fontSize12 / space4', () => {
        const many = Array.from({length: 8}, (_, i) => ev(`e${i}`, utc(2027, 2, 10, 8 + i), utc(2027, 2, 10, 9 + i)));
        render(<MonthGrid {...props(many)}/>);
        const more = screen.getByRole('button', {name: /^\+\d+ more$/});
        expect(more.style.color).toBe('inherit');
        expect(more.style.background).toBe('transparent');
        expect(more.style.fontSize).toBe(sp.fontSize12);
        expect(more.style.padding).toBe(`0 ${sp.space4}`);
    });

    test('keyboard focus moving between cells raises no style-collision warning', () => {
        render(<MonthGrid {...props([ev('a', utc(2027, 2, 10, 9), utc(2027, 2, 10, 10))])}/>);
        const cell = screen.getByRole('gridcell', {name: 'Wednesday, February 10, 2027'});
        act(() => cell.focus());
        fireEvent.keyDown(cell, {key: 'ArrowRight'});
        fireEvent.keyDown(document.activeElement as Element, {key: 'ArrowDown'});
        fireEvent.keyDown(document.activeElement as Element, {key: 'ArrowLeft'});
        expect(collisions(consoleError)).toEqual([]);
    });
});

describe('other-month dates (3b.8.15)', () => {
    test('no cell has opacity; only other-month day numbers use textSecondary; today keeps its style', () => {
        render(<MonthGrid {...props([ev('a', utc(2027, 3, 29, 9), utc(2027, 3, 29, 10))], {m: 4, now: utc(2027, 4, 10, 12)})}/>);
        const cells = screen.getAllByRole('gridcell');
        expect(cells).toHaveLength(42);
        cells.forEach((c) => expect(c.style.opacity).toBe(''));
        expect(dayNumber('Monday, March 29, 2027').style.color).toBe(sp.textSecondary);
        expect(dayNumber('Sunday, May 9, 2027').style.color).toBe(sp.textSecondary);
        expect(dayNumber('Thursday, April 15, 2027').style.color).not.toBe(sp.textSecondary);
        const today = dayNumber('Saturday, April 10, 2027');
        expect(today.style.background).toBe(sp.primary);
        expect(today.style.color).toBe(sp.primaryText);
        const chip = screen.getByRole('gridcell', {name: 'Monday, March 29, 2027'}).querySelector('button') as HTMLElement;
        expect(chip.style.opacity).toBe('');
    });
});

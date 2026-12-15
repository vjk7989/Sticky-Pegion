// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import TimeGrid, {HOUR_HEIGHT} from './time_grid';

import {dayBounds, daySegments, layoutColumns, weekDays} from '../calendar_layout';
import type {CalendarEvent} from '../types';

// The component formats with the default locale; pin it so the expected English labels do not depend on the machine.
// (Replaced directly, not with jest.spyOn, so a test can still spy on it to try another default.)
const RealDateTimeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = function(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new RealDateTimeFormat(locales ?? 'en-US', options);
} as unknown as typeof Intl.DateTimeFormat;

// Edge cases for the day/week time grid (H6.12, ADR-037, ADR-040).

// This jest environment has no PointerEvent or DragEvent: without them fireEvent drops clientX/clientY/button.
for (const [name, extra] of [['PointerEvent', 'pointerId'], ['DragEvent', '']] as const) {
    if (!(name in window)) {
        Object.defineProperty(window, name, {
            configurable: true,
            value: class extends MouseEvent {
                pointerId: number;

                constructor(type: string, init: MouseEventInit & {pointerId?: number} = {}) {
                    super(type, init);
                    this.pointerId = extra ? (init.pointerId ?? 0) : 0;
                }
            },
        });
    }
}

const MIN = 60000;
const HOUR = 60 * MIN;
const PX = HOUR_HEIGHT / 60; // px per minute
const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);
const NY = 'America/New_York';
const KTM = 'Asia/Kathmandu';
const LHI = 'Australia/Lord_Howe';

const ev = (id: string, startAt: number, endAt: number, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c', team_id: 't', title: id, description: '', location: '', start_at: startAt, end_at: endAt, all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

const WEEK = weekDays(utc(2027, 2, 3), 'UTC'); // Mon Feb 1 .. Sun Feb 7
const DAY = [WEEK[2]]; // Wed Feb 3

type Occ = {event_id: string; start_at: number; end_at: number};

function build(events: CalendarEvent[], days: number[], tz = 'UTC', occs?: Occ[]) {
    const byId = Object.fromEntries(events.map((e) => [e.id, e]));
    const list = occs ?? events.map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at}));
    const {segments, allDay} = daySegments(list, byId, days, tz);
    return {eventsById: byId, segments: layoutColumns(segments), allDay};
}

type Over = Partial<React.ComponentProps<typeof TimeGrid>>;

function mount(events: CalendarEvent[], days: number[], over: Over = {}, tz = 'UTC', occs?: Occ[]) {
    const handlers = {onCreateRange: jest.fn(), onMove: jest.fn(), onOpen: jest.fn(), onDropIssue: jest.fn()};
    const view = render(
        <TimeGrid
            days={days}
            tz={tz}
            {...build(events, days, tz, occs)}
            colorOf={() => '#123456'}
            editable={() => true}
            now={0}
            {...handlers}
            {...over}
        />,
    );
    return {...handlers, ...view};
}

let colsWidth = 100;

beforeEach(() => {
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function(this: Element) {
        const w = this.getAttribute('data-testid') === 'tg-columns' ? colsWidth : 0;
        return {left: 0, top: 0, right: w, bottom: 24 * HOUR_HEIGHT, width: w, height: 24 * HOUR_HEIGHT, x: 0, y: 0, toJSON: () => ({})} as DOMRect;
    });
    colsWidth = 100;
});

afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
});

const down = (el: Element, x: number, y: number, pointerId = 1) => fireEvent.pointerDown(el, {clientX: x, clientY: y, button: 0, pointerId});
const moveTo = (x: number, y: number, pointerId = 1) => fireEvent.pointerMove(window, {clientX: x, clientY: y, pointerId});
const up = (x: number, y: number, pointerId = 1) => fireEvent.pointerUp(window, {clientX: x, clientY: y, pointerId});
const yAt = (minutes: number) => minutes * PX;
const block = (id: string) => screen.getByRole('button', {name: new RegExp(`^${id}, `)});
const removedTypes = (spy: jest.SpyInstance) => spy.mock.calls.map((c) => c[0]);
const DRAG_TYPES = ['pointermove', 'pointerup', 'pointercancel', 'keydown'];

describe('creating a range: edges', () => {
    test('dragging upwards to an off-grid point normalizes and snaps the range', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(600)); // 10:00
        moveTo(50, yAt(547)); // 09:07 snaps to 09:00
        const g = screen.getByTestId('tg-ghost');
        expect(g.style.top).toBe(`${yAt(540)}px`);
        expect(g.style.height).toBe(`${yAt(60)}px`);
        up(50, yAt(547));
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 3, 9), utc(2027, 2, 3, 10));
    });

    test('dragging past the bottom of the last week column clamps to the next midnight', () => {
        colsWidth = 700;
        const m = mount([], WEEK);
        down(screen.getByTestId('tg-day-6'), 650, yAt(1380)); // Sun 23:00
        moveTo(650, yAt(1600));
        const g = screen.getByTestId('tg-ghost');
        expect(g.style.top).toBe(`${yAt(1380)}px`);
        expect(g.style.height).toBe(`${yAt(60)}px`);
        up(650, yAt(5000));
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 7, 23), utc(2027, 2, 8));
    });

    test('dragging above the top clamps to the day start', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(120));
        moveTo(50, -500);
        up(50, -500);
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 3), utc(2027, 2, 3, 2));
    });

    test('dragging sideways into other columns keeps the range in the pressed column', () => {
        colsWidth = 700;
        const m = mount([], WEEK);
        down(screen.getByTestId('tg-day-1'), 150, yAt(600));
        moveTo(550, yAt(720));
        expect(within(screen.getByTestId('tg-day-1')).getByTestId('tg-ghost')).toBeTruthy();
        expect(within(screen.getByTestId('tg-day-5')).queryByTestId('tg-ghost')).toBeNull();
        up(-900, yAt(720)); // released left of the grid
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 2, 10), utc(2027, 2, 2, 12));
    });

    test('3 px of movement is still a click (30 minutes)', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(600));
        moveTo(53, yAt(600) + 3);
        expect(screen.queryByTestId('tg-ghost')).toBeNull();
        up(53, yAt(600) + 3);
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 3, 10), utc(2027, 2, 3, 10, 30));
    });

    test('exactly 4 px of vertical movement is a drag (minimum 15 minutes)', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(600));
        moveTo(50, yAt(600) + 4);
        expect(screen.getByTestId('tg-ghost')).toBeTruthy();
        up(50, yAt(600) + 4);
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 3, 10), utc(2027, 2, 3, 10, 15));
    });

    test('exactly 4 px of horizontal movement is a drag', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(600));
        up(54, yAt(600));
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 3, 10), utc(2027, 2, 3, 10, 15));
    });

    test('a click at 23:45 creates 30 minutes that run into the next day', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(1425));
        up(50, yAt(1425));
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 3, 23, 45), utc(2027, 2, 4, 0, 15));
    });

    test('a click in the last 7.5 minutes of a column creates a range that starts inside that day', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(1435)); // 23:55 rounds up to 24:00
        up(50, yAt(1435));
        const [start] = m.onCreateRange.mock.calls[0];
        expect(start).toBeLessThan(utc(2027, 2, 4));
    });

    test('a right-button press on a block neither drags it nor creates a range', () => {
        const m = mount([ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], DAY);
        fireEvent.pointerDown(block('a'), {clientX: 50, clientY: yAt(550), button: 2, pointerId: 1});
        moveTo(50, yAt(700));
        expect(screen.queryByTestId('tg-ghost')).toBeNull();
        up(50, yAt(700));
        expect(m.onMove).not.toHaveBeenCalled();
        expect(m.onCreateRange).not.toHaveBeenCalled();
    });

    test('moves of a second pointer during a drag are ignored', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(600), 1);
        moveTo(50, yAt(720), 2);
        expect(screen.queryByTestId('tg-ghost')).toBeNull();
        up(50, yAt(600), 1);
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 3, 10), utc(2027, 2, 3, 10, 30));
    });

    test('pointercancel ends the drag with no callback and removes the listeners', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(600));
        moveTo(50, yAt(700));
        expect(screen.getByTestId('tg-ghost')).toBeTruthy();
        const spy = jest.spyOn(window, 'removeEventListener');
        fireEvent.pointerCancel(window, {pointerId: 1});
        expect(screen.queryByTestId('tg-ghost')).toBeNull();
        expect(removedTypes(spy)).toEqual(expect.arrayContaining(DRAG_TYPES));
        up(50, yAt(700));
        expect(m.onCreateRange).not.toHaveBeenCalled();
    });
});

describe('moving: edges', () => {
    const a = ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10));

    test('a drag past the threshold that snaps back to the same spot calls nothing', () => {
        const m = mount([a], DAY);
        down(block('a'), 50, yAt(550));
        moveTo(50, yAt(550) + 5); // +6 min snaps back to 09:00
        expect(screen.getAllByTestId('tg-ghost')).toHaveLength(1);
        up(50, yAt(550) + 5);
        expect(m.onMove).not.toHaveBeenCalled();
    });

    test('an off-grid event moved a few minutes snaps to the grid and keeps its length', () => {
        const o = ev('o', utc(2027, 2, 3, 9, 7), utc(2027, 2, 3, 9, 52));
        const m = mount([o], DAY);
        down(block('o'), 50, yAt(560));
        up(50, yAt(560) + 5); // 09:13 snaps to 09:15
        expect(m.onMove).toHaveBeenCalledWith('o', utc(2027, 2, 3, 9, 15), utc(2027, 2, 3, 10));
    });

    test('moving across several days keeps a cross-midnight duration exact', () => {
        colsWidth = 700;
        const x = ev('x', utc(2027, 2, 1, 23), utc(2027, 2, 2, 1));
        const m = mount([x], WEEK);
        down(screen.getAllByRole('button', {name: /^x, /})[0], 50, yAt(1400));
        up(350, yAt(1400));
        expect(m.onMove).toHaveBeenCalledWith('x', utc(2027, 2, 4, 23), utc(2027, 2, 5, 1));
    });

    test('moving onto the spring-forward day keeps the wall time and the absolute duration', () => {
        colsWidth = 700;
        const week = weekDays(utc(2027, 3, 10, 12), NY); // Mon Mar 8 .. Sun Mar 14
        const e = ev('a', utc(2027, 3, 13, 15), utc(2027, 3, 13, 16, 30)); // Sat 10:00-11:30 EST
        const m = mount([e], week, {}, NY);
        expect(block('a').parentElement).toBe(screen.getByTestId('tg-day-5'));
        down(block('a'), 550, yAt(610));
        up(650, yAt(610));
        expect(m.onMove).toHaveBeenCalledWith('a', utc(2027, 3, 14, 14), utc(2027, 3, 14, 15, 30)); // Sun 10:00-11:30 EDT
    });

    test('an event clipped at the day start moves whole by the delta', () => {
        const x = ev('x', utc(2027, 2, 2, 22), utc(2027, 2, 3, 2));
        const m = mount([x], DAY);
        expect(block('x').style.top).toBe('0px');
        down(block('x'), 50, yAt(60));
        moveTo(50, yAt(120));
        const g = screen.getByTestId('tg-ghost');
        expect(g.style.top).toBe('0px');
        expect(g.style.height).toBe(`${yAt(180)}px`);
        up(50, yAt(120));
        expect(m.onMove).toHaveBeenCalledWith('x', utc(2027, 2, 2, 23), utc(2027, 2, 3, 3));
    });

    test('grabbing the second segment of a cross-midnight event moves the whole event; the ghost splits', () => {
        colsWidth = 700;
        const x = ev('x', utc(2027, 2, 2, 23), utc(2027, 2, 3, 1));
        const m = mount([x], WEEK);
        const segs = screen.getAllByRole('button', {name: /^x, /});
        expect(segs).toHaveLength(2);
        const second = segs.find((s) => s.parentElement === screen.getByTestId('tg-day-2'))!;
        down(second, 250, yAt(30));
        moveTo(350, yAt(60));
        expect(within(screen.getByTestId('tg-day-2')).getAllByTestId('tg-ghost')).toHaveLength(1);
        expect(within(screen.getByTestId('tg-day-3')).getAllByTestId('tg-ghost')).toHaveLength(1);
        up(350, yAt(60));
        expect(m.onMove).toHaveBeenCalledWith('x', utc(2027, 2, 3, 23, 30), utc(2027, 2, 4, 1, 30));
    });

    test('moving into the spring-forward gap lands after the gap', () => {
        const day = dayBounds(2027, 3, 14, NY);
        const e = ev('a', utc(2027, 3, 14, 5, 30), utc(2027, 3, 14, 6, 30)); // 00:30-01:30 EST
        const m = mount([e], [day.start], {}, NY);
        down(block('a'), 50, yAt(40));
        up(50, yAt(160)); // +120 wall minutes: 02:30 does not exist
        expect(m.onMove).toHaveBeenCalledWith('a', utc(2027, 3, 14, 7, 30), utc(2027, 3, 14, 8, 30)); // 03:30 EDT
    });

    test('Esc mid-move restores the block, removes the listeners and calls nothing', () => {
        const m = mount([a], DAY);
        down(block('a'), 50, yAt(550));
        moveTo(50, yAt(700));
        expect(block('a').style.opacity).toBe('0.4');
        fireEvent.keyDown(window, {key: 'Enter'}); // another key does not cancel
        expect(screen.getByTestId('tg-ghost')).toBeTruthy();
        const spy = jest.spyOn(window, 'removeEventListener');
        fireEvent.keyDown(window, {key: 'Escape'});
        expect(screen.queryByTestId('tg-ghost')).toBeNull();
        expect(block('a').style.opacity).toBe('1');
        expect(removedTypes(spy)).toEqual(expect.arrayContaining(DRAG_TYPES));
        moveTo(50, yAt(800));
        up(50, yAt(800));
        expect(screen.queryByTestId('tg-ghost')).toBeNull();
        expect(m.onMove).not.toHaveBeenCalled();
    });

    test('pointerup removes the listeners', () => {
        const m = mount([a], DAY);
        down(block('a'), 50, yAt(550));
        moveTo(50, yAt(700));
        const spy = jest.spyOn(window, 'removeEventListener');
        up(50, yAt(700));
        expect(removedTypes(spy)).toEqual(expect.arrayContaining(DRAG_TYPES));
        expect(m.onMove).toHaveBeenCalledTimes(1);
        up(50, yAt(900));
        expect(m.onMove).toHaveBeenCalledTimes(1);
    });

    test('unmounting mid-move removes the listeners and no leaked handler fires', () => {
        const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
        const m = mount([a], DAY);
        down(block('a'), 50, yAt(550));
        moveTo(50, yAt(700));
        const spy = jest.spyOn(window, 'removeEventListener');
        m.unmount();
        expect(removedTypes(spy)).toEqual(expect.arrayContaining(DRAG_TYPES));
        moveTo(50, yAt(800));
        fireEvent.keyDown(window, {key: 'Escape'});
        up(50, yAt(800));
        expect(m.onMove).not.toHaveBeenCalled();
        expect(errors).not.toHaveBeenCalled();
    });
});

describe('resizing: edges', () => {
    const a = ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10));

    test('dragging the handle far above the start clamps the end to start + 15 minutes', () => {
        const m = mount([a], DAY);
        down(screen.getByTestId('tg-resize-a'), 50, yAt(598));
        up(50, -2000);
        expect(m.onMove).toHaveBeenCalledWith('a', a.start_at, utc(2027, 2, 3, 9, 15));
    });

    test('resizing past midnight in the week view extends into the next day', () => {
        colsWidth = 700;
        const e = ev('a', utc(2027, 2, 3, 22), utc(2027, 2, 3, 23));
        const m = mount([e], WEEK);
        down(screen.getByTestId('tg-resize-a'), 250, yAt(1378));
        moveTo(250, yAt(1528)); // +150 min
        expect(within(screen.getByTestId('tg-day-2')).getAllByTestId('tg-ghost')).toHaveLength(1);
        expect(within(screen.getByTestId('tg-day-3')).getAllByTestId('tg-ghost')).toHaveLength(1);
        up(250, yAt(1528));
        expect(m.onMove).toHaveBeenCalledWith('a', e.start_at, utc(2027, 2, 4, 1, 30));
    });

    test('the handle is only on the last segment of a cross-midnight event', () => {
        colsWidth = 700;
        mount([ev('x', utc(2027, 2, 2, 23), utc(2027, 2, 3, 1))], WEEK);
        const handles = screen.getAllByTestId('tg-resize-x');
        expect(handles).toHaveLength(1);
        expect(handles[0].closest('[data-testid^="tg-day-"]')).toBe(screen.getByTestId('tg-day-2'));
    });

    test('no handle in a day view where the event runs past the day', () => {
        mount([ev('x', utc(2027, 2, 3, 23), utc(2027, 2, 4, 1))], DAY);
        expect(screen.queryByTestId('tg-resize-x')).toBeNull();
    });

    test('no handle on recurring or non-editable events', () => {
        mount([ev('r', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10), {rrule: 'FREQ=DAILY'}), ev('n', utc(2027, 2, 3, 12), utc(2027, 2, 3, 13))], DAY, {editable: (id) => id !== 'n'});
        expect(screen.queryByTestId('tg-resize-r')).toBeNull();
        expect(screen.queryByTestId('tg-resize-n')).toBeNull();
    });

    test('resizing does not open the event', () => {
        const m = mount([a], DAY);
        down(screen.getByTestId('tg-resize-a'), 50, yAt(598));
        moveTo(50, yAt(658));
        up(50, yAt(658));
        fireEvent.click(screen.getByTestId('tg-resize-a'), {detail: 1}); // a pointer click: keyboard clicks (detail 0) are never swallowed
        expect(m.onMove).toHaveBeenCalledWith('a', a.start_at, utc(2027, 2, 3, 11));
        expect(m.onOpen).not.toHaveBeenCalled();
        expect(m.onCreateRange).not.toHaveBeenCalled();
    });
});

describe('click suppression', () => {
    const a = ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10));
    const b = ev('b', utc(2027, 2, 3, 13), utc(2027, 2, 3, 14));

    test('after a drag released over another block, a genuine click on any block opens it', () => {
        const m = mount([a, b], DAY);
        down(block('a'), 50, yAt(550));
        moveTo(50, yAt(800));
        up(50, yAt(800)); // the browser sends this click to the common ancestor, not to a block
        fireEvent.click(screen.getByTestId('tg-day-0'));
        down(block('b'), 50, yAt(800));
        up(50, yAt(800));
        fireEvent.click(block('b'));
        expect(m.onOpen).toHaveBeenCalledWith('b', b.start_at);
        expect(m.onMove).toHaveBeenCalledTimes(1);
    });

    test('a keyboard Enter right after a drag on empty space opens the focused block', async () => {
        const user = userEvent.setup();
        const m = mount([a], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(1200));
        moveTo(50, yAt(1260));
        up(50, yAt(1260)); // click lands on the column, not on a block
        expect(m.onCreateRange).toHaveBeenCalledTimes(1);
        block('a').focus();
        await user.keyboard('{Enter}');
        expect(m.onOpen).toHaveBeenCalledWith('a', a.start_at);
    });
});

describe('daylight saving and odd offsets', () => {
    test('2027-03-14 New York: an event at 03:30 EDT sits at the 03:30 row', () => {
        const day = dayBounds(2027, 3, 14, NY);
        mount([ev('a', utc(2027, 3, 14, 7, 30), utc(2027, 3, 14, 8, 30))], [day.start], {}, NY);
        expect(block('a').style.top).toBe(`${3.5 * HOUR_HEIGHT}px`);
        expect(block('a').style.height).toBe(`${HOUR_HEIGHT}px`);
    });

    test('2027-11-07 New York: 01:30 EDT and 01:30 EST both render at the same row', () => {
        const day = dayBounds(2027, 11, 7, NY);
        mount([
            ev('edt', utc(2027, 11, 7, 5, 30), utc(2027, 11, 7, 6)),
            ev('est', utc(2027, 11, 7, 6, 30), utc(2027, 11, 7, 7)),
        ], [day.start], {}, NY);
        expect(block('edt').style.top).toBe(`${yAt(90)}px`);
        expect(block('est').style.top).toBe(`${yAt(90)}px`);
        expect(block('edt').getAttribute('aria-label')).toMatch(/1:30\sAM to 1:00\sAM$/);
        expect(block('est').getAttribute('aria-label')).toMatch(/1:30\sAM to 2:00\sAM$/);
    });

    test('2027-11-07 New York: moving the 01:30 EST event by +15 wall minutes takes the earlier 01:45 (ADR-037)', () => {
        const day = dayBounds(2027, 11, 7, NY);
        const e = ev('est', utc(2027, 11, 7, 6, 30), utc(2027, 11, 7, 7));
        const m = mount([e], [day.start], {}, NY);
        down(block('est'), 50, yAt(95));
        up(50, yAt(110));

        // Pinned current behavior: the ambiguous 01:45 resolves to EDT, 45 minutes before the original instant.
        expect(m.onMove).toHaveBeenCalledWith('est', utc(2027, 11, 7, 5, 45), utc(2027, 11, 7, 6, 15));
    });

    test('Kathmandu (+05:45): blocks, clicks and the now-line use local quarter hours', () => {
        const day = dayBounds(2027, 2, 3, KTM);
        const m = mount([ev('a', utc(2027, 2, 3, 3, 15), utc(2027, 2, 3, 4, 15))], [day.start], {now: utc(2027, 2, 3, 3, 15)}, KTM);
        expect(block('a').style.top).toBe(`${yAt(540)}px`);
        expect(block('a').style.height).toBe(`${yAt(60)}px`);
        expect(screen.getByTestId('tg-now').style.top).toBe(`${yAt(540)}px`);
        down(screen.getByTestId('tg-day-0'), 50, yAt(728)); // 12:08 local
        up(50, yAt(728));
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 3, 6, 15), utc(2027, 2, 3, 6, 45)); // 12:00-12:30 local: a press floors to its slot
    });

    test('Lord Howe spring-forward (02:00 -> 02:30): a block after the gap sits at its wall time; a click in the gap moves forward', () => {
        const day = dayBounds(2027, 10, 3, LHI);
        expect(day.end - day.start).toBe(23.5 * HOUR);
        const m = mount([ev('a', utc(2027, 10, 2, 16), utc(2027, 10, 2, 17))], [day.start], {}, LHI); // 03:00-04:00 +11
        expect(block('a').style.top).toBe(`${yAt(180)}px`);
        down(screen.getByTestId('tg-day-0'), 50, yAt(135)); // 02:15 does not exist
        up(50, yAt(135));
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 10, 2, 15, 45), utc(2027, 10, 2, 16, 15)); // 02:45 +11
    });

    test('Lord Howe fall-back (02:00 -> 01:30): a block to the end of the 24.5-hour day reaches the bottom', () => {
        const day = dayBounds(2027, 4, 4, LHI);
        expect(day.end - day.start).toBe(24.5 * HOUR);
        mount([ev('a', day.end - HOUR, day.end)], [day.start], {}, LHI);
        const b = block('a');
        expect(b.style.top).toBe(`${yAt(23 * 60)}px`);
        expect(parseFloat(b.style.top) + parseFloat(b.style.height)).toBeCloseTo(24 * HOUR_HEIGHT);
    });
});

describe('all-day row: edges', () => {
    test('chips clipped at the week edges span from the first and to the last column', () => {
        colsWidth = 700;
        mount([
            ev('before', utc(2027, 1, 30), utc(2027, 2, 3), {all_day: true}),
            ev('after', utc(2027, 2, 6), utc(2027, 2, 10), {all_day: true}),
        ], WEEK);
        expect(screen.getByRole('button', {name: 'before'}).getAttribute('style')).toContain('grid-column: 1 / 3');
        expect(screen.getByRole('button', {name: 'after'}).getAttribute('style')).toContain('grid-column: 6 / 8');
    });

    test('a recurring all-day chip opens with its occurrence start and is not draggable', () => {
        colsWidth = 700;
        const r = ev('r', utc(2027, 1, 7), utc(2027, 1, 8), {all_day: true, rrule: 'FREQ=WEEKLY'});
        const m = mount([r], WEEK, {}, 'UTC', [{event_id: 'r', start_at: utc(2027, 2, 4), end_at: utc(2027, 2, 5)}]);
        const chip = screen.getByRole('button', {name: 'r'});
        expect(chip.getAttribute('style')).toContain('grid-column: 4 / 5');
        down(chip, 350, 5);
        moveTo(450, 200);
        expect(screen.queryByTestId('tg-ghost')).toBeNull();
        up(450, 200);
        expect(m.onMove).not.toHaveBeenCalled();
        expect(m.onCreateRange).not.toHaveBeenCalled();
        fireEvent.click(chip);
        expect(m.onOpen).toHaveBeenCalledWith('r', utc(2027, 2, 4));
    });
});

describe('dropping issues: edges', () => {
    const dt = (types: string[], data = 'issue-1') => ({dataTransfer: {types, getData: (t: string) => (t === 'application/x-wb-issue' ? data : '')}});

    test('a drop of the wrong type is not accepted (no preventDefault)', () => {
        const m = mount([], DAY);
        const data: Record<string, string> = {'text/plain': 'issue-1', 'text/uri-list': 'http://x/issue-1'}; // like a real DataTransfer: '' for absent types
        const transfer = {types: Object.keys(data), getData: (t: string) => data[t] ?? ''};
        expect(fireEvent.drop(screen.getByTestId('tg-day-0'), {dataTransfer: transfer, clientX: 50, clientY: 100})).toBe(true);
        expect(fireEvent.dragOver(screen.getByTestId('tg-day-0'), {dataTransfer: transfer})).toBe(true);
        expect(m.onDropIssue).not.toHaveBeenCalled();
    });

    test('without onDropIssue a drop of the issue type is not accepted', () => {
        mount([], DAY, {onDropIssue: undefined});
        expect(fireEvent.drop(screen.getByTestId('tg-day-0'), {...dt(['application/x-wb-issue']), clientX: 50, clientY: 100})).toBe(true);
    });

    test('an empty issue id is not passed to the callback', () => {
        const m = mount([], DAY);
        expect(fireEvent.drop(screen.getByTestId('tg-day-0'), {...dt(['application/x-wb-issue'], ''), clientX: 50, clientY: 100})).toBe(true);
        expect(m.onDropIssue).not.toHaveBeenCalled();
    });

    test('the drop position snaps to 15 minutes, clamped inside the column', () => {
        const m = mount([], DAY);
        expect(fireEvent.drop(screen.getByTestId('tg-day-0'), {...dt(['application/x-wb-issue']), clientX: 50, clientY: yAt(552.4)})).toBe(false);
        expect(m.onDropIssue).toHaveBeenLastCalledWith('issue-1', utc(2027, 2, 3, 9, 15));
        fireEvent.drop(screen.getByTestId('tg-day-0'), {...dt(['application/x-wb-issue']), clientX: 50, clientY: -40});
        expect(m.onDropIssue).toHaveBeenLastCalledWith('issue-1', utc(2027, 2, 3));
    });

    test('a drop on an event block lands on the column underneath', () => {
        colsWidth = 700;
        const m = mount([ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], WEEK);
        expect(fireEvent.drop(block('a'), {...dt(['application/x-wb-issue']), clientX: 250, clientY: yAt(570)})).toBe(false);
        expect(m.onDropIssue).toHaveBeenCalledWith('issue-1', utc(2027, 2, 3, 9, 30));
        expect(m.onOpen).not.toHaveBeenCalled();
    });
});

describe('now-line: edges', () => {
    test('is hidden at the exclusive end of the visible week and shown at its first instant', () => {
        colsWidth = 700;
        const m = mount([], WEEK, {now: utc(2027, 2, 8)});
        expect(screen.queryByTestId('tg-now')).toBeNull();
        m.rerender(
            <TimeGrid
                days={WEEK}
                tz='UTC'
                {...build([], WEEK)}
                colorOf={() => '#123456'}
                editable={() => true}
                onCreateRange={m.onCreateRange}
                onMove={m.onMove}
                onOpen={m.onOpen}
                now={utc(2027, 2, 1)}
            />,
        );
        const line = screen.getByTestId('tg-now');
        expect(line.parentElement).toBe(screen.getByTestId('tg-day-0'));
        expect(line.style.top).toBe('0px');
    });

    test('is positioned in the user zone, not the browser zone', () => {
        colsWidth = 700;
        const week = weekDays(utc(2027, 2, 3, 12), NY);
        mount([], week, {now: utc(2027, 2, 3, 3)}, NY); // Tue Feb 2 22:00 EST
        const line = screen.getByTestId('tg-now');
        expect(line.parentElement).toBe(screen.getByTestId('tg-day-1'));
        expect(line.style.top).toBe(`${yAt(22 * 60)}px`);
    });

    test('ticks each minute without now, and the timer is cleared on unmount', () => {
        jest.useFakeTimers();
        jest.setSystemTime(utc(2027, 2, 3, 9));
        const clear = jest.spyOn(global, 'clearInterval');
        const m = mount([], DAY, {now: undefined});
        expect(screen.getByTestId('tg-now').style.top).toBe(`${yAt(540)}px`);
        act(() => {
            jest.advanceTimersByTime(60000);
        });
        expect(screen.getByTestId('tg-now').style.top).toBe(`${yAt(541)}px`);
        expect(jest.getTimerCount()).toBe(1);
        m.unmount();
        expect(clear).toHaveBeenCalled();
        expect(jest.getTimerCount()).toBe(0);
    });

    test('sets no timer when now is passed', () => {
        jest.useFakeTimers();
        mount([], DAY, {now: utc(2027, 2, 3, 9)});
        expect(jest.getTimerCount()).toBe(0);
    });
});

describe('accessibility and robustness', () => {
    test('the aria-label has the title and the time range in the user zone', () => {
        const day = dayBounds(2027, 2, 3, NY);
        mount([ev('Standup', utc(2027, 2, 3, 14), utc(2027, 2, 3, 15, 30))], [day.start], {}, NY);
        expect(block('Standup').getAttribute('aria-label')).toMatch(/^Standup, 9:00\sAM to 10:30\sAM$/);
    });

    test('a title with an <img onerror> renders as text', () => {
        const title = '<img src=x onerror="window.tgPwned=1">';
        const {container} = mount([ev('h', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10), {title})], DAY);
        expect(container.querySelector('img')).toBeNull();
        expect(screen.getByText(title)).toBeTruthy();
        expect((window as unknown as {tgPwned?: number}).tgPwned).toBeUndefined();
    });

    test('a very long title renders', () => {
        const title = 'x'.repeat(5000);
        mount([ev('l', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10), {title})], DAY);
        expect(screen.getByText(title).textContent).toHaveLength(5000);
    });

    test('empty days render without crashing', () => {
        const m = mount([], [], {now: undefined});
        expect(screen.queryByTestId('tg-day-0')).toBeNull();
        expect(screen.getAllByText(/^\d\d:00$/)).toHaveLength(24);
        fireEvent.pointerDown(screen.getByTestId('tg-columns'), {clientX: 0, clientY: 0, button: 0, pointerId: 1});
        expect(m.onCreateRange).not.toHaveBeenCalled();
    });
});

describe('scale', () => {
    test('300 segments over 7 days render in under 1 s', () => {
        colsWidth = 700;
        const events = Array.from({length: 300}, (_, i) => {
            const start = WEEK[i % 7] + (((i * 37) % (22 * 60)) * MIN);
            return ev(`e${i}`, start, start + ((30 + ((i % 4) * 15)) * MIN));
        });
        const props = build(events, WEEK);
        expect(props.segments).toHaveLength(300);
        const t0 = performance.now();
        render(
            <TimeGrid
                days={WEEK}
                tz='UTC'
                {...props}
                colorOf={() => '#123456'}
                editable={() => true}
                onCreateRange={jest.fn()}
                onMove={jest.fn()}
                onOpen={jest.fn()}
                now={0}
            />,
        );
        expect(performance.now() - t0).toBeLessThan(1000);
        expect(screen.getByTestId('tg-columns').querySelectorAll('button')).toHaveLength(300);
    });
});

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen} from '@testing-library/react';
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

const HOUR = 3600000;
const PX = HOUR_HEIGHT / 60; // px per minute
const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);

const ev = (id: string, startAt: number, endAt: number, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c', team_id: 't', title: id, description: '', location: '', start_at: startAt, end_at: endAt, all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

const WEEK = weekDays(utc(2027, 2, 3), 'UTC'); // Mon Feb 1 .. Sun Feb 7
const DAY = [WEEK[2]]; // Wed Feb 3

function build(events: CalendarEvent[], days: number[], tz = 'UTC') {
    const byId = Object.fromEntries(events.map((e) => [e.id, e]));
    const {segments, allDay} = daySegments(events.map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at})), byId, days, tz);
    return {eventsById: byId, segments: layoutColumns(segments), allDay};
}

type Over = Partial<React.ComponentProps<typeof TimeGrid>>;

function mount(events: CalendarEvent[], days: number[], over: Over = {}, tz = 'UTC') {
    const handlers = {onCreateRange: jest.fn(), onMove: jest.fn(), onOpen: jest.fn(), onDropIssue: jest.fn()};
    const view = render(
        <TimeGrid
            days={days}
            tz={tz}
            {...build(events, days, tz)}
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
});

const down = (el: Element, x: number, y: number) => fireEvent.pointerDown(el, {clientX: x, clientY: y, button: 0, pointerId: 1});
const moveTo = (x: number, y: number) => fireEvent.pointerMove(window, {clientX: x, clientY: y, pointerId: 1});
const up = (x: number, y: number) => fireEvent.pointerUp(window, {clientX: x, clientY: y, pointerId: 1});
const yAt = (minutes: number) => minutes * PX;
const px = (el: HTMLElement, prop: 'top' | 'height' | 'left' | 'width') => el.style[prop];

describe('layout', () => {
    test('positions a block by its wall-clock minutes and spans its duration', () => {
        mount([ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], DAY);
        const b = screen.getByRole('button', {name: /^a, /});
        expect(px(b, 'top')).toBe(`${yAt(540)}px`);
        expect(px(b, 'height')).toBe(`${yAt(60)}px`);
        expect(px(b, 'left')).toBe('0%');
        expect(px(b, 'width')).toBe('100%');
        expect(b.style.background).toBe('rgb(18, 52, 86)');
    });

    test('overlapping blocks share the width by column', () => {
        mount([ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10)), ev('b', utc(2027, 2, 3, 9, 30), utc(2027, 2, 3, 10, 30)), ev('c', utc(2027, 2, 3, 10), utc(2027, 2, 3, 11))], DAY);
        const a = screen.getByRole('button', {name: /^a, /});
        const b = screen.getByRole('button', {name: /^b, /});
        const c = screen.getByRole('button', {name: /^c, /});
        expect([px(a, 'left'), px(a, 'width')]).toEqual(['0%', '50%']);
        expect([px(b, 'left'), px(b, 'width')]).toEqual(['50%', '50%']);
        expect([px(c, 'left'), px(c, 'width')]).toEqual(['0%', '50%']);
    });

    test('a 5-minute event is drawn 15 minutes tall', () => {
        mount([ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 9, 5))], DAY);
        expect(px(screen.getByRole('button', {name: /^a, /}), 'height')).toBe(`${yAt(15)}px`);
    });

    test('an event ending at midnight reaches the bottom of the day', () => {
        mount([ev('a', utc(2027, 2, 3, 23), utc(2027, 2, 4))], DAY);
        const b = screen.getByRole('button', {name: /^a, /});
        expect(parseFloat(px(b, 'top')) + parseFloat(px(b, 'height'))).toBeCloseTo(24 * HOUR_HEIGHT);
    });

    test('an event over midnight appears on both days of the week view, clipped', () => {
        colsWidth = 700;
        mount([ev('a', utc(2027, 2, 3, 22), utc(2027, 2, 4, 2))], WEEK);
        const blocks = screen.getAllByRole('button', {name: /^a, /});
        expect(blocks).toHaveLength(2);
        expect(blocks[0].parentElement).toBe(screen.getByTestId('tg-day-2'));
        expect(blocks[1].parentElement).toBe(screen.getByTestId('tg-day-3'));
        expect(px(blocks[1], 'top')).toBe('0px');
        expect(px(blocks[1], 'height')).toBe(`${yAt(120)}px`);
    });

    test('the day view has one column and the week view seven, with day labels in the zone', () => {
        const one = mount([], DAY);
        expect(screen.getAllByTestId(/^tg-day-/)).toHaveLength(1);
        expect(screen.getByText('Wed, Feb 3')).toBeTruthy();
        one.unmount();
        mount([], WEEK);
        expect(screen.getAllByTestId(/^tg-day-/)).toHaveLength(7);
        expect(screen.getByText('Mon, Feb 1')).toBeTruthy();
        expect(screen.getByText('Sun, Feb 7')).toBeTruthy();
    });

    test('has 24 hour labels and scrolls to 08:00 on mount', () => {
        mount([], DAY);
        expect(screen.getByText('00:00')).toBeTruthy();
        expect(screen.getByText('23:00')).toBeTruthy();
        expect(screen.getByTestId('tg-scroller').scrollTop).toBe(8 * HOUR_HEIGHT);
    });

    test('an HTML title renders as text', () => {
        const title = '<img src=x onerror=alert(1)>';
        const {container} = mount([ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10), {title})], DAY);
        expect(screen.getByText(title)).toBeTruthy();
        expect(container.querySelector('img')).toBeNull();
        expect(screen.getByRole('button', {name: new RegExp(`^${title.replace(/[()]/g, '.')}`)})).toBeTruthy();
    });

    test('the aria-label has the title and the time range in the zone', () => {
        mount([ev('Standup', utc(2027, 2, 3, 14), utc(2027, 2, 3, 15, 30))], [dayBounds(2027, 2, 3, 'America/New_York').start], {}, 'America/New_York');
        expect(screen.getByRole('button', {name: 'Standup, 9:00 AM to 10:30 AM'})).toBeTruthy();
    });
});

describe('all-day row', () => {
    test('is absent without all-day items', () => {
        mount([ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], DAY);
        expect(screen.queryByTestId('tg-allday')).toBeNull();
    });

    test('chips span their days; a click opens them', () => {
        colsWidth = 700;
        const e = ev('trip', utc(2027, 2, 2), utc(2027, 2, 5), {all_day: true});
        const m = mount([e], WEEK);
        const chip = screen.getByRole('button', {name: 'trip'});
        expect(chip.getAttribute('style')).toContain('grid-column: 2 / 5');
        fireEvent.click(chip);
        expect(m.onOpen).toHaveBeenCalledWith('trip', e.start_at);
    });

    test('a timed event of 24 hours or more goes to the row, not the grid', () => {
        mount([ev('long', utc(2027, 2, 3, 12), utc(2027, 2, 4, 12))], DAY);
        expect(screen.getByTestId('tg-allday')).toBeTruthy();
        expect(screen.getByTestId('tg-day-0').querySelectorAll('button')).toHaveLength(0);
    });
});

describe('now line', () => {
    test('shows in the column of today at the current time', () => {
        colsWidth = 700;
        mount([], WEEK, {now: utc(2027, 2, 3, 10, 30)});
        const line = screen.getByTestId('tg-now');
        expect(line.parentElement).toBe(screen.getByTestId('tg-day-2'));
        expect(line.style.top).toBe(`${yAt(630)}px`);
    });

    test('is hidden when today is not visible', () => {
        mount([], DAY, {now: utc(2027, 2, 10, 10)});
        expect(screen.queryByTestId('tg-now')).toBeNull();
    });
});

describe('creating a range', () => {
    test('dragging on empty space shows a ghost and creates the snapped range', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(540));
        moveTo(50, yAt(587)); // 09:47 snaps to 09:45
        const ghost = screen.getByTestId('tg-ghost');
        expect(ghost.style.top).toBe(`${yAt(540)}px`);
        expect(ghost.style.height).toBe(`${yAt(45)}px`);
        up(50, yAt(587));
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 3, 9), utc(2027, 2, 3, 9, 45));
        expect(screen.queryByTestId('tg-ghost')).toBeNull();
    });

    test('dragging upwards swaps the ends', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(600));
        moveTo(50, yAt(540));
        up(50, yAt(540));
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 3, 9), utc(2027, 2, 3, 10));
    });

    test('a click without a drag creates 30 minutes at the snapped start', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(547)); // 09:07 -> 09:00
        up(50, yAt(547));
        expect(m.onCreateRange).toHaveBeenCalledTimes(1);
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 3, 9), utc(2027, 2, 3, 9, 30));
    });

    test('a tiny drag is at least 15 minutes', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(540));
        moveTo(50, yAt(546));
        up(50, yAt(546));
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 3, 9), utc(2027, 2, 3, 9, 15));
    });

    test('in the week view the range is created in the column that was pressed', () => {
        colsWidth = 700;
        const m = mount([], WEEK);
        down(screen.getByTestId('tg-day-4'), 450, yAt(600));
        moveTo(100, yAt(660)); // pointer strays into another column: still day 4
        up(100, yAt(660));
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 5, 10), utc(2027, 2, 5, 11));
    });

    test('dragging below the end of the day stops at midnight', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(1400));
        moveTo(50, yAt(2000));
        up(50, yAt(2000));
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 2, 3, 23, 15), utc(2027, 2, 4));
    });

    test('Esc cancels the drag, removes the ghost and creates nothing', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(540));
        moveTo(50, yAt(600));
        expect(screen.getByTestId('tg-ghost')).toBeTruthy();
        fireEvent.keyDown(window, {key: 'Escape'});
        expect(screen.queryByTestId('tg-ghost')).toBeNull();
        up(50, yAt(600));
        expect(m.onCreateRange).not.toHaveBeenCalled();
    });

    test('a right-button press does nothing', () => {
        const m = mount([], DAY);
        fireEvent.pointerDown(screen.getByTestId('tg-day-0'), {clientX: 50, clientY: 100, button: 2, pointerId: 1});
        up(50, 100);
        expect(m.onCreateRange).not.toHaveBeenCalled();
    });

    test('unmounting during a drag removes the listeners', () => {
        const m = mount([], DAY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(540));
        m.unmount();
        up(50, yAt(600));
        expect(m.onCreateRange).not.toHaveBeenCalled();
    });
});

describe('moving and resizing', () => {
    const a = ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10));

    test('dragging a block moves it by snapped wall time and keeps its length', () => {
        const m = mount([a], DAY);
        down(screen.getByRole('button', {name: /^a, /}), 50, yAt(550));
        moveTo(50, yAt(550 + 62)); // +62 min: 09:00 -> 10:02 -> 10:00
        expect(screen.getByTestId('tg-ghost').style.top).toBe(`${yAt(600)}px`);
        up(50, yAt(550 + 62));
        expect(m.onMove).toHaveBeenCalledWith('a', utc(2027, 2, 3, 10), utc(2027, 2, 3, 11));
        expect(m.onCreateRange).not.toHaveBeenCalled();
    });

    test('in the week view dragging sideways moves it to another day', () => {
        colsWidth = 700;
        const m = mount([a], WEEK);
        down(screen.getByRole('button', {name: /^a, /}), 250, yAt(550));
        moveTo(450, yAt(550));
        up(450, yAt(550));
        expect(m.onMove).toHaveBeenCalledWith('a', utc(2027, 2, 5, 9), utc(2027, 2, 5, 10));
    });

    test('the resize handle changes only the end', () => {
        const m = mount([a], DAY);
        down(screen.getByTestId('tg-resize-a'), 50, yAt(600));
        moveTo(50, yAt(630));
        up(50, yAt(630));
        expect(m.onMove).toHaveBeenCalledWith('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10, 30));
        expect(m.onCreateRange).not.toHaveBeenCalled();
    });

    test('resizing cannot make the event shorter than 15 minutes', () => {
        const m = mount([a], DAY);
        down(screen.getByTestId('tg-resize-a'), 50, yAt(600));
        moveTo(50, yAt(300));
        up(50, yAt(300));
        expect(m.onMove).toHaveBeenCalledWith('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 9, 15));
    });

    test('no call when the drag ends where it started, or never passed the threshold', () => {
        const m = mount([a], DAY);
        const b = screen.getByRole('button', {name: /^a, /});
        down(b, 50, yAt(550));
        moveTo(50, yAt(650));
        moveTo(50, yAt(550));
        up(50, yAt(550));
        down(b, 50, yAt(550));
        moveTo(50, yAt(550) + 2);
        up(50, yAt(550) + 2);
        expect(m.onMove).not.toHaveBeenCalled();
    });

    test('Esc cancels a move', () => {
        const m = mount([a], DAY);
        down(screen.getByRole('button', {name: /^a, /}), 50, yAt(550));
        moveTo(50, yAt(700));
        fireEvent.keyDown(window, {key: 'Escape'});
        up(50, yAt(700));
        expect(m.onMove).not.toHaveBeenCalled();
        expect(screen.queryByTestId('tg-ghost')).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: /^a, /}), {detail: 1});
        expect(m.onOpen).not.toHaveBeenCalled(); // the click after the release of a cancelled drag
    });

    test('a click after a drag is swallowed, a later plain click opens', () => {
        const m = mount([a], DAY);
        const b = screen.getByRole('button', {name: /^a, /});
        down(b, 50, yAt(550));
        moveTo(50, yAt(650));
        up(50, yAt(650));
        fireEvent.click(b, {detail: 1});
        expect(m.onOpen).not.toHaveBeenCalled();
        down(b, 50, yAt(550));
        up(50, yAt(550));
        fireEvent.click(b);
        expect(m.onOpen).toHaveBeenCalledWith('a', a.start_at);
    });

    test('a recurring block does not drag and has no resize handle; a click opens it', () => {
        const r = ev('r', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10), {rrule: 'FREQ=DAILY'});
        const m = mount([r], DAY);
        const b = screen.getByRole('button', {name: /^r, /});
        expect(screen.queryByTestId('tg-resize-r')).toBeNull();
        down(b, 50, yAt(550));
        moveTo(50, yAt(700));
        expect(screen.queryByTestId('tg-ghost')).toBeNull();
        up(50, yAt(700));
        expect(m.onMove).not.toHaveBeenCalled();
        expect(m.onCreateRange).not.toHaveBeenCalled();
        fireEvent.click(b);
        expect(m.onOpen).toHaveBeenCalledWith('r', r.start_at);
    });

    test('a non-editable block does not drag', () => {
        const m = mount([a], DAY, {editable: () => false});
        down(screen.getByRole('button', {name: /^a, /}), 50, yAt(550));
        moveTo(50, yAt(700));
        up(50, yAt(700));
        expect(m.onMove).not.toHaveBeenCalled();
        expect(screen.queryByTestId('tg-resize-a')).toBeNull();
    });

    test('a block of another event id like __proto__ is not editable by accident', () => {
        const m = mount([ev('__proto__', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], DAY, {editable: (id) => id === 'a'});
        down(screen.getByRole('button', {name: /^__proto__, /}), 50, yAt(550));
        moveTo(50, yAt(700));
        up(50, yAt(700));
        expect(m.onMove).not.toHaveBeenCalled();
    });
});

describe('keyboard and drops', () => {
    const a = ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10));

    test('Enter and Space on a focused block open it', async () => {
        const user = userEvent.setup();
        const m = mount([a], DAY);
        await user.tab();
        expect(document.activeElement).toBe(screen.getByRole('button', {name: /^a, /}));
        await user.keyboard('{Enter}');
        await user.keyboard(' ');
        expect(m.onOpen).toHaveBeenCalledTimes(2);
        expect(m.onOpen).toHaveBeenCalledWith('a', a.start_at);
    });

    const dt = (types: string[], data = 'issue-1') => ({dataTransfer: {types, getData: (t: string) => (t === 'application/x-wb-issue' ? data : '')}});

    test('dragover allows the drop only for the issue type', () => {
        mount([], DAY);
        const col = screen.getByTestId('tg-day-0');
        expect(fireEvent.dragOver(col, dt(['application/x-wb-issue']))).toBe(false);
        expect(fireEvent.dragOver(col, dt(['text/plain']))).toBe(true);
    });

    test('dropping an issue calls onDropIssue with the snapped start', () => {
        colsWidth = 700;
        const m = mount([], WEEK);
        fireEvent.drop(screen.getByTestId('tg-day-3'), {...dt(['application/x-wb-issue']), clientX: 350, clientY: yAt(547)});
        expect(m.onDropIssue).toHaveBeenCalledWith('issue-1', utc(2027, 2, 4, 9));
    });

    test('a drop of another type, or without a handler, does nothing', () => {
        const m = mount([], DAY);
        fireEvent.drop(screen.getByTestId('tg-day-0'), {...dt(['text/plain'], ''), clientX: 50, clientY: 100});
        expect(m.onDropIssue).not.toHaveBeenCalled();
        m.unmount();
        mount([], DAY, {onDropIssue: undefined});
        expect(fireEvent.dragOver(screen.getByTestId('tg-day-0'), dt(['application/x-wb-issue']))).toBe(true);
    });
});

describe('daylight saving time', () => {
    const NY = 'America/New_York';

    test('the 23-hour day renders, and blocks sit at their wall-clock minutes', () => {
        const day = dayBounds(2027, 3, 14, NY);
        const e = ev('a', utc(2027, 3, 14, 7), utc(2027, 3, 14, 8)); // 03:00-04:00 EDT, after the gap
        mount([e], [day.start], {}, NY);
        const b = screen.getByRole('button', {name: /^a, /});
        expect(px(b, 'top')).toBe(`${yAt(180)}px`);
        expect(px(b, 'height')).toBe(`${yAt(60)}px`);
        expect(screen.getAllByText(/:00$/)).toHaveLength(24);
    });

    test('a block that runs to the end of the 23-hour day reaches the bottom', () => {
        const day = dayBounds(2027, 3, 14, NY);
        const e = ev('a', day.end - HOUR, day.end);
        mount([e], [day.start], {}, NY);
        const b = screen.getByRole('button', {name: /^a, /});
        expect(parseFloat(px(b, 'top')) + parseFloat(px(b, 'height'))).toBeCloseTo(24 * HOUR_HEIGHT);
    });

    test('the 25-hour day renders and the end of the day maps to the bottom', () => {
        const day = dayBounds(2027, 11, 7, NY);
        const e = ev('a', day.end - (2 * HOUR), day.end);
        mount([e], [day.start], {}, NY);
        const b = screen.getByRole('button', {name: /^a, /});
        expect(px(b, 'top')).toBe(`${yAt(22 * 60)}px`);
        expect(parseFloat(px(b, 'top')) + parseFloat(px(b, 'height'))).toBeCloseTo(24 * HOUR_HEIGHT);
    });

    test('moving across the spring-forward gap keeps wall-clock arithmetic', () => {
        const day = dayBounds(2027, 3, 14, NY);
        const e = ev('a', utc(2027, 3, 14, 7), utc(2027, 3, 14, 8)); // 03:00 EDT
        const m = mount([e], [day.start], {}, NY);
        down(screen.getByRole('button', {name: /^a, /}), 50, yAt(190));
        moveTo(50, yAt(250)); // +60 min of wall time: 04:00 EDT
        up(50, yAt(250));
        expect(m.onMove).toHaveBeenCalledWith('a', utc(2027, 3, 14, 8), utc(2027, 3, 14, 9));
    });

    test('creating a range snaps in the zone', () => {
        const day = dayBounds(2027, 3, 14, NY);
        const m = mount([], [day.start], {}, NY);
        down(screen.getByTestId('tg-day-0'), 50, yAt(600)); // 10:00 EDT
        up(50, yAt(600));
        expect(m.onCreateRange).toHaveBeenCalledWith(utc(2027, 3, 14, 14), utc(2027, 3, 14, 14, 30));
    });
});

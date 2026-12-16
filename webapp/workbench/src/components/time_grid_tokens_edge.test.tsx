// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import TimeGrid, {HOUR_HEIGHT} from './time_grid';

import {daySegments, layoutColumns, weekDays} from '../calendar_layout';
import {sp} from '../style_tokens';
import type {CalendarEvent} from '../types';

// 3b.5.3: time_grid inline styles go through sp. Rendered checks of the real styles.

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

const PX = HOUR_HEIGHT / 60;
const utc = (y: number, m: number, d: number, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);

const ev = (id: string, startAt: number, endAt: number, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, calendar_id: 'c', team_id: 't', title: id, description: '', location: '', start_at: startAt, end_at: endAt, all_day: false, tz: 'UTC', rrule: '', exdates: [], series_end_at: 0, visibility: 'team', issue_id: '', participant_ids: [], created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over,
});

const WEEK = weekDays(utc(2027, 2, 3), 'UTC'); // Mon Feb 1 .. Sun Feb 7
const DAY = [WEEK[2]]; // Wed Feb 3

type Over = Partial<React.ComponentProps<typeof TimeGrid>>;

function props(events: CalendarEvent[], days: number[], over: Over = {}): React.ComponentProps<typeof TimeGrid> {
    const byId = Object.fromEntries(events.map((e) => [e.id, e]));
    const {segments, allDay} = daySegments(events.map((e) => ({event_id: e.id, start_at: e.start_at, end_at: e.end_at})), byId, days, 'UTC');
    return {
        days,
        tz: 'UTC',
        eventsById: byId,
        segments: layoutColumns(segments),
        allDay,
        colorOf: (id: string) => (id === 'b' ? '#8a8a8a' : '#123456'),
        editable: () => true,
        now: 0,
        onCreateRange: jest.fn(),
        onMove: jest.fn(),
        onOpen: jest.fn(),
        onDropIssue: jest.fn(),
        ...over,
    };
}

const down = (el: Element, x: number, y: number) => fireEvent.pointerDown(el, {clientX: x, clientY: y, button: 0, pointerId: 1});
const moveTo = (x: number, y: number) => fireEvent.pointerMove(window, {clientX: x, clientY: y, pointerId: 1});
const up = (x: number, y: number) => fireEvent.pointerUp(window, {clientX: x, clientY: y, pointerId: 1});
const yAt = (minutes: number) => minutes * PX;

const collisions = (spy: jest.SpyInstance) => spy.mock.calls.filter((c) => String(c[0]).includes('conflicting property is set'));

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function(this: Element) {
        const w = this.getAttribute('data-testid') === 'tg-columns' ? 700 : 0;
        return {left: 0, top: 0, right: w, bottom: 24 * HOUR_HEIGHT, width: w, height: 24 * HOUR_HEIGHT, x: 0, y: 0, toJSON: () => ({})} as DOMRect;
    });
    consoleError = jest.spyOn(console, 'error');
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe('surface', () => {
    test('root is panelBg with centre text', () => {
        const {container} = render(<TimeGrid {...props([], DAY)}/>);
        const root = container.firstChild as HTMLElement;
        expect(root.style.background).toBe(sp.panelBg);
        expect(root.style.color).toBe(sp.text);
    });

    test('columns use the border token and the hour lines use selected (alpha .08)', () => {
        render(<TimeGrid {...props([], DAY)}/>);
        const col = screen.getByTestId('tg-day-0');
        expect(col.style.borderLeft).toBe(`1px solid ${sp.border}`);
        const bg = col.getAttribute('style') ?? '';
        expect(bg).toContain(`${sp.selected} ${HOUR_HEIGHT - 1}px`);
        expect(bg).toContain(`${sp.selected} ${HOUR_HEIGHT}px`);
        expect(bg).not.toMatch(/rgba\(/);
    });

    test('hour labels use fontSize11 and space4', () => {
        render(<TimeGrid {...props([], DAY)}/>);
        const label = screen.getByText('09:00');
        expect(label.style.fontSize).toBe(sp.fontSize11);
        expect(label.style.paddingRight).toBe(sp.space4);
    });
});

describe('event colours (user data unchanged)', () => {
    test('a timed block keeps the calendar colour and uses chipText, panelBg border, radius4', () => {
        render(<TimeGrid {...props([ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], DAY)}/>);
        const b = screen.getByRole('button', {name: /^a, /});
        expect(b.style.background).toBe('rgb(18, 52, 86)');
        expect(b.style.color).toBe(sp.chipText);
        expect(b.style.border).toBe(`1px solid ${sp.panelBg}`);
        expect(b.style.borderRadius).toBe(sp.radius4);
        expect(b.style.fontSize).toBe(sp.fontSize12);
    });

    test('the default grey colour passes through as data, not as a token', () => {
        render(<TimeGrid {...props([ev('b', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], DAY)}/>);
        const b = screen.getByRole('button', {name: /^b, /});
        expect(b.style.background).toBe('rgb(138, 138, 138)');
        expect(b.style.color).toBe(sp.chipText);
    });

    test('an all-day chip keeps the calendar colour and uses chipText (was #fff)', () => {
        render(<TimeGrid {...props([ev('trip', utc(2027, 2, 2), utc(2027, 2, 5), {all_day: true})], WEEK)}/>);
        const chip = screen.getByRole('button', {name: 'trip'});
        expect(chip.style.background).toBe('rgb(18, 52, 86)');
        expect(chip.style.color).toBe(sp.chipText);
        expect(chip.style.color).not.toBe('rgb(255, 255, 255)');
        expect(chip.style.padding).toBe(`1px ${sp.space6}`);
    });
});

describe('today and now', () => {
    test('the header of today is primary; other days are not', () => {
        render(<TimeGrid {...props([], WEEK, {now: utc(2027, 2, 3, 10, 30)})}/>);
        expect(screen.getByText('Wed, Feb 3').style.color).toBe(sp.primary);
        expect(screen.getByText('Tue, Feb 2').style.color).toBe('');
        expect(screen.getByText('Thu, Feb 4').style.color).toBe('');
    });

    test('the first and last instant of today mark it; the instant after does not (both sides)', () => {
        const view = render(<TimeGrid {...props([], DAY, {now: utc(2027, 2, 3)})}/>);
        expect(screen.getByText('Wed, Feb 3').style.color).toBe(sp.primary);
        view.rerender(<TimeGrid {...props([], DAY, {now: utc(2027, 2, 4) - 1})}/>);
        expect(screen.getByText('Wed, Feb 3').style.color).toBe(sp.primary);
        view.rerender(<TimeGrid {...props([], DAY, {now: utc(2027, 2, 4)})}/>);
        expect(screen.getByText('Wed, Feb 3').style.color).toBe('');
        view.rerender(<TimeGrid {...props([], DAY, {now: utc(2027, 2, 3) - 1})}/>);
        expect(screen.getByText('Wed, Feb 3').style.color).toBe('');
    });

    test('the now-line is a 2px solid errorText top border', () => {
        render(<TimeGrid {...props([], WEEK, {now: utc(2027, 2, 3, 10, 30)})}/>);
        const line = screen.getByTestId('tg-now');
        expect(line.style.borderTop).toBe(`2px solid ${sp.errorText}`);
        expect(line.style.top).toBe(`${yAt(630)}px`);
    });

    test('toggling today on and off raises no style-collision warning', () => {
        const view = render(<TimeGrid {...props([], DAY, {now: utc(2027, 2, 3, 10)})}/>);
        view.rerender(<TimeGrid {...props([], DAY, {now: utc(2027, 2, 10)})}/>);
        view.rerender(<TimeGrid {...props([], DAY, {now: utc(2027, 2, 3, 11)})}/>);
        expect(collisions(consoleError)).toEqual([]);
    });
});

describe('drag ghost', () => {
    test('create ghost: selected background and a 2px dashed primary border', () => {
        render(<TimeGrid {...props([], DAY)}/>);
        down(screen.getByTestId('tg-day-0'), 50, yAt(540));
        moveTo(50, yAt(600));
        const ghost = screen.getByTestId('tg-ghost');
        expect(ghost.style.background).toBe(sp.selected);
        expect(ghost.style.border).toBe(`2px dashed ${sp.primary}`);
        expect(ghost.style.borderRadius).toBe(sp.radius4);
        expect(ghost.getAttribute('style')).not.toMatch(/rgba\(|var\(--button-bg/);
        up(50, yAt(600));
    });

    test('move ghost has the same look and the source block fades to 0.4 and back', () => {
        render(<TimeGrid {...props([ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], DAY)}/>);
        const block = screen.getByRole('button', {name: /^a, /});
        down(block, 50, yAt(550));
        moveTo(50, yAt(612));
        const ghost = screen.getByTestId('tg-ghost');
        expect(ghost.style.background).toBe(sp.selected);
        expect(ghost.style.border).toBe(`2px dashed ${sp.primary}`);
        expect(screen.getByRole('button', {name: /^a, /}).style.opacity).toBe('0.4');
        up(50, yAt(612));
        expect(screen.queryByTestId('tg-ghost')).toBeNull();
        expect(screen.getByRole('button', {name: /^a, /}).style.opacity).toBe('1');
        expect(screen.getByRole('button', {name: /^a, /}).style.background).toBe('rgb(18, 52, 86)');
    });

    test('a ghost over midnight in the week view draws one ghost per day, all styled', () => {
        render(<TimeGrid {...props([ev('a', utc(2027, 2, 3, 22), utc(2027, 2, 3, 23))], WEEK)}/>);
        const block = screen.getByRole('button', {name: /^a, /});
        down(block, 250, yAt(22 * 60));
        moveTo(250, yAt((23 * 60) + 30)); // +90 min: 23:30 .. 00:30
        const ghosts = screen.getAllByTestId('tg-ghost');
        expect(ghosts.length).toBe(2);
        for (const g of ghosts) {
            expect(g.style.background).toBe(sp.selected);
            expect(g.style.border).toBe(`2px dashed ${sp.primary}`);
        }
        up(250, yAt((23 * 60) + 30));
    });

    test('Esc mid-drag removes the ghost; no style-collision warning across create, move and cancel', () => {
        render(<TimeGrid {...props([ev('a', utc(2027, 2, 3, 9), utc(2027, 2, 3, 10))], DAY)}/>);
        down(screen.getByTestId('tg-day-0'), 50, yAt(720));
        moveTo(50, yAt(780));
        fireEvent.keyDown(window, {key: 'Escape'});
        expect(screen.queryByTestId('tg-ghost')).toBeNull();
        down(screen.getByRole('button', {name: /^a, /}), 50, yAt(550));
        moveTo(50, yAt(650));
        up(50, yAt(650));
        expect(collisions(consoleError)).toEqual([]);
    });
});

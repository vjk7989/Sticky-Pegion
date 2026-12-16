// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useRef, useState} from 'react';

import {monthChips, monthGrid} from '../calendar_layout';
import {sp} from '../style_tokens';
import type {CalendarEvent, Occurrence} from '../types';
import {zonedParts} from '../tz';

type Props = {
    y: number;
    m: number; // 1-12
    tz: string;
    occurrences: Occurrence[];
    eventsById: Record<string, CalendarEvent>;
    colorOf: (eventId: string) => string;
    onOpen: (eventId: string, occStart: number) => void;
    onCreateDay: (dayStartMs: number) => void; // double-click or Enter on a cell
    onShowDay: (dayStartMs: number) => void; // the "+N more" link
    now?: number;
};

const COLUMNS = 7;
const CELLS = 42;

const styles = {
    root: {flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', color: sp.text, background: sp.panelBg},
    row: {display: 'grid', gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))`, flex: 1},
    headRow: {display: 'grid', gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))`, borderBottom: `1px solid ${sp.border}`},
    head: {textAlign: 'center', padding: `${sp.space4} 0`, fontWeight: 600},
    cell: {minHeight: 96, minWidth: 0, padding: sp.space2, boxSizing: 'border-box', overflow: 'hidden', borderLeft: `1px solid ${sp.border}`, borderTop: `1px solid ${sp.border}`},
    dayNumber: {fontSize: sp.fontSize12, padding: `0 ${sp.space4}`},
    otherMonth: {color: sp.textSecondary},
    today: {background: sp.primary, color: sp.primaryText, borderRadius: 10},
    chip: {display: 'flex', gap: sp.space4, width: '100%', overflow: 'hidden', whiteSpace: 'nowrap', textAlign: 'left', border: 'none', borderRadius: 3, padding: `0 ${sp.space4}`, marginTop: 1, color: sp.chipText, fontSize: sp.fontSize12, cursor: 'pointer'},
    title: {overflow: 'hidden', textOverflow: 'ellipsis'},
    more: {border: 'none', background: 'transparent', color: 'inherit', padding: `0 ${sp.space4}`, fontSize: sp.fontSize12, cursor: 'pointer', textDecoration: 'underline'},
} satisfies Record<string, React.CSSProperties>;

const own = (map: Record<string, CalendarEvent>, id: string): CalendarEvent | undefined => (Object.hasOwn(map, id) ? map[id] : undefined);
const MonthGrid = ({y, m, tz, occurrences, eventsById, colorOf, onOpen, onCreateDay, onShowDay, now}: Props) => {
    const cells = monthGrid(y, m, tz);
    const chips = monthChips(occurrences, eventsById, cells, tz);
    const nowParts = zonedParts(now ?? Date.now(), tz);
    const cellRefs = useRef<Array<HTMLDivElement | null>>([]);
    const todayIndex = cells.findIndex((c) => c.y === nowParts.y && c.m === nowParts.m && c.d === nowParts.d);
    const firstOfMonth = cells.findIndex((c) => c.inMonth);

    // The cell holding tabindex 0, remembered per displayed month: -1 until the user moves in that month.
    const monthKey = `${y}-${m}`;
    const [focusAt, setFocusAt] = useState({key: monthKey, index: -1});
    if (focusAt.key !== monthKey) {
        setFocusAt({key: monthKey, index: -1}); // another month: start again from today or the 1st
    }
    const focus = focusAt.key === monthKey ? focusAt.index : -1;
    const setFocus = (index: number) => setFocusAt({key: monthKey, index});
    const todayTab = todayIndex >= 0 && cells[todayIndex].inMonth ? todayIndex : firstOfMonth;
    const tabCell = focus >= 0 ? focus : todayTab;

    const timeFmt = new Intl.DateTimeFormat(undefined, {timeZone: tz, hour: 'numeric', minute: '2-digit', hourCycle: 'h23'});
    const dateFmt = new Intl.DateTimeFormat(undefined, {timeZone: 'UTC', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'});
    const monthFmt = new Intl.DateTimeFormat(undefined, {timeZone: 'UTC', year: 'numeric', month: 'long'});
    const weekdayFmt = new Intl.DateTimeFormat(undefined, {timeZone: 'UTC', weekday: 'short'});
    const weekdays = Array.from({length: COLUMNS}, (_, i) => weekdayFmt.format(Date.UTC(2027, 1, 1 + i))); // Feb 1 2027 is a Monday

    const moveFocus = (to: number) => {
        if (to < 0 || to >= CELLS) {
            return; // past the first or last cell: focus stays where it is
        }
        setFocus(to);
        cellRefs.current[to]?.focus();
    };

    const onCellKey = (e: React.KeyboardEvent, i: number) => {
        if (e.target !== e.currentTarget) {
            return; // a chip or link inside the cell handles its own keys
        }
        const rowStart = i - (i % COLUMNS);
        const target: Record<string, number> = {
            ArrowLeft: i - 1,
            ArrowRight: i + 1,
            ArrowUp: i - COLUMNS,
            ArrowDown: i + COLUMNS,
            Home: rowStart,
            End: rowStart + (COLUMNS - 1),
        };
        if (Object.hasOwn(target, e.key)) {
            e.preventDefault();
            moveFocus(target[e.key]);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            onCreateDay(cells[i].startMs);
        }
    };

    return (
        <div
            role='grid'
            aria-label={monthFmt.format(Date.UTC(y, m - 1, 1))}
            style={styles.root}
        >
            <div
                role='row'
                style={styles.headRow}
            >
                {weekdays.map((w) => (
                    <div
                        key={w}
                        role='columnheader'
                        style={styles.head}
                    >
                        {w}
                    </div>
                ))}
            </div>
            {Array.from({length: CELLS / COLUMNS}, (_, r) => (
                <div
                    key={r}
                    role='row'
                    style={styles.row}
                >
                    {cells.slice(r * COLUMNS, (r + 1) * COLUMNS).map((c, k) => {
                        const i = (r * COLUMNS) + k;
                        const isToday = i === todayIndex;
                        return (
                            <div
                                key={c.startMs}
                                ref={(el) => {
                                    cellRefs.current[i] = el;
                                }}
                                role='gridcell'
                                tabIndex={i === tabCell ? 0 : -1}
                                aria-label={dateFmt.format(Date.UTC(c.y, c.m - 1, c.d))}
                                aria-current={isToday ? 'date' : undefined}
                                style={styles.cell}
                                onFocus={(e) => {
                                    if (e.target === e.currentTarget) {
                                        setFocus(i);
                                    }
                                }}
                                onKeyDown={(e) => onCellKey(e, i)}
                                onDoubleClick={(e) => {
                                    if (!(e.target as Element).closest('button')) {
                                        onCreateDay(c.startMs);
                                    }
                                }}
                            >
                                <span style={{...styles.dayNumber, ...(c.inMonth ? {} : styles.otherMonth), ...(isToday ? styles.today : {})}}>{c.d}</span>
                                {chips[i].chips.map((chip) => {
                                    const e = own(eventsById, chip.eventId);
                                    if (!e) {
                                        return null;
                                    }
                                    const continues = !chip.allDay && chip.start < c.startMs;
                                    const time = chip.allDay || continues ? '' : timeFmt.format(chip.start);
                                    const title = e.title.trim() === '' ? '(no title)' : e.title;
                                    let when = timeFmt.format(chip.start);
                                    if (chip.allDay) {
                                        when = 'all day';
                                    } else if (continues) {
                                        when = 'continues';
                                    }
                                    return (
                                        <button
                                            key={`${chip.eventId}:${chip.occStart}`}
                                            type='button'
                                            style={{...styles.chip, background: colorOf(chip.eventId)}}
                                            aria-label={`${title}, ${when}`}
                                            onClick={() => onOpen(chip.eventId, chip.occStart)}
                                        >
                                            {time && <span>{time}</span>}
                                            <span style={styles.title}>{title}</span>
                                        </button>
                                    );
                                })}
                                {chips[i].more > 0 && (
                                    <button
                                        type='button'
                                        style={styles.more}
                                        onClick={() => onShowDay(c.startMs)}
                                    >
                                        {`+${chips[i].more} more`}
                                    </button>
                                )}
                            </div>
                        );
                    })}
                </div>
            ))}
        </div>
    );
};

export default MonthGrid;

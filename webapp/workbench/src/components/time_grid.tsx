// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {daySegments, snap} from '../calendar_layout';
import type {AllDayItem, Placed, Segment} from '../calendar_layout';
import type {CalendarEvent} from '../types';
import {addCivilDays, zonedParts, zonedTime} from '../tz';

// Day/week time grid (ADR-040). The grid always has 24 hour rows and a block is positioned by its wall-clock minutes
// from the zoned day start (h*60+mi), so a 23-hour day leaves its skipped hour empty and, on a 25-hour day, the
// repeated hour is drawn over the first one. A block that ends at the next midnight is capped at the bottom (1440).

type Props = {
    days: number[]; // zoned day starts: 1 or 7
    tz: string;
    segments: Array<Placed<Segment>>;
    allDay: AllDayItem[];
    eventsById: Record<string, CalendarEvent>;
    colorOf: (eventId: string) => string;
    editable: (eventId: string) => boolean;
    onCreateRange: (start: number, end: number) => void;
    onMove: (eventId: string, start: number, end: number) => void; // move and resize
    onOpen: (eventId: string, occStart: number) => void;
    onDropIssue?: (issueId: string, start: number) => void;
    now?: number;
};

export const HOUR_HEIGHT = 48;
const PX_PER_MIN = HOUR_HEIGHT / 60;
const DAY_MINUTES = 1440;
const STEP_MS = 15 * 60000;
const MIN_BLOCK_MIN = 15;
const CLICK_CREATE_MIN = 30;
const DRAG_THRESHOLD_PX = 4;
const GUTTER = 48;
const RESIZE_HANDLE = 6;
const ISSUE_TYPE = 'application/x-wb-issue';

const styles = {
    root: {display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, color: 'var(--center-channel-color)', background: 'var(--center-channel-bg)'},
    headerRow: {display: 'flex', borderBottom: '1px solid rgba(var(--center-channel-color-rgb), 0.16)'},
    gutter: {width: GUTTER, flexShrink: 0},
    headerCell: {flex: 1, textAlign: 'center', padding: '4px 0', fontWeight: 600},
    today: {color: 'var(--button-bg)'},
    allDayRow: {display: 'flex', borderBottom: '1px solid rgba(var(--center-channel-color-rgb), 0.16)'},
    allDayGrid: {flex: 1, display: 'grid', gap: 2, padding: 2},
    chip: {overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left', border: 'none', borderRadius: 3, padding: '1px 6px', color: '#fff', cursor: 'pointer'},
    scroller: {flex: 1, overflowY: 'auto', position: 'relative'},
    body: {display: 'flex', height: 24 * HOUR_HEIGHT},
    hourLabel: {height: HOUR_HEIGHT, fontSize: 11, opacity: 0.7, textAlign: 'right', paddingRight: 4, boxSizing: 'border-box'},
    columns: {flex: 1, display: 'flex', position: 'relative'},
    column: {flex: 1, position: 'relative', borderLeft: '1px solid rgba(var(--center-channel-color-rgb), 0.16)', backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${HOUR_HEIGHT - 1}px, rgba(var(--center-channel-color-rgb), 0.08) ${HOUR_HEIGHT - 1}px, rgba(var(--center-channel-color-rgb), 0.08) ${HOUR_HEIGHT}px)`, touchAction: 'none'},
    block: {position: 'absolute', boxSizing: 'border-box', overflow: 'hidden', textAlign: 'left', border: '1px solid var(--center-channel-bg)', borderRadius: 4, padding: '1px 4px', color: '#fff', fontSize: 12, cursor: 'pointer'},
    ghost: {position: 'absolute', boxSizing: 'border-box', left: 0, right: 0, border: '2px dashed var(--button-bg)', borderRadius: 4, background: 'rgba(var(--button-bg-rgb), 0.16)', pointerEvents: 'none'},
    handle: {position: 'absolute', left: 0, right: 0, bottom: 0, height: RESIZE_HANDLE, cursor: 'ns-resize'},
    nowLine: {position: 'absolute', left: 0, right: 0, height: 0, borderTop: '2px solid var(--error-text)', pointerEvents: 'none'},
} satisfies Record<string, React.CSSProperties>;

type Ghost = {kind: 'create'; di: number; start: number; end: number} | {kind: 'move'; eventId: string; start: number; end: number};

const own = (map: Record<string, CalendarEvent>, id: string): CalendarEvent | undefined => (Object.hasOwn(map, id) ? map[id] : undefined);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const TimeGrid = (props: Props) => {
    const {days, tz, segments, allDay, eventsById, colorOf, editable} = props;
    const {onCreateRange, onMove, onDropIssue} = props;
    const live = useRef({onCreateRange, onMove, onDropIssue}); // drag listeners read the latest callbacks
    live.current = {onCreateRange, onMove, onDropIssue};
    const columnsRef = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLDivElement>(null);
    const cancelDrag = useRef<(() => void) | undefined>(undefined);
    const dragged = useRef(false); // a drag just ended: swallow the click that follows it
    const [ghost, setGhost] = useState<Ghost | undefined>();
    const [, setTick] = useState(0); // a re-render each minute moves the now-line

    useEffect(() => {
        if (scrollRef.current) {
            scrollRef.current.scrollTop = 8 * HOUR_HEIGHT;
        }
    }, []);

    useEffect(() => {
        if (props.now !== undefined) {
            return undefined;
        }
        const t = setInterval(() => setTick((n) => n + 1), 60000);
        return () => clearInterval(t);
    }, [props.now]);

    useEffect(() => () => cancelDrag.current?.(), []);

    const dayEnds = days.map((d) => {
        const p = zonedParts(d, tz);
        const n = addCivilDays(p.y, p.m, p.d, 1);
        return zonedTime(n.y, n.m, n.d, 0, 0, tz);
    });

    // Wall-clock minutes from the start of day di; the day's end maps to 1440.
    const minutesAt = (ms: number, di: number) => {
        if (ms >= dayEnds[di]) {
            return DAY_MINUTES;
        }
        if (ms <= days[di]) {
            return 0;
        }
        const p = zonedParts(ms, tz);
        return (p.h * 60) + p.mi;
    };

    const instantAt = (di: number, minutes: number) => {
        const p = zonedParts(days[di], tz);
        return snap(zonedTime(p.y, p.m, p.d, 0, Math.round(minutes), tz), STEP_MS, tz);
    };

    // Where a press lands: floored to the grid (the slot under the pointer) and never later than the last slot of the day.
    const slotAt = (di: number, minutes: number) => {
        const p = zonedParts(days[di], tz);
        const start = zonedTime(p.y, p.m, p.d, 0, Math.floor(minutes / MIN_BLOCK_MIN) * MIN_BLOCK_MIN, tz);
        return Math.min(start, dayEnds[di] - STEP_MS);
    };

    // Which day column and snapped instant a pointer position is over.
    const locate = (clientX: number, clientY: number) => {
        const r = columnsRef.current!.getBoundingClientRect();
        const colW = r.width / days.length;
        const di = clamp(Math.floor((clientX - r.left) / colW), 0, days.length - 1);
        const minutes = clamp((clientY - r.top) / PX_PER_MIN, 0, DAY_MINUTES);
        return {di, minutes, colW};
    };

    const timeFmt = new Intl.DateTimeFormat(undefined, {timeZone: tz, hour: 'numeric', minute: '2-digit'});
    const dayFmt = new Intl.DateTimeFormat(undefined, {timeZone: tz, weekday: 'short', month: 'short', day: 'numeric'});
    const nowMs = props.now ?? Date.now();

    // Runs one pointer drag: compute(ev) gives the ghost for the pointer, finish(ghost) applies it on release.
    function startDrag(compute: (ev: PointerEvent) => Ghost | undefined, finish: (g: Ghost | undefined, moved: boolean) => void, origin: {x: number; y: number}, pointerId: number) {
        let moved = false;
        let last: Ghost | undefined;
        const stop = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', cancel);
            window.removeEventListener('keydown', key);
            cancelDrag.current = undefined;
            setGhost(undefined);
        };
        const move = (ev: PointerEvent) => {
            if (ev.pointerId !== pointerId) {
                return; // another finger or pen
            }
            if (!moved && Math.abs(ev.clientX - origin.x) < DRAG_THRESHOLD_PX && Math.abs(ev.clientY - origin.y) < DRAG_THRESHOLD_PX) {
                return;
            }
            moved = true;
            last = compute(ev);
            setGhost(last);
        };
        const up = (ev: PointerEvent) => {
            if (ev.pointerId !== pointerId) {
                return;
            }
            move(ev);
            stop();
            if (moved) {
                // The click that follows a pointer drag must not open the block; keyboard clicks are never swallowed.
                dragged.current = true;
                setTimeout(() => {
                    dragged.current = false;
                }, 0);
            }
            finish(last, moved);
        };
        const cancel = (ev: PointerEvent) => {
            if (ev.pointerId === pointerId) {
                stop();
            }
        };
        const key = (ev: KeyboardEvent) => {
            if (ev.key === 'Escape') {
                stop();
                dragged.current = true; // the release that follows must not open the block either; the next press clears this
            }
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', cancel);
        window.addEventListener('keydown', key);
        cancelDrag.current = stop;
    }

    const onColumnDown = (e: React.PointerEvent, di: number) => {
        if (cancelDrag.current) {
            return; // a drag is running: a second pointer does not start another
        }
        dragged.current = false;
        if (e.button !== 0) {
            return;
        }
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const anchor = locate(e.clientX, e.clientY).minutes;
        const from = slotAt(di, anchor);
        startDrag((ev) => {
            const to = instantAt(di, locate(ev.clientX, ev.clientY).minutes);
            const start = Math.min(from, to);
            return {kind: 'create', di, start, end: Math.max(Math.max(from, to), start + STEP_MS)};
        }, (g, moved) => {
            const start = moved && g ? g.start : from;
            const end = moved && g ? g.end : from + (CLICK_CREATE_MIN * 60000);
            live.current.onCreateRange(start, end);
        }, {x: e.clientX, y: e.clientY}, e.pointerId);
    };

    const onBlockDown = (e: React.PointerEvent, ev0: CalendarEvent, mode: 'move' | 'resize') => {
        e.stopPropagation();
        if (cancelDrag.current) {
            return;
        }
        dragged.current = false; // a drag released off its block leaves no click behind
        if (e.button !== 0 || ev0.rrule !== '' || !editable(ev0.id)) {
            return;
        }
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const colW = columnsRef.current!.getBoundingClientRect().width / days.length;
        const sp = zonedParts(ev0.start_at, tz);
        const ep = zonedParts(ev0.end_at, tz);
        startDrag((ev) => {
            const dy = Math.round((ev.clientY - e.clientY) / PX_PER_MIN);
            if (mode === 'resize') {
                const end = snap(zonedTime(ep.y, ep.m, ep.d, 0, (ep.h * 60) + ep.mi + dy, tz), STEP_MS, tz);
                return {kind: 'move', eventId: ev0.id, start: ev0.start_at, end: Math.max(end, ev0.start_at + STEP_MS)};
            }
            const c = addCivilDays(sp.y, sp.m, sp.d, Math.round((ev.clientX - e.clientX) / colW));
            const start = snap(zonedTime(c.y, c.m, c.d, 0, (sp.h * 60) + sp.mi + dy, tz), STEP_MS, tz);
            return {kind: 'move', eventId: ev0.id, start, end: start + (ev0.end_at - ev0.start_at)};
        }, (g) => {
            if (g && (g.start !== ev0.start_at || g.end !== ev0.end_at)) {
                live.current.onMove(ev0.id, g.start, g.end);
            }
        }, {x: e.clientX, y: e.clientY}, e.pointerId);
    };

    const onDrop = (e: React.DragEvent) => {
        const id = e.dataTransfer?.getData(ISSUE_TYPE);
        if (id && live.current.onDropIssue) {
            e.preventDefault();
            const {di, minutes} = locate(e.clientX, e.clientY);
            live.current.onDropIssue(id, instantAt(di, minutes));
        }
    };

    const place = (di: number, start: number, end: number) => {
        const top = minutesAt(start, di);
        const bottom = Math.min(DAY_MINUTES, Math.max(minutesAt(end, di), top + MIN_BLOCK_MIN));
        return {top: top * PX_PER_MIN, height: (bottom - top) * PX_PER_MIN};
    };

    const ghostSegments = ghost?.kind === 'move' ? daySegments([{event_id: ghost.eventId, start_at: ghost.start, end_at: ghost.end}], eventsById, days, tz).segments : [];
    const range = (e: CalendarEvent) => `${timeFmt.format(e.start_at)} to ${timeFmt.format(e.end_at)}`;

    return (
        <div style={styles.root}>
            <div style={styles.headerRow}>
                <div style={styles.gutter}/>
                {days.map((d, i) => (
                    <div
                        key={d}
                        style={{...styles.headerCell, ...(nowMs >= d && nowMs < dayEnds[i] ? styles.today : {})}}
                    >
                        {dayFmt.format(d)}
                    </div>
                ))}
            </div>
            {allDay.length > 0 && (
                <div
                    style={styles.allDayRow}
                    data-testid='tg-allday'
                >
                    <div style={styles.gutter}/>
                    <div style={{...styles.allDayGrid, gridTemplateColumns: `repeat(${days.length}, 1fr)`}}>
                        {allDay.map((a) => {
                            const e = own(eventsById, a.eventId);
                            return e && (
                                <button
                                    key={`${a.eventId}:${a.occStart}`}
                                    type='button'
                                    style={{...styles.chip, gridColumn: `${a.startDayIndex + 1} / ${a.endDayIndex + 2}`, background: colorOf(a.eventId)}}
                                    onClick={() => props.onOpen(a.eventId, a.occStart)}
                                >
                                    {e.title}
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
            <div
                ref={scrollRef}
                style={styles.scroller}
                data-testid='tg-scroller'
            >
                <div style={styles.body}>
                    <div style={{...styles.gutter, position: 'relative'}}>
                        {Array.from({length: 24}, (_, h) => (
                            <div
                                key={h}
                                style={styles.hourLabel}
                            >
                                {`${String(h).padStart(2, '0')}:00`}
                            </div>
                        ))}
                    </div>
                    <div
                        ref={columnsRef}
                        style={styles.columns}
                        data-testid='tg-columns'
                    >
                        {days.map((d, di) => (
                            <div
                                key={d}
                                style={styles.column}
                                data-testid={`tg-day-${di}`}
                                onPointerDown={(e) => onColumnDown(e, di)}
                                onDragOver={(e) => {
                                    if (props.onDropIssue && Array.from(e.dataTransfer?.types ?? []).includes(ISSUE_TYPE)) {
                                        e.preventDefault();
                                    }
                                }}
                                onDrop={onDrop}
                            >
                                {segments.filter((s) => s.dayIndex === di).map((s) => {
                                    const e = own(eventsById, s.eventId);
                                    if (!e) {
                                        return null;
                                    }
                                    const pos = {
                                        ...styles.block,
                                        ...place(di, s.start, s.end),
                                        left: `${(s.col / s.cols) * 100}%`,
                                        width: `${100 / s.cols}%`,
                                        background: colorOf(s.eventId),
                                        opacity: ghost?.kind === 'move' && ghost.eventId === s.eventId ? 0.4 : 1,
                                    };
                                    const canDrag = e.rrule === '' && editable(e.id);
                                    return (
                                        <button
                                            key={`${s.eventId}:${s.occStart}:${s.dayIndex}`}
                                            type='button'
                                            style={pos}
                                            aria-label={`${e.title}, ${range(e)}`}
                                            onPointerDown={(ev) => onBlockDown(ev, e, 'move')}
                                            onClick={(ev) => {
                                                if (dragged.current && ev.detail > 0) {
                                                    dragged.current = false;
                                                    return;
                                                }
                                                props.onOpen(s.eventId, s.occStart);
                                            }}
                                        >
                                            {e.title}
                                            {canDrag && !s.clippedEnd && (
                                                <span
                                                    role='presentation'
                                                    data-testid={`tg-resize-${s.eventId}`}
                                                    style={styles.handle}
                                                    onPointerDown={(ev) => onBlockDown(ev, e, 'resize')}
                                                />
                                            )}
                                        </button>
                                    );
                                })}
                                {ghost?.kind === 'create' && ghost.di === di && (
                                    <div
                                        data-testid='tg-ghost'
                                        style={{...styles.ghost, ...place(di, ghost.start, ghost.end)}}
                                    />
                                )}
                                {ghostSegments.filter((s) => s.dayIndex === di).map((s) => (
                                    <div
                                        key={`g${s.dayIndex}`}
                                        data-testid='tg-ghost'
                                        style={{...styles.ghost, ...place(di, s.start, s.end)}}
                                    />
                                ))}
                                {nowMs >= d && nowMs < dayEnds[di] && (
                                    <div
                                        data-testid='tg-now'
                                        style={{...styles.nowLine, top: minutesAt(nowMs, di) * PX_PER_MIN}}
                                    />
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default TimeGrid;

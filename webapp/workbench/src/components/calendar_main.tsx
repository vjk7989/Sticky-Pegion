// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useMemo, useRef, useState} from 'react';

import EventDialog from './event_dialog';
import MonthGrid from './month_grid';
import TimeGrid from './time_grid';
import {useCurrentTeamId, useCurrentUserId, useHostSelector} from './tracker_main';

import {dayBounds, daySegments, layoutColumns, monthGrid, weekDays} from '../calendar_layout';
import {createCalendar, createEvent, deleteEvent, getCalendar, loadCalendars, loadRange, patchEvent, toggleHidden, useCalendar} from '../calendar_store';
import {sp} from '../style_tokens';
import type {Calendar, CalendarEvent, NewEvent, Occurrence} from '../types';
import {addCivilDays, startOfZonedDay, userTimezone, zonedParts, zonedTime} from '../tz';

type View = 'day' | 'week' | 'month';

const VIEWS: Array<[View, string]> = [['day', 'Day'], ['week', 'Week'], ['month', 'Month']];
const VIEW_KEY = 'workbench.calendarView';
const DEFAULT_COLOR = sp.labelDefault;
const HOUR_MS = 3600000;

type BrowserHistory = {replace?: (path: string) => void};

const hostHistory = () => (window as unknown as {WebappUtils?: {browserHistory?: BrowserHistory}}).WebappUtils?.browserHistory;

// Rewrites the URL without adding a history entry (host history when it works, else replaceState).
const replaceUrl = (url: string) => {
    try {
        const history = hostHistory();
        if (typeof history?.replace !== 'function') {
            throw new Error('no host history');
        }
        history.replace(url);
    } catch {
        window.history.replaceState(window.history.state, '', url);
    }
};

const withoutDeepLink = () => {
    const params = new URLSearchParams(window.location.search);
    params.delete('event');
    params.delete('at');
    const search = params.toString();
    return `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`;
};

function readView(): View {
    try {
        const v = localStorage.getItem(VIEW_KEY);
        return v === 'day' || v === 'week' || v === 'month' ? v : 'week';
    } catch {
        return 'week';
    }
}

function writeView(view: View) {
    try {
        localStorage.setItem(VIEW_KEY, view);
    } catch {
        // Storage unavailable: the view is best effort.
    }
}

function readDeepLink(): {id: string; at: number} | undefined {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('event') ?? '';
    const rawAt = params.get('at') ?? '';
    const at = Number(rawAt);
    return id !== '' && (/^-?\d{1,16}$/).test(rawAt) && Number.isSafeInteger(at) ? {id, at} : undefined;
}

const NO_CALENDARS: Record<string, Calendar> = {};
const NO_EVENTS: Record<string, CalendarEvent> = {};
const NO_OCCURRENCES: Occurrence[] = [];

const own = <T, >(map: Record<string, T>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);

export type VisibleRange = {from: number; to: number; days: number[]; label: string; y: number; m: number};

// The days a view shows, the half-open instant range to load, and the toolbar label. Month view is the 42-cell grid.
export function computeRange(view: View, anchor: number, tz: string): VisibleRange {
    const p = zonedParts(anchor, tz);
    if (view === 'month') {
        const cells = monthGrid(p.y, p.m, tz);
        const last = cells[cells.length - 1];
        return {
            from: cells[0].startMs,
            to: dayBounds(last.y, last.m, last.d, tz).end,
            days: cells.map((c) => c.startMs),
            label: new Intl.DateTimeFormat(undefined, {timeZone: 'UTC', month: 'long', year: 'numeric'}).format(Date.UTC(p.y, p.m - 1, 1)),
            y: p.y,
            m: p.m,
        };
    }
    const days = view === 'day' ? [startOfZonedDay(anchor, tz)] : weekDays(anchor, tz);
    const lp = zonedParts(days[days.length - 1], tz);
    let label: string;
    if (view === 'day') {
        label = new Intl.DateTimeFormat(undefined, {timeZone: tz, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'}).format(days[0]);
    } else {
        label = new Intl.DateTimeFormat(undefined, {timeZone: tz, year: 'numeric', month: 'short', day: 'numeric'}).formatRange(days[0], days[days.length - 1]);
    }
    return {from: days[0], to: dayBounds(lp.y, lp.m, lp.d, tz).end, days, label, y: p.y, m: p.m};
}

// Moves the anchor (kept at local noon of a civil day, which is DST-safe) by one view unit.
function shiftAnchor(view: View, anchor: number, dir: 1 | -1, tz: string): number {
    const p = zonedParts(anchor, tz);
    let c: {y: number; m: number; d: number};
    if (view === 'month') {
        const t = new Date(Date.UTC(p.y, (p.m - 1) + dir, 1));
        c = {y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: 1};
    } else {
        c = addCivilDays(p.y, p.m, p.d, view === 'week' ? 7 * dir : dir);
    }
    return zonedTime(c.y, c.m, c.d, 12, 0, tz);
}

const noonOf = (ms: number, tz: string) => {
    const p = zonedParts(ms, tz);
    return zonedTime(p.y, p.m, p.d, 12, 0, tz);
};

type Dialog = {kind: 'create'; start: number; end: number; allDay: boolean} | {kind: 'edit'; event: CalendarEvent; occStart: number};

const styles = {
    root: {display: 'flex', gap: sp.space8, height: '100%', background: 'transparent', color: sp.text},
    side: {width: sp.navigatorWidth, flexShrink: 0, padding: sp.space12, overflowY: 'auto', background: sp.navBg, border: `1px solid ${sp.border}`, borderRadius: sp.radius8, color: sp.navText, display: 'flex', flexDirection: 'column', gap: sp.space8},
    sideHeading: {fontWeight: 600},
    calRow: {display: 'flex', alignItems: 'center', gap: sp.space6},
    dot: {width: 10, height: 10, borderRadius: '50%', flexShrink: 0},
    main: {flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', padding: sp.space12, overflow: 'hidden', background: sp.panelBg, border: `1px solid ${sp.border}`, borderRadius: sp.radius8},
    toolbar: {display: 'flex', alignItems: 'center', gap: sp.space8, marginBottom: sp.space8, flexWrap: 'wrap'},
    label: {margin: `0 ${sp.space8}`, fontSize: sp.fontSize20, fontWeight: 600, flex: 1},
    button: {padding: `${sp.space4} ${sp.space12}`, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, background: 'transparent', color: 'inherit', cursor: 'pointer'},
    active: {background: sp.navHover, fontWeight: 600},
    input: {padding: `${sp.space4} ${sp.space8}`, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, background: 'transparent', color: 'inherit'},
    error: {color: sp.errorText, margin: `${sp.space4} 0`},
    muted: {opacity: 0.7},
    grid: {flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column'},
} satisfies Record<string, React.CSSProperties>;

const CalendarMain = ({now}: {now?: number}) => {
    const teamId = useCurrentTeamId();
    const userId = useCurrentUserId();
    const tz = useHostSelector((s) => userTimezone(s as Parameters<typeof userTimezone>[0]));
    const cal = useCalendar();
    const [deepLink, setDeepLink] = useState(readDeepLink);
    const [view, setView] = useState<View>(() => (deepLink ? 'week' : readView())); // the deep link shows the week holding the event
    const [anchor, setAnchor] = useState(() => noonOf(deepLink?.at ?? now ?? Date.now(), tz));
    const [dialog, setDialog] = useState<Dialog | undefined>();
    const [notice, setNotice] = useState('');
    const [adding, setAdding] = useState(false);
    const [newName, setNewName] = useState('');
    const [addError, setAddError] = useState('');
    const [previousTeam, setPreviousTeam] = useState(teamId);
    const [settledKey, setSettledKey] = useState(''); // the load (team, user, range) that finished last
    const loadKey = useRef('');
    const addingNow = useRef(false);
    const seenCalendars = useRef(new Set<string>());

    const range = useMemo(() => computeRange(view, anchor, tz), [view, anchor, tz]);

    useEffect(() => {
        if (teamId) {
            loadCalendars(teamId, userId);
        }
    }, [teamId, userId]);

    const key = `${teamId}:${userId}:${range.from}:${range.to}`;

    useEffect(() => {
        if (teamId) {
            loadKey.current = key;
            loadRange(teamId, range.from, range.to).then(() => {
                if (loadKey.current === key) {
                    setSettledKey(key);
                }
            });
        }
    }, [teamId, userId, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps

    // A team switch drops what belonged to the old team: its dialog, notice and pending deep link.
    if (previousTeam !== teamId) {
        setPreviousTeam(teamId);
        setDialog(undefined);
        setNotice('');
        if (previousTeam !== '' && teamId !== '') {
            setDeepLink(undefined); // a team arriving after the page opened keeps its link
        }
        setAdding(false);
        seenCalendars.current = new Set();
    }

    const mine = cal.teamId === teamId;
    const calendars = mine ? cal.calendars : NO_CALENDARS;
    const events = mine ? cal.events : NO_EVENTS;

    // Only data from a load that began after this page was opened counts: a cached range must not decide "not found".
    const rangeLoaded = mine && settledKey === key && cal.loaded && !cal.loading && cal.range?.from === range.from && cal.range?.to === range.to;

    // Open the deep-linked event once its range has loaded; if it is not there, say so.
    useEffect(() => {
        if (!deepLink || !rangeLoaded) {
            return;
        }
        const e = own(events, deepLink.id);
        if (e) {
            setDialog({kind: 'edit', event: e, occStart: deepLink.at});
        } else {
            setNotice('Event not found');
        }
        setDeepLink(undefined);
        replaceUrl(withoutDeepLink());
    }, [deepLink, rangeLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

    // An open event whose calendar was deleted meanwhile (websocket) can no longer be edited: close it.
    useEffect(() => {
        const open = dialog?.kind === 'edit' ? dialog.event : undefined;
        if (open && seenCalendars.current.has(open.calendar_id) && !own(calendars, open.calendar_id)) {
            setDialog(undefined);
            setNotice('This event\'s calendar was deleted.');
        }
        Object.keys(calendars).forEach((id) => seenCalendars.current.add(id));
    }, [calendars, dialog]);

    const editableCalendars = Object.values(calendars).filter((c) => c.owner_id === '' || c.owner_id === userId);

    // ADR-036: any member edits team-calendar events, only the owner edits personal ones; other events are read-only.
    const editable = (eventId: string) => {
        const e = own(events, eventId);
        const c = e && own(calendars, e.calendar_id);
        return Boolean(c) && (c!.owner_id === '' || c!.owner_id === userId);
    };
    const colorOf = (eventId: string) => {
        const e = own(events, eventId);
        return (e && own(calendars, e.calendar_id)?.color) || DEFAULT_COLOR;
    };

    const stored = mine ? cal.occurrences : NO_OCCURRENCES;
    const occurrences = useMemo(() => stored.filter((o) => {
        const e = own(events, o.event_id);
        return e && !cal.hidden.has(e.calendar_id);
    }), [stored, events, cal.hidden]);
    const {segments, allDay} = useMemo(() => {
        if (view === 'month') {
            return {segments: [], allDay: []};
        }
        const r = daySegments(occurrences, events, range.days, tz);
        return {segments: layoutColumns(r.segments), allDay: r.allDay};
    }, [view, occurrences, events, range.days, tz]);

    const choose = (v: View) => {
        writeView(v);
        setView(v);
    };

    const openCreate = (start: number, end: number, isAllDay = false) => setDialog({kind: 'create', start, end, allDay: isAllDay});
    const openEvent = (eventId: string, occStart: number) => {
        const e = own(events, eventId);
        if (e) {
            setDialog({kind: 'edit', event: e, occStart});
        }
    };

    const move = (eventId: string, start: number, end: number) => {
        patchEvent(eventId, {start_at: start, end_at: end}).catch((err) => setNotice(err instanceof Error ? err.message : 'Could not move the event.'));
    };

    const createDay = (dayStart: number) => {
        const p = zonedParts(dayStart, tz);
        const start = zonedTime(p.y, p.m, p.d, 9, 0, tz);
        openCreate(start, start + HOUR_MS);
    };

    const showDay = (dayStart: number) => {
        setAnchor(noonOf(dayStart, tz));
        choose('day');
    };

    const retry = () => {
        loadCalendars(teamId, userId);
        loadRange(teamId, range.from, range.to);
    };

    const submitCalendar = async (e: React.FormEvent) => {
        e.preventDefault();
        const name = newName.trim();
        if (name === '') {
            setAddError('Name is required.');
            return;
        }
        if (addingNow.current) {
            return;
        }
        addingNow.current = true;
        try {
            await createCalendar(teamId, {name});
            setAdding(false);
            setNewName('');
            setAddError('');
        } catch (err) {
            setAddError(err instanceof Error ? err.message : 'Could not create the calendar.');
        } finally {
            addingNow.current = false;
        }
    };

    if (!teamId) {
        return <div style={{...styles.root, padding: sp.space24}}><span style={styles.muted}>{'Select a team to see its calendar.'}</span></div>;
    }

    const dialogEvent = dialog?.kind === 'edit' ? dialog.event : undefined;

    return (
        <div style={styles.root}>
            <div
                style={styles.side}
                role='region'
                aria-label='Calendars'
            >
                <div style={styles.sideHeading}>{'Calendars'}</div>
                {Object.values(calendars).map((c) => (
                    <label
                        key={c.id}
                        style={styles.calRow}
                    >
                        <input
                            type='checkbox'
                            checked={!cal.hidden.has(c.id)}
                            aria-label={`Show ${c.name}`}
                            onChange={() => toggleHidden(c.id)}
                        />
                        <span style={{...styles.dot, background: c.color || DEFAULT_COLOR}}/>
                        <span>{c.name}</span>
                    </label>
                ))}
                {adding ? (
                    <form onSubmit={submitCalendar}>
                        <input
                            aria-label='Calendar name'
                            style={styles.input}
                            value={newName}
                            onChange={(e) => setNewName(e.target.value)}
                        />
                        {addError && <div style={styles.error}>{addError}</div>}
                        <button
                            type='submit'
                            style={styles.button}
                        >
                            {'Add'}
                        </button>
                        <button
                            type='button'
                            style={styles.button}
                            onClick={() => {
                                setAdding(false);
                                setAddError('');
                            }}
                        >
                            {'Cancel'}
                        </button>
                    </form>
                ) : (
                    <button
                        type='button'
                        style={styles.button}
                        onClick={() => setAdding(true)}
                    >
                        {'New calendar'}
                    </button>
                )}
            </div>
            <div style={styles.main}>
                <div style={styles.toolbar}>
                    <button
                        type='button'
                        style={styles.button}
                        onClick={() => setAnchor(noonOf(now ?? Date.now(), tz))}
                    >
                        {'Today'}
                    </button>
                    <button
                        type='button'
                        style={styles.button}
                        aria-label='Previous'
                        onClick={() => setAnchor(shiftAnchor(view, anchor, -1, tz))}
                    >
                        {'‹'}
                    </button>
                    <button
                        type='button'
                        style={styles.button}
                        aria-label='Next'
                        onClick={() => setAnchor(shiftAnchor(view, anchor, 1, tz))}
                    >
                        {'›'}
                    </button>
                    <h2 style={styles.label}>{range.label}</h2>
                    <div
                        role='group'
                        aria-label='View'
                    >
                        {VIEWS.map(([v, name]) => (
                            <button
                                key={v}
                                type='button'
                                aria-pressed={view === v}
                                style={{...styles.button, ...(view === v ? styles.active : {})}}
                                onClick={() => choose(v)}
                            >
                                {name}
                            </button>
                        ))}
                    </div>
                </div>
                {mine && cal.error && (
                    <div
                        role='alert'
                        style={styles.error}
                    >
                        {cal.error}
                        <button
                            type='button'
                            style={{...styles.button, marginLeft: sp.space8}}
                            onClick={retry}
                        >
                            {'Retry'}
                        </button>
                    </div>
                )}
                {notice && (
                    <div
                        role='status'
                        style={styles.muted}
                    >
                        {notice}
                        <button
                            type='button'
                            aria-label='Dismiss'
                            style={{...styles.button, marginLeft: sp.space8, border: 'none'}}
                            onClick={() => setNotice('')}
                        >
                            {'×'}
                        </button>
                    </div>
                )}
                {mine && cal.truncated && <div style={styles.muted}>{'Too many events to show them all in this range.'}</div>}
                <div style={styles.grid}>
                    {view === 'month' ? (
                        <MonthGrid
                            y={range.y}
                            m={range.m}
                            tz={tz}
                            occurrences={occurrences}
                            eventsById={events}
                            colorOf={colorOf}
                            onOpen={openEvent}
                            onCreateDay={createDay}
                            onShowDay={showDay}
                            now={now}
                        />
                    ) : (
                        <TimeGrid
                            days={range.days}
                            tz={tz}
                            segments={segments}
                            allDay={allDay}
                            eventsById={events}
                            colorOf={colorOf}
                            editable={editable}
                            onCreateRange={(start, end) => openCreate(start, end)}
                            onMove={move}
                            onOpen={openEvent}
                            now={now}
                        />
                    )}
                </div>
            </div>
            {dialog && (
                <EventDialog
                    key={dialogEvent ? `${dialogEvent.id}:${dialog.kind === 'edit' ? dialog.occStart : ''}` : 'create'}
                    mode={dialog.kind}
                    teamId={teamId}
                    tz={tz}
                    calendars={editableCalendars}
                    initial={dialog.kind === 'create' ? {start: dialog.start, end: dialog.end, allDay: dialog.allDay} : {event: dialog.event, occStart: dialog.occStart}}
                    readOnly={dialogEvent ? !editable(dialogEvent.id) : false}
                    onClose={() => setDialog(undefined)}
                    onSave={(data, calendarId) => ('patch' in data ? patchEvent(data.id, data.patch) : createEvent(calendarId, data as NewEvent))}
                    onDelete={dialogEvent && dialog.kind === 'edit' ? ((scope) => {
                        if (scope === 'occurrence') {
                            const current = own(getCalendar().events, dialogEvent.id) ?? dialogEvent; // the store's copy has the latest exdates
                            return patchEvent(dialogEvent.id, {exdates: [...new Set([...current.exdates, dialog.occStart])]});
                        }
                        return deleteEvent(dialogEvent.id);
                    }) : undefined}
                />
            )}
        </div>
    );
};

export default CalendarMain;

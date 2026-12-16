// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useMemo, useRef, useState} from 'react';

import {computeRange} from './calendar_main';
import EventDialog from './event_dialog';
import Loading from './loading';
import TimeGrid from './time_grid';
import {useCurrentTeamId, useCurrentUserId, useHostSelector} from './tracker_main';

import {daySegments, layoutColumns} from '../calendar_layout';
import {createEvent, deleteEvent, loadCalendars, loadRange, patchEvent, useCalendar} from '../calendar_store';
import {getProject, listAssignedIssues} from '../client';
import {sp} from '../style_tokens';
import type {AssignedIssue, Calendar, CalendarEvent, NewEvent, Occurrence} from '../types';
import {addCivilDays, userTimezone, zonedParts, zonedTime} from '../tz';

const SLOT_MIN = 30;
const SLOT_MS = SLOT_MIN * 60000;
const FIRST_HOUR = 9;
const LAST_HOUR = 18;
const MAX_TITLE_RUNES = 200;
const DEFAULT_COLOR = sp.labelDefault;
const NO_CALENDARS: Record<string, Calendar> = {};
const NO_EVENTS: Record<string, CalendarEvent> = {};
const NO_OCCURRENCES: Occurrence[] = [];

const own = <T, >(map: Record<string, T>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);

const noonOf = (ms: number, tz: string) => {
    const p = zonedParts(ms, tz);
    return zonedTime(p.y, p.m, p.d, 12, 0, tz);
};

const shiftDay = (anchor: number, dir: 1 | -1, tz: string) => {
    const p = zonedParts(anchor, tz);
    const c = addCivilDays(p.y, p.m, p.d, dir);
    return zonedTime(c.y, c.m, c.d, 12, 0, tz);
};

// "KEY-1 Title", cut to the server's 200-rune limit.
const blockTitle = (i: AssignedIssue) => Array.from(`${i.key} ${i.title}`).slice(0, MAX_TITLE_RUNES).join('');

// The first free 30-minute slot of the civil day, or undefined. The search starts at 09:00, or today at the current
// time rounded up to the next half hour if that is later; a slot must end by 18:00 and not overlap any occurrence.
// All-day occurrences are day markers (holidays, time off): they never block a slot.
export function nextFreeSlot(dayStart: number, now: number, tz: string, occurrences: Array<{start_at: number; end_at: number; all_day?: boolean}>): number | undefined {
    const busy = occurrences.filter((o) => !o.all_day);
    const day = zonedParts(dayStart, tz);
    const t = zonedParts(now, tz);
    const isToday = t.y === day.y && t.m === day.m && t.d === day.d;
    let minutes = FIRST_HOUR * 60;
    if (isToday) {
        const exact = (t.h * 60) + t.mi + ((now - (Math.floor(now / 60000) * 60000)) / 60000);
        minutes = Math.max(minutes, Math.ceil(exact / SLOT_MIN) * SLOT_MIN);
    }
    const limit = zonedTime(day.y, day.m, day.d, LAST_HOUR, 0, tz);
    for (; ; minutes += SLOT_MIN) {
        const start = zonedTime(day.y, day.m, day.d, 0, minutes, tz);
        const end = start + SLOT_MS;
        if (end > limit) {
            return undefined;
        }
        if (!busy.some((b) => b.start_at < end && b.end_at > start)) {
            return start;
        }
    }
}

type Dialog = {kind: 'create'; start: number; end: number} | {kind: 'edit'; event: CalendarEvent; occStart: number};
type Backlog = {team: string; loading: boolean; issues: AssignedIssue[]; error: string};

const styles = {
    root: {display: 'flex', gap: sp.space8, height: '100%', background: 'transparent', color: sp.text},
    side: {width: sp.navigatorWidth, flexShrink: 0, padding: sp.space12, overflowY: 'auto', background: sp.navBg, border: `1px solid ${sp.border}`, borderRadius: sp.radius8, color: sp.navText},
    heading: {fontWeight: 600, marginBottom: sp.space8},
    list: {listStyle: 'none', margin: 0, padding: 0},
    item: {display: 'flex', alignItems: 'center', gap: sp.space6, padding: `${sp.space4} 0`, flexWrap: 'wrap'},
    drag: {flex: 1, minWidth: 0, cursor: 'grab'},
    key: {fontWeight: 600, marginRight: sp.space4},
    status: {fontSize: sp.fontSize12, opacity: 0.7},
    badge: {fontSize: sp.fontSize11, padding: `0 ${sp.space6}`, borderRadius: sp.radius8, background: sp.border},
    main: {flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', padding: sp.space12, overflow: 'hidden', background: sp.panelBg, border: `1px solid ${sp.border}`, borderRadius: sp.radius8},
    toolbar: {display: 'flex', alignItems: 'center', gap: sp.space8, marginBottom: sp.space8},
    label: {margin: `0 ${sp.space8}`, fontSize: sp.fontSize20, fontWeight: 600, flex: 1},
    button: {padding: `${sp.space4} ${sp.space12}`, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, background: 'transparent', color: 'inherit', cursor: 'pointer'},
    error: {color: sp.errorText, margin: `${sp.space4} 0`},
    muted: {opacity: 0.7},
    grid: {flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column'},
} satisfies Record<string, React.CSSProperties>;

const PlannerMain = ({now}: {now?: number}) => {
    const teamId = useCurrentTeamId();
    const userId = useCurrentUserId();
    const tz = useHostSelector((s) => userTimezone(s as Parameters<typeof userTimezone>[0]));
    const cal = useCalendar();
    const [anchor, setAnchor] = useState(() => noonOf(now ?? Date.now(), tz));
    const [backlog, setBacklog] = useState<Backlog>({team: teamId, loading: false, issues: [], error: ''});
    const [statusNames, setStatusNames] = useState<Record<string, string>>({});
    const [dialog, setDialog] = useState<Dialog | undefined>();
    const [notice, setNotice] = useState('');
    const [previousTeam, setPreviousTeam] = useState(teamId);
    const fetchId = useRef(0);
    const teamNow = useRef(teamId);
    teamNow.current = teamId;
    const inFlight = useRef(new Map<string, {start_at: number; end_at: number}>()); // issue id -> the slot being booked

    const range = useMemo(() => computeRange('day', anchor, tz), [anchor, tz]);

    useEffect(() => {
        if (teamId) {
            loadCalendars(teamId, userId);
        }
    }, [teamId, userId]);

    useEffect(() => {
        if (teamId) {
            loadRange(teamId, range.from, range.to);
        }
    }, [teamId, userId, range.from, range.to]);

    const fetchBacklog = (team: string) => {
        fetchId.current += 1;
        const mine = fetchId.current;
        setBacklog({team, loading: true, issues: [], error: ''});
        listAssignedIssues(team).then((issues) => {
            if (mine !== fetchId.current) {
                return;
            }
            const list = Array.isArray(issues) ? issues : [];
            setBacklog({team, loading: false, issues: list, error: ''});

            // Status names live on the project; a failed lookup just leaves the status out.
            for (const projectId of new Set(list.map((i) => i.project_id))) {
                getProject(projectId).then((detail) => {
                    if (mine === fetchId.current) {
                        setStatusNames((cur) => ({...cur, ...Object.fromEntries(detail.statuses.map((s) => [s.id, s.name]))}));
                    }
                }, () => undefined);
            }
        }, (err) => {
            if (mine === fetchId.current) {
                setBacklog({team, loading: false, issues: [], error: err instanceof Error ? err.message : 'Could not load your issues.'});
            }
        });
    };

    useEffect(() => {
        if (teamId) {
            fetchBacklog(teamId);
        }
        return () => {
            fetchId.current += 1;
        };
    }, [teamId]);

    // A team switch drops what belonged to the old team.
    if (previousTeam !== teamId) {
        setPreviousTeam(teamId);
        setDialog(undefined);
        setNotice('');
        setStatusNames({});
    }

    const mine = cal.teamId === teamId;
    const calendars = mine ? cal.calendars : NO_CALENDARS;
    const events = mine ? cal.events : NO_EVENTS;
    const stored = mine ? cal.occurrences : NO_OCCURRENCES;
    const personal = Object.values(calendars).find((c) => c.owner_id === userId && userId !== '');

    // ADR-036: team-calendar events are editable by members, personal ones by their owner only.
    const editable = (eventId: string) => {
        const e = own(events, eventId);
        const c = e && own(calendars, e.calendar_id);
        return Boolean(c) && (c!.owner_id === '' || c!.owner_id === userId);
    };
    const colorOf = (eventId: string) => {
        const e = own(events, eventId);
        return (e && own(calendars, e.calendar_id)?.color) || DEFAULT_COLOR;
    };

    const todays = useMemo(() => stored.filter((o) => own(events, o.event_id) && o.start_at < range.to && o.end_at > range.from), [stored, events, range.from, range.to]);
    const scheduled = useMemo(() => new Set(todays.map((o) => own(events, o.event_id)?.issue_id).filter(Boolean)), [todays, events]);
    const {segments, allDay} = useMemo(() => {
        const r = daySegments(todays, events, range.days, tz);
        return {segments: layoutColumns(r.segments), allDay: r.allDay};
    }, [todays, events, range.days, tz]);

    const schedule = (issue: AssignedIssue, start: number) => {
        if (!personal) {
            setNotice(mine && cal.loaded ? 'You have no personal calendar to schedule on yet.' : 'Calendars are still loading — try again in a moment.');
            return;
        }
        if (inFlight.current.has(issue.id)) {
            return; // this issue is already being booked
        }
        const data: NewEvent = {title: blockTitle(issue), start_at: start, end_at: start + SLOT_MS, all_day: false, tz, issue_id: issue.id, visibility: 'private'};
        setNotice('');
        const team = teamId;
        inFlight.current.set(issue.id, {start_at: data.start_at, end_at: data.end_at});
        createEvent(personal.id, data).catch((err) => {
            if (teamNow.current === team) {
                setNotice(err instanceof Error ? err.message : 'Could not schedule the issue.');
            }
        }).finally(() => inFlight.current.delete(issue.id));
    };

    const scheduleNext = (issue: AssignedIssue) => {
        if (inFlight.current.has(issue.id)) {
            return;
        }
        const taken = [...inFlight.current.values()]; // slots being booked right now count as busy
        const start = nextFreeSlot(range.days[0], now ?? Date.now(), tz, [...todays.map((o) => ({start_at: o.start_at, end_at: o.end_at, all_day: Boolean(own(events, o.event_id)?.all_day)})), ...taken]);
        if (start === undefined) {
            setNotice('No free 30-minute slot left on this day.');
            return;
        }
        schedule(issue, start);
    };

    const drop = (issueId: string, start: number) => {
        const issue = backlog.issues.find((i) => i.id === issueId);
        if (issue) {
            schedule(issue, start);
        } else {
            setNotice('That issue isn\'t in your backlog.');
        }
    };

    const move = (eventId: string, start: number, end: number) => {
        patchEvent(eventId, {start_at: start, end_at: end}).catch((err) => setNotice(err instanceof Error ? err.message : 'Could not move the event.'));
    };

    const openEvent = (eventId: string, occStart: number) => {
        const e = own(events, eventId);
        if (e) {
            setDialog({kind: 'edit', event: e, occStart});
        }
    };

    if (!teamId) {
        return <div style={{...styles.root, padding: sp.space24}}><span style={styles.muted}>{'Select a team to plan your day.'}</span></div>;
    }

    const backlogHere = backlog.team === teamId ? backlog : {team: teamId, loading: true, issues: [] as AssignedIssue[], error: ''};
    const dialogEvent = dialog?.kind === 'edit' ? dialog.event : undefined;
    const editableCalendars = Object.values(calendars).filter((c) => c.owner_id === '' || c.owner_id === userId);

    return (
        <div style={styles.root}>
            <div
                style={styles.side}
                role='region'
                aria-label='Assigned issues'
            >
                <div style={styles.heading}>{'Assigned to you'}</div>
                {backlogHere.error && (
                    <div
                        role='alert'
                        style={styles.error}
                    >
                        {backlogHere.error}
                        <button
                            type='button'
                            style={{...styles.button, marginLeft: sp.space8}}
                            onClick={() => fetchBacklog(teamId)}
                        >
                            {'Retry'}
                        </button>
                    </div>
                )}
                {backlogHere.loading && <Loading style={styles.muted}/>}
                {!backlogHere.loading && !backlogHere.error && backlogHere.issues.length === 0 && <div style={styles.muted}>{'No open issues assigned to you'}</div>}
                <ul style={styles.list}>
                    {backlogHere.issues.map((issue) => (
                        <li
                            key={issue.id}
                            style={styles.item}
                        >
                            <span
                                style={styles.drag}
                                draggable={true}
                                onDragStart={(e) => {
                                    e.dataTransfer?.setData('application/x-wb-issue', issue.id);
                                    if (e.dataTransfer) {
                                        e.dataTransfer.effectAllowed = 'copy';
                                    }
                                }}
                            >
                                <span style={styles.key}>{issue.key}</span>
                                <span>{issue.title}</span>
                                {statusNames[issue.status_id] && <span style={{...styles.status, marginLeft: sp.space6}}>{statusNames[issue.status_id]}</span>}
                            </span>
                            {scheduled.has(issue.id) && <span style={styles.badge}>{'scheduled'}</span>}
                            <button
                                type='button'
                                style={styles.button}
                                aria-label={`Schedule ${issue.key}`}
                                onClick={() => scheduleNext(issue)}
                            >
                                {'Schedule'}
                            </button>
                        </li>
                    ))}
                </ul>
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
                        aria-label='Previous day'
                        onClick={() => setAnchor(shiftDay(anchor, -1, tz))}
                    >
                        {'‹'}
                    </button>
                    <button
                        type='button'
                        style={styles.button}
                        aria-label='Next day'
                        onClick={() => setAnchor(shiftDay(anchor, 1, tz))}
                    >
                        {'›'}
                    </button>
                    <h2 style={styles.label}>{range.label}</h2>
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
                            onClick={() => {
                                loadCalendars(teamId, userId);
                                loadRange(teamId, range.from, range.to);
                            }}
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
                <div style={styles.grid}>
                    <TimeGrid
                        days={range.days}
                        tz={tz}
                        segments={segments}
                        allDay={allDay}
                        eventsById={events}
                        colorOf={colorOf}
                        editable={editable}
                        onCreateRange={(start, end) => setDialog({kind: 'create', start, end})}
                        onMove={move}
                        onOpen={openEvent}
                        onDropIssue={drop}
                        now={now}
                    />
                </div>
            </div>
            {dialog && (
                <EventDialog
                    key={dialogEvent ? `${dialogEvent.id}:${dialog.kind === 'edit' ? dialog.occStart : ''}` : 'create'}
                    mode={dialog.kind}
                    teamId={teamId}
                    tz={tz}
                    calendars={editableCalendars}
                    initial={dialog.kind === 'create' ? {start: dialog.start, end: dialog.end, calendarId: personal?.id} : {event: dialog.event, occStart: dialog.occStart}}
                    readOnly={dialogEvent ? !editable(dialogEvent.id) : false}
                    onClose={() => setDialog(undefined)}
                    onSave={(data, calendarId) => ('patch' in data ? patchEvent(data.id, data.patch) : createEvent(calendarId, data as NewEvent))}
                    onDelete={dialogEvent && dialog.kind === 'edit' ? ((scope) => {
                        if (scope === 'occurrence') {
                            return patchEvent(dialogEvent.id, {exdates: [...dialogEvent.exdates, dialog.occStart]});
                        }
                        return deleteEvent(dialogEvent.id);
                    }) : undefined}
                />
            )}
        </div>
    );
};

export default PlannerMain;

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import * as api from './client';
import {pluginId} from './manifest';
import type {Calendar, CalendarEvent, CalendarPatch, EventPatch, NewCalendar, NewEvent, Occurrence} from './types';

export type CalendarState = {
    teamId: string;
    userId: string;
    calendars: Record<string, Calendar>;
    events: Record<string, CalendarEvent>; // events of the loaded range, plus those created or received since
    occurrences: Occurrence[]; // within the range; recurring events contribute one per instance
    range?: {from: number; to: number};
    truncated: boolean; // the server cut the range short
    hidden: Set<string>; // calendar ids the user hides; stored per user and team
    loaded: boolean; // calendars are loaded
    loading: boolean;
    error?: string;
};

export const initialCalendar: CalendarState = {teamId: '', userId: '', calendars: {}, events: {}, occurrences: [], truncated: false, hidden: new Set(), loaded: false, loading: false};

let state = initialCalendar;
const listeners = new Set<() => void>();

function set(next: CalendarState) {
    state = next;
    listeners.forEach((l) => l());
}

export const getCalendar = () => state;

export function subscribeCalendar(listener: () => void) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export const useCalendar = () => useSyncExternalStore(subscribeCalendar, getCalendar);

// Lookups by id must only see own keys: ids like "constructor" or "__proto__" are legal strings.
const has = (map: object, key: string) => Object.hasOwn(map, key);
const own = <T>(map: Record<string, T>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);
const byId = <T extends {id: string}>(items: T[]): Record<string, T> => Object.fromEntries(items.map((i) => [i.id, i]));
const withoutKeys = <T>(map: Record<string, T>, keys: string[]): Record<string, T> => Object.fromEntries(Object.entries(map).filter(([k]) => !keys.includes(k)));
const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

let calGeneration = 0; // bumped by every calendars load and team switch; older results are dropped
let rangeGeneration = 0; // the same for range loads
let calsBusy = false;
let rangeBusy = false;
let teamEpoch = 0; // bumped when the team changes (or the store is reset); async actions started earlier must not write
const calendarTombstones = new Set<string>(); // calendar ids deleted in the loaded team, so a late create cannot bring one back
const eventTombstones = new Set<string>(); // the same for events
let errorOwner: 'calendars' | 'range' | undefined; // the load that set state.error; only a success of that load clears it
let reloadTimer: ReturnType<typeof setTimeout> | undefined;
const RELOAD_DELAY_MS = 300;

function clearReloadTimer() {
    clearTimeout(reloadTimer);
    reloadTimer = undefined;
}

function clearTombstones() {
    calendarTombstones.clear();
    eventTombstones.clear();
    errorOwner = undefined;
}

export function resetCalendar() {
    calGeneration += 1;
    rangeGeneration += 1;
    teamEpoch += 1;
    calsBusy = false;
    rangeBusy = false;
    clearTombstones();
    clearReloadTimer();
    set(initialCalendar);
}

// Starts a different team: the previous team's data, in-flight loads and actions are cut off.
function switchTeam(teamId: string, userId: string) {
    calGeneration += 1;
    rangeGeneration += 1;
    teamEpoch += 1;
    calsBusy = false;
    rangeBusy = false;
    clearTombstones();
    clearReloadTimer();
    set({...initialCalendar, teamId, userId});
}

// ---- hidden calendars (client-side, per user and team) ----

const hiddenKey = (userId: string, teamId: string) => `workbench.calendarsHidden.${userId}.${teamId}`;

function readHidden(userId: string, teamId: string): Set<string> {
    try {
        const parsed = JSON.parse(localStorage.getItem(hiddenKey(userId, teamId)) ?? '[]');
        return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x !== '') : []);
    } catch {
        return new Set();
    }
}

export function toggleHidden(calId: string) {
    const hidden = new Set(state.hidden);
    if (!hidden.delete(calId)) {
        hidden.add(calId);
    }
    try {
        localStorage.setItem(hiddenKey(state.userId, state.teamId), JSON.stringify([...hidden]));
    } catch {
        // Storage unavailable: hiding is best effort.
    }
    set({...state, hidden});
}

// ---- loading ----

// The error to keep when a load of the given kind starts or succeeds: it is cleared only if that load set it.
function errorAfter(owner: 'calendars' | 'range'): string | undefined {
    if (errorOwner === owner) {
        errorOwner = undefined;
        return undefined;
    }
    return state.error;
}

function failWith(owner: 'calendars' | 'range', text: string): string {
    errorOwner = owner;
    return text;
}

const withLoading = (s: CalendarState): CalendarState => ({...s, loading: calsBusy || rangeBusy});

// Loads the team's calendars (and the user's hidden set). Switching team clears the previous team's data first.
export async function loadCalendars(teamId: string, userId: string) {
    if (state.teamId !== teamId || state.userId !== userId) {
        switchTeam(teamId, userId);
    }
    calGeneration += 1;
    const mine = calGeneration;
    calsBusy = true;
    set(withLoading({...state, error: errorAfter('calendars')}));
    try {
        const list = await api.listCalendars(teamId);
        if (mine !== calGeneration) {
            return;
        }
        calsBusy = false;
        calendarTombstones.clear(); // the server's list is the truth again
        set(withLoading({...state, calendars: byId(list ?? []), hidden: readHidden(userId, teamId), loaded: true, error: errorAfter('calendars')}));
    } catch (err) {
        if (mine === calGeneration) {
            calsBusy = false;
            set(withLoading({...state, error: failWith('calendars', errorText(err, 'Could not load calendars.'))}));
        }
    }
}

// Loads the events and occurrences of [from, to). A response for an older range is dropped.
export async function loadRange(teamId: string, from: number, to: number) {
    if (state.teamId !== teamId) {
        switchTeam(teamId, state.userId);
    }
    rangeGeneration += 1;
    const mine = rangeGeneration;
    rangeBusy = true;
    set(withLoading({...state, error: errorAfter('range')}));
    try {
        const res = await api.listEvents(teamId, from, to);
        if (mine !== rangeGeneration) {
            return;
        }
        rangeBusy = false;
        eventTombstones.clear(); // the server's list is the truth again
        set(withLoading({...state, events: byId(res.events ?? []), occurrences: res.occurrences ?? [], range: {from, to}, truncated: Boolean(res.truncated), error: errorAfter('range')}));
    } catch (err) {
        if (mine === rangeGeneration) {
            rangeBusy = false;
            set(withLoading({...state, error: failWith('range', errorText(err, 'Could not load events.'))}));
        }
    }
}

const reloadRange = () => (state.range ? loadRange(state.teamId, state.range.from, state.range.to) : undefined);

export function reloadCalendarIfLoaded() {
    if (!state.loaded) {
        return undefined;
    }
    return Promise.all([loadCalendars(state.teamId, state.userId), reloadRange()]);
}

function scheduleRangeReload() {
    clearReloadTimer();
    const epoch = teamEpoch;
    reloadTimer = setTimeout(() => {
        reloadTimer = undefined;
        if (epoch === teamEpoch) {
            reloadRange();
        }
    }, RELOAD_DELAY_MS);
}

// ---- local application ----

function applyCalendar(c: Calendar) {
    const old = own(state.calendars, c.id);
    if (calendarTombstones.has(c.id) || (old && old.update_at >= c.update_at)) {
        return;
    }
    set({...state, calendars: {...state.calendars, [c.id]: c}});
}

// Removes a deleted calendar's id from the persisted hidden list.
function forgetHidden(id: string) {
    const stored = readHidden(state.userId, state.teamId);
    if (stored.delete(id)) {
        try {
            localStorage.setItem(hiddenKey(state.userId, state.teamId), JSON.stringify([...stored]));
        } catch {
            // Storage unavailable: hiding is best effort.
        }
    }
}

function dropCalendar(id: string) {
    calendarTombstones.add(id);
    forgetHidden(id);
    const eventIds = Object.values(state.events).filter((e) => e.calendar_id === id).map((e) => e.id);
    if (!has(state.calendars, id) && eventIds.length === 0 && !state.hidden.has(id)) {
        return;
    }
    const hidden = new Set(state.hidden);
    hidden.delete(id);
    set({
        ...state,
        calendars: withoutKeys(state.calendars, [id]),
        events: withoutKeys(state.events, eventIds),
        occurrences: state.occurrences.filter((o) => !eventIds.includes(o.event_id)),
        hidden,
    });
}

const overlaps = (e: {start_at: number; end_at: number}, range: {from: number; to: number}) => e.start_at < range.to && e.end_at > range.from;

// Stores a non-recurring event and its single occurrence (kept only if it overlaps the range).
function putSingle(e: CalendarEvent, range: {from: number; to: number}) {
    const others = state.occurrences.filter((o) => o.event_id !== e.id);
    set({
        ...state,
        events: {...state.events, [e.id]: e},
        occurrences: overlaps(e, range) ? [...others, {event_id: e.id, start_at: e.start_at, end_at: e.end_at}] : others,
    });
}

// Applies a saved event. Recurring ones (before or after) need the server's expansion, so reloadRecurring runs instead.
function applyEvent(e: CalendarEvent, reloadRecurring: () => void) {
    const old = own(state.events, e.id);
    if (eventTombstones.has(e.id) || !state.range || (old && old.update_at > e.update_at)) {
        return; // deleted, no range yet, or older than what is stored
    }
    if (e.rrule || old?.rrule) {
        reloadRecurring();
        return;
    }
    putSingle(e, state.range);
}

function dropEvent(id: string) {
    eventTombstones.add(id);
    if (!has(state.events, id)) {
        return;
    }
    set({...state, events: withoutKeys(state.events, [id]), occurrences: state.occurrences.filter((o) => o.event_id !== id)});
}

// ---- calendar actions (errors propagate and leave the state unchanged) ----

export async function createCalendar(teamId: string, input: NewCalendar): Promise<Calendar> {
    const epoch = teamEpoch;
    const c = await api.createCalendar(teamId, input);
    if (epoch === teamEpoch) {
        applyCalendar(c);
    }
    return c;
}

export async function patchCalendar(id: string, patch: CalendarPatch): Promise<Calendar> {
    const epoch = teamEpoch;
    const c = await api.patchCalendar(id, patch);
    if (epoch === teamEpoch) {
        applyCalendar(c);
    }
    return c;
}

export async function deleteCalendar(id: string) {
    const epoch = teamEpoch;
    await api.deleteCalendar(id);
    if (epoch === teamEpoch) {
        dropCalendar(id);
    }
}

// ---- event actions ----

export async function createEvent(calendarId: string, input: NewEvent): Promise<CalendarEvent> {
    const epoch = teamEpoch;
    const e = await api.createEvent(calendarId, input);
    if (epoch === teamEpoch) {
        applyEvent(e, reloadRange);
    }
    return e;
}

// Optimistic for a non-recurring event (before and after); a failure restores the previous event and rethrows.
export async function patchEvent(id: string, patch: EventPatch): Promise<CalendarEvent> {
    const epoch = teamEpoch;
    const old = own(state.events, id);
    const optimistic = Boolean(old) && !old!.rrule && !patch.rrule && Boolean(state.range);
    const mine = optimistic ? {...old!, ...patch} : undefined;
    if (mine) {
        putSingle(mine, state.range!);
    }
    try {
        const e = await api.patchEvent(id, patch);
        if (epoch === teamEpoch) {
            applyEvent(e, reloadRange);
        }
        return e;
    } catch (err) {
        // Revert only our own optimistic copy: a newer result, websocket update or delete stays.
        if (mine && epoch === teamEpoch && state.range && !eventTombstones.has(id) && own(state.events, id) === mine) {
            putSingle(old!, state.range);
        }
        throw err;
    }
}

export async function deleteEvent(id: string) {
    const epoch = teamEpoch;
    await api.deleteEvent(id);
    if (epoch === teamEpoch) {
        dropEvent(id);
    }
}

// ---- websocket ----

// Payload values may arrive as objects or JSON strings; ids must never be JSON-decoded.
function field<T>(data: unknown, key: string, parseJson = true): T | undefined {
    if (!data || typeof data !== 'object') {
        return undefined;
    }
    let v = (data as Record<string, unknown>)[key];
    if (parseJson && typeof v === 'string') {
        try {
            v = JSON.parse(v.replace(/^\uFEFF/, ''));
        } catch {
            // Not JSON: keep the raw string.
        }
    }
    return v as T | undefined;
}

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isObjectWithId = (v: unknown): v is {id: string} => Boolean(v) && typeof v === 'object' && nonEmpty((v as {id?: unknown}).id);

type WsMessage = {data?: unknown};
const ev = (name: string) => `custom_${pluginId}_${name}`;

// Events apply only once the calendars are loaded, and only for the loaded team.
export const calendarWsHandlers: Record<string, (msg: WsMessage) => void> = {
    [ev('calendar_created')]: (msg) => onCalendar(field<Calendar>(msg?.data, 'calendar')),
    [ev('calendar_updated')]: (msg) => onCalendar(field<Calendar>(msg?.data, 'calendar')),
    [ev('calendar_deleted')]: (msg) => {
        const id = field<string>(msg?.data, 'calendar_id', false);
        if (state.loaded && nonEmpty(id)) {
            dropCalendar(id);
        }
    },
    [ev('calendar_event_created')]: (msg) => onEvent(field<CalendarEvent>(msg?.data, 'event'), false),
    [ev('calendar_event_updated')]: (msg) => onEvent(field<CalendarEvent>(msg?.data, 'event'), true),
    [ev('calendar_event_deleted')]: (msg) => {
        const id = field<string>(msg?.data, 'event_id', false);
        if (state.loaded && nonEmpty(id)) {
            dropEvent(id);
        }
    },
};

function onCalendar(c: Calendar | undefined) {
    if (state.loaded && isObjectWithId(c) && c.team_id === state.teamId) {
        applyCalendar(c);
    }
}

function onEvent(e: CalendarEvent | undefined, isUpdate: boolean) {
    if (!state.loaded || !isObjectWithId(e) || e.team_id !== state.teamId) {
        return;
    }
    const old = own(state.events, e.id);
    if (old && old.update_at === e.update_at) {
        return; // a duplicate event
    }
    if (isUpdate) {
        eventTombstones.delete(e.id);
    }
    applyEvent(e, scheduleRangeReload);
}

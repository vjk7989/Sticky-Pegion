// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import {listInbox, markAllInboxRead, markInboxRead} from './client';
import type {InboxItem} from './types';

export type InboxState = {
    items: InboxItem[]; // newest first, unique by id
    unreadCount: number;
    loaded: boolean;
    loading: boolean;
    nextPage: number; // the page loadMoreInbox() asks for
    hasMore: boolean; // the last page loaded was full
    error?: string;
};

export const PAGE_SIZE = 60;

export const initialInbox: InboxState = {items: [], unreadCount: 0, loaded: false, loading: false, nextPage: 1, hasMore: false};

let state = initialInbox;
const listeners = new Set<() => void>();

function set(next: InboxState) {
    state = next;
    listeners.forEach((l) => l());
}

export const getInbox = () => state;
export const selectInbox = (s: InboxState) => s;
export const selectUnreadCount = (s: InboxState) => s.unreadCount;

export function subscribeInbox(listener: () => void) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function resetInbox() {
    generation += 1; // results of loads started before the reset are dropped
    inflight = 0;
    epoch += 1;
    liveDuringReload.clear();
    set(initialInbox);
}

export const useInbox = () => useSyncExternalStore(subscribeInbox, getInbox);

const isUnread = (i: InboxItem) => !i.read_at;

// Newest first: create_at DESC, then id DESC.
const before = (a: InboxItem, b: InboxItem) => a.create_at > b.create_at || (a.create_at === b.create_at && a.id > b.id);

function dedupe(items: InboxItem[]): InboxItem[] {
    return [...new Map(items.map((i) => [i.id, i])).values()];
}

function insertSorted(items: InboxItem[], item: InboxItem): InboxItem[] {
    const rest = items.filter((i) => i.id !== item.id);
    const at = rest.findIndex((i) => before(item, i));
    return at === -1 ? [...rest, item] : [...rest.slice(0, at), item, ...rest.slice(at)];
}

let generation = 0; // bumped by every page-0 load; older results are dropped
let inflight = 0; // loading follows this counter
let epoch = 0; // bumped by a successful markAllRead; cancels rollbacks of earlier markReads
const liveDuringReload = new Map<string, InboxItem>(); // items received while a page-0 reload is in flight

// Page 0 replaces the list; later pages append, skipping ids already present. The count comes from the server.
// Results of a page-0 load superseded by a newer one, or of a later page whose base list was replaced, are dropped.
export async function loadInbox(page = 0) {
    if (page === 0) {
        generation += 1;
        liveDuringReload.clear();
    }
    const base = generation;
    inflight += 1;
    set({...state, loading: true, error: undefined});

    // Called once per load; loading goes false only when the last in-flight load settles.
    const settle = () => {
        inflight = Math.max(0, inflight - 1);
        return inflight > 0;
    };
    let res: Awaited<ReturnType<typeof listInbox>>;
    try {
        res = await listInbox(page);
    } catch (err) {
        const loading = settle();
        if (base === generation) {
            set({...state, loading, error: err instanceof Error ? err.message : 'Could not load the inbox.'});
        } else if (!loading && state.loading) {
            set({...state, loading});
        }
        return;
    }
    const loading = settle();
    if (base !== generation) {
        if (!loading && state.loading) {
            set({...state, loading});
        }
        return;
    }
    let items: InboxItem[];
    let unreadCount = res.unread_count;
    if (page === 0) {
        items = dedupe(res.items);
        const have = new Set(items.map((i) => i.id));
        const missing = [...liveDuringReload.values()].filter((i) => !have.has(i.id));
        liveDuringReload.clear();
        if (missing.length > 0) {
            items = missing.reduce(insertSorted, items);
            unreadCount += missing.filter(isUnread).length;
        }
    } else {
        items = [...state.items, ...dedupe(res.items).filter((i) => !state.items.some((s) => s.id === i.id))];
    }
    set({...state, items, unreadCount, loaded: true, loading, nextPage: page + 1, hasMore: res.items.length === PAGE_SIZE});
}

export function loadMoreInbox() {
    if (!state.hasMore || state.loading) {
        return undefined;
    }
    return loadInbox(state.nextPage);
}

// Optimistic: only unread rows change. On failure those rows are restored and the count gets back what was
// actually taken off it (the decrement is clamped at 0), unless a successful markAllRead superseded this call.
export async function markRead(ids: string[]) {
    const wanted = new Set(ids);
    const stamp = Date.now();
    const startEpoch = epoch;
    const changed = state.items.filter((i) => wanted.has(i.id) && isUnread(i)).map((i) => i.id);
    if (changed.length === 0) {
        return;
    }
    const mine = new Set(changed);
    const taken = Math.min(state.unreadCount, changed.length);
    set({...state, error: undefined, items: state.items.map((i) => (mine.has(i.id) ? {...i, read_at: stamp} : i)), unreadCount: state.unreadCount - taken});
    try {
        await markInboxRead(changed);
    } catch (err) {
        if (epoch !== startEpoch) {
            return;
        }
        const restored = state.items.filter((i) => mine.has(i.id) && i.read_at === stamp).length;
        set({
            ...state,
            error: err instanceof Error ? err.message : 'Could not mark as read.',
            items: state.items.map((i) => (mine.has(i.id) && i.read_at === stamp ? {...i, read_at: 0} : i)),
            unreadCount: state.unreadCount + Math.min(taken, restored),
        });
    }
}

export async function markAllRead() {
    const stamp = Date.now();
    const changed = new Set(state.items.filter(isUnread).map((i) => i.id));
    const removedCount = state.unreadCount;
    if (changed.size === 0 && removedCount === 0) {
        return;
    }
    set({...state, error: undefined, items: state.items.map((i) => (changed.has(i.id) ? {...i, read_at: stamp} : i)), unreadCount: 0});
    try {
        await markAllInboxRead();
        epoch += 1;
    } catch (err) {
        set({
            ...state,
            error: err instanceof Error ? err.message : 'Could not mark all as read.',
            items: state.items.map((i) => (changed.has(i.id) && i.read_at === stamp ? {...i, read_at: 0} : i)),
            unreadCount: state.unreadCount + removedCount,
        });
    }
}

const finite = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

// Upsert by id at its newest-first position. Ignored unless create_at is a finite number and read_at is a finite
// number or absent. Count: +1 when new and unread or read-then-unread; -1 (clamped) when unread-then-read, e.g.
// read on another device.
export function inboxItemReceived(raw: InboxItem) {
    if (!raw || !finite(raw.create_at) || (raw.read_at !== undefined && !finite(raw.read_at))) {
        return;
    }
    const item = raw.read_at === undefined ? {...raw, read_at: 0} : raw;
    const prev = state.items.find((i) => i.id === item.id);
    let delta = 0;
    if (isUnread(item) && (!prev || !isUnread(prev))) {
        delta = 1;
    } else if (!isUnread(item) && prev && isUnread(prev)) {
        delta = -1;
    }
    if (inflight > 0) {
        liveDuringReload.set(item.id, item);
    }
    set({...state, items: insertSorted(state.items, item), unreadCount: Math.max(0, state.unreadCount + delta)});
}

export function reloadInboxIfLoaded() {
    if (state.loaded) {
        return loadInbox(0);
    }
    return undefined;
}

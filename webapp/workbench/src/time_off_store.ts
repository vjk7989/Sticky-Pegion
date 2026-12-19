// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import * as api from './client';
import type {TimeOff, TimeOffInput, TimeOffPatch} from './types';

export type TimeOffState = {
    teamId: string;
    from: string;
    to: string;
    entries: TimeOff[];
    loading: boolean;
    error: string;
};

let state: TimeOffState = {teamId: '', from: '', to: '', entries: [], loading: false, error: ''};
const listeners = new Set<() => void>();
let generation = 0; // bumped by every load; results of older loads (other team or range) are dropped

function set(patch: Partial<TimeOffState>) {
    state = {...state, ...patch};
    listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const getTimeOffState = () => state;

export const useTimeOff = () => useSyncExternalStore(subscribe, getTimeOffState);

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Request failed');

async function fetchAll() {
    generation += 1;
    const mine = generation;
    try {
        const entries = await api.listTimeOff(state.teamId, state.from, state.to);
        if (mine === generation) {
            set({entries, loading: false, error: ''});
        }
    } catch (err) {
        if (mine === generation) {
            set({loading: false, error: errorText(err)});
        }
    }
}

export async function loadTimeOff(teamId: string, from: string, to: string) {
    if (teamId === state.teamId) {
        set({from, to, loading: true, error: ''});
    } else {
        set({teamId, from, to, entries: [], loading: true, error: ''});
    }
    await fetchAll();
}

async function mutate(fn: (teamId: string) => Promise<unknown>) {
    try {
        await fn(state.teamId);
    } catch (err) {
        set({error: errorText(err)});
        throw err;
    }
    await fetchAll();
}

export const addTimeOff = (input: TimeOffInput) => mutate((t) => api.createTimeOff(t, input));

export const editTimeOff = (id: string, patch: TimeOffPatch) => mutate(() => api.patchTimeOff(id, patch));

export const removeTimeOff = (id: string) => mutate(() => api.deleteTimeOff(id));

const pad = (n: number) => String(n).padStart(2, '0');

// First and last day (YYYY-MM-DD) of a month; month is 1-12.
export function monthRange(year: number, month: number): {from: string; to: string} {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return {from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(last)}`};
}

const utcDay = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
};

// Inclusive number of days between two YYYY-MM-DD dates.
export const inclusiveDays = (start: string, end: string) => ((utcDay(end) - utcDay(start)) / 86400000) + 1;

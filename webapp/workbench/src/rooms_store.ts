// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import * as api from './client';
import {pluginId} from './manifest';
import type {Room, RoomInput, RoomMove} from './types';

export type RoomsState = {
    teamId: string;
    rooms: Room[];
    loading: boolean;
    error: string;
};

export const GRID_COLS = 12;
export const GRID_ROWS = 24;

let state: RoomsState = {teamId: '', rooms: [], loading: false, error: ''};
const listeners = new Set<() => void>();
let generation = 0; // bumped by every load; results of older loads are dropped

function set(patch: Partial<RoomsState>) {
    state = {...state, ...patch};
    listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const getRoomsState = () => state;

export const useRooms = () => useSyncExternalStore(subscribe, getRoomsState);

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Request failed');

async function fetchAll() {
    generation += 1;
    const mine = generation;
    try {
        const rooms = await api.listRooms(state.teamId);
        if (mine === generation) {
            set({rooms, loading: false, error: ''});
        }
    } catch (err) {
        if (mine === generation) {
            set({loading: false, error: errorText(err)});
        }
    }
}

export async function loadRooms(teamId: string) {
    if (teamId === state.teamId) {
        set({loading: true, error: ''});
    } else {
        set({teamId, rooms: [], loading: true, error: ''});
    }
    await fetchAll();
}

export async function onRoomsChanged(teamId: string) {
    if (teamId && teamId === state.teamId) {
        await fetchAll();
    }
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

export const createRoomAt = (input: RoomInput) => mutate((t) => api.createRoom(t, input));

export const moveRoomTo = (id: string, move: RoomMove) => mutate(() => api.moveRoom(id, move));

export const removeRoom = (id: string) => mutate(() => api.deleteRoom(id));

// First cell (row-major: y, then x) where a w x h box fits on the grid without overlapping a room.
export function freeCell(rooms: Room[], w: number, h: number): {x: number; y: number} | null {
    for (let y = 0; y + h <= GRID_ROWS; y++) {
        for (let x = 0; x + w <= GRID_COLS; x++) {
            const clash = rooms.some((r) => x < r.x + r.w && r.x < x + w && y < r.y + r.h && r.y < y + h);
            if (!clash) {
                return {x, y};
            }
        }
    }
    return null;
}

export const roomsWsHandlers: Record<string, (msg: {data?: unknown}) => void> = {
    [`custom_${pluginId}_rooms_changed`]: (msg) => {
        const teamId = (msg?.data as {team_id?: unknown} | undefined)?.team_id;
        if (typeof teamId === 'string') {
            onRoomsChanged(teamId);
        }
    },
};

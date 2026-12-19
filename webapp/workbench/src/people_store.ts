// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import * as api from './client';
import type {Department, DepartmentInput, DepartmentPatch, HRProfile, HRProfileInput, TeamUser} from './types';

export type PeopleState = {
    teamId: string;
    users: TeamUser[];
    profiles: Record<string, HRProfile>;
    departments: Department[];
    canAdmin: boolean;
    loading: boolean;
    error: string;
};

let state: PeopleState = {teamId: '', users: [], profiles: {}, departments: [], canAdmin: false, loading: false, error: ''};
const listeners = new Set<() => void>();
let generation = 0; // bumped by every load; results of older loads are dropped

function set(patch: Partial<PeopleState>) {
    state = {...state, ...patch};
    listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const getPeopleState = () => state;

export const usePeople = () => useSyncExternalStore(subscribe, getPeopleState);

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Request failed');

async function fetchAll() {
    generation += 1;
    const mine = generation;
    const {teamId} = state;
    try {
        const [users, listing, departments] = await Promise.all([api.listTeamUsers(teamId), api.getPeople(teamId), api.listDepartments(teamId)]);
        if (mine === generation) {
            const profiles: Record<string, HRProfile> = {};
            for (const p of listing.profiles) {
                profiles[p.user_id] = p;
            }
            set({users, profiles, departments, canAdmin: listing.can_admin, loading: false, error: ''});
        }
    } catch (err) {
        if (mine === generation) {
            set({loading: false, error: errorText(err)});
        }
    }
}

export async function loadPeople(teamId: string) {
    if (teamId === state.teamId) {
        set({loading: true, error: ''});
    } else {
        set({teamId, users: [], profiles: {}, departments: [], canAdmin: false, loading: true, error: ''});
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

export const saveProfile = (userId: string, input: HRProfileInput) => mutate((t) => api.putProfile(t, userId, input));

export const createDept = (input: DepartmentInput) => mutate((t) => api.createDepartment(t, input));

export const patchDept = (id: string, patch: DepartmentPatch) => mutate(() => api.patchDepartment(id, patch));

export const deleteDept = (id: string) => mutate(() => api.deleteDepartment(id));

export function displayName(u: TeamUser): string {
    const full = `${u.first_name} ${u.last_name}`.trim();
    return full || u.nickname || u.username;
}

const byName = (a: Department, b: Department) => {
    const x = a.name.toLowerCase();
    const y = b.name.toLowerCase();
    if (x !== y) {
        return x < y ? -1 : 1;
    }
    if (a.id === b.id) {
        return 0;
    }
    return a.id < b.id ? -1 : 1;
};

// Pre-order walk. A department whose parent is missing is a root; departments only reachable through a
// cycle are emitted once, as roots, after the real roots.
export function departmentTree(depts: Department[]): Array<{dept: Department; depth: number}> {
    const ids = new Set(depts.map((d) => d.id));
    const children = new Map<string, Department[]>();
    const roots: Department[] = [];
    for (const d of depts) {
        if (d.parent_id && ids.has(d.parent_id) && d.parent_id !== d.id) {
            children.set(d.parent_id, [...(children.get(d.parent_id) || []), d]);
        } else {
            roots.push(d);
        }
    }
    const out: Array<{dept: Department; depth: number}> = [];
    const seen = new Set<string>();
    const walk = (d: Department, depth: number) => {
        if (seen.has(d.id)) {
            return;
        }
        seen.add(d.id);
        out.push({dept: d, depth});
        (children.get(d.id) || []).sort(byName).forEach((c) => walk(c, depth + 1));
    };
    roots.sort(byName).forEach((d) => walk(d, 0));
    [...depts].sort(byName).forEach((d) => walk(d, 0));
    return out;
}

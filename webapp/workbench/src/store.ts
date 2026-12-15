// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import {pluginId} from './manifest';
import type {Issue, Project} from './types';

export type TrackerState = {
    projects: Project[]; // ordered by name
    issues: Issue[]; // ordered by sort_order, then number
    deletedIssueIds: string[]; // tombstones: late create/update events for these ids are ignored
};

const MAX_TOMBSTONES = 200;

export type Action =
    | {type: 'projectsLoaded'; projects: Project[]} |
    {type: 'projectCreated'; project: Project} |

    // replace: a full, unfiltered load of page 0 of one project replaces that project's issues.
    {type: 'issuesLoaded'; issues: Issue[]; replace?: {projectId: string}} |
    {type: 'issueUpserted'; issue: Issue} |
    {type: 'issueDeleted'; issueId: string};

export const initialState: TrackerState = {projects: [], issues: [], deletedIssueIds: []};

const byName = (a: Project, b: Project) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
const byOrder = (a: Issue, b: Issue) => (a.sort_order - b.sort_order) || (a.number - b.number) || a.id.localeCompare(b.id);

// Inserts or replaces items by id. An incoming item older than the stored one (by update_at) is dropped;
// equal replaces. Duplicate ids inside one batch: the last wins.
function upsert<T extends {id: string; update_at: number}>(list: T[], items: T[], cmp: (a: T, b: T) => number): T[] {
    const incoming = new Map(items.map((i) => [i.id, i]));
    const stored = new Map(list.map((i) => [i.id, i]));
    const accepted = [...incoming.values()].filter((i) => {
        const old = stored.get(i.id);
        return !old || i.update_at >= old.update_at;
    });
    const ids = new Set(accepted.map((i) => i.id));
    return [...list.filter((i) => !ids.has(i.id)), ...accepted].sort(cmp);
}

export function reducer(state: TrackerState, action: Action): TrackerState {
    switch (action.type) {
    case 'projectsLoaded':
        return {...state, projects: upsert(state.projects, action.projects, byName)};
    case 'projectCreated':
        return {...state, projects: upsert(state.projects, [action.project], byName)};
    case 'issuesLoaded': {
        // The server is the source of truth: loaded ids clear their tombstones.
        const loaded = new Set(action.issues.map((i) => i.id));
        const deletedIssueIds = state.deletedIssueIds.filter((id) => !loaded.has(id));
        if (action.replace) {
            const kept = state.issues.filter((i) => i.project_id !== action.replace?.projectId);
            const unique = [...new Map(action.issues.map((i) => [i.id, i])).values()];
            return {...state, deletedIssueIds, issues: [...kept.filter((i) => !loaded.has(i.id)), ...unique].sort(byOrder)};
        }
        return {...state, deletedIssueIds, issues: upsert(state.issues, action.issues, byOrder)};
    }
    case 'issueUpserted':
        if (state.deletedIssueIds.includes(action.issue.id)) {
            return state;
        }
        return {...state, issues: upsert(state.issues, [action.issue], byOrder)};
    case 'issueDeleted':
        return {
            ...state,
            issues: state.issues.filter((i) => i.id !== action.issueId),
            deletedIssueIds: [...state.deletedIssueIds.filter((id) => id !== action.issueId), action.issueId].slice(-MAX_TOMBSTONES),
        };
    default:
        return state;
    }
}

let state = initialState;
const listeners = new Set<() => void>();

export const getState = () => state;

export function dispatch(action: Action) {
    const next = reducer(state, action);
    if (next !== state) {
        state = next;
        listeners.forEach((l) => l());
    }
}

export function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function resetState() {
    state = initialState;
    listeners.forEach((l) => l());
}

export const useTrackerState = () => useSyncExternalStore(subscribe, getState);

// Mattermost may deliver custom event values as objects or JSON strings. Pass parseJson=false for plain
// string fields (ids), which must never be JSON-decoded.
function field<T>(data: unknown, key: string, parseJson = true): T | undefined {
    if (!data || typeof data !== 'object') {
        return undefined;
    }
    let v = (data as Record<string, unknown>)[key];
    if (parseJson && typeof v === 'string') {
        try {
            v = JSON.parse(v);
        } catch {
            // Not JSON: keep the raw string.
        }
    }
    return v as T | undefined;
}

type WsMessage = {data?: unknown};

export const wsHandlers: Record<string, (msg: WsMessage) => void> = {
    [`custom_${pluginId}_project_created`]: (msg) => {
        const project = field<Project>(msg?.data, 'project');
        if (project?.id) {
            dispatch({type: 'projectCreated', project});
        }
    },
    [`custom_${pluginId}_issue_created`]: (msg) => {
        const issue = field<Issue>(msg?.data, 'issue');
        if (issue?.id) {
            dispatch({type: 'issueUpserted', issue});
        }
    },
    [`custom_${pluginId}_issue_updated`]: (msg) => {
        const issue = field<Issue>(msg?.data, 'issue');
        if (issue?.id) {
            dispatch({type: 'issueUpserted', issue});
        }
    },
    [`custom_${pluginId}_issue_deleted`]: (msg) => {
        const issueId = field<string>(msg?.data, 'issue_id', false);
        if (issueId) {
            dispatch({type: 'issueDeleted', issueId});
        }
    },
};

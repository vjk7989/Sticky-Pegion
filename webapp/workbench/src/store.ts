// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import {listIssues, listProjects} from './client';
import {inboxItemReceived} from './inbox_store';
import {pluginId} from './manifest';
import type {InboxItem, Issue, Project} from './types';

export type TrackerState = {
    projects: Project[]; // ordered by name
    issues: Issue[]; // ordered by sort_order, then number
    deletedIssueIds: string[]; // tombstones: late create/update events for these ids are ignored
    deletedAt: Record<string, number>; // client time of each tombstone, so a snapshot fetched earlier cannot resurrect the issue
};

const MAX_TOMBSTONES = 200;

// projectsLoaded.replaceTeam: the load is the full project set of that team; its other projects (and their issues) are dropped.
export type Action =
    | {type: 'projectsLoaded'; projects: Project[]; replaceTeam?: string} |
    {type: 'projectCreated'; project: Project} |

    // replace: a full, unfiltered load of page 0 of one project replaces that project's issues.
    // since: client time the fetch started; changes made locally after it win over the snapshot.
    {type: 'issuesLoaded'; issues: Issue[]; replace?: {projectId: string}; since?: number} |
    {type: 'issueUpserted'; issue: Issue} |
    {type: 'issueDeleted'; issueId: string; at?: number};

export const initialState: TrackerState = {projects: [], issues: [], deletedIssueIds: [], deletedAt: {}};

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
    case 'projectsLoaded': {
        if (!action.replaceTeam) {
            return {...state, projects: upsert(state.projects, action.projects, byName)};
        }
        const keep = new Set(action.projects.map((p) => p.id));
        const gone = new Set(state.projects.filter((p) => p.team_id === action.replaceTeam && !keep.has(p.id)).map((p) => p.id));
        return {
            ...state,
            projects: upsert(state.projects.filter((p) => !gone.has(p.id)), action.projects, byName),
            issues: state.issues.filter((i) => !gone.has(i.project_id)),
        };
    }
    case 'projectCreated':
        return {...state, projects: upsert(state.projects, [action.project], byName)};
    case 'issuesLoaded': {
        // The server is the source of truth: loaded ids clear their tombstones, except a snapshot fetched
        // before the deletion (tombstone time >= since), which is skipped and keeps its tombstone.
        const since = action.since ?? Infinity;
        const incoming = action.issues.filter((i) => !(state.deletedIssueIds.includes(i.id) && (state.deletedAt[i.id] ?? 0) >= since));
        const loaded = new Set(incoming.map((i) => i.id));
        const deletedIssueIds = state.deletedIssueIds.filter((id) => !loaded.has(id));
        const deletedAt = Object.fromEntries(deletedIssueIds.map((id) => [id, state.deletedAt[id] ?? 0]));
        if (action.replace) {
            const projectId = action.replace.projectId;
            const kept = state.issues.filter((i) => i.project_id !== projectId);
            const local = new Map(state.issues.filter((i) => i.project_id === projectId).map((i) => [i.id, i]));
            const unique = [...new Map(incoming.map((i) => [i.id, i])).values()].map((i) => {
                const mine = local.get(i.id);
                return mine && mine.update_at > i.update_at ? mine : i;
            });
            const seen = new Set(unique.map((i) => i.id));
            const created = action.since === undefined ? [] : [...local.values()].filter((i) => i.create_at >= since && !seen.has(i.id));
            return {...state, deletedIssueIds, deletedAt, issues: [...kept.filter((i) => !loaded.has(i.id)), ...unique, ...created].sort(byOrder)};
        }
        return {...state, deletedIssueIds, deletedAt, issues: upsert(state.issues, incoming, byOrder)};
    }
    case 'issueUpserted':
        if (state.deletedIssueIds.includes(action.issue.id)) {
            return state;
        }
        return {...state, issues: upsert(state.issues, [action.issue], byOrder)};
    case 'issueDeleted': {
        const deletedIssueIds = [...state.deletedIssueIds.filter((id) => id !== action.issueId), action.issueId].slice(-MAX_TOMBSTONES);
        return {
            ...state,
            issues: state.issues.filter((i) => i.id !== action.issueId),
            deletedIssueIds,
            deletedAt: Object.fromEntries(deletedIssueIds.map((id) => [id, id === action.issueId ? (action.at ?? Date.now()) : (state.deletedAt[id] ?? 0)])),
        };
    }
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

// Reloads what the user is looking at after a websocket reconnect, since events may have been missed.
// Guarantees: only the newest resync per team applies (older ones are dropped); results are dropped if the
// current team changed; the team's project set is replaced (removed projects lose their issues); each
// project that already has issues gets its page 0 replaced, but local changes made after the fetch started
// (newer updates, deletions, creations) win over the snapshot. Only page 0 (200 issues) is reloaded, so issues
// loaded from later pages are dropped. Errors are swallowed so they cannot break later events.
const resyncGeneration = new Map<string, number>();

export async function resync(teamId: string, currentTeamId: () => string) {
    if (!teamId || currentTeamId() !== teamId) {
        return;
    }
    const generation = (resyncGeneration.get(teamId) ?? 0) + 1;
    resyncGeneration.set(teamId, generation);
    const live = () => currentTeamId() === teamId && resyncGeneration.get(teamId) === generation;
    try {
        const projects = await listProjects(teamId);
        if (!live()) {
            return;
        }
        dispatch({type: 'projectsLoaded', projects, replaceTeam: teamId});
        if (!live()) {
            return;
        }
        const loaded = new Set(state.issues.map((i) => i.project_id));
        await Promise.all(projects.filter((p) => loaded.has(p.id)).map(async (p) => {
            const since = Date.now();
            try {
                const issues = await listIssues(p.id, {page: 0, per_page: 200});
                if (live()) {
                    dispatch({type: 'issuesLoaded', issues, replace: {projectId: p.id}, since});
                }
            } catch (err) {
                console.warn('workbench: resync of project issues failed', err); // eslint-disable-line no-console
            }
        }));
    } catch (err) {
        console.warn('workbench: resync failed', err); // eslint-disable-line no-console
    }
}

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
    [`custom_${pluginId}_inbox_item`]: (msg) => {
        const item = field<InboxItem>(msg?.data, 'item');
        if (item && typeof item === 'object' && typeof item.id === 'string' && item.id !== '') {
            inboxItemReceived(item);
        }
    },
    [`custom_${pluginId}_issue_deleted`]: (msg) => {
        const issueId = field<string>(msg?.data, 'issue_id', false);
        if (issueId) {
            dispatch({type: 'issueDeleted', issueId});
        }
    },
};

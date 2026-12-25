// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import {getProject, listIssues, listLabels, listProjects} from './client';
import {inboxItemReceived} from './inbox_store';
import {pluginId} from './manifest';
import type {Component, InboxItem, Issue, Label, Milestone, Project, ProjectSprints} from './types';

export type TrackerState = {
    projects: Project[]; // ordered by name
    issues: Issue[]; // ordered by sort_order, then number
    deletedIssueIds: string[]; // tombstones: late create/update events for these ids are ignored
    deletedAt: Record<string, number>; // client time of each tombstone, so a snapshot fetched earlier cannot resurrect the issue
    labels: Record<string, Record<string, Label>>; // teamId -> labelId -> label
    milestones: Record<string, Record<string, Milestone>>; // projectId -> milestoneId -> milestone
    components: Record<string, Record<string, Component>>; // projectId -> componentId -> component
    sprints: Record<string, ProjectSprints>; // projectId -> the project's sprint settings and sprints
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
    {type: 'issueDeleted'; issueId: string; at?: number} |
    {type: 'labelsLoaded'; teamId: string; labels: Label[]} |
    {type: 'projectMetaLoaded'; projectId: string; milestones: Milestone[]; components: Component[]; sprints?: ProjectSprints} |
    {type: 'labelUpserted'; label: Label} |
    {type: 'labelDeleted'; id: string; teamId?: string} | // teamId is not trusted: the label is found by id
    {type: 'milestoneUpserted'; milestone: Milestone} |
    {type: 'milestoneDeleted'; id: string; projectId?: string} | // projectId is only a fallback when no project stores the id
    {type: 'componentUpserted'; component: Component} |
    {type: 'componentDeleted'; id: string; projectId?: string};

export const initialState: TrackerState = {projects: [], issues: [], deletedIssueIds: [], deletedAt: {}, labels: {}, milestones: {}, components: {}, sprints: {}};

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

const byId = <T extends {id: string}>(items: T[]): Record<string, T> => Object.fromEntries(items.map((i) => [i.id, i]));

// Sets one item in a two-level map, unless the stored copy is newer (by update_at).
function setMeta<T extends {id: string; update_at: number}>(map: Record<string, Record<string, T>>, key: string, item: T) {
    const old = map[key]?.[item.id];
    if (old && item.update_at < old.update_at) {
        return map;
    }
    return {...map, [key]: {...map[key], [item.id]: item}};
}

// Finds the scope that stores id.
const findScope = <T>(map: Record<string, Record<string, T>>, id: string) => Object.keys(map).find((k) => id in map[k]);

function removeMeta<T>(map: Record<string, Record<string, T>>, key: string | undefined, id: string) {
    if (key === undefined) {
        return map;
    }
    const {[id]: removed, ...rest} = map[key]; // eslint-disable-line @typescript-eslint/no-unused-vars
    return {...map, [key]: rest};
}

function dropKeys<T>(map: Record<string, T>, keys: Set<string>): Record<string, T> {
    return Object.keys(map).some((k) => keys.has(k)) ? Object.fromEntries(Object.entries(map).filter(([k]) => !keys.has(k))) : map;
}

// Deletes a milestone or component by id from the project that stores it, then mirrors the cascade on issues.
function deleteProjectMeta(state: TrackerState, kind: 'milestones' | 'components', id: string, fallbackProjectId?: string): TrackerState {
    const owner = findScope(state[kind], id);
    const issues = clearIssueRef(state.issues, kind === 'milestones' ? 'milestone_id' : 'component_id', id, owner ?? fallbackProjectId);
    if (owner === undefined && issues === state.issues) {
        return state;
    }
    return {...state, [kind]: removeMeta(state[kind], owner, id), issues};
}

// Mirrors the server cascade (ADR-025) on loaded issues; update_at is left alone.
function clearIssueRef(issues: Issue[], kind: 'milestone_id' | 'component_id' | 'label_ids', id: string, projectId?: string): Issue[] {
    let changed = false;
    const next = issues.map((i) => {
        if (projectId !== undefined && i.project_id !== projectId) {
            return i;
        }
        if (kind === 'label_ids') {
            if (!i.label_ids?.includes(id)) {
                return i;
            }
            changed = true;
            return {...i, label_ids: i.label_ids.filter((l) => l !== id)};
        }
        if (i[kind] !== id) {
            return i;
        }
        changed = true;
        return {...i, [kind]: ''};
    });
    return changed ? next : issues;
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
            milestones: dropKeys(state.milestones, gone),
            components: dropKeys(state.components, gone),
            sprints: dropKeys(state.sprints, gone),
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
    case 'labelsLoaded':
        return {...state, labels: {...state.labels, [action.teamId]: byId(action.labels)}};
    case 'projectMetaLoaded':
        return {
            ...state,
            milestones: {...state.milestones, [action.projectId]: byId(action.milestones ?? [])},
            components: {...state.components, [action.projectId]: byId(action.components ?? [])},
            sprints: action.sprints ? {...state.sprints, [action.projectId]: action.sprints} : state.sprints,
        };
    case 'labelUpserted': {
        // A label lives under exactly one team: drop any copy stored under another team first.
        const other = Object.keys(state.labels).filter((t) => t !== action.label.team_id && action.label.id in state.labels[t]);
        const base = other.reduce((m, t) => removeMeta(m, t, action.label.id), state.labels);
        const labels = setMeta(base, action.label.team_id, action.label);
        return labels === state.labels ? state : {...state, labels};
    }
    case 'labelDeleted': {
        const owner = findScope(state.labels, action.id);
        const issues = clearIssueRef(state.issues, 'label_ids', action.id);
        return owner === undefined && issues === state.issues ? state : {...state, labels: removeMeta(state.labels, owner, action.id), issues};
    }
    case 'milestoneUpserted': {
        const milestones = setMeta(state.milestones, action.milestone.project_id, action.milestone);
        return milestones === state.milestones ? state : {...state, milestones};
    }
    case 'milestoneDeleted':
        return deleteProjectMeta(state, 'milestones', action.id, action.projectId);
    case 'componentUpserted': {
        const components = setMeta(state.components, action.component.project_id, action.component);
        return components === state.components ? state : {...state, components};
    }
    case 'componentDeleted':
        return deleteProjectMeta(state, 'components', action.id, action.projectId);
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

export async function loadLabels(teamId: string) {
    dispatch({type: 'labelsLoaded', teamId, labels: await listLabels(teamId)});
}

// Project reads overlap (views, dialog, events, reconnect) and can answer out of order. Call before reading a
// project; pass the answer's sprints through the returned function just before storing them. It gives undefined
// (keep what is stored) when a read that started later has already stored its own.
let sprintReads = 0;
const storedSprintRead = new Map<string, number>();

export function startSprintRead(projectId: string) {
    const read = ++sprintReads;
    return (sprints: ProjectSprints | undefined) => {
        if (!sprints || read < (storedSprintRead.get(projectId) ?? 0)) {
            return undefined;
        }
        storedSprintRead.set(projectId, read);
        return sprints;
    };
}

export async function loadProjectMeta(projectId: string) {
    const sprintsOf = startSprintRead(projectId);
    const detail = await getProject(projectId);
    dispatch({type: 'projectMetaLoaded', projectId, milestones: detail.milestones ?? [], components: detail.components ?? [], sprints: sprintsOf(detail.sprints)});
}

// Counts the sprints_changed refetches per project: an answer overtaken by a newer refetch is dropped.
const sprintGeneration = new Map<string, number>();

// A rollover or a sprint change moves issues between sprints, so both the project and its issues are reread.
async function reloadSprints(projectId: string) {
    if (!(projectId in state.milestones) && !state.issues.some((i) => i.project_id === projectId)) {
        return;
    }
    const generation = (sprintGeneration.get(projectId) ?? 0) + 1;
    sprintGeneration.set(projectId, generation);
    const sprintsOf = startSprintRead(projectId);
    const since = Date.now();
    try {
        const [detail, issues] = await Promise.all([getProject(projectId), listIssues(projectId, {page: 0, per_page: 200})]);
        if (sprintGeneration.get(projectId) === generation) {
            dispatch({type: 'projectMetaLoaded', projectId, milestones: detail.milestones ?? [], components: detail.components ?? [], sprints: sprintsOf(detail.sprints)});
            dispatch({type: 'issuesLoaded', issues, replace: {projectId}, since});
        }
    } catch (err) {
        console.warn('workbench: reloading sprints failed', err); // eslint-disable-line no-console
    }
}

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
        const withMeta = new Set(Object.keys(state.milestones).concat(Object.keys(state.components)));
        const reloadMeta = Promise.all([
            (async () => {
                try {
                    const labels = await listLabels(teamId);
                    if (live()) {
                        dispatch({type: 'labelsLoaded', teamId, labels});
                    }
                } catch (err) {
                    console.warn('workbench: resync of labels failed', err); // eslint-disable-line no-console
                }
            })(),
            ...projects.filter((p) => withMeta.has(p.id) || loaded.has(p.id)).map(async (p) => {
                const sprintsOf = startSprintRead(p.id);
                try {
                    const detail = await getProject(p.id);
                    if (live()) {
                        dispatch({type: 'projectMetaLoaded', projectId: p.id, milestones: detail.milestones ?? [], components: detail.components ?? [], sprints: sprintsOf(detail.sprints)});
                    }
                } catch (err) {
                    console.warn('workbench: resync of project meta failed', err); // eslint-disable-line no-console
                }
            }),
        ]);
        await Promise.all([reloadMeta, ...projects.filter((p) => loaded.has(p.id)).map(async (p) => {
            const since = Date.now();
            try {
                const issues = await listIssues(p.id, {page: 0, per_page: 200});
                if (live()) {
                    dispatch({type: 'issuesLoaded', issues, replace: {projectId: p.id}, since});
                }
            } catch (err) {
                console.warn('workbench: resync of project issues failed', err); // eslint-disable-line no-console
            }
        })]);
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

// created/updated/deleted handlers for one metadata kind. Payloads: {<kind>} and {<kind>_id, <scopeKey>}; the scope of a delete is optional.
function metaHandlers<T extends {id: string}>(kind: string, key: string, scopeKey: string, upserted: (item: T) => Action, deleted: (id: string, scope?: string) => Action) {
    const upsertHandler = (msg: WsMessage) => {
        const item = field<T>(msg?.data, key);
        if (item && typeof item === 'object' && typeof item.id === 'string' && item.id !== '') {
            dispatch(upserted(item));
        }
    };
    return {
        [`custom_${pluginId}_${kind}_created`]: upsertHandler,
        [`custom_${pluginId}_${kind}_updated`]: upsertHandler,
        [`custom_${pluginId}_${kind}_deleted`]: (msg: WsMessage) => {
            const id = field<string>(msg?.data, `${kind}_id`, false);
            const scope = field<string>(msg?.data, scopeKey, false);
            if (typeof id === 'string' && id) {
                dispatch(deleted(id, typeof scope === 'string' && scope ? scope : undefined));
            }
        },
    };
}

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
    ...metaHandlers('label', 'label', 'team_id', (label: Label) => ({type: 'labelUpserted', label}), (id, teamId) => ({type: 'labelDeleted', id, teamId})),
    ...metaHandlers('milestone', 'milestone', 'project_id', (milestone: Milestone) => ({type: 'milestoneUpserted', milestone}), (id, projectId) => ({type: 'milestoneDeleted', id, projectId})),
    ...metaHandlers('component', 'component', 'project_id', (component: Component) => ({type: 'componentUpserted', component}), (id, projectId) => ({type: 'componentDeleted', id, projectId})),
    [`custom_${pluginId}_sprints_changed`]: (msg) => {
        const projectId = field<string>(msg?.data, 'project_id', false);
        if (projectId) {
            reloadSprints(projectId);
        }
    },
    [`custom_${pluginId}_issue_deleted`]: (msg) => {
        const issueId = field<string>(msg?.data, 'issue_id', false);
        if (issueId) {
            dispatch({type: 'issueDeleted', issueId});
        }
    },
};

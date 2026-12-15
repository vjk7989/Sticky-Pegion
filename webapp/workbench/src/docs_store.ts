// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import * as api from './client';
import {pluginId} from './manifest';
import type {Doc, DocComment, DocMeta, Teamspace} from './types';

export type DocsState = {
    teamId: string;
    teamspaces: Record<string, Teamspace>;
    docs: Record<string, DocMeta>; // metas only; content is fetched per doc
    starred: Set<string>;
    comments: Record<string, DocComment[]>; // by doc id, oldest first; present once loaded
    loaded: boolean;
    loading: boolean;
    error?: string;
};

export const initialDocs: DocsState = {teamId: '', teamspaces: {}, docs: {}, starred: new Set(), comments: {}, loaded: false, loading: false};

let state = initialDocs;
const listeners = new Set<() => void>();

function set(next: DocsState) {
    state = next;
    listeners.forEach((l) => l());
}

export const getDocs = () => state;

export function subscribeDocs(listener: () => void) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function resetDocs() {
    generation += 1;
    teamEpoch += 1;
    tombstones.clear();
    commentLoads.clear();
    set(initialDocs);
}

export const useDocs = () => useSyncExternalStore(subscribeDocs, getDocs);

// Lookups by id must only see own keys: ids like "constructor" or "__proto__" are legal strings.
const has = (map: object, key: string) => Object.hasOwn(map, key);
const own = <T>(map: Record<string, T>, key: string): T | undefined => (Object.hasOwn(map, key) ? map[key] : undefined);

const byId = <T extends {id: string}>(items: T[]): Record<string, T> => Object.fromEntries(items.map((i) => [i.id, i]));
const withoutKeys = <T>(map: Record<string, T>, keys: string[]): Record<string, T> => Object.fromEntries(Object.entries(map).filter(([k]) => !keys.includes(k)));
const errorText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

let generation = 0; // bumped by every load; results of older loads are dropped
let teamEpoch = 0; // bumped when the team changes (or the store is reset); async actions started earlier must not write
const tombstones = new Set<string>(); // doc ids deleted in the loaded team, so a late create cannot bring one back

// Loads the team's navigator. Switching team clears the previous team's data first.
export async function loadDocs(teamId: string) {
    generation += 1;
    const mine = generation;
    if (state.teamId !== teamId) {
        teamEpoch += 1;
        tombstones.clear();
        commentLoads.clear();
    }
    set(state.teamId === teamId ? {...state, loading: true, error: undefined} : {...initialDocs, teamId, loading: true});
    try {
        const nav = await api.listTeamDocs(teamId);
        if (mine !== generation) {
            return;
        }
        tombstones.clear(); // the server's list is the truth again
        set({
            ...state,
            teamId,
            teamspaces: byId(nav.teamspaces ?? []),
            docs: byId(nav.docs ?? []),
            starred: new Set(nav.starred ?? []),
            loaded: true,
            loading: false,
            error: undefined,
        });
    } catch (err) {
        if (mine === generation) {
            set({...state, loading: false, error: errorText(err, 'Could not load documents.')});
        }
    }
}

export function reloadDocsIfLoaded() {
    return state.loaded ? loadDocs(state.teamId) : undefined;
}

// ---- teamspaces (errors, including a 409, propagate and leave the state unchanged) ----

export async function createTeamspace(teamId: string, input: {name: string; description?: string}): Promise<Teamspace> {
    const epoch = teamEpoch;
    const ts = await api.createTeamspace(teamId, input);
    if (epoch === teamEpoch) {
        applyTeamspace(ts);
    }
    return ts;
}

export async function renameTeamspace(id: string, name: string): Promise<Teamspace> {
    const epoch = teamEpoch;
    const ts = await api.patchTeamspace(id, {name});
    if (epoch === teamEpoch) {
        applyTeamspace(ts);
    }
    return ts;
}

export async function deleteTeamspace(id: string) {
    const epoch = teamEpoch;
    await api.deleteTeamspace(id);
    if (epoch === teamEpoch) {
        removeTeamspace(id);
    }
}

function applyTeamspace(ts: Teamspace) {
    const old = own(state.teamspaces, ts.id);
    if (old && old.update_at >= ts.update_at) {
        return;
    }
    set({...state, teamspaces: {...state.teamspaces, [ts.id]: ts}});
}

// Removes a teamspace and, defensively, whatever it still holds (docs, their stars and comments).
function removeTeamspace(id: string) {
    const docIds = Object.values(state.docs).filter((d) => d.teamspace_id === id).map((d) => d.id);
    if (!has(state.teamspaces, id) && docIds.length === 0) {
        return;
    }
    set({
        ...state,
        teamspaces: withoutKeys(state.teamspaces, [id]),
        docs: withoutKeys(state.docs, docIds),
        comments: withoutKeys(state.comments, docIds),
        starred: new Set([...state.starred].filter((s) => !docIds.includes(s))),
    });
}

// ---- docs ----

const toMeta = (doc: Doc | DocMeta): DocMeta => {
    const {content, ...meta} = doc as Doc; // eslint-disable-line @typescript-eslint/no-unused-vars
    return meta;
};

export async function createDoc(teamspaceId: string, input: {title?: string; parent_id?: string; content?: unknown; is_template?: boolean}): Promise<Doc> {
    const epoch = teamEpoch;
    const doc = await api.createDoc(teamspaceId, input);
    if (epoch === teamEpoch) {
        applyDocSaved(toMeta(doc));
    }
    return doc;
}

// Moves and the template flag only; title and content go through the editor's own save.
export async function patchDocMeta(id: string, patch: {parent_id?: string; sort_order?: number; is_template?: boolean}) {
    const epoch = teamEpoch;
    const doc = await api.patchDoc(id, patch);
    if (epoch === teamEpoch) {
        applyDocSaved(toMeta(doc));
    }
    return doc;
}

function dropDocs(ids: string[]) {
    const present = ids.filter((id) => has(state.docs, id) || state.starred.has(id) || has(state.comments, id));
    if (present.length === 0) {
        return;
    }
    set({
        ...state,
        docs: withoutKeys(state.docs, ids),
        comments: withoutKeys(state.comments, ids),
        starred: new Set([...state.starred].filter((id) => !ids.includes(id))),
    });
}

export async function deleteDoc(id: string) {
    const epoch = teamEpoch;
    const res = await api.deleteDoc(id);
    if (epoch === teamEpoch) {
        const ids = [id, ...(res?.deleted_ids ?? [])];
        ids.forEach((d) => tombstones.add(d));
        dropDocs(ids);
    }
}

// A saved or pushed meta. A lower version is stale; at an equal version a newer update_at still applies (moves).
export function applyDocSaved(meta: DocMeta) {
    const old = own(state.docs, meta.id);
    if (tombstones.has(meta.id) || (old && (meta.version < old.version || (meta.version === old.version && meta.update_at < old.update_at)))) {
        return;
    }
    set({...state, docs: {...state.docs, [meta.id]: meta}});
}

// Optimistic; a failure restores this doc's previous star and records the error.
export async function toggleStar(id: string) {
    const epoch = teamEpoch;
    const was = state.starred.has(id);
    const flip = (on: boolean) => {
        const next = new Set(state.starred);
        if (on) {
            next.add(id);
        } else {
            next.delete(id);
        }
        return next;
    };
    set({...state, error: undefined, starred: flip(!was)});
    try {
        await (was ? api.unstarDoc(id) : api.starDoc(id));
    } catch (err) {
        if (epoch === teamEpoch) {
            set({...state, starred: flip(was), error: errorText(err, 'Could not change the star.')});
        }
    }
}

// ---- comments ----

const byCreated = (a: DocComment, b: DocComment) => (a.create_at - b.create_at) || a.id.localeCompare(b.id);

// While loadComments is in flight, events for that doc are kept here and merged into the response.
const commentLoads = new Map<string, {seq: number; seen: Map<string, DocComment>; deleted: Set<string>}>();

// Only docs whose comments were loaded keep a list; an event for any other doc is remembered only if a load is running.
function upsertComment(c: DocComment) {
    const list = own(state.comments, c.doc_id);
    if (!list) {
        commentLoads.get(c.doc_id)?.seen.set(c.id, c);
        return;
    }
    const old = list.find((x) => x.id === c.id);
    if (old && old.update_at >= c.update_at) {
        return;
    }
    set({...state, comments: {...state.comments, [c.doc_id]: [...list.filter((x) => x.id !== c.id), c].sort(byCreated)}});
}

function dropComment(docId: string, commentId: string) {
    const load = commentLoads.get(docId);
    load?.deleted.add(commentId);
    load?.seen.delete(commentId);
    const list = own(state.comments, docId);
    if (list?.some((c) => c.id === commentId)) {
        set({...state, comments: {...state.comments, [docId]: list.filter((c) => c.id !== commentId)}});
    }
}

// The response is merged with what arrived during the load: union by id, the newer update_at wins,
// and comments deleted meanwhile stay deleted. A newer load of the same doc supersedes this one.
export async function loadComments(docId: string) {
    const epoch = teamEpoch;
    const seq = (commentLoads.get(docId)?.seq ?? 0) + 1;
    const load = {seq, seen: new Map<string, DocComment>(), deleted: new Set<string>()};
    commentLoads.set(docId, load);
    try {
        const fetched = await api.listDocComments(docId);
        if (epoch !== teamEpoch || commentLoads.get(docId) !== load) {
            return;
        }
        const merged = new Map<string, DocComment>();
        for (const c of [...fetched, ...(own(state.comments, docId) ?? []), ...load.seen.values()]) {
            const old = merged.get(c.id);
            if (!load.deleted.has(c.id) && (!old || c.update_at >= old.update_at)) {
                merged.set(c.id, c);
            }
        }
        set({...state, comments: {...state.comments, [docId]: [...merged.values()].sort(byCreated)}});
    } finally {
        if (commentLoads.get(docId) === load) {
            commentLoads.delete(docId);
        }
    }
}

export async function addComment(docId: string, message: string) {
    const epoch = teamEpoch;
    const c = await api.createDocComment(docId, message);
    if (epoch === teamEpoch) {
        upsertComment(c);
    }
    return c;
}

export async function editComment(docId: string, commentId: string, message: string) {
    const epoch = teamEpoch;
    const c = await api.patchDocComment(commentId, message);
    if (epoch === teamEpoch) {
        upsertComment({...c, doc_id: c.doc_id || docId});
    }
    return c;
}

export async function removeComment(docId: string, commentId: string) {
    const epoch = teamEpoch;
    await api.deleteDocComment(commentId);
    if (epoch === teamEpoch) {
        dropComment(docId, commentId);
    }
}

// ---- recent docs (client-side, per user and team) ----

const MAX_RECENT = 8;
const recentKey = (userId: string, teamId: string) => `workbench.recentDocs.${userId}.${teamId}`;

export function recentIds(userId: string, teamId: string): string[] {
    try {
        const parsed = JSON.parse(localStorage.getItem(recentKey(userId, teamId)) ?? '[]');
        return Array.isArray(parsed) ? [...new Set(parsed.filter((x): x is string => typeof x === 'string' && x !== ''))].slice(0, MAX_RECENT) : [];
    } catch {
        return [];
    }
}

export function recordRecent(userId: string, teamId: string, docId: string) {
    const next = [docId, ...recentIds(userId, teamId).filter((id) => id !== docId)].slice(0, MAX_RECENT);
    try {
        localStorage.setItem(recentKey(userId, teamId), JSON.stringify(next));
    } catch {
        // Storage unavailable: recent docs are best effort.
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

// Events apply only once the navigator is loaded, and only for the loaded team.
export const docsWsHandlers: Record<string, (msg: WsMessage) => void> = {
    [ev('teamspace_created')]: (msg) => onTeamspace(field<Teamspace>(msg?.data, 'teamspace')),
    [ev('teamspace_updated')]: (msg) => onTeamspace(field<Teamspace>(msg?.data, 'teamspace')),
    [ev('teamspace_deleted')]: (msg) => {
        const id = field<string>(msg?.data, 'teamspace_id', false);
        if (state.loaded && nonEmpty(id)) {
            removeTeamspace(id); // only a stored (so loaded-team) teamspace, or docs still held for it, is touched
        }
    },
    [ev('doc_created')]: (msg) => onDoc(field<DocMeta>(msg?.data, 'doc')),
    [ev('doc_updated')]: (msg) => onDoc(field<DocMeta>(msg?.data, 'doc')),
    [ev('doc_deleted')]: (msg) => {
        const ids = field<unknown>(msg?.data, 'ids');
        if (state.loaded && Array.isArray(ids)) {
            const valid = ids.filter(nonEmpty);
            valid.forEach((id) => tombstones.add(id)); // also ids we do not have yet: a create may still arrive
            dropDocs(valid.filter((id) => has(state.docs, id)));
        }
    },
    [ev('doc_comment_created')]: (msg) => onComment(field<DocComment>(msg?.data, 'comment')),
    [ev('doc_comment_updated')]: (msg) => onComment(field<DocComment>(msg?.data, 'comment')),
    [ev('doc_comment_deleted')]: (msg) => {
        const docId = field<string>(msg?.data, 'doc_id', false);
        const commentId = field<string>(msg?.data, 'comment_id', false);
        if (state.loaded && nonEmpty(docId) && nonEmpty(commentId) && has(state.docs, docId)) {
            dropComment(docId, commentId);
        }
    },
};

function onTeamspace(ts: Teamspace | undefined) {
    if (state.loaded && isObjectWithId(ts) && ts.team_id === state.teamId) {
        applyTeamspace(ts);
    }
}

function onDoc(doc: DocMeta | undefined) {
    if (state.loaded && isObjectWithId(doc) && doc.team_id === state.teamId) {
        const old = own(state.docs, doc.id);
        if (old && old.version === doc.version && old.update_at === doc.update_at) {
            return; // a duplicate event
        }
        applyDocSaved(toMeta(doc));
    }
}

// Comments of docs of the loaded team; they are stored only for docs whose comments are loaded (or loading).
function onComment(c: DocComment | undefined) {
    if (state.loaded && isObjectWithId(c) && nonEmpty((c as DocComment).doc_id) && has(state.docs, (c as DocComment).doc_id)) {
        upsertComment(c as DocComment);
    }
}

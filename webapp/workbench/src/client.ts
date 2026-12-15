// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {pluginId} from './manifest';
import type {Backlink, Component, Doc, DocComment, DocMeta, DocNav, DocVersion, DocVersionMeta, InboxPage, Issue, IssueFilter, IssuePatch, Label, Milestone, NewIssue, NewProject, Project, ProjectDetail, Teamspace} from './types';

export class ApiError extends Error {
    status: number;

    constructor(message: string, status: number) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
    }
}

type WindowWithBasename = Window & {basename?: string};

function baseUrl(): string {
    return `${((window as WindowWithBasename).basename || '').replace(/\/+$/, '')}/plugins/${pluginId}/api/v1`;
}

function csrfToken(): string {
    const cookie = document.cookie.split(';').map((c) => c.trim()).find((c) => c.startsWith('MMCSRF='));
    return cookie ? cookie.substring('MMCSRF='.length) : '';
}

async function request<T>(method: string, path: string | (() => string), body?: unknown): Promise<T> {
    const url = baseUrl() + (typeof path === 'function' ? path() : path);
    const headers: Record<string, string> = {'X-Requested-With': 'XMLHttpRequest'};
    if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
    }
    const csrf = csrfToken();
    if (method !== 'GET' && csrf) {
        headers['X-CSRF-Token'] = csrf;
    }
    const res = await fetch(url, {
        method,
        headers,
        credentials: 'include',
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
        let message = res.statusText || `request failed (${res.status})`;
        try {
            const data = await res.json();
            if (data && typeof data.error === 'string' && data.error.trim() !== '') {
                message = data.error;
            }
        } catch {
            // Non-JSON error body: keep the status text.
        }
        throw new ApiError(message, res.status);
    }
    if (res.status === 204) {
        return undefined as T;
    }
    try {
        return (await res.json()) as T;
    } catch {
        throw new ApiError('invalid response', res.status);
    }
}

const enc = encodeURIComponent;

// Encodes one path segment. "", "." and ".." survive encoding but change the path (the browser collapses
// dot segments), so they are rejected before any request.
function pathSeg(id: string): string {
    if (id === '' || id === '.' || id === '..') {
        throw new ApiError('invalid id', 400);
    }
    return enc(id);
}

function query(params: Record<string, string | number | undefined>): string {
    const q = Object.entries(params).
        filter(([, v]) => v !== undefined).
        map(([k, v]) => `${k}=${enc(String(v))}`).
        join('&');
    return q ? `?${q}` : '';
}

export const listProjects = (teamId: string) => request<Project[]>('GET', () => `/teams/${pathSeg(teamId)}/projects`);

export const createProject = (teamId: string, p: NewProject) => request<Project>('POST', () => `/teams/${pathSeg(teamId)}/projects`, p);

export const getProject = (id: string) => request<ProjectDetail>('GET', () => `/projects/${pathSeg(id)}`);

export const listIssues = (projectId: string, f: IssueFilter = {}) => request<Issue[]>('GET', () => `/projects/${pathSeg(projectId)}/issues${query({...f})}`);

export const createIssue = (projectId: string, i: NewIssue) => request<Issue>('POST', () => `/projects/${pathSeg(projectId)}/issues`, i);

export const getIssue = (id: string) => request<Issue>('GET', () => `/issues/${pathSeg(id)}`);

export const patchIssue = (id: string, p: IssuePatch) => request<Issue>('PATCH', () => `/issues/${pathSeg(id)}`, p);

export const deleteIssue = (id: string) => request<void>('DELETE', () => `/issues/${pathSeg(id)}`);

export const getIssueByKey = (teamId: string, key: string) => request<Issue>('GET', () => `/teams/${pathSeg(teamId)}/issues/key/${pathSeg(key)}`);

export const listInbox = (page?: number, perPage?: number) => request<InboxPage>('GET', `/inbox${query({page, per_page: perPage})}`);

export const markInboxRead = (ids: string[]) => (ids.length === 0 ? Promise.resolve() : request<void>('POST', '/inbox/read', {ids}));

export const markAllInboxRead = () => request<void>('POST', '/inbox/read_all');

export const getBacklinks = (issueId: string) => request<Backlink[]>('GET', () => `/issues/${pathSeg(issueId)}/backlinks`);

export const listLabels = (teamId: string) => request<Label[]>('GET', () => `/teams/${pathSeg(teamId)}/labels`);

export const createLabel = (teamId: string, l: {name: string; color: string}) => request<Label>('POST', () => `/teams/${pathSeg(teamId)}/labels`, l);

export const patchLabel = (id: string, l: {name?: string; color?: string}) => request<Label>('PATCH', () => `/labels/${pathSeg(id)}`, l);

export const deleteLabel = (id: string) => request<void>('DELETE', () => `/labels/${pathSeg(id)}`);

export const createMilestone = (projectId: string, m: {name: string; start_at?: number; target_at?: number}) => request<Milestone>('POST', () => `/projects/${pathSeg(projectId)}/milestones`, m);

export const patchMilestone = (id: string, m: {name?: string; start_at?: number; target_at?: number}) => request<Milestone>('PATCH', () => `/milestones/${pathSeg(id)}`, m);

export const deleteMilestone = (id: string) => request<void>('DELETE', () => `/milestones/${pathSeg(id)}`);

export const createComponent = (projectId: string, c: {name: string}) => request<Component>('POST', () => `/projects/${pathSeg(projectId)}/components`, c);

export const patchComponent = (id: string, c: {name: string}) => request<Component>('PATCH', () => `/components/${pathSeg(id)}`, c);

export const deleteComponent = (id: string) => request<void>('DELETE', () => `/components/${pathSeg(id)}`);

export const searchIssues = (teamId: string, q: string, page?: number, perPage?: number) => request<Issue[]>('GET', () => `/teams/${pathSeg(teamId)}/issues/search${query({q, page, per_page: perPage})}`);

export const listTeamDocs = (teamId: string) => request<DocNav>('GET', () => `/teams/${pathSeg(teamId)}/docs`);

export const createTeamspace = (teamId: string, t: {name: string; description?: string}) => request<Teamspace>('POST', () => `/teams/${pathSeg(teamId)}/teamspaces`, t);

export const patchTeamspace = (id: string, t: {name?: string; description?: string}) => request<Teamspace>('PATCH', () => `/teamspaces/${pathSeg(id)}`, t);

export const deleteTeamspace = (id: string) => request<void>('DELETE', () => `/teamspaces/${pathSeg(id)}`);

export const createDoc = (teamspaceId: string, d: {title?: string; parent_id?: string; content?: unknown; is_template?: boolean}) => request<Doc>('POST', () => `/teamspaces/${pathSeg(teamspaceId)}/docs`, d);

export const getDoc = (id: string) => request<Doc>('GET', () => `/docs/${pathSeg(id)}`);

export type DocPatch = {base_version?: number; title?: string; content?: unknown; is_template?: boolean; parent_id?: string; sort_order?: number};

export const patchDoc = (id: string, p: DocPatch) => request<Doc>('PATCH', () => `/docs/${pathSeg(id)}`, p);

export const deleteDoc = (id: string) => request<{deleted_ids: string[]}>('DELETE', () => `/docs/${pathSeg(id)}`);

export const listDocVersions = (id: string) => request<DocVersionMeta[]>('GET', () => `/docs/${pathSeg(id)}/versions`);

export const getDocVersion = (id: string, versionId: string) => request<DocVersion>('GET', () => `/docs/${pathSeg(id)}/versions/${pathSeg(versionId)}`);

export const listDocComments = (id: string) => request<DocComment[]>('GET', () => `/docs/${pathSeg(id)}/comments`);

export const createDocComment = (id: string, message: string) => request<DocComment>('POST', () => `/docs/${pathSeg(id)}/comments`, {message});

export const patchDocComment = (commentId: string, message: string) => request<DocComment>('PATCH', () => `/doc_comments/${pathSeg(commentId)}`, {message});

export const deleteDocComment = (commentId: string) => request<void>('DELETE', () => `/doc_comments/${pathSeg(commentId)}`);

export const starDoc = (id: string) => request<void>('POST', () => `/docs/${pathSeg(id)}/star`);

export const unstarDoc = (id: string) => request<void>('DELETE', () => `/docs/${pathSeg(id)}/star`);

export const getDocBacklinks = (id: string) => request<Backlink[]>('GET', () => `/docs/${pathSeg(id)}/backlinks`);

export const searchDocs = (teamId: string, q: string, page?: number, perPage?: number) => request<DocMeta[]>('GET', () => `/teams/${pathSeg(teamId)}/docs/search${query({q, page, per_page: perPage})}`);

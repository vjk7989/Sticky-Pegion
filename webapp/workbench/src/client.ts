// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {pluginId} from './manifest';
import type {AssignedIssue, AutocompleteUser, Backlink, Calendar, CalendarEvent, CalendarPatch, Component, Doc, DocComment, DocMeta, DocNav, DocVersion, DocVersionMeta, DriveFile, DriveFolder, DriveListing, EventPatch, EventRange, InboxPage, Issue, IssueFilter, IssuePatch, Label, Milestone, NewCalendar, NewEvent, NewIssue, NewProject, Project, ProjectDetail, Teamspace} from './types';

export class ApiError extends Error {
    status: number;

    constructor(message: string, status: number) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
    }
}

type WindowWithBasename = Window & {basename?: string};

function hostBase(): string {
    return ((window as WindowWithBasename).basename || '').replace(/\/+$/, '');
}

function baseUrl(): string {
    return `${hostBase()}/plugins/${pluginId}/api/v1`;
}

function csrfToken(): string {
    const cookie = document.cookie.split(';').map((c) => c.trim()).find((c) => c.startsWith('MMCSRF='));
    return cookie ? cookie.substring('MMCSRF='.length) : '';
}

async function request<T>(method: string, path: string | (() => string), body?: unknown): Promise<T> {
    return send<T>(method, baseUrl() + (typeof path === 'function' ? path() : path), body);
}

async function send<T>(method: string, url: string, body?: unknown): Promise<T> {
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
    return readResponse<T>(res);
}

async function readResponse<T>(res: Response): Promise<T> {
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

export const listCalendars = (teamId: string) => request<Calendar[]>('GET', () => `/teams/${pathSeg(teamId)}/calendars`);

export const createCalendar = (teamId: string, c: NewCalendar) => request<Calendar>('POST', () => `/teams/${pathSeg(teamId)}/calendars`, c);

export const patchCalendar = (id: string, p: CalendarPatch) => request<Calendar>('PATCH', () => `/calendars/${pathSeg(id)}`, p);

export const deleteCalendar = (id: string) => request<void>('DELETE', () => `/calendars/${pathSeg(id)}`);

// from and to are epoch ms; anything but a safe integer would reach the server as "NaN" or "1e+21".
export const listEvents = (teamId: string, from: number, to: number) => request<EventRange>('GET', () => {
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) {
        throw new ApiError('invalid range', 400);
    }
    return `/teams/${pathSeg(teamId)}/events${query({from, to})}`;
});

export const createEvent = (calendarId: string, e: NewEvent) => request<CalendarEvent>('POST', () => `/calendars/${pathSeg(calendarId)}/events`, e);

export const getEvent = (id: string) => request<CalendarEvent>('GET', () => `/events/${pathSeg(id)}`);

export const patchEvent = (id: string, p: EventPatch) => request<CalendarEvent>('PATCH', () => `/events/${pathSeg(id)}`, p);

export const deleteEvent = (id: string) => request<void>('DELETE', () => `/events/${pathSeg(id)}`);

export const listAssignedIssues = (teamId: string) => request<AssignedIssue[]>('GET', () => `/teams/${pathSeg(teamId)}/issues/assigned`);

// Host API (not the plugin API): no other workbench code calls one yet, so this reuses send() with the host
// prefix. GET needs no CSRF token. An empty team id would drop the team filter, so it is rejected like any id.
export async function autocompleteUsers(teamId: string, term: string): Promise<AutocompleteUser[]> {
    pathSeg(teamId);
    const data = await send<{users?: AutocompleteUser[]} | null>('GET', `${hostBase()}/api/v4/users/autocomplete${query({in_team: teamId, name: term})}`);
    if (!data || typeof data !== 'object') {
        throw new ApiError('invalid response', 200);
    }
    return Array.isArray(data.users) ? data.users : [];
}

export const getDrive = (teamId: string, folderId: string) => request<DriveListing>('GET', () => `/teams/${pathSeg(teamId)}/drive${query({folder_id: folderId})}`);

export const createDriveFolder = (teamId: string, name: string, parentId: string) => request<DriveFolder>('POST', () => `/teams/${pathSeg(teamId)}/drive/folders`, {name, parent_id: parentId});

export const patchDriveFolder = (id: string, p: {name?: string; parent_id?: string}) => request<DriveFolder>('PATCH', () => `/drive/folders/${pathSeg(id)}`, p);

export const deleteDriveFolder = (id: string) => request<void>('DELETE', () => `/drive/folders/${pathSeg(id)}`);

export const patchDriveFile = (id: string, p: {name?: string; folder_id?: string}) => request<DriveFile>('PATCH', () => `/drive/files/${pathSeg(id)}`, p);

export const deleteDriveFile = (id: string) => request<void>('DELETE', () => `/drive/files/${pathSeg(id)}`);

export const driveDownloadUrl = (id: string): string => `${baseUrl()}/drive/files/${pathSeg(id)}/download`;

export async function uploadDriveFile(teamId: string, folderId: string, file: File): Promise<DriveFile> {
    const headers: Record<string, string> = {'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/octet-stream'};
    const csrf = csrfToken();
    if (csrf) {
        headers['X-CSRF-Token'] = csrf;
    }
    const res = await fetch(`${baseUrl()}/teams/${pathSeg(teamId)}/drive/files${query({folder_id: folderId, name: file.name})}`, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: file,
    });
    return readResponse<DriveFile>(res);
}

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {pluginId} from './manifest';
import type {Backlink, InboxPage, Issue, IssueFilter, IssuePatch, NewIssue, NewProject, Project, Status} from './types';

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

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {'X-Requested-With': 'XMLHttpRequest'};
    if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
    }
    const csrf = csrfToken();
    if (method !== 'GET' && csrf) {
        headers['X-CSRF-Token'] = csrf;
    }
    const res = await fetch(baseUrl() + path, {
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

function query(params: Record<string, string | number | undefined>): string {
    const q = Object.entries(params).
        filter(([, v]) => v !== undefined).
        map(([k, v]) => `${k}=${enc(String(v))}`).
        join('&');
    return q ? `?${q}` : '';
}

export const listProjects = (teamId: string) => request<Project[]>('GET', `/teams/${enc(teamId)}/projects`);

export const createProject = (teamId: string, p: NewProject) => request<Project>('POST', `/teams/${enc(teamId)}/projects`, p);

export const getProject = (id: string) => request<{project: Project; statuses: Status[]}>('GET', `/projects/${enc(id)}`);

export const listIssues = (projectId: string, f: IssueFilter = {}) => request<Issue[]>('GET', `/projects/${enc(projectId)}/issues${query({...f})}`);

export const createIssue = (projectId: string, i: NewIssue) => request<Issue>('POST', `/projects/${enc(projectId)}/issues`, i);

export const getIssue = (id: string) => request<Issue>('GET', `/issues/${enc(id)}`);

export const patchIssue = (id: string, p: IssuePatch) => request<Issue>('PATCH', `/issues/${enc(id)}`, p);

export const deleteIssue = (id: string) => request<void>('DELETE', `/issues/${enc(id)}`);

export const getIssueByKey = (teamId: string, key: string) => request<Issue>('GET', `/teams/${enc(teamId)}/issues/key/${enc(key)}`);

export const listInbox = (page?: number, perPage?: number) => request<InboxPage>('GET', `/inbox${query({page, per_page: perPage})}`);

export const markInboxRead = (ids: string[]) => (ids.length === 0 ? Promise.resolve() : request<void>('POST', '/inbox/read', {ids}));

export const markAllInboxRead = () => request<void>('POST', '/inbox/read_all');

export const getBacklinks = (issueId: string) => request<Backlink[]>('GET', `/issues/${enc(issueId)}/backlinks`);

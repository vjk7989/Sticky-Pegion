// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {pluginId} from './manifest';
import type {Application, ApplicationInput, ApplicationPatch, AssignedIssue, AutocompleteUser, Backlink, Calendar, CalendarEvent, CalendarPatch, Card, CardType, CardTypeInput, Component, Contact, ContactInput, ContactPatch, Department, DepartmentInput, DepartmentPatch, Doc, DocComment, DocMeta, DocNav, DocReaders, DocRelease, DocReleaseDetail, DocVersion, DocVersionMeta, DriveFile, DriveFolder, DriveListing, EventPatch, EventRange, Funnel, FunnelInput, GithubStatus, HostChannel, HRProfile, HRProfileInput, InboxPage, Issue, IssueBlocks, IssueBulkPatch, IssueComment, IssueFile, IssueFilter, IssuePatch, IssueTemplate, IssueTime, Label, Lead, LeadInput, LeadPatch, Milestone, NewCalendar, NewEvent, NewIssue, NewIssueTemplate, NewProject, NewTrackerView, PeopleListing, Product, ProductCategory, ProductInput, Project, ProjectDetail, ProjectTests, ProjectTime, Room, RoomInput, RoomMove, Survey, SurveyAnswers, SurveyInput, SurveyListItem, SurveyResults, Teamspace, TeamUser, TelegramStatus, TestCase, TestResult, TestRunDetail, TestRunSummary, TestStatus, TestSuite, TimeOff, TimeOffInput, TimeOffPatch, TimeReportView, TrackerView, Vacancy, VacancyInput} from './types';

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

export const turnOnSprints = (projectId: string, s: {length_weeks: number; first_day: string; timezone: string}) => request<void>('POST', () => `/projects/${pathSeg(projectId)}/sprints`, s);

export const changeSprintLength = (projectId: string, s: {length_weeks: number}) => request<void>('PATCH', () => `/projects/${pathSeg(projectId)}/sprints`, s);

export const turnOffSprints = (projectId: string) => request<void>('DELETE', () => `/projects/${pathSeg(projectId)}/sprints`);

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
    return upload<DriveFile>(`/teams/${pathSeg(teamId)}/drive/files${query({folder_id: folderId, name: file.name})}`, file);
}

// Raw-body POST of one file to a plugin route.
async function upload<T>(path: string, file: File): Promise<T> {
    const headers: Record<string, string> = {'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/octet-stream'};
    const csrf = csrfToken();
    if (csrf) {
        headers['X-CSRF-Token'] = csrf;
    }
    const res = await fetch(baseUrl() + path, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: file,
    });
    return readResponse<T>(res);
}

export const listIssueComments = (issueId: string) => request<IssueComment[]>('GET', () => `/issues/${pathSeg(issueId)}/comments`);

export const addIssueComment = (issueId: string, message: string) => request<IssueComment>('POST', () => `/issues/${pathSeg(issueId)}/comments`, {message});

export const editIssueComment = (id: string, message: string) => request<IssueComment>('PATCH', () => `/issue_comments/${pathSeg(id)}`, {message});

export const deleteIssueComment = (id: string) => request<void>('DELETE', () => `/issue_comments/${pathSeg(id)}`);

export const listIssueFiles = (issueId: string) => request<IssueFile[]>('GET', () => `/issues/${pathSeg(issueId)}/files`);

export async function uploadIssueFile(issueId: string, file: File): Promise<IssueFile> {
    return upload<IssueFile>(`/issues/${pathSeg(issueId)}/files${query({name: file.name})}`, file);
}

export const issueFileDownloadUrl = (id: string): string => `${baseUrl()}/issue_files/${pathSeg(id)}/download`;

export const deleteIssueFile = (id: string) => request<void>('DELETE', () => `/issue_files/${pathSeg(id)}`);

export const getIssueBlocks = (issueId: string) => request<IssueBlocks>('GET', () => `/issues/${pathSeg(issueId)}/blocks`);

export async function addIssueBlock(issueId: string, blockedById: string): Promise<void> {
    pathSeg(blockedById);
    await request('POST', () => `/issues/${pathSeg(issueId)}/blocks`, {blocked_by_id: blockedById});
}

export const removeIssueBlock = (issueId: string, blockedById: string) => request<void>('DELETE', () => `/issues/${pathSeg(issueId)}/blocks/${pathSeg(blockedById)}`);

export const listIssueTemplates = (projectId: string) => request<IssueTemplate[]>('GET', () => `/projects/${pathSeg(projectId)}/issue-templates`);

export const createIssueTemplate = (projectId: string, t: NewIssueTemplate) => request<IssueTemplate>('POST', () => `/projects/${pathSeg(projectId)}/issue-templates`, t);

export const patchIssueTemplate = (id: string, t: Partial<NewIssueTemplate>) => request<IssueTemplate>('PATCH', () => `/issue_templates/${pathSeg(id)}`, t);

export const deleteIssueTemplate = (id: string) => request<void>('DELETE', () => `/issue_templates/${pathSeg(id)}`);

export const listTrackerViews = (projectId: string) => request<TrackerView[]>('GET', () => `/projects/${pathSeg(projectId)}/views`);

export const createTrackerView = (projectId: string, v: NewTrackerView) => request<TrackerView>('POST', () => `/projects/${pathSeg(projectId)}/views`, v);

export const deleteTrackerView = (id: string) => request<void>('DELETE', () => `/tracker_views/${pathSeg(id)}`);

export const bulkPatchIssues = (projectId: string, p: IssueBulkPatch) => request<{issues: Issue[]}>('POST', () => `/projects/${pathSeg(projectId)}/issues/bulk`, p);

const TEAM_USERS_PER_PAGE = 200;
const TEAM_USERS_MAX_PAGES = 25;

// Host API: all active members of the team, paged until a short page (capped at 25 pages).
export async function listTeamUsers(teamId: string): Promise<TeamUser[]> {
    pathSeg(teamId);
    const users: TeamUser[] = [];
    for (let page = 0; page < TEAM_USERS_MAX_PAGES; page++) {
        // eslint-disable-next-line no-await-in-loop
        const data = await send<TeamUser[]>('GET', `${hostBase()}/api/v4/users${query({in_team: teamId, active: 'true', page: String(page), per_page: String(TEAM_USERS_PER_PAGE)})}`);
        if (!Array.isArray(data)) {
            throw new ApiError('invalid response', 200);
        }
        users.push(...data);
        if (data.length < TEAM_USERS_PER_PAGE) {
            break;
        }
    }
    return users;
}

export const userImageUrl = (id: string) => `${hostBase()}/api/v4/users/${pathSeg(id)}/image`;

export const getPeople = (teamId: string) => request<PeopleListing>('GET', () => `/teams/${pathSeg(teamId)}/people`);

export const putProfile = (teamId: string, userId: string, input: HRProfileInput) => request<HRProfile>('PUT', () => `/teams/${pathSeg(teamId)}/people/${pathSeg(userId)}`, input);

export const listDepartments = (teamId: string) => request<Department[]>('GET', () => `/teams/${pathSeg(teamId)}/departments`);

export const createDepartment = (teamId: string, input: DepartmentInput) => request<Department>('POST', () => `/teams/${pathSeg(teamId)}/departments`, input);

export const patchDepartment = (id: string, patch: DepartmentPatch) => request<Department>('PATCH', () => `/departments/${pathSeg(id)}`, patch);

export const deleteDepartment = (id: string) => request<void>('DELETE', () => `/departments/${pathSeg(id)}`);

export const listContacts = (teamId: string) => request<Contact[]>('GET', () => `/teams/${pathSeg(teamId)}/contacts`);

export const createContact = (teamId: string, input: ContactInput) => request<Contact>('POST', () => `/teams/${pathSeg(teamId)}/contacts`, input);

export const patchContact = (id: string, patch: ContactPatch) => request<Contact>('PATCH', () => `/contacts/${pathSeg(id)}`, patch);

export const deleteContact = (id: string) => request<void>('DELETE', () => `/contacts/${pathSeg(id)}`);

export const listFunnels = (teamId: string) => request<Funnel[]>('GET', () => `/teams/${pathSeg(teamId)}/funnels`);

export const createFunnel = (teamId: string, input: FunnelInput) => request<Funnel>('POST', () => `/teams/${pathSeg(teamId)}/funnels`, input);

export const putFunnel = (id: string, input: FunnelInput) => request<Funnel>('PUT', () => `/funnels/${pathSeg(id)}`, input);

export const deleteFunnel = (id: string) => request<void>('DELETE', () => `/funnels/${pathSeg(id)}`);

export const listLeads = (teamId: string) => request<Lead[]>('GET', () => `/teams/${pathSeg(teamId)}/leads`);

export const createLead = (teamId: string, input: LeadInput) => request<Lead>('POST', () => `/teams/${pathSeg(teamId)}/leads`, input);

export const patchLead = (id: string, patch: LeadPatch) => request<Lead>('PATCH', () => `/leads/${pathSeg(id)}`, patch);

export const deleteLead = (id: string) => request<void>('DELETE', () => `/leads/${pathSeg(id)}`);

export const listVacancies = (teamId: string) => request<Vacancy[]>('GET', () => `/teams/${pathSeg(teamId)}/vacancies`);

export const createVacancy = (teamId: string, input: VacancyInput) => request<Vacancy>('POST', () => `/teams/${pathSeg(teamId)}/vacancies`, input);

export const putVacancy = (id: string, input: VacancyInput) => request<Vacancy>('PUT', () => `/vacancies/${pathSeg(id)}`, input);

export const deleteVacancy = (id: string) => request<void>('DELETE', () => `/vacancies/${pathSeg(id)}`);

export const listApplications = (teamId: string) => request<Application[]>('GET', () => `/teams/${pathSeg(teamId)}/applications`);

export const createApplication = (teamId: string, input: ApplicationInput) => request<Application>('POST', () => `/teams/${pathSeg(teamId)}/applications`, input);

export const patchApplication = (id: string, patch: ApplicationPatch) => request<Application>('PATCH', () => `/applications/${pathSeg(id)}`, patch);

export const deleteApplication = (id: string) => request<void>('DELETE', () => `/applications/${pathSeg(id)}`);

export const listTimeOff = (teamId: string, from: string, to: string) => request<TimeOff[]>('GET', () => `/teams/${pathSeg(teamId)}/time-off${query({from, to})}`);

export const createTimeOff = (teamId: string, input: TimeOffInput) => request<TimeOff>('POST', () => `/teams/${pathSeg(teamId)}/time-off`, input);

export const patchTimeOff = (id: string, patch: TimeOffPatch) => request<TimeOff>('PATCH', () => `/time-off/${pathSeg(id)}`, patch);

export const deleteTimeOff = (id: string) => request<void>('DELETE', () => `/time-off/${pathSeg(id)}`);

export const listProductCategories = (teamId: string) => request<ProductCategory[]>('GET', () => `/teams/${pathSeg(teamId)}/product-categories`);

export const createProductCategory = (teamId: string, name: string) => request<ProductCategory>('POST', () => `/teams/${pathSeg(teamId)}/product-categories`, {name});

export const renameProductCategory = (id: string, name: string) => request<ProductCategory>('PATCH', () => `/product-categories/${pathSeg(id)}`, {name});

export const deleteProductCategory = (id: string) => request<void>('DELETE', () => `/product-categories/${pathSeg(id)}`);

export const listProducts = (teamId: string) => request<Product[]>('GET', () => `/teams/${pathSeg(teamId)}/products`);

export const createProduct = (teamId: string, input: ProductInput) => request<Product>('POST', () => `/teams/${pathSeg(teamId)}/products`, input);

export const putProduct = (id: string, input: ProductInput) => request<Product>('PUT', () => `/products/${pathSeg(id)}`, input);

export const deleteProduct = (id: string) => request<void>('DELETE', () => `/products/${pathSeg(id)}`);

export const listRooms = (teamId: string) => request<Room[]>('GET', () => `/teams/${pathSeg(teamId)}/rooms`);

export const createRoom = (teamId: string, input: RoomInput) => request<Room>('POST', () => `/teams/${pathSeg(teamId)}/rooms`, input);

export const moveRoom = (id: string, move: RoomMove) => request<Room>('PATCH', () => `/rooms/${pathSeg(id)}`, move);

export const deleteRoom = (id: string) => request<void>('DELETE', () => `/rooms/${pathSeg(id)}`);

export const getTelegramStatus = () => request<TelegramStatus>('GET', '/telegram');

export const linkTelegram = () => request<{url: string}>('POST', '/telegram/link');

export const unlinkTelegram = () => request<void>('DELETE', '/telegram');

export const getGithubStatus = (projectId: string) => request<GithubStatus>('GET', () => `/projects/${pathSeg(projectId)}/github`);

export const connectGithub = (projectId: string, repo: string, token: string) => request<GithubStatus>('PUT', () => `/projects/${pathSeg(projectId)}/github`, {repo, token});

export const disconnectGithub = (projectId: string) => request<void>('DELETE', () => `/projects/${pathSeg(projectId)}/github`);

export const getIssueTime = (issueId: string) => request<IssueTime>('GET', () => `/issues/${pathSeg(issueId)}/time`);

export const setIssueEstimate = (issueId: string, minutes: number) => request<{estimate_minutes: number}>('PUT', () => `/issues/${pathSeg(issueId)}/estimate`, {minutes});

export const addTimeReport = (issueId: string, input: {user_id?: string; work_date: string; minutes: number; note: string}) => request<TimeReportView>('POST', () => `/issues/${pathSeg(issueId)}/time`, input);

export const patchTimeReport = (id: string, patch: {work_date?: string; minutes?: number; note?: string}) => request<TimeReportView>('PATCH', () => `/time/${pathSeg(id)}`, patch);

export const deleteTimeReport = (id: string) => request<void>('DELETE', () => `/time/${pathSeg(id)}`);

export const getProjectTime = (projectId: string, from: string, to: string) => request<ProjectTime>('GET', () => `/projects/${pathSeg(projectId)}/time${query({from, to})}`);

export const getProjectTests = (projectId: string) => request<ProjectTests>('GET', () => `/projects/${pathSeg(projectId)}/tests`);

export const createTestSuite = (projectId: string, name: string) => request<TestSuite>('POST', () => `/projects/${pathSeg(projectId)}/test-suites`, {name});

export const renameTestSuite = (id: string, name: string) => request<TestSuite>('PATCH', () => `/test-suites/${pathSeg(id)}`, {name});

export const deleteTestSuite = (id: string) => request<void>('DELETE', () => `/test-suites/${pathSeg(id)}`);

export const createTestCase = (suiteId: string, input: {title: string; steps: string}) => request<TestCase>('POST', () => `/test-suites/${pathSeg(suiteId)}/cases`, input);

export const patchTestCase = (id: string, patch: {title?: string; steps?: string}) => request<TestCase>('PATCH', () => `/test-cases/${pathSeg(id)}`, patch);

export const deleteTestCase = (id: string) => request<void>('DELETE', () => `/test-cases/${pathSeg(id)}`);

export const listTestRuns = (projectId: string) => request<{runs: TestRunSummary[]}>('GET', () => `/projects/${pathSeg(projectId)}/test-runs`);

export const createTestRun = (projectId: string, input: {name: string; suite_ids?: string[]}) => request<TestRunSummary>('POST', () => `/projects/${pathSeg(projectId)}/test-runs`, input);

export const getTestRun = (id: string) => request<TestRunDetail>('GET', () => `/test-runs/${pathSeg(id)}`);

export const deleteTestRun = (id: string) => request<void>('DELETE', () => `/test-runs/${pathSeg(id)}`);

export const patchTestResult = (id: string, patch: {status?: TestStatus; note?: string; issue_number?: number}) => request<TestResult>('PATCH', () => `/test-results/${pathSeg(id)}`, patch);

export const listDocReleases = (docId: string) => request<{releases: DocRelease[]; can_admin: boolean}>('GET', () => `/docs/${pathSeg(docId)}/releases`);

export const submitDocRelease = (docId: string, input: {version: number; change_note: string; approver_ids: string[]}) => request<DocRelease>('POST', () => `/docs/${pathSeg(docId)}/releases`, input);

export const getDocRelease = (id: string) => request<DocReleaseDetail>('GET', () => `/doc-releases/${pathSeg(id)}`);

export const getDocReaders = (id: string) => request<DocReaders>('GET', () => `/doc-releases/${pathSeg(id)}/readers`);

export const signDocRelease = (id: string, decision: 'approve' | 'reject' | 'read', note?: string) => request<DocRelease>('POST', () => `/doc-releases/${pathSeg(id)}/sign`, {decision, note});

export const closeDocRelease = (id: string) => request<DocRelease>('POST', () => `/doc-releases/${pathSeg(id)}/close`);

export const listCardTypes = (teamId: string) => request<CardType[]>('GET', () => `/teams/${pathSeg(teamId)}/card-types`);

export const createCardType = (teamId: string, input: CardTypeInput) => request<CardType>('POST', () => `/teams/${pathSeg(teamId)}/card-types`, input);

export const putCardType = (id: string, input: CardTypeInput & {version: number}) => request<CardType>('PUT', () => `/card-types/${pathSeg(id)}`, input);

export const deleteCardType = (id: string) => request<void>('DELETE', () => `/card-types/${pathSeg(id)}`);

export const listCards = (typeId: string) => request<Card[]>('GET', () => `/card-types/${pathSeg(typeId)}/cards`);

export const getCard = (id: string) => request<Card>('GET', () => `/cards/${pathSeg(id)}`);

export const createCard = (typeId: string, input: {title: string; stage_id?: string; values?: Record<string, string>}) => request<Card>('POST', () => `/card-types/${pathSeg(typeId)}/cards`, input);

export const patchCard = (id: string, patch: {title?: string; stage_id?: string; values?: Record<string, string>}) => request<Card>('PATCH', () => `/cards/${pathSeg(id)}`, patch);

export const deleteCard = (id: string) => request<void>('DELETE', () => `/cards/${pathSeg(id)}`);

export const listSurveys = (teamId: string) => request<SurveyListItem[]>('GET', () => `/teams/${pathSeg(teamId)}/surveys`);

export const createSurvey = (teamId: string, input: SurveyInput) => request<Survey>('POST', () => `/teams/${pathSeg(teamId)}/surveys`, input);

export const getSurvey = (id: string) => request<Survey>('GET', () => `/surveys/${pathSeg(id)}`);

export const answerSurvey = (id: string, answers: SurveyAnswers) => request<void>('POST', () => `/surveys/${pathSeg(id)}/answers`, {answers});

export const getSurveyResults = (id: string) => request<SurveyResults>('GET', () => `/surveys/${pathSeg(id)}/results`);

export const closeSurvey = (id: string) => request<Survey>('POST', () => `/surveys/${pathSeg(id)}/close`);

export const deleteSurvey = (id: string) => request<void>('DELETE', () => `/surveys/${pathSeg(id)}`);

// Host API: the caller's own channels in the team.
export async function listMyChannels(teamId: string): Promise<HostChannel[]> {
    const data = await send<HostChannel[]>('GET', `${hostBase()}/api/v4/users/me/teams/${pathSeg(teamId)}/channels`);
    if (!Array.isArray(data)) {
        throw new ApiError('invalid response', 200);
    }
    return data;
}

// Host API: posts as the current user, so the host's posting rights apply.
export async function createPost(channelId: string, message: string, fileIds?: string[]): Promise<void> {
    pathSeg(channelId);
    await send('POST', `${hostBase()}/api/v4/posts`, {channel_id: channelId, message, file_ids: fileIds});
}

// Host API: raw-body upload, like uploadDriveFile. Returns the new file's id.
export async function uploadChannelFile(channelId: string, file: File): Promise<string> {
    pathSeg(channelId);
    const headers: Record<string, string> = {'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/octet-stream'};
    const csrf = csrfToken();
    if (csrf) {
        headers['X-CSRF-Token'] = csrf;
    }
    const res = await fetch(`${hostBase()}/api/v4/files${query({channel_id: channelId, filename: file.name})}`, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: file,
    });
    const data = await readResponse<{file_infos?: Array<{id?: string}>} | null>(res);
    const id = data?.file_infos?.[0]?.id;
    if (!id) {
        throw new ApiError('invalid response', res.status);
    }
    return id;
}

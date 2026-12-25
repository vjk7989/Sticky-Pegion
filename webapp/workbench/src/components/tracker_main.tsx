// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react';

import BulkBar from './bulk_bar';
import CreateProjectModal from './create_project_modal';
import FilterBar from './filter_bar';
import {GithubButton} from './github_dialog';
import IssueAside from './issue_aside';
import IssueBoard from './issue_board';
import {useTeamPeople} from './issue_comments';
import IssueList, {TemplatesVersion} from './issue_list';
import IssueSearch from './issue_search';
import IssueTable from './issue_table';
import ProjectNav from './project_nav';
import {QaView} from './qa_view';
import SavedViews from './saved_views';
import {SprintsButton} from './sprint_dialog';
import {TemplatesButton} from './templates_dialog';
import TimeReport from './time_report';

import {ApiError, getIssueByKey, listProjects} from '../client';
import {applyFilters, hasFilters, parseFilters, writeFilters} from '../filters';
import type {Filters} from '../filters';
import {resolveSprintFilter, sprintDates, sprintName} from '../sprints';
import {dispatch, loadLabels, useTrackerState} from '../store';
import {sp} from '../style_tokens';
import type {Issue, ProjectDetail, Status} from '../types';
import {userTimezone} from '../tz';

type HostStore = {
    getState(): unknown;
    subscribe(listener: () => void): () => void;
};

// The host redux store handed to Plugin.initialize; the plugin only reads the current team and user ids from it.
let hostStore: HostStore | null = null;
let subscribeHost: (listener: () => void) => () => void = () => () => {};

export function setHostStore(store: HostStore | null) {
    hostStore = store;
    subscribeHost = typeof store?.subscribe === 'function' ? (l) => store.subscribe(l) : () => () => {};
}

function readTeamId(): string {
    const state = hostStore?.getState() as {entities?: {teams?: {currentTeamId?: string}}} | undefined;
    return state?.entities?.teams?.currentTeamId ?? '';
}

function readTeams(): Record<string, {name?: string}> {
    const state = hostStore?.getState() as {entities?: {teams?: {teams?: Record<string, {name?: string}>}}} | undefined;
    return state?.entities?.teams?.teams ?? NO_TEAMS;
}

const NO_TEAMS: Record<string, {name?: string}> = {};
const NO_PROFILES: Record<string, {username?: string}> = {};

function readUserId(): string {
    const state = hostStore?.getState() as {entities?: {users?: {currentUserId?: string}}} | undefined;
    return state?.entities?.users?.currentUserId ?? '';
}

export function useCurrentUserId(): string {
    return useSyncExternalStore(subscribeHost, readUserId);
}

// Reads a stable slice of the host redux state (the selector must return the same reference while unchanged).
export function useHostSelector<T>(select: (state: unknown) => T): T {
    return useSyncExternalStore(subscribeHost, () => select(hostStore?.getState()));
}

export function useCurrentTeamId(): string {
    return useSyncExternalStore(subscribeHost, readTeamId);
}

const styles = {
    title: {fontSize: sp.fontSize20, fontWeight: 600},
    root: {display: 'flex', gap: sp.space8, height: '100%', background: 'transparent', color: sp.text},
    main: {flex: 1, padding: sp.space24, overflowY: 'auto', background: sp.panelBg, border: `1px solid ${sp.border}`, borderRadius: sp.radius8},
    navCard: {display: 'flex', flexShrink: 0, overflow: 'hidden', background: sp.navBg, border: `1px solid ${sp.border}`, borderRadius: sp.radius8},
    muted: {opacity: 0.7},
    badge: {fontWeight: 700, marginRight: sp.space8},
    views: {display: 'flex', gap: sp.space4, margin: `${sp.space8} 0`},
    tools: {display: 'flex', flexWrap: 'wrap', gap: sp.space8, marginBottom: sp.space8},
    viewButton: {padding: `${sp.space4} ${sp.space12}`, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, background: 'transparent', color: 'inherit', cursor: 'pointer'},
    viewActive: {background: sp.selected, fontWeight: 600},
    dismiss: {marginLeft: sp.space8, border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer'},
    primary: {marginTop: sp.space12, padding: `${sp.space8} 14px`, border: 'none', borderRadius: sp.radius4, background: sp.primary, color: sp.primaryText, cursor: 'pointer'},
} satisfies Record<string, React.CSSProperties>;

type View = 'list' | 'board' | 'table' | 'time' | 'tests';

const VIEW_NAMES: Record<View, string> = {list: 'List', board: 'Board', table: 'Table', time: 'Time', tests: 'Tests'};

const viewKey = (projectId: string) => `wb.view.${projectId}`;

function readView(projectId: string): View {
    try {
        const stored = localStorage.getItem(viewKey(projectId));
        return stored === 'board' || stored === 'table' || stored === 'time' || stored === 'tests' ? stored : 'list';
    } catch {
        return 'list';
    }
}

const ISSUE_KEY = /^[A-Z]{2,5}-[1-9][0-9]{0,17}$/;

type BrowserHistory = {listen(cb: () => void): (() => void) | void; replace?: (path: string) => void};

const hostHistory = () => (window as unknown as {WebappUtils?: {browserHistory?: BrowserHistory}}).WebappUtils?.browserHistory;

const NO_STATUSES: Status[] = [];

// Subscribes to client-side navigation: the host's history when exposed, else popstate.
function listenNavigation(cb: () => void): () => void {
    const history = hostHistory();
    if (typeof history?.listen === 'function') {
        const unlisten = history.listen(cb);
        return typeof unlisten === 'function' ? unlisten : () => {};
    }
    window.addEventListener('popstate', cb);
    return () => window.removeEventListener('popstate', cb);
}

const urlKey = () => new URLSearchParams(window.location.search).get('issue') ?? '';

const TrackerMain = () => {
    const teamId = useCurrentTeamId();
    const currentUserId = useCurrentUserId();
    const teams = useSyncExternalStore(subscribeHost, readTeams);
    const {projects: allProjects, issues: allIssues, labels: labelsByTeam, milestones: milestonesByProject, components: componentsByProject, sprints: sprintsByProject} = useTrackerState();
    const tz = useHostSelector((s) => userTimezone(s as Parameters<typeof userTimezone>[0]));
    const profiles = useHostSelector((s) => (s as {entities?: {users?: {profiles?: Record<string, {username?: string}>}}})?.entities?.users?.profiles ?? NO_PROFILES);
    const projects = allProjects.filter((p) => p.team_id === teamId);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [issueId, setIssueId] = useState<string | null>(null);
    const [views, setViews] = useState<Record<string, View>>({});
    const [creating, setCreating] = useState(false);
    const [templatesVersion, setTemplatesVersion] = useState(0);
    const isTeamAdmin = useTeamPeople(teamId).canAdmin;
    const openerRef = useRef<HTMLElement | null>(null);
    const [loadError, setLoadError] = useState('');
    const [linkError, setLinkError] = useState('');
    const [projectsReady, setProjectsReady] = useState(false);
    const [filters, setFilters] = useState<Filters>(() => parseFilters(window.location.search));
    const [statusesByProject, setStatusesByProject] = useState<Record<string, Status[]>>({});
    const selfNavigation = useRef(false); // set while this component rewrites the URL, so the deep-link listener ignores it

    // A deep-link lookup is pending (or its result is waiting for the projects): do not auto-select a project.
    const [linkPending, setLinkPending] = useState(() => ISSUE_KEY.test(urlKey()));
    const [linkTarget, setLinkTarget] = useState<{issue: Issue; key: string} | null>(null);

    useEffect(() => {
        setCreating(false);
        setSelectedId(null);
        setIssueId(null);
        setLoadError('');
        setProjectsReady(false);
        if (!teamId) {
            return undefined;
        }
        let cancelled = false;
        listProjects(teamId).then((loaded) => {
            if (!cancelled) {
                dispatch({type: 'projectsLoaded', projects: loaded});
                setProjectsReady(true);
            }
        }).catch((err: Error) => {
            if (!cancelled) {
                setLoadError(err.message);
                setProjectsReady(true);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [teamId]);

    // Deep link: ?issue=KEY opens that issue's aside. A malformed key is ignored.
    useEffect(() => {
        setLinkError('');
        setLinkTarget(null);
        if (!teamId) {
            setLinkPending(false);
            return undefined;
        }
        let latest = 0;
        const open = () => {
            // The filters live in the URL: follow back/forward and host navigation (same subscription as the deep link).
            const nextFilters = parseFilters(window.location.search);
            setFilters((prev) => (JSON.stringify(prev) === JSON.stringify(nextFilters) ? prev : nextFilters));
            if (selfNavigation.current) {
                return;
            }
            latest += 1; // every navigation supersedes an in-flight lookup
            const mine = latest;
            const key = urlKey();
            if (!ISSUE_KEY.test(key)) {
                setLinkPending(false);
                setLinkTarget(null);
                return;
            }
            setLinkPending(true);
            getIssueByKey(teamId, key).then((issue) => {
                if (mine === latest) {
                    setLinkError('');
                    setLinkTarget({issue, key});
                }
            }).catch((err: Error) => {
                if (mine === latest) {
                    setLinkPending(false);
                    setLinkError(err instanceof ApiError && err.status === 404 ? `Issue ${key} not found` : err.message);
                }
            });
        };
        open();
        const stop = listenNavigation(open);
        return () => {
            latest += 1;
            stop();
        };
    }, [teamId]);

    // Rewrites the URL without adding a history entry (host history when it works, else replaceState).
    const replaceUrl = (url: string) => {
        selfNavigation.current = true;
        try {
            const history = hostHistory();
            try {
                if (typeof history?.replace !== 'function') {
                    throw new Error('no host history');
                }
                history.replace(url);
            } catch {
                window.history.replaceState(window.history.state, '', url);
            }
        } finally {
            selfNavigation.current = false;
        }
    };

    const changeFilters = (next: Filters) => {
        replaceUrl(window.location.pathname + writeFilters(window.location.search, next) + window.location.hash);
        setFilters(next);
    };

    // A search result opens like a deep link: its own project is selected and ?issue=KEY is written.
    const openSearchResult = (found: Issue) => {
        const project = projects.find((p) => p.id === found.project_id);
        if (!project) {
            setLinkError(`Issue #${found.number} is in a project that isn't available`);
            return;
        }
        setLinkError('');
        const params = new URLSearchParams(window.location.search);
        params.set('issue', `${project.identifier}-${found.number}`);
        replaceUrl(`${window.location.pathname}?${params.toString()}${window.location.hash}`);
        dispatch({type: 'issueUpserted', issue: found});
        setSelectedId(project.id);
        setIssueId(found.id);
    };

    // Filters belong to what the user is looking at: a team switch starts clean.
    const previousTeam = useRef(teamId);
    useEffect(() => {
        if (previousTeam.current && previousTeam.current !== teamId) {
            changeFilters({});
        }
        previousTeam.current = teamId;
    }, [teamId]); // eslint-disable-line react-hooks/exhaustive-deps

    // Apply a looked-up issue once the team's projects are known, using the issue's own project.
    useEffect(() => {
        if (!linkTarget || !projectsReady) {
            return;
        }
        const {issue, key} = linkTarget;
        setLinkTarget(null);
        setLinkPending(false);
        if (!projects.some((p) => p.id === issue.project_id)) {
            setLinkError(`Issue ${key} is in a project that isn't available`);
            return;
        }
        dispatch({type: 'issueUpserted', issue});
        setSelectedId(issue.project_id);
        setIssueId(issue.id);
    }, [linkTarget, projectsReady, projects]);

    // Labels once per team; the project's milestones, components and statuses arrive with the list/board load (onDetail).
    useEffect(() => {
        if (teamId) {
            loadLabels(teamId).catch((err) => console.warn('workbench: loading labels failed', err)); // eslint-disable-line no-console
        }
    }, [teamId]);

    const openCreate = () => {
        openerRef.current = document.activeElement as HTMLElement | null;
        setCreating(true);
    };
    const closeCreate = () => {
        setCreating(false);
        openerRef.current?.focus();
    };

    const closeIssue = useCallback(() => setIssueId(null), []);
    const selectProject = (id: string) => {
        setSelectedId(id);
        setIssueId(null);
    };

    const selected = linkPending ? null : (projects.find((p) => p.id === selectedId) ?? projects[0] ?? null);
    const onDetail = (detail: ProjectDetail) => {
        if (!selected) {
            return;
        }
        setStatusesByProject((prev) => ({...prev, [selected.id]: detail.statuses ?? []}));
        dispatch({type: 'projectMetaLoaded', projectId: selected.id, milestones: detail.milestones ?? [], components: detail.components ?? [], sprints: detail.sprints});
    };

    const projectIssues = selected ? allIssues.filter((i) => i.project_id === selected.id) : [];

    // 'current' and 'next' follow the sprints: everything that filters issues gets the resolved id.
    const projectSprints = selected ? sprintsByProject[selected.id] : undefined;
    const shownFilters = resolveSprintFilter(filters, projectSprints, Date.now());
    const noMatches = hasFilters(filters) && projectIssues.length > 0 && applyFilters(projectIssues, shownFilters).length === 0;

    // The filtered sprint and its progress. The count covers the whole sprint and is left out when it could be
    // wrong: before the statuses arrive, or with a full page of issues loaded.
    const activeSprint = projectSprints?.items.find((s) => s.id === shownFilters.sprint);
    const sprintLine = () => {
        if (!activeSprint || !selected) {
            return null;
        }
        const statuses = statusesByProject[selected.id];
        const parts = [sprintName(activeSprint), sprintDates(activeSprint, projectSprints?.settings?.timezone ?? tz)];
        if (statuses && projectIssues.length < 200) {
            const inSprint = projectIssues.filter((i) => i.sprint_id === activeSprint.id);
            const done = inSprint.filter((i) => ['completed', 'canceled'].includes(statuses.find((s) => s.id === i.status_id)?.category ?? ''));
            parts.push(`${done.length} of ${inSprint.length} done`);
        }
        return <p style={styles.muted}>{parts.join(' · ')}</p>;
    };
    const sortedByName = <T extends {name: string}>(m: Record<string, T> | undefined): T[] => Object.values(m ?? {}).sort((a, b) => a.name.localeCompare(b.name));
    const names = Object.fromEntries(projectIssues.filter((i) => i.assignee_id && profiles[i.assignee_id]?.username).map((i) => [i.assignee_id, profiles[i.assignee_id].username as string]));
    const view = selected ? (views[selected.id] ?? readView(selected.id)) : 'list';

    // Selecting for a bulk edit: null when off. It never holds an issue that is not on screen.
    const [picked, setPicked] = useState<Set<string> | null>(null);
    const shownIds = applyFilters(projectIssues, shownFilters).map((i) => i.id);
    const filtersKey = JSON.stringify(filters);
    const shownKey = shownIds.join();
    useEffect(() => setPicked(null), [teamId, selected?.id, view, filtersKey]);
    useEffect(() => {
        setPicked((prev) => {
            const kept = prev && shownIds.filter((id) => prev.has(id));
            return kept && kept.length < prev.size ? new Set(kept) : prev;
        });
    }, [shownKey]); // eslint-disable-line react-hooks/exhaustive-deps
    const picking = picked ? {
        ids: picked,
        toggle: (id: string, on: boolean) => setPicked((prev) => {
            const next = new Set(prev);
            if (on) {
                next.add(id);
            } else {
                next.delete(id);
            }
            return next;
        }),
    } : undefined;
    const setView = (v: View) => {
        if (!selected) {
            return;
        }
        setViews((prev) => ({...prev, [selected.id]: v}));
        try {
            localStorage.setItem(viewKey(selected.id), v);
        } catch {
            // Storage unavailable: the choice lasts for this session only.
        }
    };

    return (
        <div style={styles.root}>
            <div style={styles.navCard}>
                <ProjectNav
                    projects={projects}
                    selectedId={selected?.id ?? null}
                    onSelect={selectProject}
                    onNew={teamId ? openCreate : undefined}
                />
            </div>
            <main style={styles.main}>
                {teamId && (
                    <IssueSearch
                        teamId={teamId}
                        projects={projects}
                        statusName={(i) => statusesByProject[i.project_id]?.find((s) => s.id === i.status_id)?.name}
                        onOpen={openSearchResult}
                    />
                )}
                {loadError && <div role='alert'>{loadError}</div>}
                {linkPending && !selected && <p style={styles.muted}>{'Opening issue…'}</p>}
                {linkError && (
                    <div role='alert'>
                        {linkError}
                        <button
                            type='button'
                            aria-label='Dismiss'
                            style={styles.dismiss}
                            onClick={() => setLinkError('')}
                        >
                            {'×'}
                        </button>
                    </div>
                )}
                {selected ? (
                    <>
                        <h2 style={styles.title}>
                            <span style={styles.badge}>{selected.identifier}</span>
                            {selected.name}
                        </h2>
                        {selected.description && <p style={styles.muted}>{selected.description}</p>}
                        <div
                            role='group'
                            aria-label='View'
                            style={styles.views}
                        >
                            {(['list', 'board', 'table', 'time', 'tests'] as const).map((v) => (
                                <button
                                    type='button'
                                    key={v}
                                    aria-pressed={view === v}
                                    style={{...styles.viewButton, ...(view === v ? styles.viewActive : {})}}
                                    onClick={() => setView(v)}
                                >
                                    {VIEW_NAMES[v]}
                                </button>
                            ))}
                        </div>
                        <div style={styles.tools}>
                            <GithubButton projectId={selected.id}/>
                            {teamId && (
                                <TemplatesButton
                                    projectId={selected.id}
                                    teamId={teamId}
                                    onClose={() => setTemplatesVersion((n) => n + 1)}
                                />
                            )}
                            <SprintsButton
                                projectId={selected.id}
                                sprints={projectSprints}
                                isTeamAdmin={isTeamAdmin}
                            />
                            <SavedViews
                                projectId={selected.id}
                                query={writeFilters('', filters)}
                                layout={view === 'time' || view === 'tests' ? null : view}
                                userId={currentUserId}
                                isTeamAdmin={isTeamAdmin}
                                onApply={(v) => {
                                    changeFilters(parseFilters(v.query));
                                    setView(v.view);
                                }}
                            />
                        </div>
                        {view === 'time' && (
                            <TimeReport
                                key={selected.id}
                                project={selected}
                            />
                        )}
                        {view === 'tests' && (
                            <QaView
                                key={selected.id}
                                project={selected}
                                statuses={statusesByProject[selected.id] ?? NO_STATUSES}
                            />
                        )}
                        {view !== 'time' && view !== 'tests' && (
                            <>
                                <FilterBar
                                    filters={filters}
                                    onChange={changeFilters}
                                    statuses={statusesByProject[selected.id] ?? NO_STATUSES}
                                    assigneeIds={[...new Set(projectIssues.map((i) => i.assignee_id).filter(Boolean))].sort()}
                                    names={names}
                                    labels={sortedByName(labelsByTeam[teamId])}
                                    milestones={sortedByName(milestonesByProject[selected.id])}
                                    components={sortedByName(componentsByProject[selected.id])}
                                    sprints={projectSprints}
                                />
                                {sprintLine()}
                                {noMatches && (
                                    <p style={styles.muted}>
                                        {'No issues match these filters '}
                                        <button
                                            type='button'
                                            style={styles.dismiss}
                                            onClick={() => changeFilters({})}
                                        >
                                            {'Clear filters'}
                                        </button>
                                    </p>
                                )}
                                {view !== 'board' && (
                                    <button
                                        type='button'
                                        aria-pressed={picked !== null}
                                        style={{...styles.viewButton, ...(picked ? styles.viewActive : {})}}
                                        onClick={() => setPicked(picked ? null : new Set())}
                                    >
                                        {'Select issues'}
                                    </button>
                                )}
                                {picked && (
                                    <BulkBar
                                        projectId={selected.id}
                                        teamId={teamId}
                                        statuses={statusesByProject[selected.id] ?? NO_STATUSES}
                                        issueIds={shownIds.filter((id) => picked.has(id))}
                                        shownIds={shownIds}
                                        onSelect={(ids) => setPicked(new Set(ids))}
                                    />
                                )}
                                {view === 'table' && (
                                    <IssueTable
                                        key={selected.id}
                                        project={selected}
                                        selectedIssueId={issueId}
                                        onSelectIssue={setIssueId}
                                        filters={shownFilters}
                                        onDetail={onDetail}
                                        names={names}
                                        picking={picking}
                                    />
                                )}
                                <TemplatesVersion.Provider value={templatesVersion}>
                                    {view === 'board' && (
                                        <IssueBoard
                                            project={selected}
                                            selectedIssueId={issueId}
                                            onSelectIssue={setIssueId}
                                            filters={shownFilters}
                                            onDetail={onDetail}
                                        />
                                    )}
                                    {view === 'list' && (
                                        <IssueList
                                            project={selected}
                                            selectedIssueId={issueId}
                                            onSelectIssue={setIssueId}
                                            filters={shownFilters}
                                            onDetail={onDetail}
                                            picking={picking}
                                        />
                                    )}
                                </TemplatesVersion.Provider>
                            </>
                        )}
                    </>
                ) : !linkPending && (
                    <>
                        <h2 style={styles.title}>{'Create your first project'}</h2>
                        <p style={styles.muted}>{'Projects hold the issues your team tracks.'}</p>
                        {teamId && (
                            <button
                                type='button'
                                style={styles.primary}
                                onClick={openCreate}
                            >
                                {'New project'}
                            </button>
                        )}
                    </>
                )}
            </main>
            {selected && issueId && (
                <IssueAside
                    key={issueId}
                    project={selected}
                    issueId={issueId}
                    currentUserId={currentUserId}
                    currentTeamId={teamId}
                    teams={teams}
                    onClose={closeIssue}
                />
            )}
            {creating && (
                <CreateProjectModal
                    teamId={teamId}
                    onClose={closeCreate}
                    onCreated={(project) => {
                        dispatch({type: 'projectCreated', project});
                        selectProject(project.id);
                        closeCreate();
                    }}
                />
            )}
        </div>
    );
};

export default TrackerMain;

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react';

import CreateProjectModal from './create_project_modal';
import IssueAside from './issue_aside';
import IssueBoard from './issue_board';
import IssueList from './issue_list';
import ProjectNav from './project_nav';

import {ApiError, getIssueByKey, listProjects} from '../client';
import {dispatch, useTrackerState} from '../store';
import type {Issue} from '../types';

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
    root: {display: 'flex', height: '100%', background: 'var(--center-channel-bg)', color: 'var(--center-channel-color)'},
    main: {flex: 1, padding: 24, overflowY: 'auto'},
    muted: {opacity: 0.7},
    badge: {fontWeight: 700, marginRight: 8},
    views: {display: 'flex', gap: 4, margin: '8px 0'},
    viewButton: {padding: '4px 12px', borderRadius: 4, border: '1px solid rgba(var(--center-channel-color-rgb), 0.24)', background: 'transparent', color: 'inherit', cursor: 'pointer'},
    viewActive: {background: 'var(--sidebar-text-hover-bg)', fontWeight: 600},
    dismiss: {marginLeft: 8, border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer'},
    primary: {marginTop: 12, padding: '8px 14px', border: 'none', borderRadius: 4, background: 'var(--button-bg)', color: 'var(--button-color)', cursor: 'pointer'},
} satisfies Record<string, React.CSSProperties>;

type View = 'list' | 'board';

const viewKey = (projectId: string) => `wb.view.${projectId}`;

function readView(projectId: string): View {
    try {
        return localStorage.getItem(viewKey(projectId)) === 'board' ? 'board' : 'list';
    } catch {
        return 'list';
    }
}

const ISSUE_KEY = /^[A-Z]{2,5}-[1-9][0-9]{0,17}$/;

type BrowserHistory = {listen(cb: () => void): (() => void) | void};

// Subscribes to client-side navigation: the host's history when exposed, else popstate.
function listenNavigation(cb: () => void): () => void {
    const history = (window as unknown as {WebappUtils?: {browserHistory?: BrowserHistory}}).WebappUtils?.browserHistory;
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
    const {projects: allProjects} = useTrackerState();
    const projects = allProjects.filter((p) => p.team_id === teamId);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [issueId, setIssueId] = useState<string | null>(null);
    const [views, setViews] = useState<Record<string, View>>({});
    const [creating, setCreating] = useState(false);
    const openerRef = useRef<HTMLElement | null>(null);
    const [loadError, setLoadError] = useState('');
    const [linkError, setLinkError] = useState('');
    const [projectsReady, setProjectsReady] = useState(false);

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
    const view = selected ? (views[selected.id] ?? readView(selected.id)) : 'list';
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
            <ProjectNav
                projects={projects}
                selectedId={selected?.id ?? null}
                onSelect={selectProject}
                onNew={teamId ? openCreate : undefined}
            />
            <main style={styles.main}>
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
                        <h2>
                            <span style={styles.badge}>{selected.identifier}</span>
                            {selected.name}
                        </h2>
                        {selected.description && <p style={styles.muted}>{selected.description}</p>}
                        <div
                            role='group'
                            aria-label='View'
                            style={styles.views}
                        >
                            {(['list', 'board'] as const).map((v) => (
                                <button
                                    type='button'
                                    key={v}
                                    aria-pressed={view === v}
                                    style={{...styles.viewButton, ...(view === v ? styles.viewActive : {})}}
                                    onClick={() => setView(v)}
                                >
                                    {v === 'list' ? 'List' : 'Board'}
                                </button>
                            ))}
                        </div>
                        {view === 'board' ? (
                            <IssueBoard
                                project={selected}
                                selectedIssueId={issueId}
                                onSelectIssue={setIssueId}
                            />
                        ) : (
                            <IssueList
                                project={selected}
                                selectedIssueId={issueId}
                                onSelectIssue={setIssueId}
                            />
                        )}
                    </>
                ) : !linkPending && (
                    <>
                        <h2>{'Create your first project'}</h2>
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

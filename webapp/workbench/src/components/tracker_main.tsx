// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react';

import CreateProjectModal from './create_project_modal';
import IssueAside from './issue_aside';
import IssueBoard from './issue_board';
import IssueList from './issue_list';
import ProjectNav from './project_nav';

import {listProjects} from '../client';
import {dispatch, useTrackerState} from '../store';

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

function readUserId(): string {
    const state = hostStore?.getState() as {entities?: {users?: {currentUserId?: string}}} | undefined;
    return state?.entities?.users?.currentUserId ?? '';
}

export function useCurrentUserId(): string {
    return useSyncExternalStore(subscribeHost, readUserId);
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

const TrackerMain = () => {
    const teamId = useCurrentTeamId();
    const currentUserId = useCurrentUserId();
    const {projects: allProjects} = useTrackerState();
    const projects = allProjects.filter((p) => p.team_id === teamId);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [issueId, setIssueId] = useState<string | null>(null);
    const [views, setViews] = useState<Record<string, View>>({});
    const [creating, setCreating] = useState(false);
    const openerRef = useRef<HTMLElement | null>(null);
    const [loadError, setLoadError] = useState('');

    useEffect(() => {
        setCreating(false);
        setSelectedId(null);
        setIssueId(null);
        setLoadError('');
        if (!teamId) {
            return undefined;
        }
        let cancelled = false;
        listProjects(teamId).then((loaded) => {
            if (!cancelled) {
                dispatch({type: 'projectsLoaded', projects: loaded});
            }
        }).catch((err: Error) => {
            if (!cancelled) {
                setLoadError(err.message);
            }
        });
        return () => {
            cancelled = true;
        };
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

    const selected = projects.find((p) => p.id === selectedId) ?? projects[0] ?? null;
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
                ) : (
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

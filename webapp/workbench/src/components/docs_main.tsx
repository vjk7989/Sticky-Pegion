// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import DocAside from './doc_aside';
import type {AsideTab} from './doc_aside';
import {DocControl} from './doc_control';
import DocEditor from './doc_editor';
import DocsNav from './docs_nav';
import Loading from './loading';
import {useCurrentTeamId, useCurrentUserId, useHostSelector} from './tracker_main';

import {ApiError, patchDoc} from '../client';
import {applyDocSaved, getDocs, loadDocs, useDocs} from '../docs_store';
import {sp} from '../style_tokens';
import type {DocVersion} from '../types';

type BrowserHistory = {listen(cb: () => void): (() => void) | void; replace?: (path: string) => void};

const hostHistory = () => (window as unknown as {WebappUtils?: {browserHistory?: BrowserHistory}}).WebappUtils?.browserHistory;

const NO_TEAMS: Record<string, {name?: string}> = {};

const styles = {
    root: {display: 'flex', gap: sp.space8, height: '100%', background: 'transparent', color: sp.text},
    main: {flex: 1, minWidth: 0, padding: sp.space24, overflowY: 'auto', background: sp.panelBg, border: `1px solid ${sp.border}`, borderRadius: sp.radius8},
    navCard: {display: 'flex', flexShrink: 0, overflow: 'hidden', background: sp.navBg, border: `1px solid ${sp.border}`, borderRadius: sp.radius8},
    primary: {marginTop: sp.space12, padding: `${sp.space8} 14px`, border: 'none', borderRadius: sp.radius4, background: sp.primary, color: sp.primaryText, cursor: 'pointer'},
    muted: {opacity: 0.7},

    // The editor is 100% high and scrolls itself: it gets what the release bar leaves.
    docColumn: {display: 'flex', flexDirection: 'column', height: '100%'},
    editorSlot: {flex: 1, minHeight: 0},
} satisfies Record<string, React.CSSProperties>;

function listenNavigation(cb: () => void): () => void {
    const history = hostHistory();
    if (typeof history?.listen === 'function') {
        const unlisten = history.listen(cb);
        return typeof unlisten === 'function' ? unlisten : () => {};
    }
    window.addEventListener('popstate', cb);
    return () => window.removeEventListener('popstate', cb);
}

const urlDoc = () => new URLSearchParams(window.location.search).get('doc') ?? '';

// Rewrites the URL without adding a history entry (host history when it works, else replaceState).
const replaceUrl = (url: string) => {
    try {
        const history = hostHistory();
        if (typeof history?.replace !== 'function') {
            throw new Error('no host history');
        }
        history.replace(url);
    } catch {
        window.history.replaceState(window.history.state, '', url);
    }
};

const withDoc = (id: string) => {
    const params = new URLSearchParams(window.location.search);
    if (id) {
        params.set('doc', id);
    } else {
        params.delete('doc');
    }
    const search = params.toString();
    return `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`;
};

const DocsMain = () => {
    const teamId = useCurrentTeamId();
    const userId = useCurrentUserId();
    const teamName = useHostSelector((s) => (s as {entities?: {teams?: {teams?: Record<string, {name?: string}>}}})?.entities?.teams?.teams ?? NO_TEAMS)[teamId]?.name ?? '';
    const {teamspaces, teamId: loadedTeam, loaded, loading, error: loadError} = useDocs();
    const [selection, setSelection] = useState({id: urlDoc(), team: teamId}); // the doc and the team it was chosen in
    const docId = selection.team === teamId ? selection.id : ''; // never the old team's doc with the new team
    const [aside, setAside] = useState<AsideTab | null>(null);
    const [restoreNonce, setRestoreNonce] = useState(0); // remounts the editor so it shows the restored version
    const [restoreError, setRestoreError] = useState('');
    const [newTsSignal, setNewTsSignal] = useState(0);
    const previousTeam = useRef(teamId);
    const restoring = useRef(false);
    const current = useRef({docId, teamId});
    current.current = {docId, teamId};

    useEffect(() => {
        if (teamId) {
            loadDocs(teamId);
        }
    }, [teamId]);

    const show = (id: string) => {
        setRestoreError('');
        setSelection({id, team: teamId});
    };

    // The selection follows ?doc=<id>, including back/forward; a team switch drops the old team's doc.
    useEffect(() => {
        if (previousTeam.current && previousTeam.current !== teamId) {
            replaceUrl(withDoc(''));
        }
        previousTeam.current = teamId;
        show(urlDoc());
        return listenNavigation(() => show(urlDoc()));
    }, [teamId]); // eslint-disable-line react-hooks/exhaustive-deps

    const select = (id: string) => {
        replaceUrl(withDoc(id));
        show(id);
    };

    const toggleAside = (tab: AsideTab) => setAside((cur) => (cur === tab ? null : tab));

    const restore = async (version: DocVersion) => {
        const [id, team] = [docId, teamId];
        const stillHere = () => current.current.docId === id && current.current.teamId === team;
        const meta = Object.hasOwn(getDocs().docs, id) ? getDocs().docs[id] : undefined;
        if (restoring.current) {
            return;
        }
        if (!meta) {
            setRestoreError('Could not restore: the document is not loaded. Reload the page and try again.');
            return;
        }

        // eslint-disable-next-line no-alert
        if (!window.confirm('Restore this version? Unsaved changes in the editor will be lost.')) {
            return;
        }
        restoring.current = true;
        setRestoreError('');
        try {
            const doc = await patchDoc(id, {base_version: meta.version, title: version.title, content: version.content});
            const {content, ...saved} = doc; // eslint-disable-line @typescript-eslint/no-unused-vars
            if (getDocs().teamId === team) {
                applyDocSaved(saved);
            }
            if (stillHere()) {
                setRestoreNonce((n) => n + 1);
            }
        } catch (err) {
            if (stillHere()) {
                setRestoreError(err instanceof ApiError && err.status === 409 ? 'This document changed since you opened it. Reload the page and try again.' : (err as Error).message);
            }
        } finally {
            restoring.current = false;
        }
    };

    const ready = loaded && loadedTeam === teamId;
    const noSpaces = ready && Object.keys(teamspaces).length === 0;

    return (
        <div style={styles.root}>
            <div style={styles.navCard}>
                <DocsNav
                    teamId={teamId}
                    userId={userId}
                    selectedId={docId}
                    onSelect={select}
                    newTeamspaceSignal={newTsSignal}
                />
            </div>
            <main style={styles.main}>
                {loadError && <div role='alert'>{loadError}</div>}
                {restoreError && <div role='alert'>{restoreError}</div>}
                {docId && teamId && (
                    <div style={styles.docColumn}>
                        <DocControl
                            key={docId}
                            docId={docId}
                            teamId={teamId}
                            userId={userId}
                        />
                        <div style={styles.editorSlot}>
                            <DocEditor
                                key={`${docId}:${restoreNonce}`}
                                docId={docId}
                                teamId={teamId}
                                teamName={teamName}
                                userId={userId}
                                onToggleAside={toggleAside}
                            />
                        </div>
                    </div>
                )}
                {!docId && loading && !ready && <Loading style={styles.muted}/>}
                {!docId && ready && (noSpaces ? (
                    <div>
                        <p style={styles.muted}>{'No teamspaces yet.'}</p>
                        <button
                            type='button'
                            style={styles.primary}
                            onClick={() => setNewTsSignal((n) => n + 1)}
                        >
                            {'Create a teamspace'}
                        </button>
                    </div>
                ) : <p style={styles.muted}>{'Select or create a document'}</p>)}
            </main>
            {docId && aside && (
                <DocAside
                    docId={docId}
                    teamName={teamName}
                    currentUserId={userId}
                    tab={aside}
                    onTab={setAside}
                    onClose={() => setAside(null)}
                    onRestore={restore}
                />
            )}
        </div>
    );
};

export default DocsMain;

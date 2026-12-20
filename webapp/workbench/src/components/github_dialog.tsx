// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';

import {connectGithub, disconnectGithub, getGithubStatus} from '../client';
import {sp} from '../style_tokens';
import type {GithubStatus} from '../types';

const styles = {
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: sp.overlay},
    dialog: {width: 420, maxHeight: '90vh', overflowY: 'auto', padding: sp.space24, borderRadius: sp.radius8, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowModal},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    body: {margin: `0 0 ${sp.space12}`},
    field: {display: 'block', margin: `0 0 ${sp.space12}`},
    input: {display: 'block', width: '100%', marginTop: sp.space4},
    actions: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8, marginTop: sp.space16},
} satisfies Record<string, React.CSSProperties>;

const LAST_ERRORS: Record<string, string> = {
    unauthorized: 'GitHub rejected the token. Disconnect and connect again with a new token.',
    forbidden: 'The token lacks Issues or Webhooks permission on this repository.',
    not_found: 'The repository is gone or the token lost access to it.',
};

function GithubDialog({projectId, onClose}: {projectId: string; onClose: () => void}) {
    const [status, setStatus] = useState<GithubStatus | null>(null);
    const [repo, setRepo] = useState('');
    const [token, setToken] = useState('');
    const [error, setError] = useState('');
    const [pending, setPending] = useState(true);
    const pendingRef = useRef(true);
    const aliveRef = useRef(true);
    const closeRef = useRef<HTMLButtonElement>(null);

    const run = useCallback(async (fn: () => Promise<void>) => {
        if (pendingRef.current && status !== null) {
            return;
        }
        pendingRef.current = true;
        setPending(true);
        setError('');
        try {
            await fn();
        } catch (err) {
            if (aliveRef.current) {
                setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
            }
        }
        pendingRef.current = false;
        if (aliveRef.current) {
            setPending(false);
        }
    }, [status]);

    const refresh = () => run(async () => {
        const s = await getGithubStatus(projectId);
        if (aliveRef.current) {
            setStatus(s);
        }
    });

    useEffect(() => {
        closeRef.current?.focus();
        aliveRef.current = true;
        refresh();
        return () => {
            aliveRef.current = false;
        };

        // Fetch once when the dialog opens.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const connect = () => run(async () => {
        const t = token;
        setToken('');
        const s = await connectGithub(projectId, repo.trim(), t);
        if (aliveRef.current) {
            setStatus(s);
        }
    });

    const disconnect = () => run(async () => {
        await disconnectGithub(projectId);
        const s = await getGithubStatus(projectId);
        if (aliveRef.current) {
            setStatus(s);
        }
    });

    let content: React.ReactNode = null;
    if (status === null) {
        content = pending ? <p style={styles.body}>{'Loading...'}</p> : null;
    } else if (status.connected) {
        const lastError = LAST_ERRORS[status.last_error];
        content = (
            <>
                <p style={styles.body}>
                    {'Synced with '}
                    {/* The plugin cannot import the host's ExternalLink component. */}
                    {/* eslint-disable-next-line @mattermost/use-external-link */}
                    <a
                        href={`https://github.com/${status.repo}`}
                        target='_blank'
                        rel='noopener noreferrer'
                    >
                        {status.repo}
                    </a>
                </p>
                {lastError && <p style={styles.body}>{lastError}</p>}
                {status.can_manage && (
                    <button
                        type='button'
                        style={control.button}
                        disabled={pending}
                        onClick={disconnect}
                    >
                        <i className='icon icon-link-variant-off'/>
                        {'Disconnect'}
                    </button>
                )}
            </>
        );
    } else if (status.can_manage) {
        content = (
            <>
                <label style={styles.field}>
                    {'Repository'}
                    <input
                        type='text'
                        style={{...control.input, ...styles.input}}
                        placeholder='owner/name'
                        value={repo}
                        onChange={(e) => setRepo(e.target.value)}
                    />
                </label>
                <label style={styles.field}>
                    {'Token'}
                    <input
                        type='password'
                        autoComplete='off'
                        style={{...control.input, ...styles.input}}
                        value={token}
                        onChange={(e) => setToken(e.target.value)}
                    />
                </label>
                <p style={styles.body}>{'Fine-grained token with Issues and Webhooks read and write on this repository. Existing issues are not imported. Deletes are not synced.'}</p>
                <button
                    type='button'
                    style={control.buttonPrimary}
                    disabled={pending || repo.trim() === '' || token === ''}
                    onClick={connect}
                >
                    {'Connect'}
                </button>
            </>
        );
    } else {
        content = <p style={styles.body}>{'Not connected. Ask a team admin to connect a GitHub repository.'}</p>;
    }

    return (
        <div style={styles.overlay}>
            <div
                role='dialog'
                aria-modal='true'
                aria-label='GitHub'
                style={styles.dialog}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                        onClose();
                    }
                }}
            >
                <h2 style={styles.title}>{'GitHub'}</h2>
                {content}
                <ErrorBanner message={error}/>
                <div style={styles.actions}>
                    <button
                        type='button'
                        ref={closeRef}
                        style={control.button}
                        aria-label='Close'
                        onClick={onClose}
                    >
                        <i className='icon icon-close'/>
                    </button>
                </div>
            </div>
        </div>
    );
}

export function GithubButton({projectId}: {projectId: string}) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button
                type='button'
                style={control.button}
                onClick={() => setOpen(true)}
            >
                <i className='icon icon-github-circle'/>
                {'GitHub'}
            </button>
            {open && (
                <GithubDialog
                    projectId={projectId}
                    onClose={() => setOpen(false)}
                />
            )}
        </>
    );
}

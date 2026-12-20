// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';

import {getTelegramStatus, linkTelegram, unlinkTelegram} from '../client';
import {sp} from '../style_tokens';
import type {TelegramStatus} from '../types';

const styles = {
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: sp.overlay},
    dialog: {width: 420, maxHeight: '90vh', overflowY: 'auto', padding: sp.space24, borderRadius: sp.radius8, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowModal},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    body: {margin: `0 0 ${sp.space12}`},
    actions: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8, marginTop: sp.space16},
} satisfies Record<string, React.CSSProperties>;

function TelegramDialog({onClose}: {onClose: () => void}) {
    const [status, setStatus] = useState<TelegramStatus | null>(null);
    const [waiting, setWaiting] = useState(false);
    const [error, setError] = useState('');
    const [pending, setPending] = useState(true);
    const pendingRef = useRef(true);
    const [linkUrl, setLinkUrl] = useState('');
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
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
        }
        pendingRef.current = false;
        setPending(false);
    }, [status]);

    const refresh = () => run(async () => setStatus(await getTelegramStatus()));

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
        const {url} = await linkTelegram();
        if (!aliveRef.current) {
            return;
        }
        window.open(url, '_blank', 'noopener');
        setLinkUrl(url);
        setWaiting(true);
    });

    const disconnect = () => run(async () => {
        await unlinkTelegram();
        setWaiting(false);
        setStatus((s) => (s ? {...s, connected: false} : s));
    });

    let content: React.ReactNode = null;
    if (status === null) {
        content = pending ? <p style={styles.body}>{'Loading...'}</p> : null;
    } else if (!status.enabled) {
        content = <p style={styles.body}>{'Telegram is not set up. Ask your system admin.'}</p>;
    } else if (status.connected) {
        content = (
            <>
                <p style={styles.body}>{'Connected'}</p>
                <button
                    type='button'
                    style={control.button}
                    disabled={pending}
                    onClick={disconnect}
                >
                    <i className='icon icon-link-variant-off'/>
                    {'Disconnect'}
                </button>
            </>
        );
    } else {
        content = (
            <>
                {waiting && (
                    <p style={styles.body}>
                        {'Press Start in Telegram, then Check again. '}
                        {/* The plugin cannot import the host's ExternalLink component. */}
                        {/* eslint-disable-next-line @mattermost/use-external-link */}
                        <a
                            href={linkUrl}
                            target='_blank'
                            rel='noopener noreferrer'
                        >
                            {'Open Telegram'}
                        </a>
                    </p>
                )}
                <button
                    type='button'
                    style={control.buttonPrimary}
                    disabled={pending}
                    onClick={connect}
                >
                    {'Connect'}
                </button>
                {waiting && (
                    <button
                        type='button'
                        style={control.button}
                        disabled={pending}
                        onClick={refresh}
                    >
                        {'Check again'}
                    </button>
                )}
            </>
        );
    }

    return (
        <div style={styles.overlay}>
            <div
                role='dialog'
                aria-modal='true'
                aria-label='Telegram'
                style={styles.dialog}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                        onClose();
                    }
                }}
            >
                <h2 style={styles.title}>{'Telegram'}</h2>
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

export function TelegramButton() {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button
                type='button'
                style={control.button}
                onClick={() => setOpen(true)}
            >
                <i className='icon icon-send-outline'/>
                {'Telegram'}
            </button>
            {open && <TelegramDialog onClose={() => setOpen(false)}/>}
        </>
    );
}

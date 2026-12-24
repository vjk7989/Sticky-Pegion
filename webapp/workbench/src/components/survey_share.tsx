// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';
import {useHostSelector} from './tracker_main';

import {ApiError, createPost, listMyChannels} from '../client';
import {sp} from '../style_tokens';
import type {HostChannel, SurveyListItem} from '../types';

type Props = {
    survey: Pick<SurveyListItem, 'id' | 'team_id' | 'title'>;
    justPublished: boolean;
    onClose: () => void;
};

type HostState = {entities?: {teams?: {teams?: Record<string, {name?: string}>}}} | undefined;

const styles = {
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: sp.overlay},
    dialog: {width: 480, maxHeight: '90vh', overflowY: 'auto', padding: sp.space24, borderRadius: sp.radius8, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowModal},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    message: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', padding: sp.space8, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, marginBottom: sp.space12},
    field: {display: 'flex', flexDirection: 'column', gap: sp.space4},
    label: {fontSize: sp.fontSize12, fontWeight: 600},
    footer: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8, marginTop: sp.space16},
} satisfies Record<string, React.CSSProperties>;

// A code span, so nothing in the title mentions anyone or formats: neither the server nor the webapp
// looks inside one. Its fence is one backtick longer than any run in the title.
function codeSpan(text: string): string {
    const line = text.replace(/\s+/g, ' ');
    const fence = '`'.repeat(1 + Math.max(0, ...(line.match(/`+/g) ?? []).map((run) => run.length)));
    const pad = line.startsWith('`') || line.endsWith('`') ? ' ' : '';
    return `${fence}${pad}${line}${pad}${fence}`;
}

export default function SurveyShare({survey, justPublished, onClose}: Props) {
    const teamName = useHostSelector((s) => (s as HostState)?.entities?.teams?.teams?.[survey.team_id]?.name ?? '');
    const [channels, setChannels] = useState<HostChannel[] | null>(null);
    const [channelId, setChannelId] = useState('');
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const mounted = useRef(true);
    const skipRef = useRef<HTMLButtonElement>(null);
    const uid = useRef(`survey-share-${Math.random().toString(36).slice(2)}`).current;

    // The host's site address, as its own getSiteURL builds it.
    const base = ((window as Window & {basename?: string}).basename || '').replace(/\/+$/, '');
    const address = `${window.location.origin}${base}/${encodeURIComponent(teamName)}/surveys?survey=${encodeURIComponent(survey.id)}`;
    const message = `New survey: ${codeSpan(survey.title)}\n${address}`;

    useEffect(() => {
        mounted.current = true;
        skipRef.current?.focus();
        return () => {
            mounted.current = false;
        };
    }, []);

    useEffect(() => {
        let cancelled = false;
        listMyChannels(survey.team_id).then((all) => {
            if (!cancelled) {
                setChannels(all.
                    filter((c) => (c.type === 'O' || c.type === 'P') && !c.delete_at && c.team_id === survey.team_id).
                    sort((a, b) => a.display_name.localeCompare(b.display_name)));
            }
        }).catch(() => {
            if (!cancelled) {
                setError('Could not load your channels.');
            }
        });
        return () => {
            cancelled = true;
        };
    }, [survey.team_id]);

    const send = async (e: React.FormEvent) => {
        e.preventDefault();
        if (pendingRef.current || !channelId || !teamName) {
            return;
        }
        pendingRef.current = true;
        setPending(true);
        setError('');
        try {
            await createPost(channelId, message);
            if (mounted.current) {
                onClose();
            }
        } catch (err) {
            setError(err instanceof ApiError && err.status === 403 ? 'You cannot post in that channel.' : 'Could not post the message. Try again.');
            pendingRef.current = false;
            setPending(false);
        }
    };

    return (
        <div style={styles.overlay}>
            <form
                role='dialog'
                aria-modal='true'
                aria-labelledby={`${uid}-heading`}
                style={styles.dialog}
                onSubmit={send}
                onKeyDown={(e) => {
                    if (e.key === 'Escape' && !pending) {
                        onClose();
                    }
                }}
            >
                <h2
                    id={`${uid}-heading`}
                    style={styles.title}
                >
                    {justPublished ? 'Survey published. The team is being notified.' : 'Share in a channel'}
                </h2>
                <div style={styles.message}>{message}</div>
                <div style={styles.field}>
                    <label
                        htmlFor={`${uid}-channel`}
                        style={styles.label}
                    >
                        {'Channel'}
                    </label>
                    <select
                        id={`${uid}-channel`}
                        style={control.select}
                        value={channelId}
                        onChange={(e) => setChannelId(e.target.value)}
                    >
                        <option value=''>{'Choose a channel'}</option>
                        {(channels ?? []).map((c) => (
                            <option
                                key={c.id}
                                value={c.id}
                            >
                                {c.display_name}
                            </option>
                        ))}
                    </select>
                </div>
                <ErrorBanner message={error}/>
                <div style={styles.footer}>
                    <button
                        ref={skipRef}
                        type='button'
                        style={control.button}
                        disabled={pending}
                        onClick={onClose}
                    >
                        {'Skip'}
                    </button>
                    <button
                        type='submit'
                        style={control.buttonPrimary}
                        disabled={!channelId || !teamName || pending}
                    >
                        {'Send to channel'}
                    </button>
                </div>
            </form>
        </div>
    );
}

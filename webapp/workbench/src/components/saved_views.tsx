// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';

import {createTrackerView, deleteTrackerView, listTrackerViews} from '../client';
import {sp} from '../style_tokens';
import type {TrackerView, ViewLayout} from '../types';

type Props = {
    projectId: string;
    query: string; // the filter part of the address
    layout: ViewLayout | null; // null while Time or Tests is showing
    userId: string;
    isTeamAdmin: boolean;
    onApply: (view: TrackerView) => void;
};

const styles = {
    wrap: {position: 'relative', display: 'inline-block'},
    popover: {position: 'absolute', zIndex: 10, right: 0, top: 36, width: 300, maxHeight: 360, overflowY: 'auto', padding: sp.space12, borderRadius: sp.radius4, background: sp.panelBg, color: sp.text, border: `1px solid ${sp.border}`, boxShadow: sp.shadowModal},
    row: {display: 'flex', alignItems: 'center', gap: sp.space8, marginBottom: sp.space4},
    name: {...control.button, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', textAlign: 'left'},
    muted: {opacity: 0.7, fontSize: sp.fontSize12},
    fieldset: {border: 'none', borderTop: `1px solid ${sp.border}`, padding: `${sp.space8} 0 0`, margin: `${sp.space8} 0 0`, minWidth: 0},
    field: {display: 'block', marginBottom: sp.space8},
    input: {...control.input, display: 'block', width: '100%', marginTop: sp.space4},
} satisfies Record<string, React.CSSProperties>;

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Something went wrong');

function Views({projectId, query, layout, userId, isTeamAdmin, onApply}: Props) {
    const [open, setOpen] = useState(false);
    const [views, setViews] = useState<TrackerView[] | null>(null);
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [name, setName] = useState('');
    const [shared, setShared] = useState(false);
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const aliveRef = useRef(true);
    const loadRef = useRef(0);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const popoverRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    useEffect(() => {
        if (open) {
            popoverRef.current?.focus();
        }
    }, [open]);

    // Writes are off while this runs, and only the latest load counts, so an older list cannot replace a newer one.
    const load = async () => {
        const seq = ++loadRef.current;
        const latest = () => aliveRef.current && seq === loadRef.current;
        setLoading(true);
        setLoadError('');
        try {
            const list = await listTrackerViews(projectId);
            if (latest()) {
                setViews(list);
            }
        } catch (err) {
            if (latest()) {
                setLoadError(message(err));
            }
        }
        if (latest()) {
            setLoading(false);
        }
    };

    const close = () => {
        setOpen(false);
        buttonRef.current?.focus();
    };

    const toggle = () => {
        if (open) {
            close();
            return;
        }
        setOpen(true);
        if (!pendingRef.current) {
            setError('');
            load();
        }
    };

    const run = async (fn: () => Promise<void>) => {
        if (pendingRef.current) {
            return;
        }
        pendingRef.current = true;
        setPending(true);
        setError('');
        try {
            await fn();

            // The control that had focus is disabled or gone; keep Escape working.
            popoverRef.current?.focus();
        } catch (err) {
            if (aliveRef.current) {
                setError(message(err));
            }
        }
        pendingRef.current = false;
        if (aliveRef.current) {
            setPending(false);
        }
    };

    const cannotSave = layout === null || views === null || loading || pending || name.trim() === '';

    const save = (e: React.FormEvent) => {
        e.preventDefault();
        if (layout === null || cannotSave) {
            return;
        }
        run(async () => {
            const saved = await createTrackerView(projectId, {name: name.trim(), query, view: layout, shared});
            if (aliveRef.current) {
                setViews((list) => [...(list ?? []), saved]);
                setName('');
                setShared(false);
            }
        });
    };

    const remove = (v: TrackerView) => {
        // eslint-disable-next-line no-alert
        if (pendingRef.current || !window.confirm(`Delete view "${v.name}"?`)) {
            return;
        }
        run(async () => {
            await deleteTrackerView(v.id);
            if (aliveRef.current) {
                setViews((list) => (list ?? []).filter((x) => x.id !== v.id));
            }
        });
    };

    return (
        <div // eslint-disable-line jsx-a11y/no-static-element-interactions
            style={styles.wrap}
            onKeyDown={(e) => {
                if (open && e.key === 'Escape') {
                    e.stopPropagation();
                    close();
                }
            }}
        >
            <button
                type='button'
                ref={buttonRef}
                style={control.button}
                aria-expanded={open}
                onClick={toggle}
            >
                {'Views'}
            </button>
            {open && (
                <div
                    ref={popoverRef}
                    role='dialog'
                    aria-label='Views'
                    tabIndex={-1}
                    style={styles.popover}
                >
                    {loading && views === null && <div style={styles.muted}>{'Loading...'}</div>}
                    {loadError && (
                        <>
                            <ErrorBanner message={loadError}/>
                            <button
                                type='button'
                                style={control.button}
                                onClick={load}
                            >
                                {'Retry'}
                            </button>
                        </>
                    )}
                    {views?.length === 0 && <div style={styles.muted}>{'No saved views yet.'}</div>}
                    {views?.map((v) => (
                        <div
                            key={v.id}
                            style={styles.row}
                        >
                            <button
                                type='button'
                                style={styles.name}
                                onClick={() => {
                                    close();
                                    onApply(v);
                                }}
                            >
                                {v.name}
                            </button>
                            {v.shared && <span style={styles.muted}>{'Shared'}</span>}
                            {(v.user_id === userId || (v.shared && isTeamAdmin)) && (
                                <button
                                    type='button'
                                    style={control.button}
                                    aria-label={`Delete ${v.name}`}
                                    disabled={pending || loading}
                                    onClick={() => remove(v)}
                                >
                                    {'Delete'}
                                </button>
                            )}
                        </div>
                    ))}
                    <form onSubmit={save}>
                        <fieldset
                            style={styles.fieldset}
                            disabled={pending}
                        >
                            <label style={styles.field}>
                                {'Name'}
                                <input
                                    type='text'
                                    maxLength={64}
                                    style={styles.input}
                                    value={name}
                                    onChange={(e) => setName(e.target.value)}
                                />
                            </label>
                            <label style={styles.field}>
                                <input
                                    type='checkbox'
                                    checked={shared}
                                    onChange={(e) => setShared(e.target.checked)}
                                />
                                {' Share with the team'}
                            </label>
                            <button
                                type='submit'
                                style={control.buttonPrimary}
                                disabled={cannotSave}
                            >
                                {'Save current view'}
                            </button>
                            {layout === null && <div style={styles.muted}>{'Open List, Board or Table to save a view.'}</div>}
                        </fieldset>
                    </form>
                    <ErrorBanner message={error}/>
                </div>
            )}
        </div>
    );
}

export default function SavedViews(props: Props) {
    return (
        <Views
            key={props.projectId}
            {...props}
        />
    );
}

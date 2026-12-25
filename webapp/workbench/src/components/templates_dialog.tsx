// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';
import {PRIORITIES} from './issue_list';
import {LabelPicker} from './meta_pickers';

import {createIssueTemplate, deleteIssueTemplate, listIssueTemplates, patchIssueTemplate} from '../client';
import {useTrackerState} from '../store';
import {sp} from '../style_tokens';
import type {IssueTemplate} from '../types';

const MAX_LABELS = 20;

const styles = {
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: sp.overlay},
    dialog: {width: 480, maxHeight: '90vh', overflowY: 'auto', padding: sp.space24, borderRadius: sp.radius8, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowModal},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    body: {margin: `0 0 ${sp.space12}`},
    row: {display: 'flex', alignItems: 'center', gap: sp.space8, marginBottom: sp.space8},
    name: {flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
    fieldset: {border: 'none', padding: 0, margin: 0, minWidth: 0},
    field: {display: 'block', marginBottom: sp.space12},
    input: {...control.input, display: 'block', width: '100%', marginTop: sp.space4},
    area: {...control.input, display: 'block', width: '100%', height: 'auto', minHeight: 80, padding: sp.space8, marginTop: sp.space4, whiteSpace: 'pre-wrap'},
    actions: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8, marginTop: sp.space16},
} satisfies Record<string, React.CSSProperties>;

type Form = {id: string; name: string; title: string; description: string; priority: number; label_ids: string[]}; // id '' is a new template

const EMPTY: Form = {id: '', name: '', title: '', description: '', priority: 0, label_ids: []};

// LabelPicker sorts the ids it hands back, so their order alone is no change.
const snapshot = (f: Form | null) => f && JSON.stringify({...f, label_ids: [...f.label_ids].sort()});

const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Something went wrong');

function TemplatesDialog({projectId, teamId, onClose}: {projectId: string; teamId: string; onClose: () => void}) {
    const labels = Object.values(useTrackerState().labels[teamId] ?? {}).sort((a, b) => a.name.localeCompare(b.name));
    const [templates, setTemplates] = useState<IssueTemplate[] | null>(null);
    const [form, setForm] = useState<Form | null>(null);
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const aliveRef = useRef(true);
    const nameRef = useRef<HTMLInputElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);
    const dialogRef = useRef<HTMLDivElement>(null);
    const openedRef = useRef<Form | null>(null);
    const editing = form !== null;

    useEffect(() => {
        aliveRef.current = true;
        listIssueTemplates(projectId).then((list) => {
            if (aliveRef.current) {
                setTemplates(list);
            }
        }, (err) => {
            if (aliveRef.current) {
                setError(message(err));
            }
        });
        return () => {
            aliveRef.current = false;
        };
    }, [projectId]);

    useEffect(() => {
        (editing ? nameRef : closeRef).current?.focus();
    }, [editing]);

    // One write at a time; the form stays as typed when the server refuses.
    const run = async (fn: () => Promise<void>) => {
        if (pendingRef.current) {
            return;
        }
        pendingRef.current = true;
        setPending(true);
        setError('');
        try {
            await fn();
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

    const open = (next: Form | null) => {
        setError('');
        openedRef.current = next;
        setForm(next);
    };

    const invalid = !form || form.name.trim() === '' || form.label_ids.length > MAX_LABELS;

    const save = (e: React.FormEvent) => {
        e.preventDefault();
        if (!form || invalid) {
            return;
        }
        const {id, ...fields} = form;
        const body = {...fields, name: fields.name.trim()};
        run(async () => {
            const saved = await (id ? patchIssueTemplate(id, body) : createIssueTemplate(projectId, body));
            if (aliveRef.current) {
                setTemplates((list) => (id ? (list ?? []).map((t) => (t.id === id ? saved : t)) : [...(list ?? []), saved]));
                open(null);
            }
        });
    };

    const remove = (t: IssueTemplate) => {
        // eslint-disable-next-line no-alert
        if (pendingRef.current || !window.confirm(`Delete template "${t.name}"?`)) {
            return;
        }

        // The Delete button is about to be disabled or gone; keep Escape working.
        dialogRef.current?.focus();
        run(async () => {
            await deleteIssueTemplate(t.id);
            if (aliveRef.current) {
                setTemplates((list) => (list ?? []).filter((x) => x.id !== t.id));
            }
        });
    };

    const set = (patch: Partial<Form>) => setForm((prev) => prev && {...prev, ...patch});

    return (
        <div style={styles.overlay}>
            <div // eslint-disable-line jsx-a11y/no-noninteractive-element-interactions
                ref={dialogRef}
                tabIndex={-1}
                role='dialog'
                aria-modal='true'
                aria-label='Templates'
                style={styles.dialog}
                onKeyDown={(e) => {
                    if (e.key !== 'Escape') {
                        return;
                    }

                    // The issue panel behind listens on the document and would close.
                    e.stopPropagation();
                    if (!pendingRef.current && snapshot(form) === snapshot(openedRef.current)) {
                        onClose();
                    }
                }}
            >
                <h2 style={styles.title}>{'Templates'}</h2>
                {form === null && (
                    <>
                        {templates === null && !error && <p style={styles.body}>{'Loading...'}</p>}
                        {templates?.length === 0 && <p style={styles.body}>{'No templates yet.'}</p>}
                        {templates?.map((t) => (
                            <div
                                key={t.id}
                                style={styles.row}
                            >
                                <span style={styles.name}>{t.name}</span>
                                <button
                                    type='button'
                                    style={control.button}
                                    aria-label={`Edit ${t.name}`}
                                    disabled={pending}
                                    onClick={() => open({id: t.id, name: t.name, title: t.title, description: t.description, priority: t.priority, label_ids: t.label_ids ?? []})}
                                >
                                    {'Edit'}
                                </button>
                                <button
                                    type='button'
                                    style={control.button}
                                    aria-label={`Delete ${t.name}`}
                                    disabled={pending}
                                    onClick={() => remove(t)}
                                >
                                    {'Delete'}
                                </button>
                            </div>
                        ))}
                        <ErrorBanner message={error}/>
                        <div style={styles.actions}>
                            <button
                                type='button'
                                style={control.button}
                                disabled={templates === null || pending}
                                onClick={() => open(EMPTY)}
                            >
                                {'New template'}
                            </button>
                            <button
                                type='button'
                                ref={closeRef}
                                style={control.button}
                                disabled={pending}
                                onClick={onClose}
                            >
                                {'Close'}
                            </button>
                        </div>
                    </>
                )}
                {form !== null && (
                    <form onSubmit={save}>
                        <fieldset
                            style={styles.fieldset}
                            disabled={pending}
                        >
                            <label style={styles.field}>
                                {'Name'}
                                <input
                                    ref={nameRef}
                                    type='text'
                                    maxLength={64}
                                    style={styles.input}
                                    value={form.name}
                                    onChange={(e) => set({name: e.target.value})}
                                />
                            </label>
                            <label style={styles.field}>
                                {'Title'}
                                <input
                                    type='text'
                                    maxLength={256}
                                    style={styles.input}
                                    value={form.title}
                                    onChange={(e) => set({title: e.target.value})}
                                />
                            </label>
                            <label style={styles.field}>
                                {'Description'}
                                <textarea
                                    maxLength={20000}
                                    style={styles.area}
                                    value={form.description}
                                    onChange={(e) => set({description: e.target.value})}
                                />
                            </label>
                            <label style={styles.field}>
                                {'Priority'}
                                <select
                                    style={styles.input}
                                    value={form.priority}
                                    onChange={(e) => set({priority: Number(e.target.value)})}
                                >
                                    {PRIORITIES.map((p, i) => (
                                        <option
                                            key={p.label}
                                            value={i}
                                        >
                                            {p.label}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <LabelPicker
                                selected={form.label_ids}
                                labels={labels}
                                onChange={(ids) => set({label_ids: ids})}
                            />
                            {form.label_ids.length > MAX_LABELS && <p style={styles.body}>{`A template holds at most ${MAX_LABELS} labels.`}</p>}
                        </fieldset>
                        <ErrorBanner message={error}/>
                        <div style={styles.actions}>
                            <button
                                type='button'
                                style={control.button}
                                disabled={pending}
                                onClick={() => open(null)}
                            >
                                {'Cancel'}
                            </button>
                            <button
                                type='submit'
                                style={control.buttonPrimary}
                                disabled={pending || invalid}
                            >
                                {'Save'}
                            </button>
                        </div>
                    </form>
                )}
            </div>
        </div>
    );
}

export function TemplatesButton({projectId, teamId, onClose}: {projectId: string; teamId: string; onClose?: () => void}) {
    const [open, setOpen] = useState(false);
    const buttonRef = useRef<HTMLButtonElement>(null);
    return (
        <>
            <button
                type='button'
                ref={buttonRef}
                style={control.button}
                onClick={() => setOpen(true)}
            >
                {'Templates'}
            </button>
            {open && (
                <TemplatesDialog
                    key={projectId}
                    projectId={projectId}
                    teamId={teamId}
                    onClose={() => {
                        setOpen(false);
                        buttonRef.current?.focus();
                        onClose?.();
                    }}
                />
            )}
        </>
    );
}

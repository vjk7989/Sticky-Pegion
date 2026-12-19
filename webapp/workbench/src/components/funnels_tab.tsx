// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';

import {removeFunnel, saveFunnel, useCrm} from '../crm_store';
import {sp} from '../style_tokens';
import type {Funnel} from '../types';

type Props = {teamId: string};
type StageRow = {key: number; id: string; name: string};

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, color: sp.text},
    bar: {display: 'flex', alignItems: 'center', gap: sp.space8},
    row: {display: 'flex', alignItems: 'center', gap: sp.space8, padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize14},
    name: {fontWeight: 600},
    grow: {flex: 1, display: 'flex', alignItems: 'center', gap: sp.space12},
    actions: {display: 'flex', alignItems: 'center', gap: sp.space8},
    muted: {color: sp.textSecondary, fontSize: sp.fontSize12},
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: sp.overlay},
    dialog: {width: 420, maxHeight: '90vh', overflowY: 'auto', padding: sp.space24, borderRadius: sp.radius8, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowModal},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    field: {display: 'flex', flexDirection: 'column', gap: sp.space4, marginBottom: sp.space12},
    label: {fontSize: sp.fontSize12, fontWeight: 600},
    wide: {...control.input, width: '100%'},
    stageRow: {display: 'flex', alignItems: 'center', gap: sp.space4, marginBottom: sp.space4},
    footer: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8, marginTop: sp.space16},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

function FunnelDialog({funnel, onClose}: {funnel: Funnel | null; onClose: () => void}) {
    const nextKey = useRef(0);
    const newRow = (id: string, name: string): StageRow => ({key: nextKey.current++, id, name});
    const [name, setName] = useState(funnel?.name ?? '');
    const [rows, setRows] = useState<StageRow[]>(() => {
        const sorted = [...(funnel?.stages ?? [])].sort((a, b) => a.position - b.position);
        return sorted.length ? sorted.map((s) => newRow(s.id, s.name)) : [newRow('', '')];
    });
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const cancelRef = useRef<HTMLButtonElement>(null);
    const uid = useRef(`funnel-form-${Math.random().toString(36).slice(2)}`).current;

    useEffect(() => {
        cancelRef.current?.focus();
    }, []);

    const invalid = !name.trim() || rows.length === 0 || rows.some((r) => !r.name.trim());

    const rename = (key: number, v: string) => setRows((prev) => prev.map((r) => (r.key === key ? {...r, name: v} : r)));
    const move = (i: number, d: number) => setRows((prev) => {
        const next = [...prev];
        [next[i], next[i + d]] = [next[i + d], next[i]];
        return next;
    });

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (pendingRef.current || invalid) {
            return;
        }
        pendingRef.current = true;
        setPending(true);
        setError('');
        try {
            await saveFunnel(funnel?.id ?? '', {name, stages: rows.map((r) => (r.id ? {id: r.id, name: r.name} : {name: r.name}))});
            onClose();
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
            pendingRef.current = false;
            setPending(false);
        }
    };

    return (
        <div style={styles.overlay}>
            <form
                role='dialog'
                aria-modal='true'
                aria-labelledby={`${uid}--heading`}
                style={styles.dialog}
                onSubmit={submit}
                onKeyDown={(e) => {
                    if (e.key === 'Escape' && !pending) {
                        onClose();
                    }
                }}
            >
                <h2
                    id={`${uid}--heading`}
                    style={styles.title}
                >
                    {funnel ? 'Edit funnel' : 'New funnel'}
                </h2>
                <div style={styles.field}>
                    <label
                        htmlFor={`${uid}-name`}
                        style={styles.label}
                    >
                        {'Name'}
                    </label>
                    <input
                        id={`${uid}-name`}
                        type='text'
                        required={true}
                        maxLength={128}
                        value={name}
                        style={styles.wide}
                        onChange={(e) => setName(e.target.value)}
                    />
                </div>
                <div style={styles.label}>{'Stages'}</div>
                {rows.map((r, i) => (
                    <div
                        key={r.key}
                        style={styles.stageRow}
                    >
                        <input
                            type='text'
                            aria-label={`Stage ${i + 1} name`}
                            maxLength={64}
                            value={r.name}
                            style={styles.wide}
                            onChange={(e) => rename(r.key, e.target.value)}
                        />
                        <button
                            type='button'
                            style={control.button}
                            aria-label={`Move stage ${i + 1} up`}
                            disabled={i === 0}
                            onClick={() => move(i, -1)}
                        >
                            {icon('chevron-up')}
                        </button>
                        <button
                            type='button'
                            style={control.button}
                            aria-label={`Move stage ${i + 1} down`}
                            disabled={i === rows.length - 1}
                            onClick={() => move(i, 1)}
                        >
                            {icon('chevron-down')}
                        </button>
                        <button
                            type='button'
                            style={control.button}
                            aria-label={`Remove stage ${i + 1}`}
                            onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                        >
                            {icon('close')}
                        </button>
                    </div>
                ))}
                <button
                    type='button'
                    style={control.button}
                    disabled={rows.length >= 20}
                    onClick={() => setRows((prev) => [...prev, newRow('', '')])}
                >
                    {icon('plus')}{' Add stage'}
                </button>
                <ErrorBanner message={error}/>
                <div style={styles.footer}>
                    <button
                        type='button'
                        ref={cancelRef}
                        style={control.button}
                        disabled={pending}
                        onClick={onClose}
                    >
                        {'Cancel'}
                    </button>
                    <button
                        type='submit'
                        style={control.buttonPrimary}
                        disabled={pending || invalid}
                    >
                        {funnel ? 'Save' : 'Create'}
                    </button>
                </div>
            </form>
        </div>
    );
}

const FunnelsTab: React.FC<Props> = () => {
    const {funnels, leads} = useCrm();
    const [dialog, setDialog] = useState<'new' | Funnel | null>(null);
    const [confirmFor, setConfirmFor] = useState('');
    const [error, setError] = useState('');
    const [deleting, setDeleting] = useState(false);
    const deletingRef = useRef(false);

    const remove = async (f: Funnel) => {
        if (deletingRef.current) {
            return;
        }
        deletingRef.current = true;
        setDeleting(true);
        setError('');
        try {
            await removeFunnel(f.id);
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
        }
        deletingRef.current = false;
        setDeleting(false);
        setConfirmFor('');
    };

    return (
        <div style={styles.root}>
            <div style={styles.bar}>
                <button
                    type='button'
                    style={control.buttonPrimary}
                    onClick={() => setDialog('new')}
                >
                    {icon('plus')}{' New funnel'}
                </button>
            </div>
            <ErrorBanner message={error}/>
            {funnels.length === 0 && <div style={styles.muted}>{'No funnels yet.'}</div>}
            {funnels.map((f) => (
                <div
                    key={f.id}
                    style={styles.row}
                >
                    <div style={styles.grow}>
                        <span style={styles.name}>{f.name}</span>
                        <span style={styles.muted}>{[...f.stages].sort((a, b) => a.position - b.position).map((s) => s.name).join(' > ')}</span>
                        <span style={styles.muted}>{`${leads.filter((l) => l.funnel_id === f.id).length} leads`}</span>
                    </div>
                    <div style={styles.actions}>
                        <button
                            type='button'
                            style={control.button}
                            aria-label={`Edit ${f.name}`}
                            onClick={() => setDialog(f)}
                        >
                            {icon('pencil-outline')}
                        </button>
                        {confirmFor === f.id ? (
                            <>
                                <span>{`Delete "${f.name}"?`}</span>
                                <button
                                    type='button'
                                    style={control.button}
                                    aria-label={`Confirm delete ${f.name}`}
                                    disabled={deleting}
                                    onClick={() => remove(f)}
                                >
                                    {'Confirm delete'}
                                </button>
                                <button
                                    type='button'
                                    style={control.button}
                                    aria-label='Cancel delete'
                                    onClick={() => setConfirmFor('')}
                                >
                                    {'Cancel'}
                                </button>
                            </>
                        ) : (
                            <button
                                type='button'
                                style={control.button}
                                aria-label={`Delete ${f.name}`}
                                onClick={() => setConfirmFor(f.id)}
                            >
                                {icon('trash-can-outline')}
                            </button>
                        )}
                    </div>
                </div>
            ))}
            {dialog && (
                <FunnelDialog
                    funnel={dialog === 'new' ? null : dialog}
                    onClose={() => setDialog(null)}
                />
            )}
        </div>
    );
};

export default FunnelsTab;

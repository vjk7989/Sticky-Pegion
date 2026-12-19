// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';

import {usePeople, displayName} from '../people_store';
import {removeVacancy, saveVacancy, useRecruiting} from '../recruiting_store';
import {sp} from '../style_tokens';
import type {Vacancy, VacancyStatus} from '../types';

type Props = {teamId: string};
type StageRow = {key: number; id: string; name: string};

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, color: sp.text},
    bar: {display: 'flex', alignItems: 'center', gap: sp.space8},
    row: {display: 'flex', alignItems: 'center', gap: sp.space8, padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize14},
    name: {fontWeight: 600},
    grow: {flex: 1, display: 'flex', alignItems: 'center', gap: sp.space12, flexWrap: 'wrap'},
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

const DEFAULT_STAGES = ['Applied', 'Screening', 'Interview', 'Offer'];

function VacancyDialog({vacancy, onClose}: {vacancy: Vacancy | null; onClose: () => void}) {
    const {users, departments} = usePeople();
    const nextKey = useRef(0);
    const newRow = (id: string, name: string): StageRow => ({key: nextKey.current++, id, name});
    const [title, setTitle] = useState(vacancy?.title ?? '');
    const [departmentId, setDepartmentId] = useState(vacancy?.department_id ?? '');
    const [managerId, setManagerId] = useState(vacancy?.hiring_manager_id ?? '');
    const [status, setStatus] = useState<VacancyStatus>(vacancy?.status ?? 'open');
    const [rows, setRows] = useState<StageRow[]>(() => {
        if (!vacancy) {
            return DEFAULT_STAGES.map((n) => newRow('', n));
        }
        const sorted = [...vacancy.stages].sort((a, b) => a.position - b.position);
        return sorted.length ? sorted.map((s) => newRow(s.id, s.name)) : [newRow('', '')];
    });
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const cancelRef = useRef<HTMLButtonElement>(null);
    const uid = useRef(`vacancy-form-${Math.random().toString(36).slice(2)}`).current;

    useEffect(() => {
        cancelRef.current?.focus();
    }, []);

    const invalid = !title.trim() || rows.length === 0 || rows.some((r) => !r.name.trim());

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
            await saveVacancy(vacancy?.id ?? '', {
                title,
                department_id: departmentId,
                hiring_manager_id: managerId,
                status,
                stages: rows.map((r) => (r.id ? {id: r.id, name: r.name} : {name: r.name})),
            });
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
                    {vacancy ? 'Edit vacancy' : 'New vacancy'}
                </h2>
                <div style={styles.field}>
                    <label
                        htmlFor={`${uid}-title`}
                        style={styles.label}
                    >
                        {'Title'}
                    </label>
                    <input
                        id={`${uid}-title`}
                        type='text'
                        required={true}
                        maxLength={255}
                        value={title}
                        style={styles.wide}
                        onChange={(e) => setTitle(e.target.value)}
                    />
                </div>
                <div style={styles.field}>
                    <label
                        htmlFor={`${uid}-dept`}
                        style={styles.label}
                    >
                        {'Department'}
                    </label>
                    <select
                        id={`${uid}-dept`}
                        value={departmentId}
                        style={styles.wide}
                        onChange={(e) => setDepartmentId(e.target.value)}
                    >
                        <option value=''>{'None'}</option>
                        {departments.map((d) => (
                            <option
                                key={d.id}
                                value={d.id}
                            >
                                {d.name}
                            </option>
                        ))}
                    </select>
                </div>
                <div style={styles.field}>
                    <label
                        htmlFor={`${uid}-manager`}
                        style={styles.label}
                    >
                        {'Hiring manager'}
                    </label>
                    <select
                        id={`${uid}-manager`}
                        value={managerId}
                        style={styles.wide}
                        onChange={(e) => setManagerId(e.target.value)}
                    >
                        <option value=''>{'None'}</option>
                        {users.map((u) => (
                            <option
                                key={u.id}
                                value={u.id}
                            >
                                {displayName(u)}
                            </option>
                        ))}
                    </select>
                </div>
                <div style={styles.field}>
                    <label
                        htmlFor={`${uid}-status`}
                        style={styles.label}
                    >
                        {'Status'}
                    </label>
                    <select
                        id={`${uid}-status`}
                        value={status}
                        style={styles.wide}
                        onChange={(e) => setStatus(e.target.value as VacancyStatus)}
                    >
                        <option value='open'>{'open'}</option>
                        <option value='closed'>{'closed'}</option>
                    </select>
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
                        {vacancy ? 'Save' : 'Create'}
                    </button>
                </div>
            </form>
        </div>
    );
}

const VacanciesTab: React.FC<Props> = () => {
    const {vacancies, applications} = useRecruiting();
    const {users, departments} = usePeople();
    const [dialog, setDialog] = useState<'new' | Vacancy | null>(null);
    const [confirmFor, setConfirmFor] = useState('');
    const [error, setError] = useState('');
    const [deleting, setDeleting] = useState(false);
    const deletingRef = useRef(false);

    const remove = async (v: Vacancy) => {
        if (deletingRef.current) {
            return;
        }
        deletingRef.current = true;
        setDeleting(true);
        setError('');
        try {
            await removeVacancy(v.id);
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
                    {icon('plus')}{' New vacancy'}
                </button>
            </div>
            <ErrorBanner message={error}/>
            {vacancies.length === 0 && <div style={styles.muted}>{'No vacancies yet.'}</div>}
            {vacancies.map((v) => {
                const dept = departments.find((d) => d.id === v.department_id);
                const manager = users.find((u) => u.id === v.hiring_manager_id);
                return (
                    <div
                        key={v.id}
                        style={styles.row}
                    >
                        <div style={styles.grow}>
                            <span style={styles.name}>{v.title}</span>
                            <span style={styles.muted}>{dept ? dept.name : ''}</span>
                            <span style={styles.muted}>{manager ? displayName(manager) : ''}</span>
                            <span style={styles.muted}>{v.status}</span>
                            <span style={styles.muted}>{[...v.stages].sort((a, b) => a.position - b.position).map((s) => s.name).join(' > ')}</span>
                            <span style={styles.muted}>{`${applications.filter((a) => a.vacancy_id === v.id).length} applications`}</span>
                        </div>
                        <div style={styles.actions}>
                            <button
                                type='button'
                                style={control.button}
                                aria-label={`Edit ${v.title}`}
                                onClick={() => setDialog(v)}
                            >
                                {icon('pencil-outline')}
                            </button>
                            {confirmFor === v.id ? (
                                <>
                                    <span>{`Delete "${v.title}"?`}</span>
                                    <button
                                        type='button'
                                        style={control.button}
                                        aria-label={`Confirm delete ${v.title}`}
                                        disabled={deleting}
                                        onClick={() => remove(v)}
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
                                    aria-label={`Delete ${v.title}`}
                                    onClick={() => setConfirmFor(v.id)}
                                >
                                    {icon('trash-can-outline')}
                                </button>
                            )}
                        </div>
                    </div>
                );
            })}
            {dialog && (
                <VacancyDialog
                    vacancy={dialog === 'new' ? null : dialog}
                    onClose={() => setDialog(null)}
                />
            )}
        </div>
    );
};

export default VacanciesTab;

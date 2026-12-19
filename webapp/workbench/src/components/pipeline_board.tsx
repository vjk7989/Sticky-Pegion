// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner, FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';

import {useContacts} from '../contacts_store';
import {addApplication, applicationColumns, editApplication, moveApplication, removeApplication, useRecruiting} from '../recruiting_store';
import {sp} from '../style_tokens';
import type {Application, ApplicationStatus} from '../types';

type Props = {
    teamId: string;
};

type StatusFilter = ApplicationStatus | 'all';

const DRAG_TYPE = 'application/x-wb-application';

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, color: sp.text},
    bar: {display: 'flex', alignItems: 'center', gap: sp.space8},
    board: {display: 'flex', gap: sp.space8, alignItems: 'flex-start', overflowX: 'auto', paddingBottom: sp.space12},
    column: {width: 280, flexShrink: 0, borderRadius: sp.radius4, padding: sp.space4, background: sp.hover},
    over: {outline: `2px dashed ${sp.primary}`},
    header: {display: 'flex', alignItems: 'center', gap: sp.space8, height: sp.controlHeight32, padding: `0 ${sp.space6}`, fontSize: sp.fontSize14, fontWeight: 600, color: sp.text},
    count: {fontSize: sp.fontSize12, color: sp.textTertiary},
    card: {display: 'flex', flexDirection: 'column', gap: sp.space4, width: '100%', margin: `${sp.space4} 0`, padding: sp.space12, borderRadius: sp.radius8, border: `1px solid ${sp.border}`, background: sp.panelBg, color: sp.text, font: 'inherit', textAlign: 'left', cursor: 'pointer'},
    meta: {display: 'flex', alignItems: 'center', gap: sp.space8, fontSize: sp.fontSize14, color: sp.text},
    badge: {marginLeft: 'auto', fontSize: sp.fontSize12, fontWeight: 600},
    muted: {color: sp.textSecondary},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

const STATUS_LABEL: Record<ApplicationStatus, string> = {active: 'Active', hired: 'Hired', rejected: 'Rejected'};

const NO_CANDIDATES = 'No candidates yet. Add one in the Candidates tab.';

function PipelineBoard({teamId}: Props) {
    const {vacancies, applications} = useRecruiting();
    const {contacts} = useContacts();
    const [vacancyId, setVacancyId] = useState('');
    const [status, setStatus] = useState<StatusFilter>('active');
    const [dialog, setDialog] = useState<'new' | Application | null>(null);
    const [confirming, setConfirming] = useState(false);
    const [dragId, setDragId] = useState('');
    const [overId, setOverId] = useState('');
    const [error, setError] = useState('');
    const [deleting, setDeleting] = useState(false);
    const deletingRef = useRef(false);

    useEffect(() => {
        setDialog(null);
        setConfirming(false);
        setError('');
    }, [teamId]);

    const vacancy = vacancies.find((v) => v.id === vacancyId) ?? vacancies[0];
    if (!vacancy) {
        return <div style={styles.muted}>{'No vacancies yet. Create one in the Vacancies tab.'}</div>;
    }

    const persons = contacts.filter((c) => c.kind === 'person');
    const candidateName = (id: string) => persons.find((p) => p.id === id)?.name ?? 'Unknown candidate';
    const columns = applicationColumns(vacancy, applications, status);
    const sortedStages = [...vacancy.stages].sort((a, b) => a.position - b.position);
    const stageField: FormField = {key: 'stage_id', label: 'Stage', type: 'select', required: true, options: sortedStages.map((s) => ({value: s.id, label: s.name}))};
    const statusField: FormField = {key: 'status', label: 'Status', type: 'select', required: true, options: (['active', 'hired', 'rejected'] as ApplicationStatus[]).map((s) => ({value: s, label: STATUS_LABEL[s]}))};

    const remove = async (a: Application) => {
        if (deletingRef.current) {
            return;
        }
        deletingRef.current = true;
        setDeleting(true);
        setError('');
        try {
            await removeApplication(a.id);
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
        } finally {
            deletingRef.current = false;
            setDeleting(false);
        }
        setConfirming(false);
        setDialog(null);
    };

    const renderDialog = () => {
        if (!dialog) {
            return null;
        }
        const close = () => {
            setDialog(null);
            setConfirming(false);
        };
        if (dialog === 'new') {
            const applied = new Set(applications.filter((a) => a.vacancy_id === vacancy.id).map((a) => a.candidate_id));
            const eligible = persons.filter((p) => !applied.has(p.id));
            return (
                <FormDialog
                    title='New application'
                    fields={[
                        {key: 'candidate_id', label: 'Candidate', type: 'select', required: true, options: eligible.length ? eligible.map((p) => ({value: p.id, label: p.name})) : [{value: '', label: NO_CANDIDATES}]},
                        stageField,
                        statusField,
                    ]}
                    initial={{candidate_id: eligible[0]?.id ?? '', stage_id: sortedStages[0]?.id ?? '', status: 'active'}}
                    submitLabel='Create'
                    onSubmit={(v) => addApplication({vacancy_id: vacancy.id, candidate_id: v.candidate_id, stage_id: v.stage_id, status: v.status as ApplicationStatus})}
                    onClose={close}
                />
            );
        }
        const a = dialog;
        const name = candidateName(a.candidate_id);
        return (
            <FormDialog
                title={`Edit ${name}`}
                fields={[stageField, statusField]}
                initial={{stage_id: a.stage_id, status: a.status}}
                submitLabel='Save'
                onSubmit={(v) => editApplication(a.id, {stage_id: v.stage_id, status: v.status as ApplicationStatus})}
                onClose={close}
                extraActions={
                    confirming ? (
                        <>
                            <span>{`Delete "${name}"?`}</span>
                            <button
                                type='button'
                                style={control.button}
                                aria-label={`Confirm delete ${name}`}
                                disabled={deleting}
                                onClick={() => remove(a)}
                            >
                                {'Confirm delete'}
                            </button>
                            <button
                                type='button'
                                style={control.button}
                                aria-label='Cancel delete'
                                onClick={() => setConfirming(false)}
                            >
                                {'Cancel'}
                            </button>
                        </>
                    ) : (
                        <button
                            type='button'
                            style={control.button}
                            aria-label={`Delete ${name}`}
                            onClick={() => setConfirming(true)}
                        >
                            {icon('trash-can-outline')}{' Delete'}
                        </button>
                    )
                }
            />
        );
    };

    return (
        <div style={styles.root}>
            <div style={styles.bar}>
                <select
                    style={control.select}
                    aria-label='Vacancy'
                    value={vacancy.id}
                    onChange={(e) => setVacancyId(e.target.value)}
                >
                    {vacancies.map((v) => (
                        <option
                            key={v.id}
                            value={v.id}
                        >{v.status === 'closed' ? `${v.title} (closed)` : v.title}</option>
                    ))}
                </select>
                {icon('filter-variant')}
                <select
                    style={control.select}
                    aria-label='Status'
                    value={status}
                    onChange={(e) => setStatus(e.target.value as StatusFilter)}
                >
                    <option value='active'>{'Active'}</option>
                    <option value='hired'>{'Hired'}</option>
                    <option value='rejected'>{'Rejected'}</option>
                    <option value='all'>{'All'}</option>
                </select>
                <button
                    type='button'
                    style={control.buttonPrimary}
                    onClick={() => setDialog('new')}
                >
                    {icon('plus')}{' New application'}
                </button>
            </div>
            <ErrorBanner message={error}/>
            <div style={styles.board}>
                {columns.map(({stage, applications: items}) => (
                    <section
                        key={stage.id}
                        aria-label={stage.name}
                        style={{...styles.column, ...(overId === stage.id ? styles.over : {})}}
                        onDragOver={(e) => {
                            if (dragId || e.dataTransfer?.types?.includes(DRAG_TYPE)) {
                                e.preventDefault();
                                setOverId(stage.id);
                            }
                        }}
                        onDragLeave={() => setOverId((cur) => (cur === stage.id ? '' : cur))}
                        onDrop={(e) => {
                            e.preventDefault();
                            setOverId('');
                            const id = dragId || e.dataTransfer?.getData(DRAG_TYPE);
                            setDragId('');
                            if (id) {
                                moveApplication(id, stage.id);
                            }
                        }}
                    >
                        <div style={styles.header}>
                            <span>{stage.name}</span>
                            <span style={styles.count}>{items.length}</span>
                        </div>
                        {items.map((a) => (
                            <button
                                type='button'
                                key={a.id}
                                draggable={true}
                                style={styles.card}
                                onDragStart={(e) => {
                                    setDragId(a.id);
                                    e.dataTransfer?.setData(DRAG_TYPE, a.id);
                                    e.dataTransfer?.setData('text/plain', a.id);
                                }}
                                onDragEnd={() => {
                                    setDragId('');
                                    setOverId('');
                                }}
                                onClick={() => setDialog(a)}
                            >
                                <span style={styles.meta}>
                                    {icon('account-outline')}{candidateName(a.candidate_id)}
                                    {a.status !== 'active' && (
                                        <span style={styles.badge}>
                                            {icon(a.status === 'hired' ? 'check-circle-outline' : 'close-circle-outline')}{` ${STATUS_LABEL[a.status]}`}
                                        </span>
                                    )}
                                </span>
                            </button>
                        ))}
                    </section>
                ))}
            </div>
            {renderDialog()}
        </div>
    );
}

export default PipelineBoard;

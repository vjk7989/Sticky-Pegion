// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import {control} from './controls';
import {ErrorBanner, FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';
import {useCurrentUserId} from './tracker_main';

import {useContacts} from '../contacts_store';
import {addLead, editLead, leadColumns, moveLead, removeLead, useCrm} from '../crm_store';
import {displayName, usePeople} from '../people_store';
import {sp} from '../style_tokens';
import type {Lead, LeadStatus} from '../types';

type Props = {
    teamId: string;
};

type StatusFilter = LeadStatus | 'all';

const DRAG_TYPE = 'application/x-wb-lead';

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, color: sp.text},
    bar: {display: 'flex', alignItems: 'center', gap: sp.space8},
    board: {display: 'flex', gap: sp.space8, alignItems: 'flex-start', overflowX: 'auto', paddingBottom: sp.space12},
    column: {width: 280, flexShrink: 0, borderRadius: sp.radius4, padding: sp.space4, background: sp.hover},
    over: {outline: `2px dashed ${sp.primary}`},
    header: {display: 'flex', alignItems: 'center', gap: sp.space8, height: sp.controlHeight32, padding: `0 ${sp.space6}`, fontSize: sp.fontSize14, fontWeight: 600, color: sp.text},
    count: {fontSize: sp.fontSize12, color: sp.textTertiary},
    card: {display: 'flex', flexDirection: 'column', gap: sp.space4, width: '100%', margin: `${sp.space4} 0`, padding: sp.space12, borderRadius: sp.radius8, border: `1px solid ${sp.border}`, background: sp.panelBg, color: sp.text, font: 'inherit', textAlign: 'left', cursor: 'pointer'},
    meta: {display: 'flex', alignItems: 'center', gap: sp.space8, fontSize: sp.fontSize12, color: sp.textSecondary},
    badge: {marginLeft: 'auto', fontSize: sp.fontSize12, fontWeight: 600},
    muted: {color: sp.textSecondary},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

const STATUS_LABEL: Record<LeadStatus, string> = {open: 'Open', won: 'Won', lost: 'Lost'};

function LeadsBoard({teamId}: Props) {
    const {funnels, leads} = useCrm();
    const {contacts} = useContacts();
    const {users} = usePeople();
    const me = useCurrentUserId();
    const [funnelId, setFunnelId] = useState('');
    const [status, setStatus] = useState<StatusFilter>('open');
    const [dialog, setDialog] = useState<'new' | Lead | null>(null);
    const [confirming, setConfirming] = useState(false);
    const [dragId, setDragId] = useState('');
    const [overId, setOverId] = useState('');
    const [error, setError] = useState('');

    useEffect(() => {
        setDialog(null);
        setConfirming(false);
        setError('');
    }, [teamId]);

    const funnel = funnels.find((f) => f.id === funnelId) ?? funnels[0];
    if (!funnel) {
        return <div style={styles.muted}>{'No funnels yet. Create one in the Funnels tab.'}</div>;
    }

    const orgs = contacts.filter((c) => c.kind === 'organization');
    const customerName = (id: string) => orgs.find((o) => o.id === id)?.name ?? '';
    const ownerName = (id: string) => {
        const u = users.find((x) => x.id === id);
        return u ? displayName(u) : id;
    };
    const columns = leadColumns(funnel, leads, status);

    const fields = (owner: string): FormField[] => [
        {key: 'title', label: 'Title', type: 'text', required: true, maxLength: 255},
        {key: 'customer_id', label: 'Customer', type: 'select', options: [{value: '', label: 'None'}, ...orgs.map((o) => ({value: o.id, label: o.name}))]},
        {key: 'stage_id', label: 'Stage', type: 'select', required: true, options: [...funnel.stages].sort((a, b) => a.position - b.position).map((s) => ({value: s.id, label: s.name}))},
        {key: 'owner_id', label: 'Owner', type: 'select', options: [...(owner && !users.some((u) => u.id === owner) ? [{value: owner, label: owner}] : []), ...users.map((u) => ({value: u.id, label: displayName(u)}))]},
        {key: 'status', label: 'Status', type: 'select', required: true, options: (['open', 'won', 'lost'] as LeadStatus[]).map((s) => ({value: s, label: STATUS_LABEL[s]}))},
    ];

    const sortedStages = [...funnel.stages].sort((a, b) => a.position - b.position);

    const remove = async (l: Lead) => {
        setError('');
        try {
            await removeLead(l.id);
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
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
            return (
                <FormDialog
                    title='New lead'
                    fields={fields(me)}
                    initial={{customer_id: '', stage_id: sortedStages[0]?.id ?? '', owner_id: me, status: 'open'}}
                    submitLabel='Create'
                    onSubmit={(v) => addLead({title: v.title, funnel_id: funnel.id, stage_id: v.stage_id, customer_id: v.customer_id, owner_id: v.owner_id, status: v.status as LeadStatus})}
                    onClose={close}
                />
            );
        }
        const l = dialog;
        return (
            <FormDialog
                title={`Edit ${l.title}`}
                fields={fields(l.owner_id)}
                initial={{title: l.title, customer_id: l.customer_id, stage_id: l.stage_id, owner_id: l.owner_id, status: l.status}}
                submitLabel='Save'
                onSubmit={(v) => editLead(l.id, {title: v.title, customer_id: v.customer_id, stage_id: v.stage_id, owner_id: v.owner_id, status: v.status as LeadStatus})}
                onClose={close}
                extraActions={
                    confirming ? (
                        <>
                            <span>{`Delete "${l.title}"?`}</span>
                            <button
                                type='button'
                                style={control.button}
                                aria-label={`Confirm delete ${l.title}`}
                                onClick={() => remove(l)}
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
                            aria-label={`Delete ${l.title}`}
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
                    aria-label='Funnel'
                    value={funnel.id}
                    onChange={(e) => setFunnelId(e.target.value)}
                >
                    {funnels.map((f) => (
                        <option
                            key={f.id}
                            value={f.id}
                        >{f.name}</option>
                    ))}
                </select>
                {icon('filter-variant')}
                <select
                    style={control.select}
                    aria-label='Status'
                    value={status}
                    onChange={(e) => setStatus(e.target.value as StatusFilter)}
                >
                    <option value='open'>{'Open'}</option>
                    <option value='won'>{'Won'}</option>
                    <option value='lost'>{'Lost'}</option>
                    <option value='all'>{'All'}</option>
                </select>
                <button
                    type='button'
                    style={control.buttonPrimary}
                    onClick={() => setDialog('new')}
                >
                    {icon('plus')}{' New lead'}
                </button>
            </div>
            <ErrorBanner message={error}/>
            <div style={styles.board}>
                {columns.map(({stage, leads: items}) => (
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
                                moveLead(id, stage.id);
                            }
                        }}
                    >
                        <div style={styles.header}>
                            <span>{stage.name}</span>
                            <span style={styles.count}>{items.length}</span>
                        </div>
                        {items.map((l) => (
                            <button
                                type='button'
                                key={l.id}
                                draggable={true}
                                style={styles.card}
                                onDragStart={(e) => {
                                    setDragId(l.id);
                                    e.dataTransfer?.setData(DRAG_TYPE, l.id);
                                    e.dataTransfer?.setData('text/plain', l.id);
                                }}
                                onDragEnd={() => {
                                    setDragId('');
                                    setOverId('');
                                }}
                                onClick={() => setDialog(l)}
                            >
                                <span>{l.title}</span>
                                <span style={styles.meta}>
                                    {customerName(l.customer_id) || 'No customer'}
                                    {l.status !== 'open' && (
                                        <span style={styles.badge}>
                                            {icon(l.status === 'won' ? 'check-circle-outline' : 'close-circle-outline')}{` ${STATUS_LABEL[l.status]}`}
                                        </span>
                                    )}
                                </span>
                                <span style={styles.meta}>{icon('account-outline')}{ownerName(l.owner_id)}</span>
                            </button>
                        ))}
                    </section>
                ))}
            </div>
            {renderDialog()}
        </div>
    );
}

export default LeadsBoard;

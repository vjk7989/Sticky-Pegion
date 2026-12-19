// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import {control} from './controls';
import {ErrorBanner, FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';
import Loading from './loading';
import {useCurrentTeamId, useCurrentUserId} from './tracker_main';

import {displayName, usePeople} from '../people_store';
import {sp} from '../style_tokens';
import {addTimeOff, editTimeOff, inclusiveDays, loadTimeOff, monthRange, removeTimeOff, useTimeOff} from '../time_off_store';
import type {TimeOff, TimeOffKind} from '../types';

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, color: sp.text},
    bar: {display: 'flex', alignItems: 'center', gap: sp.space8},
    label: {fontSize: sp.fontSize14, fontWeight: 600, minWidth: 160, textAlign: 'center'},
    table: {width: '100%', borderCollapse: 'collapse'},
    th: {textAlign: 'left', padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize12, color: sp.textSecondary},
    td: {padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize14, verticalAlign: 'middle'},
    actions: {display: 'flex', alignItems: 'center', gap: sp.space8},
    muted: {color: sp.textSecondary},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const KINDS: Array<{value: TimeOffKind; label: string}> = [
    {value: 'vacation', label: 'Vacation'},
    {value: 'sick', label: 'Sick'},
    {value: 'personal', label: 'Personal'},
    {value: 'other', label: 'Other'},
];
const TH = ['Person', 'Type', 'From', 'To', 'Days', 'Note', ''];

function TimeOffTab() {
    const teamId = useCurrentTeamId();
    const me = useCurrentUserId();
    const {users, canAdmin} = usePeople();
    const {entries, loading} = useTimeOff();
    const [cursor, setCursor] = useState(() => {
        const now = new Date();
        return {year: now.getFullYear(), month: now.getMonth()};
    });
    const [dialog, setDialog] = useState<'new' | TimeOff | null>(null);
    const [confirmFor, setConfirmFor] = useState('');
    const [error, setError] = useState('');

    useEffect(() => {
        if (teamId) {
            const {from, to} = monthRange(cursor.year, cursor.month + 1);
            loadTimeOff(teamId, from, to);
        }
    }, [teamId, cursor.year, cursor.month]);

    const move = (delta: number) => setCursor(({year, month}) => {
        const n = (year * 12) + month + delta;
        return {year: Math.floor(n / 12), month: n % 12};
    });

    const personName = (id: string) => {
        const u = users.find((x) => x.id === id);
        return u ? displayName(u) : id;
    };

    const remove = async (e: TimeOff) => {
        setError('');
        try {
            await removeTimeOff(e.id);
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
        }
        setConfirmFor('');
    };

    const kindField: FormField = {key: 'kind', label: 'Type', type: 'select', required: true, options: KINDS};
    const dateFields: FormField[] = [
        {key: 'start_date', label: 'From', type: 'date', required: true},
        {key: 'end_date', label: 'To', type: 'date', required: true},
        {key: 'note', label: 'Note', type: 'text', maxLength: 255},
    ];

    const renderDialog = () => {
        if (!dialog) {
            return null;
        }
        if (dialog === 'new') {
            const fields: FormField[] = [
                ...(canAdmin ? [{key: 'user_id', label: 'Person', type: 'select' as const, options: users.map((u) => ({value: u.id, label: displayName(u)}))}] : []),
                kindField,
                ...dateFields,
            ];
            return (
                <FormDialog
                    title='Add time off'
                    fields={fields}
                    initial={{user_id: me, kind: 'vacation'}}
                    submitLabel='Add'
                    onSubmit={(v) => addTimeOff({...(canAdmin && v.user_id ? {user_id: v.user_id} : {}), kind: v.kind as TimeOffKind, start_date: v.start_date, end_date: v.end_date, note: v.note})}
                    onClose={() => setDialog(null)}
                />
            );
        }
        const e = dialog;
        return (
            <FormDialog
                title='Edit time off'
                fields={[kindField, ...dateFields]}
                initial={{kind: e.kind, start_date: e.start_date, end_date: e.end_date, note: e.note}}
                submitLabel='Save'
                onSubmit={(v) => editTimeOff(e.id, {kind: v.kind as TimeOffKind, start_date: v.start_date, end_date: v.end_date, note: v.note})}
                onClose={() => setDialog(null)}
            />
        );
    };

    return (
        <div style={styles.root}>
            <div style={styles.bar}>
                <button
                    type='button'
                    style={control.button}
                    aria-label='Previous month'
                    onClick={() => move(-1)}
                >
                    {icon('chevron-left')}
                </button>
                <span style={styles.label}>{`${MONTHS[cursor.month]} ${cursor.year}`}</span>
                <button
                    type='button'
                    style={control.button}
                    aria-label='Next month'
                    onClick={() => move(1)}
                >
                    {icon('chevron-right')}
                </button>
                <button
                    type='button'
                    style={control.buttonPrimary}
                    onClick={() => setDialog('new')}
                >
                    {icon('beach-umbrella-outline')}{' Add'}
                </button>
            </div>
            <ErrorBanner message={error}/>
            {loading && entries.length === 0 && <Loading style={styles.muted}/>}
            {!(loading && entries.length === 0) && entries.length === 0 && <div style={styles.muted}>{'No time off this month.'}</div>}
            {entries.length > 0 && (
                <table style={styles.table}>
                    <thead>
                        <tr>
                            {TH.map((h, i) => (
                                <th
                                    key={i}
                                    style={styles.th}
                                    scope='col'
                                >{h}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {entries.map((e) => (
                            <tr key={e.id}>
                                <td style={styles.td}>{personName(e.user_id)}</td>
                                <td style={styles.td}>{KINDS.find((k) => k.value === e.kind)?.label ?? e.kind}</td>
                                <td style={styles.td}>{e.start_date}</td>
                                <td style={styles.td}>{e.end_date}</td>
                                <td style={styles.td}>{inclusiveDays(e.start_date, e.end_date)}</td>
                                <td style={styles.td}>{e.note}</td>
                                <td style={styles.td}>
                                    {(e.user_id === me || canAdmin) && (
                                        <div style={styles.actions}>
                                            <button
                                                type='button'
                                                style={control.button}
                                                aria-label={`Edit time off ${e.id}`}
                                                onClick={() => setDialog(e)}
                                            >
                                                {icon('pencil-outline')}
                                            </button>
                                            {confirmFor === e.id ? (
                                                <>
                                                    <span>{'Delete this entry?'}</span>
                                                    <button
                                                        type='button'
                                                        style={control.button}
                                                        aria-label={`Confirm delete time off ${e.id}`}
                                                        onClick={() => remove(e)}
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
                                                    aria-label={`Delete time off ${e.id}`}
                                                    onClick={() => setConfirmFor(e.id)}
                                                >
                                                    {icon('trash-can-outline')}
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {renderDialog()}
        </div>
    );
}

export default TimeOffTab;

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';

import {listTeamUsers, submitDocRelease} from '../client';
import {getDocs} from '../docs_store';
import {displayName} from '../people_store';
import {sp} from '../style_tokens';
import type {TeamUser} from '../types';

const MAX_APPROVERS = 20;

type Props = {
    docId: string;
    teamId: string;
    userId: string;
    onDone: () => void;
    onCancel: () => void;
};

const styles = {
    form: {display: 'flex', flexDirection: 'column', gap: sp.space8, color: sp.text, fontSize: sp.fontSize14},
    field: {display: 'flex', flexDirection: 'column', gap: sp.space4},
    label: {fontSize: sp.fontSize12, fontWeight: 600},
    wide: {...control.input, width: '100%'},
    area: {...control.input, width: '100%', height: 'auto', minHeight: 64, padding: sp.space8, whiteSpace: 'pre-wrap'},
    people: {display: 'flex', flexDirection: 'column', gap: sp.space4, maxHeight: 160, overflowY: 'auto'},
    person: {display: 'flex', alignItems: 'center', gap: sp.space8},
    muted: {color: sp.textSecondary, fontSize: sp.fontSize12},
    actions: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8},
} satisfies Record<string, React.CSSProperties>;

export function DocReleaseForm({docId, teamId, userId, onDone, onCancel}: Props) {
    const [note, setNote] = useState('');
    const [filter, setFilter] = useState('');
    const [users, setUsers] = useState<TeamUser[]>([]);
    const [approvers, setApprovers] = useState<string[]>([]);
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const uid = useRef(`doc-release-${Math.random().toString(36).slice(2)}`).current;

    useEffect(() => {
        let cancelled = false;
        listTeamUsers(teamId).then((list) => {
            if (!cancelled) {
                setUsers(list);
            }
        }).catch(() => {
            if (!cancelled) {
                setError('Could not load people.');
            }
        });
        return () => {
            cancelled = true;
        };
    }, [teamId]);

    // Ticked people stay listed whatever the filter says.
    const needle = filter.trim().toLowerCase();
    const shown = users.filter((u) => u.id !== userId && (approvers.includes(u.id) || `${displayName(u)} ${u.username}`.toLowerCase().includes(needle)));

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (pendingRef.current || approvers.length === 0) {
            return;
        }
        pendingRef.current = true;
        setPending(true);
        setError('');
        try {
            // Read the version now: autosave can raise it while the form is open.
            await submitDocRelease(docId, {version: getDocs().docs[docId]?.version ?? 0, change_note: note, approver_ids: approvers});
            onDone();
        } catch (err) {
            setError((err as Error).message);
            pendingRef.current = false;
            setPending(false);
        }
    };

    return (
        <form
            aria-label='Submit for approval'
            style={styles.form}
            onSubmit={submit}
        >
            <div style={styles.field}>
                <label
                    htmlFor={`${uid}-note`}
                    style={styles.label}
                >
                    {'Change note'}
                </label>
                <textarea
                    id={`${uid}-note`}
                    value={note}
                    maxLength={500}
                    style={styles.area}
                    onChange={(e) => setNote(e.target.value)}
                />
            </div>
            <div style={styles.field}>
                <label
                    htmlFor={`${uid}-filter`}
                    style={styles.label}
                >
                    {'Filter people'}
                </label>
                <input
                    id={`${uid}-filter`}
                    type='text'
                    value={filter}
                    style={styles.wide}
                    onChange={(e) => setFilter(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                        }
                    }}
                />
            </div>
            <div style={styles.field}>
                <span style={styles.label}>{`Approvers (up to ${MAX_APPROVERS})`}</span>
                <div
                    role='group'
                    aria-label='Approvers'
                    style={styles.people}
                >
                    {shown.map((u) => (
                        <label
                            key={u.id}
                            style={styles.person}
                        >
                            <input
                                type='checkbox'
                                checked={approvers.includes(u.id)}
                                disabled={approvers.length >= MAX_APPROVERS && !approvers.includes(u.id)}
                                onChange={(e) => {
                                    const {checked} = e.target;
                                    setApprovers((prev) => (checked ? [...prev, u.id] : prev.filter((id) => id !== u.id)));
                                }}
                            />
                            {`${displayName(u)} (@${u.username})`}
                        </label>
                    ))}
                </div>
            </div>
            <div style={styles.muted}>{'Everyone in the team will be asked to read and confirm the new version.'}</div>
            <ErrorBanner message={error}/>
            <div style={styles.actions}>
                <button
                    type='button'
                    style={control.button}
                    disabled={pending}
                    onClick={onCancel}
                >
                    {'Cancel'}
                </button>
                <button
                    type='submit'
                    style={control.buttonPrimary}
                    disabled={pending || approvers.length === 0}
                >
                    {'Submit for approval'}
                </button>
            </div>
        </form>
    );
}

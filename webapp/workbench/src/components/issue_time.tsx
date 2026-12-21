// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';
import {useHostSelector} from './tracker_main';

import {addTimeReport, deleteTimeReport, getIssueTime, listTeamUsers, patchTimeReport, setIssueEstimate} from '../client';
import {displayName} from '../people_store';
import {sp} from '../style_tokens';
import {formatMinutes, hoursToMinutes, todayLocal} from '../time_units';
import type {IssueTime as IssueTimeData, TeamUser, TimeReportView} from '../types';

type Props = {
    issueId: string;
    teamId: string;
    currentUserId: string;
};

const MAX_ESTIMATE = 59940;
const MAX_ENTRY = 1440;
const NO_PROFILES: Record<string, {username?: string}> = {};

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space8},
    heading: {fontWeight: 600, margin: 0, fontSize: sp.fontSize14},
    row: {display: 'flex', alignItems: 'center', gap: sp.space8, flexWrap: 'wrap'},
    muted: {opacity: 0.7, fontSize: sp.fontSize12},
    narrow: {...control.input, width: 80},
    date: {...control.input, width: 140},
    note: {...control.input, flex: 1, minWidth: 120},
    entry: {display: 'flex', alignItems: 'center', gap: sp.space8, flexWrap: 'wrap', paddingTop: sp.space4, borderTop: `1px solid ${sp.divider}`},
} satisfies Record<string, React.CSSProperties>;

const hoursText = (minutes: number) => (minutes ? String(Number((minutes / 60).toFixed(2))) : '');

// Whole minutes for a report form, or an error message.
function entryMinutes(text: string): number | string {
    const m = hoursToMinutes(text);
    if (m === null || m < 1 || m > MAX_ENTRY) {
        return 'Enter hours between 1 minute and 24 hours.';
    }
    return m;
}

const IssueTime = ({issueId, teamId, currentUserId}: Props) => {
    const [data, setData] = useState<IssueTimeData | null>(null);
    const [failed, setFailed] = useState(false);
    const [error, setError] = useState('');
    const [estimate, setEstimate] = useState('');
    const [users, setUsers] = useState<TeamUser[]>([]);
    const [person, setPerson] = useState('');
    const [date, setDate] = useState(todayLocal);
    const [hours, setHours] = useState('');
    const [note, setNote] = useState('');
    const [editing, setEditing] = useState<TimeReportView | null>(null);
    const [edit, setEdit] = useState({date: '', hours: '', note: ''});
    const [deleting, setDeleting] = useState('');
    const profiles = useHostSelector((s) => (s as {entities?: {users?: {profiles?: Record<string, {username?: string}>}}})?.entities?.users?.profiles ?? NO_PROFILES);

    // The issue on screen, so a refetch started for another issue is dropped.
    const currentIssue = useRef(issueId);
    const sentEstimate = useRef<number | null>(null);

    const load = useCallback(() => {
        return getIssueTime(issueId).then((d) => {
            if (issueId === currentIssue.current) {
                setData(d);
                setEstimate(hoursText(d.estimate_minutes));
                setFailed(false);
            }
        }).catch(() => {
            if (issueId === currentIssue.current) {
                setFailed(true);
            }
        });
    }, [issueId]);

    useEffect(() => {
        let cancelled = false;
        currentIssue.current = issueId;
        sentEstimate.current = null;
        setData(null);
        setFailed(false);
        setError('');
        setEditing(null);
        setDeleting('');
        getIssueTime(issueId).then((d) => {
            if (!cancelled) {
                setData(d);
                setEstimate(hoursText(d.estimate_minutes));
            }
        }).catch(() => {
            if (!cancelled) {
                setFailed(true);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [issueId]);

    const canLogForOthers = Boolean(data?.can_log_for_others);
    useEffect(() => {
        if (!canLogForOthers) {
            return undefined;
        }
        let cancelled = false;
        listTeamUsers(teamId).then((list) => {
            if (!cancelled) {
                setUsers(list);
            }
        }).catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [canLogForOthers, teamId]);

    if (failed && !data) {
        return <div style={styles.muted}>{'Time is unavailable.'}</div>;
    }
    if (!data) {
        return null;
    }

    const run = async (action: () => Promise<unknown>) => {
        setError('');
        try {
            await action();
        } catch (err) {
            setError((err as Error).message);
            return false;
        }
        await load();
        return true;
    };

    const saveEstimate = async () => {
        const minutes = estimate.trim() === '' ? 0 : hoursToMinutes(estimate);
        if (minutes === null || minutes > MAX_ESTIMATE) {
            setError('Enter an estimate between 0 and 999 hours.');
            return;
        }
        if (minutes === (sentEstimate.current ?? data.estimate_minutes)) {
            setError('');
            return;
        }
        sentEstimate.current = minutes;
        await run(() => setIssueEstimate(issueId, minutes));
        sentEstimate.current = null;
    };

    const add = async () => {
        const minutes = entryMinutes(hours);
        if (typeof minutes === 'string') {
            setError(minutes);
            return;
        }
        const ok = await run(() => addTimeReport(issueId, {...(person ? {user_id: person} : {}), work_date: date, minutes, note}));
        if (ok) {
            setHours('');
            setNote('');
        }
    };

    const saveEdit = async () => {
        const minutes = entryMinutes(edit.hours);
        if (typeof minutes === 'string') {
            setError(minutes);
            return;
        }
        if (editing && await run(() => patchTimeReport(editing.id, {work_date: edit.date, minutes, note: edit.note}))) {
            setEditing(null);
        }
    };

    const userLabel = (id: string) => (id === currentUserId ? 'You' : profiles[id]?.username || id);
    const remaining = Math.max(0, data.estimate_minutes - data.reported_minutes);
    const reports = [...data.reports].sort((a, b) => b.work_date.localeCompare(a.work_date) || b.create_at - a.create_at);

    return (
        <div style={styles.root}>
            <h3 style={styles.heading}>{'Time'}</h3>
            <div style={styles.row}>
                <label style={styles.muted}>{'Estimate (hours)'}</label>
                <input
                    aria-label='Estimate (hours)'
                    style={styles.narrow}
                    value={estimate}
                    onChange={(e) => setEstimate(e.target.value)}
                    onBlur={saveEstimate}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            saveEstimate();
                        }
                    }}
                />
                <span>{`Reported ${formatMinutes(data.reported_minutes)}`}</span>
                <span>{`Remaining ${formatMinutes(remaining)}`}</span>
            </div>
            <div style={styles.row}>
                {canLogForOthers && (
                    <select
                        aria-label='Person'
                        style={control.select}
                        value={person}
                        onChange={(e) => setPerson(e.target.value)}
                    >
                        <option value=''>{'You'}</option>
                        {users.filter((u) => u.id !== currentUserId).map((u) => (
                            <option
                                key={u.id}
                                value={u.id}
                            >{displayName(u)}</option>
                        ))}
                    </select>
                )}
                <input
                    type='date'
                    aria-label='Date'
                    style={styles.date}
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                />
                <input
                    aria-label='Hours'
                    placeholder='Hours'
                    style={styles.narrow}
                    value={hours}
                    onChange={(e) => setHours(e.target.value)}
                />
                <input
                    aria-label='Note'
                    placeholder='Note'
                    style={styles.note}
                    value={note}
                    maxLength={500}
                    onChange={(e) => setNote(e.target.value)}
                />
                <button
                    type='button'
                    style={control.button}
                    onClick={add}
                >
                    {'Add'}
                </button>
            </div>
            <ErrorBanner message={error}/>
            {reports.map((r) => (editing?.id === r.id ? (
                <div
                    key={r.id}
                    style={styles.entry}
                >
                    <input
                        type='date'
                        aria-label='Edit date'
                        style={styles.date}
                        value={edit.date}
                        onChange={(e) => setEdit({...edit, date: e.target.value})}
                    />
                    <input
                        aria-label='Edit hours'
                        style={styles.narrow}
                        value={edit.hours}
                        onChange={(e) => setEdit({...edit, hours: e.target.value})}
                    />
                    <input
                        aria-label='Edit note'
                        style={styles.note}
                        value={edit.note}
                        maxLength={500}
                        onChange={(e) => setEdit({...edit, note: e.target.value})}
                    />
                    <button
                        type='button'
                        style={control.button}
                        onClick={saveEdit}
                    >
                        {'Save'}
                    </button>
                    <button
                        type='button'
                        style={control.button}
                        onClick={() => setEditing(null)}
                    >
                        {'Cancel'}
                    </button>
                </div>
            ) : (
                <div
                    key={r.id}
                    style={styles.entry}
                >
                    <span>{r.work_date}</span>
                    <span>{userLabel(r.user_id)}</span>
                    <span>{formatMinutes(r.minutes)}</span>
                    <span style={{flex: 1}}>{r.note}</span>
                    {r.can_edit && deleting !== r.id && (
                        <>
                            <button
                                type='button'
                                style={control.button}
                                onClick={() => {
                                    setEditing(r);
                                    setEdit({date: r.work_date, hours: hoursText(r.minutes), note: r.note});
                                }}
                            >
                                {'Edit'}
                            </button>
                            <button
                                type='button'
                                style={control.button}
                                onClick={() => setDeleting(r.id)}
                            >
                                {'Delete'}
                            </button>
                        </>
                    )}
                    {r.can_edit && deleting === r.id && (
                        <>
                            <span>{'Delete this entry?'}</span>
                            <button
                                type='button'
                                style={control.button}
                                onClick={async () => {
                                    if (await run(() => deleteTimeReport(r.id))) {
                                        setDeleting('');
                                    }
                                }}
                            >
                                {'Confirm delete'}
                            </button>
                            <button
                                type='button'
                                style={control.button}
                                onClick={() => setDeleting('')}
                            >
                                {'Cancel'}
                            </button>
                        </>
                    )}
                </div>
            )))}
        </div>
    );
};

export default IssueTime;

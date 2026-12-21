// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';
import {useHostSelector} from './tracker_main';

import {getProjectTime} from '../client';
import {sp} from '../style_tokens';
import {monthRange} from '../time_off_store';
import {formatMinutes} from '../time_units';
import type {Project, ProjectTimeRow} from '../types';

export type PersonTotal = {userId: string; name: string; minutes: number};
export type IssueTotal = {issueId: string; number: number; title: string; estimate: number; reported: number};
export type Summary = {total: number; people: PersonTotal[]; issues: IssueTotal[]; userIds: string[]};

// Groups report rows by person and by issue. userId, when set, keeps only that person's rows
// (the issue estimate is still counted once per issue). names maps user ids to display names.
export function summarize(rows: ProjectTimeRow[], userId?: string, names: Record<string, string> = {}): Summary {
    const people = new Map<string, number>();
    const issues = new Map<string, IssueTotal>();
    let total = 0;
    for (const r of rows) {
        if (userId && r.user_id !== userId) {
            continue;
        }
        total += r.minutes;
        people.set(r.user_id, (people.get(r.user_id) ?? 0) + r.minutes);
        const issue = issues.get(r.issue_id) ?? {issueId: r.issue_id, number: r.issue_number, title: r.issue_title, estimate: r.issue_estimate_minutes, reported: 0};
        issue.reported += r.minutes;
        issues.set(r.issue_id, issue);
    }
    return {
        total,
        people: [...people].
            map(([id, minutes]) => ({userId: id, name: names[id] ?? id, minutes})).
            sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId)),
        issues: [...issues.values()].sort((a, b) => b.reported - a.reported || a.number - b.number),
        userIds: [...new Set(rows.map((r) => r.user_id))].sort(),
    };
}

const NO_PROFILES: Record<string, {username?: string}> = {};

const styles = {
    bar: {display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: sp.space12, marginBottom: sp.space12},
    field: {display: 'flex', flexDirection: 'column', gap: sp.space4, fontSize: sp.fontSize12, fontWeight: 600},
    muted: {opacity: 0.7},
    heading: {fontSize: sp.fontSize14, fontWeight: 600, margin: `${sp.space16} 0 ${sp.space8}`},
    table: {borderCollapse: 'collapse', width: '100%'},
    th: {textAlign: 'left', padding: sp.space8, borderBottom: `1px solid ${sp.border}`},
    td: {padding: sp.space8, borderBottom: `1px solid ${sp.border}`},
} satisfies Record<string, React.CSSProperties>;

const defaultRange = () => {
    const d = new Date();
    return monthRange(d.getFullYear(), d.getMonth() + 1);
};

type Props = {project: Project};

function TimeReport({project}: Props) {
    const profiles = useHostSelector((s) => (s as {entities?: {users?: {profiles?: Record<string, {username?: string}>}}})?.entities?.users?.profiles ?? NO_PROFILES);
    const [range, setRange] = useState(defaultRange);
    const [userId, setUserId] = useState('');
    const [data, setData] = useState<{reports: ProjectTimeRow[]; truncated: boolean} | null>(null);
    const [error, setError] = useState('');
    const invalid = Boolean(range.from && range.to && range.from > range.to);
    const ready = Boolean(range.from && range.to) && !invalid;

    useEffect(() => {
        if (!ready) {
            return undefined;
        }
        let cancelled = false;
        setError('');
        getProjectTime(project.id, range.from, range.to).then((res) => {
            if (!cancelled) {
                setData(res);
            }
        }, (e: unknown) => {
            if (!cancelled) {
                setData(null);
                setError(e instanceof Error ? e.message : 'Could not load time reports.');
            }
        });
        return () => {
            cancelled = true;
        };
    }, [project.id, range.from, range.to, ready]);

    const nameOf = (id: string) => profiles[id]?.username || id;
    const rows = data?.reports ?? [];
    const names = Object.fromEntries(rows.map((r) => [r.user_id, nameOf(r.user_id)]));
    const all = summarize(rows, undefined, names);
    const selectedUser = all.userIds.includes(userId) ? userId : '';
    const sum = summarize(rows, selectedUser, names);
    const userOptions = all.userIds.map((id) => ({id, name: names[id]})).sort((a, b) => a.name.localeCompare(b.name));

    return (
        <section aria-label='Time report'>
            <div style={styles.bar}>
                <label style={styles.field}>
                    {'From'}
                    <input
                        type='date'
                        style={control.input}
                        value={range.from}
                        onChange={(e) => setRange({...range, from: e.target.value})}
                    />
                </label>
                <label style={styles.field}>
                    {'To'}
                    <input
                        type='date'
                        style={control.input}
                        value={range.to}
                        onChange={(e) => setRange({...range, to: e.target.value})}
                    />
                </label>
                <label style={styles.field}>
                    {'User'}
                    <select
                        style={control.select}
                        value={selectedUser}
                        onChange={(e) => setUserId(e.target.value)}
                    >
                        <option value=''>{'All'}</option>
                        {userOptions.map((u) => (
                            <option
                                key={u.id}
                                value={u.id}
                            >
                                {u.name}
                            </option>
                        ))}
                    </select>
                </label>
            </div>
            {invalid && <p style={styles.muted}>{'The From date must not be after the To date.'}</p>}
            <ErrorBanner message={error}/>
            {data && ready && (rows.length === 0 ? (
                <p style={styles.muted}>{'No time reported in this period.'}</p>
            ) : (
                <>
                    {data.truncated && <p style={styles.muted}>{'Showing the first 5000 entries'}</p>}
                    <p><strong>{'Total: '}</strong>{formatMinutes(sum.total)}</p>
                    <h3 style={styles.heading}>{'By person'}</h3>
                    <table style={styles.table}>
                        <caption hidden={true}>{'Time by person'}</caption>
                        <thead>
                            <tr>
                                <th style={styles.th}>{'Person'}</th>
                                <th style={styles.th}>{'Time'}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {sum.people.map((p) => (
                                <tr key={p.userId}>
                                    <td style={styles.td}>{p.name}</td>
                                    <td style={styles.td}>{formatMinutes(p.minutes)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <h3 style={styles.heading}>{'By issue'}</h3>
                    <table style={styles.table}>
                        <caption hidden={true}>{'Time by issue'}</caption>
                        <thead>
                            <tr>
                                <th style={styles.th}>{'Issue'}</th>
                                <th style={styles.th}>{'Title'}</th>
                                <th style={styles.th}>{'Estimate'}</th>
                                <th style={styles.th}>{'Reported'}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {sum.issues.map((i) => (
                                <tr key={i.issueId}>
                                    <td style={styles.td}>{`${project.identifier}-${i.number}`}</td>
                                    <td style={styles.td}>{i.title}</td>
                                    <td style={styles.td}>{formatMinutes(i.estimate)}</td>
                                    <td style={styles.td}>{formatMinutes(i.reported)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </>
            ))}
        </section>
    );
}

export default TimeReport;

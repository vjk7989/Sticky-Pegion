// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import AssigneePicker from './assignee_picker';
import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';
import {PRIORITIES} from './issue_list';
import {LabelPicker, MetaSelect} from './meta_pickers';

import {ApiError, bulkPatchIssues} from '../client';
import {sprintOptions} from '../sprints';
import {dispatch, useTrackerState} from '../store';
import {sp} from '../style_tokens';
import type {IssueBulkPatch, Status} from '../types';

const MAX_ISSUES = 100;
const KEEP = '*'; // "No change"; never a valid id, so it cannot be mistaken for one or for None

const INITIAL = {
    status: KEEP,
    priority: KEEP,
    assignee: KEEP,
    milestone: KEEP,
    component: KEEP,
    sprint: KEEP,
    due: {mode: KEEP, date: ''}, // mode is KEEP, '' (clear) or 'set'
    add: [] as string[],
    remove: [] as string[],
};
type Fields = typeof INITIAL;

const styles = {
    bar: {display: 'flex', flexDirection: 'column', gap: sp.space8, padding: sp.space8, borderBottom: `1px solid ${sp.border}`},
    row: {display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: sp.space12},
    field: {display: 'flex', alignItems: 'center', gap: sp.space8},
    label: {opacity: 0.7},
    note: {opacity: 0.7, fontSize: sp.fontSize12},
    input: {...control.input},
    select: {...control.select},
    button: {...control.button},
    apply: {...control.buttonPrimary},
} satisfies Record<string, React.CSSProperties>;

type Props = {
    projectId: string;
    teamId: string;
    statuses: Status[];
    issueIds: string[]; // the selection
    shownIds: string[]; // the issues on screen, in order
    onSelect: (ids: string[]) => void;
};

function toPatch(f: Fields): Omit<IssueBulkPatch, 'issue_ids'> {
    const p: Omit<IssueBulkPatch, 'issue_ids'> = {};
    if (f.status !== KEEP) {
        p.status_id = f.status;
    }
    if (f.priority !== KEEP) {
        p.priority = Number(f.priority);
    }
    if (f.assignee !== KEEP) {
        p.assignee_id = f.assignee;
    }
    if (f.milestone !== KEEP) {
        p.milestone_id = f.milestone;
    }
    if (f.component !== KEEP) {
        p.component_id = f.component;
    }
    if (f.sprint !== KEEP) {
        p.sprint_id = f.sprint;
    }
    if (f.due.mode !== KEEP) {
        p.due_date = f.due.mode === 'set' ? f.due.date : '';
    }
    if (f.add.length > 0) {
        p.add_label_ids = f.add;
    }
    if (f.remove.length > 0) {
        p.remove_label_ids = f.remove;
    }
    return p;
}

const without = (list: string[], taken: string[]) => (list.some((id) => taken.includes(id)) ? list.filter((id) => !taken.includes(id)) : list);

const Bar = ({projectId, teamId, statuses, issueIds, shownIds, onSelect}: Props) => {
    const {milestones, components, labels, sprints} = useTrackerState();
    const [fields, setFields] = useState<Fields>(INITIAL);
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const alive = useRef(true);

    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
        };
    }, []);

    const set = (change: Partial<Fields>) => setFields((cur) => ({...cur, ...change}));
    const teamLabels = Object.values(labels[teamId] ?? {}).sort((a, b) => a.name.localeCompare(b.name));
    const patch = toPatch(fields);
    const ready = !pending && issueIds.length > 0 && issueIds.length <= MAX_ISSUES &&
        Object.keys(patch).length > 0 && !(fields.due.mode === 'set' && !fields.due.date);

    const apply = async () => {
        if (pendingRef.current) {
            return;
        }
        pendingRef.current = true;
        setPending(true);
        setError('');
        const sent = fields;
        try {
            const {issues} = await bulkPatchIssues(projectId, {issue_ids: issueIds, ...patch});
            issues.forEach((issue) => dispatch({type: 'issueUpserted', issue}));
            if (!alive.current) {
                return;
            }

            // Reset what was sent; a field changed since then keeps the new value.
            setFields((cur) => {
                const next = {...cur};
                for (const key of Object.keys(INITIAL) as Array<keyof Fields>) {
                    if (cur[key] === sent[key]) {
                        Object.assign(next, {[key]: INITIAL[key]});
                    }
                }
                return next;
            });
        } catch (err) {
            if (!alive.current) {
                return;
            }
            if (err instanceof ApiError && err.status === 404) {
                setError('Some of these issues no longer exist. Nothing was changed.');
            } else {
                setError(err instanceof Error && err.message ? err.message : 'Could not change the issues.');
            }
        } finally {
            pendingRef.current = false;
            if (alive.current) {
                setPending(false);
            }
        }
    };

    return (
        <div
            role='group'
            aria-label='Bulk edit'
            style={styles.bar}
        >
            <div style={styles.row}>
                <span>{`${issueIds.length} selected`}</span>
                <button
                    type='button'
                    style={styles.button}
                    onClick={() => onSelect(shownIds.slice(0, MAX_ISSUES))}
                >
                    {'Select all shown'}
                </button>
                <button
                    type='button'
                    style={styles.button}
                    onClick={() => onSelect([])}
                >
                    {'Clear'}
                </button>
                {(shownIds.length > MAX_ISSUES || issueIds.length > MAX_ISSUES) && (
                    <span style={styles.note}>{`At most ${MAX_ISSUES} issues can be changed at once.`}</span>
                )}
            </div>
            <div style={styles.row}>
                <label style={styles.field}>
                    <span style={styles.label}>{'Status'}</span>
                    <select
                        style={styles.select}
                        value={fields.status}
                        onChange={(e) => set({status: e.target.value})}
                    >
                        <option value={KEEP}>{'No change'}</option>
                        {statuses.map((s) => (
                            <option
                                key={s.id}
                                value={s.id}
                            >
                                {s.name}
                            </option>
                        ))}
                    </select>
                </label>
                <label style={styles.field}>
                    <span style={styles.label}>{'Priority'}</span>
                    <select
                        style={styles.select}
                        value={fields.priority}
                        onChange={(e) => set({priority: e.target.value})}
                    >
                        <option value={KEEP}>{'No change'}</option>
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
                <div style={styles.field}>
                    <span style={styles.label}>{'Assignee'}</span>
                    <AssigneePicker
                        teamId={teamId}
                        value={fields.assignee}
                        noChange={KEEP}
                        onChange={(assignee) => set({assignee})}
                    />
                </div>
                <MetaSelect
                    name='Milestone'
                    value={fields.milestone}
                    items={Object.values(milestones[projectId] ?? {})}
                    noChange={KEEP}
                    onChange={(milestone) => set({milestone})}
                />
                <MetaSelect
                    name='Component'
                    value={fields.component}
                    items={Object.values(components[projectId] ?? {})}
                    noChange={KEEP}
                    onChange={(component) => set({component})}
                />
                {Boolean(sprints[projectId]?.items.length) && (
                    <MetaSelect
                        name='Sprint'
                        value={fields.sprint}
                        items={sprintOptions(sprints[projectId].items)}
                        noChange={KEEP}
                        onChange={(sprint) => set({sprint})}
                    />
                )}
                <label style={styles.field}>
                    <span style={styles.label}>{'Due date'}</span>
                    <select
                        style={styles.select}
                        value={fields.due.mode}
                        onChange={(e) => set({due: {mode: e.target.value, date: ''}})}
                    >
                        <option value={KEEP}>{'No change'}</option>
                        <option value=''>{'None'}</option>
                        <option value='set'>{'Set date'}</option>
                    </select>
                </label>
                {fields.due.mode === 'set' && (
                    <input
                        type='date'
                        aria-label='New due date'
                        style={styles.input}
                        min='2000-01-01'
                        max='2099-12-31'
                        value={fields.due.date}
                        onChange={(e) => set({due: {mode: 'set', date: e.target.value}})}
                    />
                )}
            </div>
            <LabelPicker
                name='Add labels'
                selected={fields.add}
                labels={teamLabels}
                onChange={(add) => setFields((cur) => ({...cur, add, remove: without(cur.remove, add)}))}
            />
            <LabelPicker
                name='Remove labels'
                selected={fields.remove}
                labels={teamLabels}
                onChange={(remove) => setFields((cur) => ({...cur, remove, add: without(cur.add, remove)}))}
            />
            <div style={styles.row}>
                <button
                    type='button'
                    style={styles.apply}
                    disabled={!ready}
                    onClick={apply}
                >
                    {'Apply'}
                </button>
            </div>
            <ErrorBanner message={error}/>
        </div>
    );
};

// Keyed by project: another project starts with fresh fields, and a late answer for the old one is ignored.
const BulkBar = (props: Props) => (
    <Bar
        key={props.projectId}
        {...props}
    />
);

export default BulkBar;

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import AssigneePicker from './assignee_picker';
import Backlinks from './backlinks';
import {control} from './controls';
import IssueBlocks from './issue_blocks';
import IssueComments, {useTeamPeople} from './issue_comments';
import IssueFiles from './issue_files';
import IssueTime from './issue_time';
import {LabelPicker, MetaSelect} from './meta_pickers';
import {useHostSelector} from './tracker_main';

import {ApiError, deleteIssue, getProject, patchIssue} from '../client';
import {isOverdue} from '../due_date';
import {sprintOptions} from '../sprints';
import {dispatch, getState, useTrackerState} from '../store';
import {sp} from '../style_tokens';
import type {IssuePatch, Project, Status} from '../types';
import {userTimezone} from '../tz';

type Props = {
    project: Project;
    issueId: string;
    currentUserId: string;
    currentTeamId: string;
    teams: Record<string, {name?: string}>;
    onClose: () => void;
};

const PRIORITY_LABELS = ['No priority', 'Urgent', 'High', 'Medium', 'Low'];
const MAX_TITLE_RUNES = 256;
const NO_ITEMS: never[] = [];

// Equal as ids, or as label sets regardless of order (a missing value counts as empty).
function sameValue(a: unknown, b: unknown): boolean {
    if (Array.isArray(a) || Array.isArray(b)) {
        return JSON.stringify([...((a as string[] | undefined) ?? [])].sort()) === JSON.stringify([...((b as string[] | undefined) ?? [])].sort());
    }
    return (a ?? '') === (b ?? '');
}

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ['year', 31536000],
    ['month', 2592000],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
];

function relativeTime(ms: number): string {
    const seconds = Math.round((ms - Date.now()) / 1000);
    const rtf = new Intl.RelativeTimeFormat('en', {numeric: 'auto'});
    for (const [unit, size] of UNITS) {
        if (Math.abs(seconds) >= size) {
            return rtf.format(Math.round(seconds / size), unit);
        }
    }
    return rtf.format(0, 'second');
}

const styles = {
    aside: {width: 480, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: sp.space12, padding: sp.space16, overflowY: 'auto', borderLeft: `1px solid ${sp.divider}`, background: sp.panelBg, color: sp.text},
    top: {display: 'flex', alignItems: 'center', justifyContent: 'space-between'},
    key: {fontWeight: 700, color: sp.textSecondary},
    close: {border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: sp.fontSize18},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: 0},
    titleButton: {border: 'none', background: 'transparent', color: 'inherit', font: 'inherit', padding: 0, textAlign: 'left', cursor: 'text'},
    titleInput: {...control.input, fontSize: sp.fontSize20, fontWeight: 600, border: `1px solid ${sp.text}`},
    textarea: {minHeight: 120, padding: sp.space8, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, background: 'transparent', color: 'inherit', font: 'inherit'},
    field: {display: 'flex', alignItems: 'center', gap: sp.space8},
    label: {width: 90, color: sp.textSecondary},
    button: {...control.button},
    select: {...control.select},
    error: {color: sp.errorText, fontSize: sp.fontSize12},
    muted: {opacity: 0.7, fontSize: sp.fontSize12},
} satisfies Record<string, React.CSSProperties>;

const IssueAside = ({project, issueId, currentUserId, currentTeamId, teams, onClose}: Props) => {
    const {projects, issues, milestones, components, labels, sprints} = useTrackerState();
    const issue = issues.find((i) => i.id === issueId);
    const [statuses, setStatuses] = useState<Status[]>([]);
    const [error, setError] = useState('');
    const [editingTitle, setEditingTitle] = useState(false);
    const [titleDraft, setTitleDraft] = useState('');
    const [description, setDescription] = useState(issue?.description ?? '');
    const [confirming, setConfirming] = useState(false);
    const reverted = useRef(false);
    const [loadError, setLoadError] = useState('');
    const dirty = useRef(false);
    const draft = useRef(issue?.description ?? '');
    const deleting = useRef(false);
    const titleButton = useRef<HTMLButtonElement>(null);

    // Per-field guard for the optimistic pickers: only the newest request of a field may apply its result,
    // and a failure rolls back to the value from before the first request still in flight.
    const guards = useRef<Record<string, {seq: number; pending: number; base: unknown; sent: unknown}>>({});

    // Move focus into the aside on open and give it back to the row that opened it on close.
    useEffect(() => {
        const opener = document.activeElement as HTMLElement | null;
        titleButton.current?.focus();
        return () => {
            if (opener?.isConnected) {
                opener.focus();
            }
        };
    }, []);

    useEffect(() => {
        let cancelled = false;
        getProject(project.id).then((detail) => {
            if (!cancelled) {
                setStatuses([...detail.statuses].sort((a, b) => a.sort_order - b.sort_order));
            }
        }).catch((err: Error) => {
            if (!cancelled) {
                setLoadError(err.message);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [project.id]);

    useEffect(() => {
        setError('');
        setEditingTitle(false);
        setConfirming(false);
    }, [issueId]);

    useEffect(() => {
        if (!dirty.current) {
            draft.current = issue?.description ?? '';
            setDescription(draft.current);
        }
    }, [issue?.description]);

    useEffect(() => {
        if (!issue) {
            onClose();
        }
    }, [issue, onClose]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    if (!issue) {
        return null;
    }

    const save = async (patch: IssuePatch) => {
        setError('');
        try {
            const updated = await patchIssue(issue.id, patch);
            if (patch.description !== undefined && draft.current === patch.description) {
                dirty.current = false;
            }
            dispatch({type: 'issueUpserted', issue: updated});
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not save the change.');
            if (patch.description !== undefined && draft.current === patch.description) {
                dirty.current = false;
                draft.current = issue.description;
                setDescription(issue.description);
            }
        }
    };

    const commitTitle = async () => {
        setEditingTitle(false);
        if (reverted.current) {
            return;
        }
        const next = titleDraft.trim();
        if (next === '') {
            setError('Title cannot be blank.');
            return;
        }
        if ([...next].length > MAX_TITLE_RUNES) {
            setError(`Title is too long (max ${MAX_TITLE_RUNES} characters).`);
            return;
        }
        if (next !== issue.title) {
            await save({title: next});
        }
    };

    const savePicker = async (field: 'milestone_id' | 'component_id' | 'sprint_id' | 'label_ids' | 'due_date', value: string | string[]) => {
        const current = getState().issues.find((i) => i.id === issue.id);
        if (!current) {
            return;
        }
        const g = guards.current[field] ?? (guards.current[field] = {seq: 0, pending: 0, base: undefined, sent: undefined});
        if (g.pending === 0) {
            g.base = current[field];
        }
        g.pending++;
        g.seq++;
        g.sent = value;
        const mine = g.seq;
        setError('');
        dispatch({type: 'issueUpserted', issue: {...current, [field]: value}});
        try {
            const updated = await patchIssue(issue.id, {[field]: value});
            if (mine === g.seq) {
                dispatch({type: 'issueUpserted', issue: updated});
            }
        } catch (err) {
            if (mine === g.seq) {
                // Roll back only while the field still holds what we set; a newer value from elsewhere stays.
                const latest = getState().issues.find((i) => i.id === issue.id);
                if (latest && sameValue(latest[field], g.sent)) {
                    dispatch({type: 'issueUpserted', issue: {...latest, [field]: g.base}});
                }
                setError(err instanceof Error ? err.message : 'Could not save the change.');
            }
        } finally {
            g.pending--;
        }
    };

    const remove = async () => {
        if (deleting.current) {
            return;
        }
        deleting.current = true;
        setConfirming(false);
        setError('');
        try {
            await deleteIssue(issue.id);
        } catch (err) {
            // 404: someone else already deleted it.
            if (!(err instanceof ApiError && err.status === 404)) {
                deleting.current = false;
                setError(err instanceof Error ? err.message : 'Could not delete the issue.');
                return;
            }
        }
        dispatch({type: 'issueDeleted', issueId: issue.id});
        onClose();
    };

    return (
        <aside
            aria-label='Issue details'
            style={styles.aside}
        >
            <div style={styles.top}>
                <span style={styles.key}>{`${project.identifier}-${issue.number}`}</span>
                <button
                    type='button'
                    aria-label='Close'
                    style={styles.close}
                    onClick={onClose}
                >
                    {'×'}
                </button>
            </div>
            {editingTitle ? (
                <input
                    aria-label='Title'
                    style={styles.titleInput}
                    value={titleDraft}
                    ref={(el) => el?.focus()}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={commitTitle}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.currentTarget.blur();
                        } else if (e.key === 'Escape') {
                            e.stopPropagation();
                            reverted.current = true;
                            setEditingTitle(false);
                        }
                    }}
                />
            ) : (
                <h3 style={styles.title}>
                    <button
                        ref={titleButton}
                        type='button'
                        title='Click to edit'
                        style={styles.titleButton}
                        onClick={() => {
                            setTitleDraft(issue.title);
                            reverted.current = false;
                            setEditingTitle(true);
                        }}
                    >
                        {issue.title}
                    </button>
                </h3>
            )}
            <textarea
                aria-label='Description'
                placeholder='Add description'
                style={styles.textarea}
                value={description}
                onChange={(e) => {
                    dirty.current = true;
                    draft.current = e.target.value;
                    setDescription(e.target.value);
                }}
                onBlur={() => {
                    if (description !== issue.description) {
                        save({description});
                    }
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                        e.stopPropagation();
                        dirty.current = false;
                        draft.current = issue.description;
                        setDescription(issue.description);
                    }
                }}
            />
            <label style={styles.field}>
                <span style={styles.label}>{'Status'}</span>
                <select
                    style={styles.select}
                    value={issue.status_id}
                    disabled={Boolean(loadError)}
                    onChange={(e) => save({status_id: e.target.value})}
                >
                    {statuses.length > 0 && !statuses.some((s) => s.id === issue.status_id) && (
                        <option
                            value={issue.status_id}
                            disabled={true}
                        >
                            {'Unknown status'}
                        </option>
                    )}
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
                    value={issue.priority}
                    onChange={(e) => save({priority: Number(e.target.value)})}
                >
                    {PRIORITY_LABELS.map((label, i) => (
                        <option
                            key={label}
                            value={i}
                        >
                            {label}
                        </option>
                    ))}
                </select>
            </label>
            <DueDateField
                value={issue.due_date ?? ''}
                category={statuses.find((s) => s.id === issue.status_id)?.category}
                onSave={(value) => savePicker('due_date', value)}
            />
            <MetaSelect
                name='Milestone'
                value={issue.milestone_id ?? ''}
                items={Object.values(milestones[project.id] ?? NO_ITEMS)}
                onChange={(id) => savePicker('milestone_id', id)}
            />
            <MetaSelect
                name='Component'
                value={issue.component_id ?? ''}
                items={Object.values(components[project.id] ?? NO_ITEMS)}
                onChange={(id) => savePicker('component_id', id)}
            />
            {Boolean(sprints[project.id]?.items.length) && (
                <MetaSelect
                    name='Sprint'
                    value={issue.sprint_id ?? ''}
                    items={sprintOptions(sprints[project.id].items, issue.sprint_id)}
                    onChange={(id) => savePicker('sprint_id', id)}
                />
            )}
            <LabelPicker
                selected={issue.label_ids ?? NO_ITEMS}
                labels={Object.values(labels[project.team_id] ?? NO_ITEMS).sort((a, b) => a.name.localeCompare(b.name))}
                onChange={(ids) => savePicker('label_ids', ids)}
            />
            <AssigneeRow
                teamId={project.team_id}
                value={issue.assignee_id}
                currentUserId={currentUserId}
                onAssign={(id) => save({assignee_id: id})}
            />
            <Backlinks
                issueId={issue.id}
                currentTeamId={currentTeamId}
                teams={teams}
            />
            <IssueTime
                issueId={issue.id}
                teamId={currentTeamId}
                currentUserId={currentUserId}
            />
            <IssueFiles
                issueId={issue.id}
                teamId={project.team_id}
                currentUserId={currentUserId}
            />
            <IssueBlocks
                issueId={issue.id}
                teamId={project.team_id}
                projects={projects.filter((p) => p.team_id === project.team_id)}
            />
            <div style={styles.muted}>{`Created ${relativeTime(issue.create_at)}`}</div>
            <div style={styles.muted}>{`Updated ${relativeTime(issue.update_at)}`}</div>
            {(loadError || error) && (
                <div
                    role='alert'
                    style={styles.error}
                >
                    {error || loadError}
                </div>
            )}
            {confirming ? (
                <div style={styles.field}>
                    <span>{'Delete this issue?'}</span>
                    <button
                        type='button'
                        style={{...styles.button, color: sp.errorText}}
                        onClick={remove}
                    >
                        {'Confirm delete'}
                    </button>
                    <button
                        type='button'
                        style={styles.button}
                        onClick={() => setConfirming(false)}
                    >
                        {'Cancel'}
                    </button>
                </div>
            ) : (
                <div>
                    <button
                        type='button'
                        style={{...styles.button, color: sp.errorText}}
                        onClick={() => setConfirming(true)}
                    >
                        {'Delete'}
                    </button>
                </div>
            )}
            <IssueComments
                issueId={issue.id}
                teamId={project.team_id}
                currentUserId={currentUserId}
            />
        </aside>
    );
};

type DueDateProps = {
    value: string;
    category?: Status['category'];
    onSave: (value: string) => void;
};

function DueDateField({value, category, onSave}: DueDateProps) {
    const [draft, setDraft] = useState<string | null>(null); // a half-typed date
    const tz = useHostSelector((s) => userTimezone(s as Parameters<typeof userTimezone>[0]));

    // A date input reports a change for every complete value on the way ("1" before "12"), so save once, on blur or Enter.
    // A half-typed date reads as '' with badInput: that is not a request to clear.
    const commit = (input: HTMLInputElement) => {
        if (draft === null) {
            return;
        }
        setDraft(null);
        if (!input.validity.badInput && draft !== value && (draft === '' || (draft >= '2000-01-01' && draft <= '2099-12-31'))) {
            onSave(draft);
        }
    };

    return (
        <div style={styles.field}>
            <label style={styles.field}>
                <span style={styles.label}>{'Due date'}</span>
                <input
                    type='date'
                    min='2000-01-01'
                    max='2099-12-31'
                    style={control.input}
                    value={draft ?? value}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={(e) => commit(e.currentTarget)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            commit(e.currentTarget);
                        } else if (e.key === 'Escape' && draft !== null) {
                            e.stopPropagation(); // drops the draft only, the panel stays open
                            setDraft(null);
                        }
                    }}
                />
            </label>
            {isOverdue(value, category, tz) && <span style={{color: sp.warning, fontSize: sp.fontSize12}}>{'Overdue'}</span>}
        </div>
    );
}

type AssigneeProps = {
    teamId: string;
    value: string;
    currentUserId: string;
    onAssign: (userId: string) => void;
};

// The picker names the assignee; the text stands in while the team's people are not available.
function AssigneeRow({teamId, value, currentUserId, onAssign}: AssigneeProps) {
    const {users} = useTeamPeople(teamId);
    return (
        <div style={styles.field}>
            <span style={styles.label}>{'Assignee'}</span>
            {users.length === 0 && !value && <span style={styles.muted}>{'Unassigned'}</span>}
            {users.length === 0 && value && <span>{value === currentUserId ? 'You' : value}</span>}
            <AssigneePicker
                teamId={teamId}
                value={value}
                onChange={onAssign}
            />
            {value && (
                <button
                    type='button'
                    style={styles.button}
                    onClick={() => onAssign('')}
                >
                    {'Unassign'}
                </button>
            )}
            {!value && currentUserId && (
                <button
                    type='button'
                    style={styles.button}
                    onClick={() => onAssign(currentUserId)}
                >
                    {'Assign to me'}
                </button>
            )}
        </div>
    );
}

export default IssueAside;

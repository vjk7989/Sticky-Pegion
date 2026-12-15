// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import Backlinks from './backlinks';

import {ApiError, deleteIssue, getProject, patchIssue} from '../client';
import {dispatch, useTrackerState} from '../store';
import type {IssuePatch, Project, Status} from '../types';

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
    aside: {width: 480, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 12, padding: 16, overflowY: 'auto', borderLeft: '1px solid rgba(var(--center-channel-color-rgb), 0.12)', background: 'var(--center-channel-bg)', color: 'var(--center-channel-color)'},
    top: {display: 'flex', alignItems: 'center', justifyContent: 'space-between'},
    key: {fontWeight: 700, opacity: 0.7},
    close: {border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 18},
    title: {fontSize: 20, fontWeight: 600, margin: 0},
    titleButton: {border: 'none', background: 'transparent', color: 'inherit', font: 'inherit', padding: 0, textAlign: 'left', cursor: 'text'},
    titleInput: {fontSize: 20, fontWeight: 600, padding: '2px 6px', borderRadius: 4, border: '1px solid var(--center-channel-color)', background: 'transparent', color: 'inherit'},
    textarea: {minHeight: 120, padding: 8, borderRadius: 4, border: '1px solid rgba(var(--center-channel-color-rgb), 0.24)', background: 'transparent', color: 'inherit', font: 'inherit'},
    field: {display: 'flex', alignItems: 'center', gap: 8},
    label: {width: 90, opacity: 0.7},
    button: {padding: '4px 10px', borderRadius: 4, border: '1px solid rgba(var(--center-channel-color-rgb), 0.24)', background: 'transparent', color: 'inherit', cursor: 'pointer'},
    error: {color: 'var(--error-text)', fontSize: 12},
    muted: {opacity: 0.7, fontSize: 12},
} satisfies Record<string, React.CSSProperties>;

const IssueAside = ({project, issueId, currentUserId, currentTeamId, teams, onClose}: Props) => {
    const {issues} = useTrackerState();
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
            <div style={styles.field}>
                <span style={styles.label}>{'Assignee'}</span>
                {issue.assignee_id ? (
                    <>
                        <span>{issue.assignee_id === currentUserId ? 'You' : issue.assignee_id}</span>
                        <button
                            type='button'
                            style={styles.button}
                            onClick={() => save({assignee_id: ''})}
                        >
                            {'Unassign'}
                        </button>
                    </>
                ) : (
                    <>
                        <span style={styles.muted}>{'Unassigned'}</span>
                        {currentUserId && (
                            <button
                                type='button'
                                style={styles.button}
                                onClick={() => save({assignee_id: currentUserId})}
                            >
                                {'Assign to me'}
                            </button>
                        )}
                    </>
                )}
            </div>
            <Backlinks
                issueId={issue.id}
                currentTeamId={currentTeamId}
                teams={teams}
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
                        style={{...styles.button, color: 'var(--error-text)'}}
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
                        style={{...styles.button, color: 'var(--error-text)'}}
                        onClick={() => setConfirming(true)}
                    >
                        {'Delete'}
                    </button>
                </div>
            )}
        </aside>
    );
};

export default IssueAside;

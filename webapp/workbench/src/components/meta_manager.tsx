// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {ApiError, createComponent, createLabel, createMilestone, deleteComponent, deleteLabel, deleteMilestone, patchComponent, patchLabel, patchMilestone} from '../client';
import {dispatch, useTrackerState} from '../store';
import type {Project} from '../types';

type Props = {
    project: Project;
    onClose: () => void;
};

type Tab = 'labels' | 'milestones' | 'components';

const TABS: Array<{id: Tab; name: string}> = [
    {id: 'labels', name: 'Labels'},
    {id: 'milestones', name: 'Milestones'},
    {id: 'components', name: 'Components'},
];

const DEFAULT_COLOR = '#377ae6';

const styles = {
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0, 0, 0, 0.5)'},
    dialog: {width: 560, maxHeight: '80vh', overflowY: 'auto', padding: 24, borderRadius: 8, background: 'var(--center-channel-bg)', color: 'var(--center-channel-color)', boxShadow: '0 8px 32px rgba(0, 0, 0, 0.3)'},
    top: {display: 'flex', alignItems: 'center', justifyContent: 'space-between'},
    tabs: {display: 'flex', gap: 4, margin: '12px 0'},
    tab: {padding: '4px 12px', borderRadius: 4, border: '1px solid rgba(var(--center-channel-color-rgb), 0.24)', background: 'transparent', color: 'inherit', cursor: 'pointer'},
    tabActive: {background: 'var(--sidebar-text-hover-bg)', fontWeight: 600},
    row: {display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0'},
    name: {flex: 1, border: 'none', background: 'transparent', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'text', padding: 0},
    input: {padding: '4px 8px', borderRadius: 4, border: '1px solid var(--center-channel-color)', background: 'transparent', color: 'inherit'},
    create: {display: 'flex', alignItems: 'center', gap: 8, marginTop: 12},
    error: {color: 'var(--error-text)', fontSize: 12, marginTop: 8},
    list: {listStyle: 'none', margin: 0, padding: 0},
    close: {border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 18},
} satisfies Record<string, React.CSSProperties>;

// Date inputs hold YYYY-MM-DD; the API holds epoch ms at UTC midnight, 0 meaning unset.
export const dateToMs = (d: string): number => (d ? Date.parse(`${d}T00:00:00Z`) : 0);
export const msToDate = (ms: number): string => (ms ? new Date(ms).toISOString().slice(0, 10) : '');

const MIN_DATE_MS = 86400000; // 1970-01-02: 0 is reserved for "no date"

// A non-empty date input must be a real date on or after 1970-01-02.
const dateError = (d: string) => (d !== '' && !(dateToMs(d) >= MIN_DATE_MS) ? 'Pick a date on or after 1970-01-02' : '');

// A delete of something already gone counts as done.
const deleteIgnoringMissing = async (p: Promise<void>) => {
    try {
        await p;
    } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) {
            throw err;
        }
    }
};

const datesError = (start: number, target: number) => (start && target && start > target ? 'Start date must not be after the target date.' : '');

type RowProps = {
    name: string;
    issueCount: number;
    onRename: (name: string) => Promise<boolean>; // true when saved
    onDelete: () => Promise<void>;
    children?: React.ReactNode; // extra editable fields
};

const ItemRow = ({name, issueCount, onRename, onDelete, children}: RowProps) => {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(name);
    const [confirming, setConfirming] = useState(false);

    const commit = async () => {
        const next = draft.trim();
        if (next === '' || next === name) {
            setEditing(false);
            return;
        }

        // A failed rename keeps the edit open with the typed value.
        if (await onRename(next)) {
            setEditing(false);
        }
    };

    return (
        <li // eslint-disable-line jsx-a11y/no-noninteractive-element-interactions
            style={styles.row}
            onKeyDown={(e) => {
                // Esc in the delete confirm closes only the confirm.
                if (confirming && e.key === 'Escape') {
                    e.stopPropagation();
                    setConfirming(false);
                }
            }}
        >
            {editing ? (
                <input
                    aria-label={`Rename ${name}`}
                    style={styles.input}
                    value={draft}
                    ref={(el) => el?.focus()}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={() => setEditing(false)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            commit();
                        } else if (e.key === 'Escape') {
                            e.stopPropagation();
                            setEditing(false);
                        }
                    }}
                />
            ) : (
                <button
                    type='button'
                    title='Click to rename'
                    aria-label={`Rename ${name}`}
                    style={styles.name}
                    onClick={() => {
                        setDraft(name);
                        setEditing(true);
                    }}
                >
                    {name}
                </button>
            )}
            {children}
            {confirming ? (
                <>
                    <span>{`Delete ${name}? It will be removed from ${issueCount} ${issueCount === 1 ? 'issue' : 'issues'}.`}</span>
                    <button
                        type='button'
                        aria-label={`Confirm delete ${name}`}
                        onClick={async () => {
                            setConfirming(false);
                            await onDelete();
                        }}
                    >
                        {'Confirm delete'}
                    </button>
                    <button
                        type='button'
                        aria-label={`Cancel delete ${name}`}
                        ref={(el) => el?.focus()}
                        onClick={() => setConfirming(false)}
                    >
                        {'Cancel'}
                    </button>
                </>
            ) : (
                <button
                    type='button'
                    aria-label={`Delete ${name}`}
                    onClick={() => setConfirming(true)}
                >
                    {'Delete'}
                </button>
            )}
        </li>
    );
};

// A colour input that patches only after the user actually changed it.
const ColorInput = ({name, color, onCommit}: {name: string; color: string; onCommit: (c: string) => void}) => {
    const dirty = useRef(false);
    return (
        <input
            type='color'
            aria-label={`Color of ${name}`}
            defaultValue={color}
            key={color}
            onChange={() => {
                dirty.current = true;
            }}
            onBlur={(e) => {
                if (dirty.current && e.target.value !== color) {
                    onCommit(e.target.value);
                }
                dirty.current = false;
            }}
        />
    );
};

const MetaManager = ({project, onClose}: Props) => {
    const {labels, milestones, components, issues} = useTrackerState();
    const [tab, setTab] = useState<Tab>('labels');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [name, setName] = useState('');
    const [color, setColor] = useState(DEFAULT_COLOR);
    const [start, setStart] = useState('');
    const [target, setTarget] = useState('');
    const firstTab = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        firstTab.current?.focus();
    }, []);

    // Esc closes. An inline edit stops its own Esc, so it only cancels the edit.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    const projectIssues = issues.filter((i) => i.project_id === project.id && !(i.delete_at > 0));
    const byName = <T extends {name: string}>(m: Record<string, T> | undefined) => Object.values(m ?? {}).sort((a, b) => a.name.localeCompare(b.name));

    // Runs one request: shows the server error inline instead of throwing.
    const run = async (fn: () => Promise<void>): Promise<boolean> => {
        setError('');
        try {
            await fn();
            return true;
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not save the change.');
            return false;
        }
    };

    const selectTab = (t: Tab) => {
        setTab(t);
        setError('');
        setName('');
    };

    const create = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = name.trim();
        if (busy) {
            return;
        }
        if (trimmed === '') {
            setError('Name is required.');
            return;
        }
        if (tab === 'milestones') {
            const problem = dateError(start) || dateError(target) || datesError(dateToMs(start), dateToMs(target));
            if (problem) {
                setError(problem);
                return;
            }
        }
        setBusy(true);
        const ok = await run(async () => {
            if (tab === 'labels') {
                dispatch({type: 'labelUpserted', label: await createLabel(project.team_id, {name: trimmed, color})});
            } else if (tab === 'milestones') {
                dispatch({type: 'milestoneUpserted', milestone: await createMilestone(project.id, {name: trimmed, start_at: dateToMs(start), target_at: dateToMs(target)})});
            } else {
                dispatch({type: 'componentUpserted', component: await createComponent(project.id, {name: trimmed})});
            }
        });
        setBusy(false);
        if (ok) {
            setName('');
            setStart('');
            setTarget('');
        }
    };

    const singular = {labels: 'label', milestones: 'milestone', components: 'component'}[tab];

    return (
        <div style={styles.overlay}>
            <div
                role='dialog'
                aria-modal='true'
                aria-label='Labels, milestones and components'
                style={styles.dialog}
            >
                <div style={styles.top}>
                    <h3>{`Manage ${project.name}`}</h3>
                    <button
                        type='button'
                        aria-label='Close'
                        style={styles.close}
                        onClick={onClose}
                    >
                        {'×'}
                    </button>
                </div>
                <div
                    role='tablist'
                    style={styles.tabs}
                >
                    {TABS.map((t, i) => (
                        <button
                            key={t.id}
                            type='button'
                            role='tab'
                            ref={i === 0 ? firstTab : undefined}
                            aria-selected={tab === t.id}
                            style={{...styles.tab, ...(tab === t.id ? styles.tabActive : {})}}
                            onClick={() => selectTab(t.id)}
                        >
                            {t.name}
                        </button>
                    ))}
                </div>
                <div role='tabpanel'>
                    <ul style={styles.list}>
                        {tab === 'labels' && byName(labels[project.team_id]).map((l) => (
                            <ItemRow
                                key={l.id}
                                name={l.name}
                                issueCount={issues.filter((i) => !(i.delete_at > 0) && i.label_ids?.includes(l.id)).length}
                                onRename={(n) => run(async () => dispatch({type: 'labelUpserted', label: await patchLabel(l.id, {name: n})}))}
                                onDelete={async () => {
                                    await run(async () => {
                                        await deleteIgnoringMissing(deleteLabel(l.id));
                                        dispatch({type: 'labelDeleted', id: l.id, teamId: l.team_id});
                                    });
                                }}
                            >
                                <ColorInput
                                    name={l.name}
                                    color={l.color}
                                    onCommit={(c) => run(async () => dispatch({type: 'labelUpserted', label: await patchLabel(l.id, {color: c})}))}
                                />
                            </ItemRow>
                        ))}
                        {tab === 'milestones' && byName(milestones[project.id]).map((m) => (
                            <ItemRow
                                key={m.id}
                                name={m.name}
                                issueCount={projectIssues.filter((i) => i.milestone_id === m.id).length}
                                onRename={(n) => run(async () => dispatch({type: 'milestoneUpserted', milestone: await patchMilestone(m.id, {name: n})}))}
                                onDelete={async () => {
                                    await run(async () => {
                                        await deleteIgnoringMissing(deleteMilestone(m.id));
                                        dispatch({type: 'milestoneDeleted', id: m.id, projectId: m.project_id});
                                    });
                                }}
                            >
                                {(['start_at', 'target_at'] as const).map((k) => (
                                    <input
                                        key={`${k}${m[k]}`}
                                        type='date'
                                        aria-label={`${k === 'start_at' ? 'Start date' : 'Target date'} of ${m.name}`}
                                        defaultValue={msToDate(m[k])}
                                        onBlur={async (e) => {
                                            const bad = dateError(e.target.value);
                                            if (bad) {
                                                setError(bad);
                                                e.target.value = msToDate(m[k]);
                                                return;
                                            }
                                            const ms = dateToMs(e.target.value);
                                            if (ms === m[k]) {
                                                return;
                                            }
                                            const next = {start_at: m.start_at, target_at: m.target_at, [k]: ms};
                                            const problem = datesError(next.start_at, next.target_at);
                                            if (problem) {
                                                setError(problem);
                                                e.target.value = msToDate(m[k]);
                                                return;
                                            }
                                            await run(async () => dispatch({type: 'milestoneUpserted', milestone: await patchMilestone(m.id, next)}));
                                        }}
                                    />
                                ))}
                            </ItemRow>
                        ))}
                        {tab === 'components' && byName(components[project.id]).map((c) => (
                            <ItemRow
                                key={c.id}
                                name={c.name}
                                issueCount={projectIssues.filter((i) => i.component_id === c.id).length}
                                onRename={(n) => run(async () => dispatch({type: 'componentUpserted', component: await patchComponent(c.id, {name: n})}))}
                                onDelete={async () => {
                                    await run(async () => {
                                        await deleteIgnoringMissing(deleteComponent(c.id));
                                        dispatch({type: 'componentDeleted', id: c.id, projectId: c.project_id});
                                    });
                                }}
                            />
                        ))}
                    </ul>
                    <form
                        style={styles.create}
                        onSubmit={create}
                        noValidate={true}
                    >
                        <input
                            aria-label={`New ${singular} name`}
                            style={styles.input}
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                        />
                        {tab === 'labels' && (
                            <input
                                type='color'
                                aria-label='New label color'
                                value={color}
                                onChange={(e) => setColor(e.target.value)}
                            />
                        )}
                        {tab === 'milestones' && (
                            <>
                                <input
                                    type='date'
                                    aria-label='New milestone start date'
                                    value={start}
                                    onChange={(e) => setStart(e.target.value)}
                                />
                                <input
                                    type='date'
                                    aria-label='New milestone target date'
                                    value={target}
                                    onChange={(e) => setTarget(e.target.value)}
                                />
                            </>
                        )}
                        <button
                            type='submit'
                            disabled={busy}
                        >
                            {`Add ${singular}`}
                        </button>
                    </form>
                    {error && (
                        <div
                            role='alert'
                            style={styles.error}
                        >
                            {error}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default MetaManager;

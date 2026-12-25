// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useContext, useEffect, useRef, useState} from 'react';

import TemplateSelect from './template_select';
import {useHostSelector} from './tracker_main';

import {createIssue, getProject, listIssues} from '../client';
import {formatDueDate, isOverdue} from '../due_date';
import {applyFilters} from '../filters';
import type {Filters} from '../filters';
import {dispatch, startSprintRead, useTrackerState} from '../store';
import {sp} from '../style_tokens';
import type {Issue, IssueTemplate, Project, ProjectDetail, Status} from '../types';
import {userTimezone} from '../tz';

type Props = {
    project: Project;
    selectedIssueId?: string | null;
    onSelectIssue?: (id: string) => void;
    filters?: Filters;
    onDetail?: (detail: ProjectDetail) => void; // the project's statuses, milestones and components, as loaded here
    picking?: Picking; // set while issues are being selected
};

const NO_FILTERS: Filters = {};
const PAGE_SIZE = 200;
const OTHER_GROUP = '__no_status__';

export const PRIORITIES = [
    {label: 'No priority', glyph: '---', color: 'inherit'},
    {label: 'Urgent', glyph: '!!!', color: sp.errorText},
    {label: 'High', glyph: '▲', color: sp.errorText},
    {label: 'Medium', glyph: '■', color: sp.warning},
    {label: 'Low', glyph: '▼', color: sp.link},
];

const styles = {
    header: {display: 'flex', alignItems: 'center', gap: sp.space8, height: sp.controlHeight32, padding: `0 ${sp.space8}`, background: sp.navHover, borderRadius: sp.radius4, marginTop: sp.space8},
    toggle: {display: 'flex', alignItems: 'center', gap: sp.space8, flex: 1, border: 'none', background: 'transparent', color: 'inherit', fontWeight: 600, cursor: 'pointer', textAlign: 'left'},
    row: {display: 'flex', alignItems: 'center', gap: sp.space12, width: '100%', minHeight: sp.controlHeight40, padding: `0 ${sp.space12}`, border: 'none', borderBottom: `1px solid ${sp.divider}`, background: 'transparent', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer'},
    selected: {background: sp.selected},
    pickRow: {display: 'flex', alignItems: 'center', gap: sp.space8},
    priority: {width: 28, textAlign: 'center', fontSize: sp.fontSize11, fontWeight: 700},
    key: {width: 72, fontSize: sp.fontSize12, color: sp.textSecondary},
    title: {flex: 1, fontSize: sp.fontSize14, color: sp.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
    due: {fontSize: sp.fontSize12, color: sp.textSecondary, whiteSpace: 'nowrap'},
    overdue: {color: sp.warning, fontWeight: 600},
    avatar: {width: 22, height: 22, lineHeight: '22px', borderRadius: '50%', textAlign: 'center', fontSize: 10, background: sp.primary, color: sp.primaryText},
    input: {flex: 1, height: 28, padding: `0 ${sp.space8}`, borderRadius: sp.radius4, border: `1px solid ${sp.text}`, background: 'transparent', color: 'inherit'},
    link: {border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', opacity: 0.8},
    error: {color: sp.errorText, fontSize: sp.fontSize12, padding: `${sp.space4} ${sp.space8}`},
    muted: {opacity: 0.7},
} satisfies Record<string, React.CSSProperties>;

// An issue's due date, followed by "Overdue" when the viewer's day is past it.
export const DueDate = ({issue, status}: {issue: Issue; status?: Status}) => {
    const tz = useHostSelector((s) => userTimezone(s as Parameters<typeof userTimezone>[0]));
    return (
        <span
            title='Due date'
            style={styles.due}
        >
            {formatDueDate(issue.due_date)}
            {isOverdue(issue.due_date, status?.category, tz) && <span style={styles.overdue}>{' Overdue'}</span>}
        </span>
    );
};

export type Picking = {ids: Set<string>; toggle: (id: string, on: boolean) => void};

// Counts up when the templates may have changed, so the list in the "New issue" row loads again.
export const TemplatesVersion = React.createContext(0);

type NewIssueInputProps = {
    projectId: string;
    statusId: string;
    onDone: () => void;
};

export const NewIssueInput = ({projectId, statusId, onDone}: NewIssueInputProps) => {
    const [title, setTitle] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [template, setTemplate] = useState<IssueTemplate | null>(null);
    const templatesVersion = useContext(TemplatesVersion);
    const inputRef = useRef<HTMLInputElement>(null);
    const aliveRef = useRef(true);

    useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);

    // A template's title only fills an empty box, or replaces the previous template's untouched one.
    const pick = (next: IssueTemplate) => {
        if (busy) {
            return;
        }
        setTitle((prev) => (prev.trim() === '' || prev === template?.title ? next.title : prev));
        setTemplate(next);
        inputRef.current?.focus();
    };
    const drop = () => {
        setTitle((prev) => (prev === template?.title ? '' : prev));
        setTemplate(null);
        inputRef.current?.focus();
    };

    const submit = async () => {
        const trimmed = title.trim();
        if (!trimmed || busy) {
            return;
        }
        if (Array.from(trimmed).length > 256) {
            setError('Title is too long (max 256 characters)');
            return;
        }
        setBusy(true);
        try {
            const issue = await createIssue(projectId, {
                title: trimmed,
                status_id: statusId,
                ...(template && {description: template.description, priority: template.priority, label_ids: template.label_ids ?? []}),
            });
            dispatch({type: 'issueUpserted', issue});

            // A row that is gone must not close the one open now.
            if (aliveRef.current) {
                onDone();
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not create the issue.');
            setBusy(false);
        }
    };

    return (
        <div>
            <div style={styles.row}>
                <input
                    ref={inputRef}
                    aria-label='New issue title'
                    placeholder='Issue title'
                    style={styles.input}
                    value={title}
                    disabled={busy}
                    onChange={(e) => setTitle(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            submit();
                        } else if (e.key === 'Escape') {
                            onDone();
                        }
                    }}
                />
                <TemplateSelect
                    key={templatesVersion}
                    projectId={projectId}
                    onPick={pick}
                />
            </div>
            {template && (
                <div style={styles.muted}>
                    {`Using template: ${template.name} `}
                    <button
                        type='button'
                        style={styles.link}
                        disabled={busy}
                        onClick={drop}
                    >
                        {'Drop template'}
                    </button>
                </div>
            )}
            {error && (
                <div
                    role='alert'
                    style={styles.error}
                >
                    {error}
                </div>
            )}
        </div>
    );
};

const IssueList = ({project, selectedIssueId, onSelectIssue, filters = NO_FILTERS, onDetail, picking}: Props) => {
    const onDetailRef = useRef(onDetail);
    onDetailRef.current = onDetail;
    const {issues: allIssues} = useTrackerState();
    const [statuses, setStatuses] = useState<Status[]>([]);
    const [error, setError] = useState('');
    const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
    const [adding, setAdding] = useState<string | null>(null);
    const [truncated, setTruncated] = useState(false);

    useEffect(() => {
        setStatuses([]);
        setError('');
        setCollapsed(new Set());
        setAdding(null);
        setTruncated(false);
        let cancelled = false;
        const sprintsOf = startSprintRead(project.id);
        Promise.all([getProject(project.id), listIssues(project.id, {page: 0, per_page: PAGE_SIZE})]).then(([detail, issues]) => {
            if (cancelled) {
                return;
            }
            setStatuses([...detail.statuses].sort((a, b) => a.sort_order - b.sort_order));
            onDetailRef.current?.({...detail, sprints: sprintsOf(detail.sprints)});
            setTruncated(issues.length === PAGE_SIZE);
            dispatch({type: 'issuesLoaded', issues, replace: {projectId: project.id}});
        }).catch((err: Error) => {
            if (!cancelled) {
                setError(err.message);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [project.id]);

    const issues = applyFilters(allIssues.filter((i) => i.project_id === project.id), filters);
    const statusIds = new Set(statuses.map((st) => st.id));
    const orphans = statuses.length > 0 && issues.some((i) => !statusIds.has(i.status_id));

    // Issues whose status is unknown (deleted, or created after the load) stay visible in a trailing group.
    const groups = orphans ? [...statuses, {id: OTHER_GROUP, name: 'No status', color: 'transparent'}] : statuses;
    const toggle = (id: string) => setCollapsed((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) {
            next.add(id);
        }
        return next;
    });

    return (
        <div>
            {error && <div role='alert'>{error}</div>}
            {issues.length === 0 && statuses.length > 0 && (
                <div style={{...styles.muted, margin: `${sp.space8} 0`}}>
                    <p>{'No issues yet'}</p>
                    <button
                        type='button'
                        onClick={() => setAdding(statuses.find((s) => s.category === 'unstarted')?.id ?? statuses[0].id)}
                    >
                        {'New issue'}
                    </button>
                </div>
            )}
            {groups.map((status) => {
                const inGroup = issues.filter((i) => (status.id === OTHER_GROUP ? !statusIds.has(i.status_id) : i.status_id === status.id));
                const open = Boolean(picking) || !collapsed.has(status.id); // what is selected must be visible
                return (
                    <section
                        key={status.id}
                        aria-label={status.name}
                    >
                        <div style={styles.header}>
                            <button
                                type='button'
                                aria-expanded={open}
                                disabled={Boolean(picking)}
                                style={styles.toggle}
                                onClick={() => toggle(status.id)}
                            >
                                <span
                                    aria-hidden='true'
                                    style={{width: 10, height: 10, borderRadius: '50%', background: status.color}}
                                />
                                <span>{status.name}</span>
                                <span style={styles.muted}>{inGroup.length}</span>
                            </button>
                            {status.id !== OTHER_GROUP && (
                                <button
                                    type='button'
                                    aria-label={`New issue in ${status.name}`}
                                    style={styles.link}
                                    onClick={() => {
                                        setCollapsed((prev) => {
                                            const next = new Set(prev);
                                            next.delete(status.id);
                                            return next;
                                        });
                                        setAdding(status.id);
                                    }}
                                >
                                    {'+'}
                                </button>
                            )}
                        </div>
                        {open && adding === status.id && (
                            <NewIssueInput
                                projectId={project.id}
                                statusId={status.id}
                                onDone={() => setAdding(null)}
                            />
                        )}
                        {open && inGroup.map((issue) => {
                            const prio = PRIORITIES[issue.priority] ?? PRIORITIES[0];
                            const row = (
                                <button
                                    type='button'
                                    key={issue.id}
                                    aria-pressed={issue.id === selectedIssueId}
                                    style={{...styles.row, ...(issue.id === selectedIssueId ? styles.selected : {})}}
                                    onClick={() => onSelectIssue?.(issue.id)}
                                >
                                    <span
                                        title={prio.label}
                                        aria-label={`Priority: ${prio.label}`}
                                        style={{...styles.priority, color: prio.color}}
                                    >
                                        {prio.glyph}
                                    </span>
                                    <span style={styles.key}>{`${project.identifier}-${issue.number}`}</span>
                                    <span style={styles.title}>{issue.title}</span>
                                    {issue.due_date && (
                                        <DueDate
                                            issue={issue}
                                            status={statuses.find((s) => s.id === issue.status_id)}
                                        />
                                    )}
                                    {issue.assignee_id && (
                                        <span
                                            title={issue.assignee_id}
                                            style={styles.avatar}
                                        >
                                            {issue.assignee_id.substring(0, 2).toUpperCase()}
                                        </span>
                                    )}
                                </button>
                            );
                            return picking ? (
                                <div
                                    key={issue.id}
                                    style={styles.pickRow}
                                >
                                    <input
                                        type='checkbox'
                                        aria-label={`Select ${project.identifier}-${issue.number} ${issue.title}`}
                                        checked={picking.ids.has(issue.id)}
                                        onChange={(e) => picking.toggle(issue.id, e.target.checked)}
                                    />
                                    {row}
                                </div>
                            ) : row;
                        })}
                    </section>
                );
            })}
            {truncated && <p style={styles.muted}>{`Showing the first ${PAGE_SIZE} issues`}</p>}
        </div>
    );
};

export default IssueList;

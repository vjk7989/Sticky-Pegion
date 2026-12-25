// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {DueDate, NewIssueInput, PRIORITIES} from './issue_list';

import {getProject, listIssues, patchIssue} from '../client';
import {applyFilters} from '../filters';
import type {Filters} from '../filters';
import {dispatch, startSprintRead, useTrackerState} from '../store';
import {sp} from '../style_tokens';
import type {Issue, Project, ProjectDetail, Status} from '../types';

type Props = {
    project: Project;
    selectedIssueId?: string | null;
    onSelectIssue?: (id: string) => void;
    filters?: Filters;
    onDetail?: (detail: ProjectDetail) => void; // the project's statuses, milestones and components, as loaded here
};

const NO_FILTERS: Filters = {};
const PAGE_SIZE = 200;
const OTHER_COLUMN = '__no_status__';
const DRAG_TYPE = 'application/x-wb-issue';

// Keyboard path for changing status: open the card (Enter) and use the status select in the aside.
const styles = {
    board: {display: 'flex', gap: sp.space8, alignItems: 'flex-start', overflowX: 'auto', paddingBottom: sp.space12},
    column: {width: 280, flexShrink: 0, borderRadius: sp.radius4, padding: sp.space4, background: sp.hover},
    over: {outline: `2px dashed ${sp.primary}`},
    header: {display: 'flex', alignItems: 'center', gap: sp.space8, height: sp.controlHeight32, padding: `0 ${sp.space6}`, fontSize: sp.fontSize14, fontWeight: 600, color: sp.text},
    dot: {width: 10, height: 10, borderRadius: '50%'},
    add: {marginLeft: 'auto', border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', opacity: 0.8},
    card: {display: 'flex', flexDirection: 'column', gap: sp.space4, width: '100%', margin: `${sp.space4} 0`, padding: sp.space12, borderRadius: sp.radius8, border: `1px solid ${sp.border}`, background: sp.panelBg, color: sp.text, font: 'inherit', textAlign: 'left', cursor: 'pointer'},
    hovered: {border: `1px solid ${sp.textTertiary}`},
    selected: {border: `1px solid ${sp.primary}`},
    count: {fontSize: sp.fontSize12, color: sp.textTertiary},
    meta: {display: 'flex', alignItems: 'center', gap: sp.space8, fontSize: sp.fontSize12},
    key: {color: sp.textSecondary},
    title: {display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden'},
    avatar: {marginLeft: 'auto', width: 22, height: 22, lineHeight: '22px', borderRadius: '50%', textAlign: 'center', fontSize: 10, background: sp.primary, color: sp.primaryText},
    error: {color: sp.errorText, fontSize: sp.fontSize12, padding: `${sp.space4} ${sp.space8}`},
} satisfies Record<string, React.CSSProperties>;

const IssueBoard = ({project, selectedIssueId, onSelectIssue, filters = NO_FILTERS, onDetail}: Props) => {
    const onDetailRef = useRef(onDetail);
    onDetailRef.current = onDetail;
    const {issues: allIssues} = useTrackerState();
    const [statuses, setStatuses] = useState<Status[]>([]);
    const [error, setError] = useState('');
    const [adding, setAdding] = useState<string | null>(null);
    const [dragId, setDragId] = useState<string | null>(null);
    const [overId, setOverId] = useState<string | null>(null);
    const [hoverId, setHoverId] = useState<string | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [truncated, setTruncated] = useState(false);

    // Per issue id: the latest move number, how many moves are in flight, and the last server-confirmed version.
    const moves = useRef(new Map<string, {seq: number; pending: number; confirmed: Issue}>());

    useEffect(() => {
        setStatuses([]);
        setError('');
        setAdding(null);
        setLoaded(false);
        setTruncated(false);
        let cancelled = false;
        const sprintsOf = startSprintRead(project.id);
        Promise.all([getProject(project.id), listIssues(project.id, {page: 0, per_page: PAGE_SIZE})]).then(([detail, issues]) => {
            if (cancelled) {
                return;
            }
            setStatuses([...detail.statuses].sort((a, b) => a.sort_order - b.sort_order));
            onDetailRef.current?.({...detail, sprints: sprintsOf(detail.sprints)});
            setLoaded(true);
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
    const statusIds = new Set(statuses.map((s) => s.id));
    const orphans = loaded && issues.some((i) => !statusIds.has(i.status_id));
    const columns: Array<{id: string; name: string; color: string; items: Issue[]}> = statuses.map((s) => ({
        id: s.id,
        name: s.name,
        color: s.color,
        items: issues.filter((i) => i.status_id === s.id),
    }));
    if (orphans) {
        columns.push({id: OTHER_COLUMN, name: 'No status', color: 'gray', items: issues.filter((i) => !statusIds.has(i.status_id))});
    }

    const move = async (issueId: string, statusId: string) => {
        const issue = issues.find((i) => i.id === issueId);
        if (!issue || issue.status_id === statusId) {
            return;
        }
        setError('');
        const entry = moves.current.get(issueId) ?? {seq: 0, pending: 0, confirmed: issue};
        entry.seq += 1;
        entry.pending += 1;
        moves.current.set(issueId, entry);
        const mine = entry.seq;
        dispatch({type: 'issueUpserted', issue: {...issue, status_id: statusId}});
        try {
            const updated = await patchIssue(issueId, {status_id: statusId});
            entry.confirmed = updated;
            if (entry.seq === mine) {
                dispatch({type: 'issueUpserted', issue: updated});
            }
        } catch (err) {
            // Only the latest move may write back, and it restores the last server-confirmed version.
            if (entry.seq === mine) {
                dispatch({type: 'issueUpserted', issue: entry.confirmed});
                setError(err instanceof Error ? err.message : 'Could not move the issue.');
            }
        } finally {
            entry.pending -= 1;
            if (entry.pending === 0) {
                moves.current.delete(issueId);
            }
        }
    };

    return (
        <div>
            {loaded && statuses.length === 0 && <p style={{opacity: 0.7}}>{'This project has no statuses'}</p>}
            {truncated && <p style={{opacity: 0.7}}>{`Showing the first ${PAGE_SIZE} issues`}</p>}
            {error && (
                <div
                    role='alert'
                    style={styles.error}
                >
                    {error}
                </div>
            )}
            <div style={styles.board}>
                {columns.map((col) => (
                    <section
                        key={col.id}
                        aria-label={col.name}
                        style={{...styles.column, ...(overId === col.id ? styles.over : {})}}
                        onDragOver={(e) => {
                            if (dragId && col.id !== OTHER_COLUMN) {
                                e.preventDefault();
                                setOverId(col.id);
                            }
                        }}
                        onDragLeave={() => setOverId((cur) => (cur === col.id ? null : cur))}
                        onDrop={(e) => {
                            e.preventDefault();
                            setOverId(null);
                            const id = dragId ?? e.dataTransfer?.getData(DRAG_TYPE);
                            setDragId(null);
                            if (id && col.id !== OTHER_COLUMN) {
                                move(id, col.id);
                            }
                        }}
                    >
                        <div style={styles.header}>
                            <span
                                aria-hidden='true'
                                style={{...styles.dot, background: col.color}}
                            />
                            <span>{col.name}</span>
                            <span style={styles.count}>{col.items.length}</span>
                            {col.id !== OTHER_COLUMN && (
                                <button
                                    type='button'
                                    aria-label={`New issue in ${col.name}`}
                                    style={styles.add}
                                    onClick={() => setAdding(col.id)}
                                >
                                    {'+'}
                                </button>
                            )}
                        </div>
                        {adding === col.id && (
                            <NewIssueInput
                                projectId={project.id}
                                statusId={col.id}
                                onDone={() => setAdding(null)}
                            />
                        )}
                        {col.items.map((issue) => {
                            const prio = PRIORITIES[issue.priority] ?? PRIORITIES[0];
                            return (
                                <button
                                    type='button'
                                    key={issue.id}
                                    draggable={true}
                                    aria-pressed={issue.id === selectedIssueId}
                                    style={{...styles.card, ...(issue.id === hoverId ? styles.hovered : {}), ...(issue.id === selectedIssueId ? styles.selected : {})}}
                                    onMouseEnter={() => setHoverId(issue.id)}
                                    onMouseLeave={() => setHoverId(null)}
                                    onDragStart={(e) => {
                                        setDragId(issue.id);
                                        e.dataTransfer?.setData(DRAG_TYPE, issue.id);
                                        e.dataTransfer?.setData('text/plain', issue.id);
                                    }}
                                    onDragEnd={() => {
                                        setDragId(null);
                                        setOverId(null);
                                    }}
                                    onClick={() => onSelectIssue?.(issue.id)}
                                >
                                    <span style={styles.meta}>
                                        <span style={styles.key}>{`${project.identifier}-${issue.number}`}</span>
                                        <span
                                            title={prio.label}
                                            aria-label={`Priority: ${prio.label}`}
                                            style={{color: prio.color, fontWeight: 700}}
                                        >
                                            {prio.glyph}
                                        </span>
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
                                    </span>
                                    <span style={styles.title}>{issue.title}</span>
                                </button>
                            );
                        })}
                    </section>
                ))}
            </div>
        </div>
    );
};

export default IssueBoard;

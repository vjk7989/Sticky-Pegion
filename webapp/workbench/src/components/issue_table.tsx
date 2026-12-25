// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {DueDate, PRIORITIES} from './issue_list';
import type {Picking} from './issue_list';

import {getProject, listIssues} from '../client';
import {applyFilters} from '../filters';
import type {Filters} from '../filters';
import {sprintName} from '../sprints';
import {dispatch, startSprintRead, useTrackerState} from '../store';
import {sp} from '../style_tokens';
import type {Issue, Project, ProjectDetail, Status} from '../types';

type Props = {
    project: Project;
    selectedIssueId?: string | null;
    onSelectIssue?: (id: string) => void;
    filters?: Filters;
    onDetail?: (detail: ProjectDetail) => void;
    names?: Record<string, string>; // user id -> display name
    picking?: Picking; // set while issues are being selected
};

const PAGE_SIZE = 200;
const NO_FILTERS: Filters = {};
const NO_NAMES: Record<string, string> = {};
const EMPTY = '—';
const UNAVAILABLE = 'Unavailable';

type Column = 'key' | 'title' | 'status' | 'priority' | 'assignee' | 'milestone' | 'component' | 'sprint' | 'labels' | 'due' | 'updated';

const COLUMNS: Array<{id: Column; name: string}> = [
    {id: 'key', name: 'Key'},
    {id: 'title', name: 'Title'},
    {id: 'status', name: 'Status'},
    {id: 'priority', name: 'Priority'},
    {id: 'assignee', name: 'Assignee'},
    {id: 'milestone', name: 'Milestone'},
    {id: 'component', name: 'Component'},
    {id: 'sprint', name: 'Sprint'},
    {id: 'labels', name: 'Labels'},
    {id: 'due', name: 'Due'},
    {id: 'updated', name: 'Updated'},
];

const styles = {
    table: {width: '100%', borderCollapse: 'collapse'},
    srOnly: {position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap'},
    th: {textAlign: 'left', height: sp.controlHeight32, padding: `0 ${sp.space12}`, fontSize: sp.fontSize12, fontWeight: 500, color: sp.textSecondary, borderBottom: `1px solid ${sp.divider}`},
    sort: {border: 'none', background: 'transparent', color: 'inherit', font: 'inherit', fontWeight: 500, cursor: 'pointer', padding: 0},
    row: {cursor: 'pointer', height: sp.controlHeight40, borderBottom: `1px solid ${sp.divider}`},
    selected: {background: sp.selected},
    td: {padding: `0 ${sp.space12}`},
    idCell: {padding: `0 ${sp.space12}`, fontSize: sp.fontSize12, color: sp.textSecondary},
    link: {display: 'block', maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', border: 'none', background: 'transparent', color: sp.text, font: 'inherit', fontSize: sp.fontSize14, textAlign: 'left', cursor: 'pointer', padding: 0, textDecoration: 'underline'},
    chip: {display: 'inline-flex', alignItems: 'center', gap: sp.space4, marginRight: sp.space8},
    swatch: {width: 10, height: 10, borderRadius: '50%', display: 'inline-block'},
    muted: {opacity: 0.7},
} satisfies Record<string, React.CSSProperties>;

const ariaSort = (sort: {col: Column; dir: 'asc' | 'desc'} | null, col: Column) => {
    if (sort?.col !== col) {
        return 'none';
    }
    return sort.dir === 'asc' ? 'ascending' : 'descending';
};

const IssueTable = ({project, selectedIssueId, onSelectIssue, filters = NO_FILTERS, onDetail, names = NO_NAMES, picking}: Props) => {
    const onDetailRef = useRef(onDetail);
    onDetailRef.current = onDetail;
    const {issues: allIssues, labels, milestones, components, sprints} = useTrackerState();
    const [statuses, setStatuses] = useState<Status[]>([]);
    const [error, setError] = useState('');
    const [truncated, setTruncated] = useState(false);
    const [sort, setSort] = useState<{col: Column; dir: 'asc' | 'desc'} | null>(null);

    useEffect(() => {
        setStatuses([]);
        setError('');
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

    const teamLabels = labels[project.team_id];
    const projectMilestones = milestones[project.id];
    const projectComponents = components[project.id];
    const projectSprints = sprints[project.id]?.items ?? [];

    const statusText = (i: Issue) => (statuses.length === 0 ? EMPTY : (statuses.find((s) => s.id === i.status_id)?.name ?? UNAVAILABLE));
    const metaText = (id: string | undefined, map: Record<string, {name: string}> | undefined) => (id ? (map?.[id]?.name ?? UNAVAILABLE) : EMPTY);
    const assigneeText = (i: Issue) => (i.assignee_id ? (names[i.assignee_id] ?? i.assignee_id) : EMPTY);
    const labelNames = (i: Issue) => (i.label_ids ?? []).map((id) => teamLabels?.[id]?.name ?? UNAVAILABLE);

    const sprintOf = (i: Issue) => projectSprints.find((s) => s.id === i.sprint_id);
    const sprintText = (i: Issue) => {
        const sprint = sprintOf(i);
        return sprint ? sprintName(sprint) : metaText(i.sprint_id, undefined);
    };

    // Sort keys: numbers compare numerically, text case-insensitively. For the meta columns, real names come
    // first, then Unavailable, then empty (rank), so descending is the exact reverse.
    const ranked = (text: string): [number, string] => {
        if (text === EMPTY) {
            return [2, ''];
        }
        return [text === UNAVAILABLE ? 1 : 0, text.toLowerCase()];
    };
    const sortKey = (i: Issue, col: Column): string | number | [number, string | number] => {
        switch (col) {
        case 'key': return i.number;
        case 'title': return i.title.toLowerCase();
        case 'status': {
            const at = statuses.findIndex((s) => s.id === i.status_id);
            return at < 0 ? statuses.length : at; // workflow order; unknown last
        }
        case 'priority': return i.priority === 0 ? 5 : i.priority; // no priority sorts last ascending
        case 'assignee': return ranked(assigneeText(i));
        case 'milestone': return ranked(metaText(i.milestone_id, projectMilestones));
        case 'component': return ranked(metaText(i.component_id, projectComponents));
        case 'sprint': {
            const sprint = sprintOf(i);
            if (sprint) {
                return [0, sprint.number];
            }
            return ranked(sprintText(i));
        }
        case 'labels': return (i.label_ids ?? []).length === 0 ? [2, ''] : [0, labelNames(i).map((n) => n.toLowerCase()).sort().join(', ')];
        case 'due': return i.due_date ? [0, i.due_date] : [2, ''];
        default: return i.update_at;
        }
    };
    const compareKeys = (a: string | number | [number, string | number], b: string | number | [number, string | number]): number => {
        if (Array.isArray(a) && Array.isArray(b)) {
            return (a[0] - b[0]) || compareKeys(a[1], b[1]);
        }
        return Number(a > b) - Number(a < b);
    };

    const projectIssues = allIssues.filter((i) => i.project_id === project.id);
    const projectIssueCount = projectIssues.length;
    const hasDue = projectIssues.some((i) => i.due_date);
    const hasSprint = projectSprints.length > 0 && projectIssues.some((i) => i.sprint_id);
    const columns = COLUMNS.filter((c) => (c.id !== 'due' || hasDue) && (c.id !== 'sprint' || hasSprint));
    const filtered = applyFilters(projectIssues, filters);
    const rows = sort ? filtered.map((issue, index) => ({issue, index, key: sortKey(issue, sort.col)})).sort((a, b) => {
        const c = compareKeys(a.key, b.key);
        return (sort.dir === 'asc' ? c : -c) || a.index - b.index; // ties keep the list order, whichever the direction
    }).map((r) => r.issue) : filtered;

    const clickHeader = (col: Column) => setSort((prev) => ({col, dir: prev?.col === col && prev.dir === 'asc' ? 'desc' : 'asc'}));

    return (
        <div>
            {error && <div role='alert'>{error}</div>}
            {projectIssueCount === 0 && statuses.length > 0 && <p style={styles.muted}>{'No issues yet'}</p>}
            <table style={styles.table}>
                <caption style={styles.srOnly}>{'Issues'}</caption>
                <thead>
                    <tr>
                        {picking && (
                            <th
                                scope='col'
                                style={styles.th}
                            >
                                <span style={styles.srOnly}>{'Select'}</span>
                            </th>
                        )}
                        {columns.map((c) => (
                            <th
                                key={c.id}
                                scope='col'
                                style={styles.th}
                                aria-sort={ariaSort(sort, c.id)}
                            >
                                <button
                                    type='button'
                                    style={styles.sort}
                                    onClick={() => clickHeader(c.id)}
                                >
                                    {c.name}
                                </button>
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((issue) => {
                        const prio = PRIORITIES[issue.priority] ?? PRIORITIES[0];
                        const key = `${project.identifier}-${issue.number}`;
                        return (
                            <tr
                                key={issue.id}
                                aria-selected={issue.id === selectedIssueId}
                                style={{...styles.row, ...(issue.id === selectedIssueId ? styles.selected : {})}}
                                onClick={() => onSelectIssue?.(issue.id)}
                            >
                                {picking && (
                                    <td
                                        style={styles.td}
                                        onClick={(e) => e.stopPropagation()}
                                    >
                                        <input
                                            type='checkbox'
                                            aria-label={`Select ${key} ${issue.title}`}
                                            checked={picking.ids.has(issue.id)}
                                            onChange={(e) => picking.toggle(issue.id, e.target.checked)}
                                        />
                                    </td>
                                )}
                                <td style={styles.idCell}>{key}</td>
                                <td style={styles.td}>
                                    <button
                                        type='button'
                                        title={issue.title}
                                        style={styles.link}
                                    >
                                        {issue.title}
                                    </button>
                                </td>
                                <td style={styles.td}>{statusText(issue)}</td>
                                <td style={styles.td}>{prio.label}</td>
                                <td style={styles.td}>{assigneeText(issue)}</td>
                                <td style={styles.td}>{metaText(issue.milestone_id, projectMilestones)}</td>
                                <td style={styles.td}>{metaText(issue.component_id, projectComponents)}</td>
                                {hasSprint && <td style={styles.td}>{sprintText(issue)}</td>}
                                <td style={styles.td}>
                                    {(issue.label_ids ?? []).length === 0 ? EMPTY : (issue.label_ids ?? []).map((id) => (
                                        <span
                                            key={id}
                                            style={styles.chip}
                                        >
                                            <span
                                                aria-hidden={true}
                                                style={{...styles.swatch, background: teamLabels?.[id]?.color ?? 'transparent'}}
                                            />
                                            {teamLabels?.[id]?.name ?? UNAVAILABLE}
                                        </span>
                                    ))}
                                </td>
                                {hasDue && (
                                    <td style={styles.td}>
                                        {issue.due_date ? (
                                            <DueDate
                                                issue={issue}
                                                status={statuses.find((s) => s.id === issue.status_id)}
                                            />
                                        ) : EMPTY}
                                    </td>
                                )}
                                <td style={styles.td}>{issue.update_at ? new Date(issue.update_at).toLocaleDateString() : EMPTY}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
            {truncated && <p style={styles.muted}>{`Showing the first ${PAGE_SIZE} issues`}</p>}
        </div>
    );
};

export default IssueTable;

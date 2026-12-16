// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useId, useRef, useState} from 'react';

import {searchIssues} from '../client';
import {sp} from '../style_tokens';
import type {Issue, Project} from '../types';

type Props = {
    teamId: string;
    projects: Project[];
    statusName?: (issue: Issue) => string | undefined;
    onOpen: (issue: Issue) => void;
};

const DEBOUNCE_MS = 250;
const LIMIT = 60;

const styles = {
    wrap: {position: 'relative', maxWidth: 480, marginBottom: sp.space12},
    input: {width: '100%', height: sp.controlHeight32, padding: `0 ${sp.space8}`, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, background: 'transparent', color: 'inherit'},
    popover: {position: 'absolute', zIndex: 10, left: 0, right: 0, top: 36, maxHeight: 360, overflowY: 'auto', padding: sp.space4, borderRadius: sp.radius4, background: sp.panelBg, border: `1px solid ${sp.border}`, boxShadow: sp.shadowPopup},
    list: {listStyle: 'none', margin: 0, padding: 0},
    option: {display: 'flex', gap: sp.space8, padding: `${sp.space4} ${sp.space8}`, cursor: 'pointer', borderRadius: sp.radius4},
    active: {background: sp.selected},
    key: {width: 72, flexShrink: 0, color: sp.textSecondary},
    title: {flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
    meta: {opacity: 0.7, fontSize: sp.fontSize12},
    note: {padding: `${sp.space4} ${sp.space8}`, opacity: 0.7},
    error: {padding: `${sp.space4} ${sp.space8}`, color: sp.errorText},
} satisfies Record<string, React.CSSProperties>;

const IssueSearch = ({teamId, projects, statusName, onOpen}: Props) => {
    const id = useId();
    const listId = `${id}-list`;
    const [value, setValue] = useState('');
    const [results, setResults] = useState<Issue[] | null>(null);
    const [error, setError] = useState(false);
    const [dismissed, setDismissed] = useState(false);
    const [active, setActive] = useState(-1);
    const latest = useRef(0); // only the newest request may apply its result
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const wrap = useRef<HTMLDivElement>(null);

    const query = value.trim();

    const run = (q: string) => {
        latest.current += 1;
        const mine = latest.current;
        if (timer.current) {
            clearTimeout(timer.current); // a pending debounce would send the same query twice
            timer.current = null;
        }
        setError(false);
        searchIssues(teamId, q, 0, LIMIT).then((found) => {
            if (mine === latest.current) {
                setResults(found.slice(0, LIMIT));
                setActive(-1);
            }
        }).catch(() => {
            if (mine === latest.current) {
                setResults(null);
                setError(true);
            }
        });
    };

    useEffect(() => {
        latest.current += 1; // supersedes anything in flight
        setActive(-1);
        setDismissed(false);

        // Results and errors belong to the query that produced them: drop them as soon as it changes.
        setResults(null);
        setError(false);
        if (query === '') {
            return undefined;
        }
        timer.current = setTimeout(() => run(query), DEBOUNCE_MS);
        return () => {
            if (timer.current) {
                clearTimeout(timer.current);
                timer.current = null;
            }
        };
    }, [query, teamId]); // eslint-disable-line react-hooks/exhaustive-deps

    // A team switch starts with an empty box.
    useEffect(() => {
        setValue('');
    }, [teamId]);

    const open = query !== '' && !dismissed && (results !== null || error);

    // A press outside the component closes the list (blur must not, or clicking a row would fail).
    useEffect(() => {
        if (!open) {
            return undefined;
        }
        const onDown = (e: MouseEvent) => {
            if (!wrap.current?.contains(e.target as Node)) {
                setDismissed(true);
                setActive(-1);
            }
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [open]);
    const optionId = (i: number) => `${id}-opt-${i}`;

    const choose = (issue: Issue) => {
        setDismissed(true);
        setActive(-1);
        onOpen(issue);
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        const count = open && results ? results.length : 0;
        if (e.key === 'ArrowDown' && count > 0) {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, count - 1));
        } else if (e.key === 'ArrowUp' && count > 0) {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
        } else if (e.key === 'Enter' && results && active >= 0 && open) {
            e.preventDefault();
            choose(results[active]);
        } else if (e.key === 'Escape') {
            if (open) {
                e.stopPropagation(); // closes only the list, not whatever else listens for Esc
                setDismissed(true);
                setActive(-1);
            } else if (value !== '') {
                setValue('');
            }
        }
    };

    return (
        <div
            ref={wrap}
            style={styles.wrap}
        >
            <input
                type='text'
                role='combobox'
                aria-label='Search issues'
                aria-autocomplete='list'
                aria-expanded={open}
                aria-controls={listId}
                aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
                placeholder='Search issues or type a key (e.g. TSK-12)'
                style={styles.input}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={onKeyDown}
            />
            <div id={listId}>
                {open && (
                    <div style={styles.popover}>
                        {error && (
                            <div
                                role='alert'
                                style={styles.error}
                            >
                                {'Search failed '}
                                <button
                                    type='button'
                                    onClick={() => run(query)}
                                >
                                    {'Retry'}
                                </button>
                            </div>
                        )}
                        {results && results.length === 0 && <div style={styles.note}>{'No results'}</div>}
                        {results && results.length > 0 && (
                            <ul
                                role='listbox'
                                aria-label='Search results'
                                style={styles.list}
                            >
                                {results.map((issue, i) => {
                                    const project = projects.find((p) => p.id === issue.project_id);
                                    const status = statusName?.(issue);
                                    return (
                                        <li // eslint-disable-line jsx-a11y/click-events-have-key-events
                                            key={issue.id}
                                            id={optionId(i)}
                                            role='option'
                                            aria-selected={i === active}
                                            style={{...styles.option, ...(i === active ? styles.active : {})}}
                                            onMouseDown={(e) => e.preventDefault()}
                                            onClick={() => choose(issue)}
                                        >
                                            <span style={styles.key}>{project ? `${project.identifier}-${issue.number}` : `#${issue.number}`}</span>
                                            <span style={styles.title}>{issue.title}</span>
                                            {project && <span style={styles.meta}>{project.name}</span>}
                                            {status && <span style={styles.meta}>{status}</span>}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

export default IssueSearch;

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {ApiError, getDoc, searchDocs} from '../client';
import {createDoc, createTeamspace, deleteDoc, deleteTeamspace, patchDocMeta, recentIds, renameTeamspace, useDocs} from '../docs_store';
import {sp} from '../style_tokens';
import type {DocMeta} from '../types';

type Props = {
    teamId: string;
    userId: string;
    selectedId: string;
    onSelect: (id: string) => void;
    newTeamspaceSignal?: number; // bumped by the host to open the "new teamspace" input
};

const SEARCH_DEBOUNCE_MS = 250;
const MAX_RECENT_SHOWN = 8;
const UNTITLED = 'Untitled';

const ICON_DOWN = (
    <i
        className='icon icon-chevron-down'
        style={{fontSize: 16}}
    />
);
const ICON_RIGHT = (
    <i
        className='icon icon-chevron-right'
        style={{fontSize: 16}}
    />
);
const ICON_COPY = (
    <i
        className='icon icon-content-copy'
        style={{fontSize: 16}}
    />
);
const ICON_TRASH = (
    <i
        className='icon icon-trash-can-outline'
        style={{fontSize: 16}}
    />
);
const ICON_EDIT = (
    <i
        className='icon icon-pencil-outline'
        style={{fontSize: 16}}
    />
);
const ICON_PLUS = (
    <i
        className='icon icon-plus'
        style={{fontSize: 16}}
    />
);
const ICON_CLOSE = (
    <i
        className='icon icon-close'
        style={{fontSize: 16}}
    />
);

const styles = {
    nav: {width: sp.navigatorWidth, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: sp.space8, background: sp.navBg, color: sp.navText, padding: sp.space12, overflowY: 'auto'},
    heading: {display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontWeight: 600},
    section: {fontSize: sp.fontSize12, textTransform: 'uppercase', opacity: 0.7, margin: `${sp.space8} 0 ${sp.space2}`},
    list: {listStyle: 'none', margin: 0, padding: 0},
    row: {display: 'flex', alignItems: 'center', gap: sp.space2},
    input: {width: '100%', padding: `${sp.space4} ${sp.space8}`, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, background: 'transparent', color: 'inherit'},
    link: {flex: 1, minWidth: 0, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: `${sp.space2} ${sp.space4}`},
    small: {border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: `0 ${sp.space4}`},
    selected: {background: sp.navSelected, borderRadius: sp.radius6},
    dropTarget: {outline: `2px dashed ${sp.primary}`},
    muted: {opacity: 0.7, margin: `${sp.space2} ${sp.space4}`},
    error: {color: sp.errorText, display: 'flex', justifyContent: 'space-between'},
} satisfies Record<string, React.CSSProperties>;

const title = (d: DocMeta) => d.title || UNTITLED;
const byOrder = (a: DocMeta, b: DocMeta) => (a.sort_order - b.sort_order) || a.id.localeCompare(b.id);
const conflict = (err: unknown) => err instanceof ApiError && err.status === 409;
const message = (err: unknown) => (err instanceof Error ? err.message : 'Request failed');

const DocsNav = ({teamId, userId, selectedId, onSelect, newTeamspaceSignal = 0}: Props) => {
    const {teamspaces, docs, starred, teamId: loadedTeam, loaded} = useDocs();
    const [query, setQuery] = useState('');
    const [results, setResults] = useState<DocMeta[] | null>(null);
    const [searchError, setSearchError] = useState('');
    const [open, setOpen] = useState<Record<string, boolean>>({});
    const [error, setError] = useState('');
    const [creatingTs, setCreatingTs] = useState(false);
    const [newTsName, setNewTsName] = useState('');
    const [renaming, setRenaming] = useState<{id: string; name: string} | null>(null);
    const [picker, setPicker] = useState('');
    const [dropOver, setDropOver] = useState('');
    const searchSeq = useRef(0);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const dragId = useRef('');
    const creatingBusy = useRef(false);

    const ready = loaded && loadedTeam === teamId;
    const live = ready ? docs : {};
    const get = (id: string): DocMeta | undefined => (Object.hasOwn(live, id) ? live[id] : undefined);
    const isOpen = (id: string) => (Object.hasOwn(open, id) ? open[id] : !get(id)); // teamspaces start open, docs collapsed
    const setNode = (id: string, value: boolean) => setOpen((o) => ({...o, [id]: value}));

    const children = new Map<string, DocMeta[]>();
    const parentKey = (d: DocMeta) => (d.parent_id && get(d.parent_id) ? d.parent_id : `ts:${d.teamspace_id}`);
    const all = Object.values(live).sort(byOrder);
    for (const d of all) {
        children.set(parentKey(d), [...(children.get(parentKey(d)) ?? []), d]);
    }
    const kids = (id: string) => children.get(id) ?? [];

    // Docs in a parent_id loop (or their own parent) are unreachable from any root: cut the loop and show them at the root.
    const reached = new Set<string>();
    const reach = (id: string) => {
        const stack = [id];
        while (stack.length) {
            kids(stack.pop() as string).forEach((c) => {
                if (!reached.has(c.id)) {
                    reached.add(c.id);
                    stack.push(c.id);
                }
            });
        }
    };
    [...children.keys()].filter((k) => k.startsWith('ts:')).forEach(reach);
    for (const d of all) {
        if (!reached.has(d.id)) {
            const rootKey = `ts:${d.teamspace_id}`;
            children.set(parentKey(d), kids(parentKey(d)).filter((c) => c !== d));
            children.set(rootKey, [...kids(rootKey), d].sort(byOrder));
            reached.add(d.id);
            reach(d.id);
        }
    }

    const subtree = (id: string) => {
        const ids = new Set<string>();
        const walk = (cur: string) => {
            if (!ids.has(cur)) {
                ids.add(cur);
                kids(cur).forEach((c) => walk(c.id));
            }
        };
        walk(id);
        return ids;
    };

    useEffect(() => () => {
        if (timer.current) {
            clearTimeout(timer.current);
        }
    }, []);

    useEffect(() => {
        if (newTeamspaceSignal > 0) {
            setCreatingTs(true);
        }
    }, [newTeamspaceSignal]);

    // The open doc's ancestors expand so it is visible.
    useEffect(() => {
        if (!selectedId || !get(selectedId)) {
            return;
        }
        const ancestors: string[] = [];
        for (let cur = get(selectedId)?.parent_id; cur && get(cur) && !ancestors.includes(cur); cur = get(cur)?.parent_id) {
            ancestors.push(cur);
        }
        if (ancestors.length) {
            setOpen((o) => ({...o, ...Object.fromEntries(ancestors.map((a) => [a, true]))}));
        }
    }, [selectedId, ready]); // eslint-disable-line react-hooks/exhaustive-deps

    const onQuery = (q: string) => {
        setQuery(q);
        searchSeq.current += 1;
        const mine = searchSeq.current;
        if (timer.current) {
            clearTimeout(timer.current);
        }
        setSearchError('');
        if (!q.trim()) {
            setResults(null);
            return;
        }
        timer.current = setTimeout(() => {
            searchDocs(teamId, q.trim()).then((found) => {
                if (mine === searchSeq.current) {
                    setResults(found);
                }
            }).catch((err: unknown) => {
                if (mine === searchSeq.current) {
                    setSearchError(message(err));
                }
            });
        }, SEARCH_DEBOUNCE_MS);
    };

    const run = async (action: () => Promise<void>, on409?: string) => {
        setError('');
        try {
            await action();
        } catch (err) {
            setError(on409 && conflict(err) ? on409 : message(err));
        }
    };

    const submitNewTeamspace = async () => {
        const name = newTsName.trim();
        if (!name || creatingBusy.current) {
            return;
        }
        creatingBusy.current = true;
        setError('');
        try {
            await createTeamspace(teamId, {name});
            setCreatingTs(false);
            setNewTsName('');
        } catch (err) {
            setError(conflict(err) ? 'Name already used' : message(err));
        } finally {
            creatingBusy.current = false;
        }
    };

    const submitRename = async () => {
        const target = renaming;
        const name = target?.name.trim();
        if (!target || !name) {
            return;
        }
        if (name === teamspaces[target.id]?.name) {
            setRenaming(null);
            return;
        }
        setError('');
        try {
            await renameTeamspace(target.id, name);
            setRenaming(null);
        } catch (err) {
            setError(conflict(err) ? 'Name already used' : message(err));
        }
    };

    const newDoc = (tsId: string, parentId?: string) => run(async () => {
        const doc = await createDoc(tsId, parentId ? {title: UNTITLED, parent_id: parentId} : {title: UNTITLED});
        if (parentId) {
            setNode(parentId, true);
        }
        onSelect(doc.id);
    });

    const fromTemplate = (tsId: string, templateId: string) => run(async () => {
        setPicker('');
        const tpl = await getDoc(templateId);
        const doc = await createDoc(tsId, {title: `${title(tpl)} (copy)`, content: tpl.content});
        onSelect(doc.id);
    });

    const removeDoc = (d: DocMeta) => {
        // eslint-disable-next-line no-alert
        if (!window.confirm(`Delete "${title(d)}" and its sub-pages?`)) {
            return;
        }
        const gone = subtree(d.id);
        run(async () => {
            await deleteDoc(d.id);
            if (selectedId && gone.has(selectedId)) {
                onSelect('');
            }
        });
    };

    const removeTeamspace = (id: string, name: string) => {
        // eslint-disable-next-line no-alert
        if (!window.confirm(`Delete teamspace "${name}"?`)) {
            return;
        }
        run(() => deleteTeamspace(id), 'Teamspace is not empty');
    };

    // Drag to reparent within one teamspace; a drop on the doc itself or its own descendant is ignored.
    const move = (parentId: string, tsId: string) => {
        const id = dragId.current;
        dragId.current = '';
        setDropOver('');
        const moved = get(id);
        const sameSpace = parentId === '' || get(parentId)?.teamspace_id === tsId;
        if (!moved || moved.teamspace_id !== tsId || !sameSpace || moved.parent_id === parentId || (parentId && subtree(id).has(parentId))) {
            return;
        }
        run(async () => {
            await patchDocMeta(id, {parent_id: parentId});
            if (parentId) {
                setNode(parentId, true);
            }
        });
    };

    const dropProps = (key: string, parentId: string, tsId: string) => ({
        onDragOver: (e: React.DragEvent) => {
            if (dragId.current) {
                e.preventDefault();
            }
        },
        onDragEnter: () => dragId.current && setDropOver(key),
        onDragLeave: () => setDropOver((cur) => (cur === key ? '' : cur)),
        onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            move(parentId, tsId);
        },
    });

    const focusSibling = (el: HTMLElement, step: number) => {
        const items = Array.from(el.closest('[role=tree]')?.querySelectorAll<HTMLElement>('[role=treeitem]') ?? []);
        items[items.indexOf(el) + step]?.focus();
    };

    const treeKeys = (id: string, hasKids: boolean, activate: () => void) => (e: React.KeyboardEvent<HTMLElement>) => {
        if (e.target !== e.currentTarget) {
            return;
        }
        const el = e.currentTarget;
        const handled = {
            ArrowDown: () => focusSibling(el, 1),
            ArrowUp: () => focusSibling(el, -1),
            ArrowRight: () => hasKids && !isOpen(id) && setNode(id, true),
            ArrowLeft: () => (hasKids && isOpen(id) ? setNode(id, false) : el.parentElement?.closest<HTMLElement>('[role=treeitem]')?.focus()),
            Enter: activate,
        }[e.key];
        if (handled) {
            e.preventDefault();
            e.stopPropagation();
            handled();
        }
    };

    const renderDoc = (d: DocMeta, level: number): React.ReactNode => {
        const sub = kids(d.id);
        const expanded = isOpen(d.id);
        const t = title(d);
        return (
            <li
                key={d.id}
                role='treeitem'
                aria-level={level}
                aria-selected={d.id === selectedId}
                aria-expanded={sub.length ? expanded : undefined}
                tabIndex={0}
                onKeyDown={treeKeys(d.id, sub.length > 0, () => onSelect(d.id))}
            >
                <div
                    draggable={true}
                    style={{...styles.row, paddingLeft: (level - 1) * 14, ...(d.id === selectedId ? styles.selected : {}), ...(dropOver === d.id ? styles.dropTarget : {})}}
                    onDragStart={(e) => {
                        dragId.current = d.id;
                        e.stopPropagation();
                        e.dataTransfer?.setData('text/plain', d.id);
                    }}
                    onDragEnd={() => {
                        dragId.current = '';
                        setDropOver('');
                    }}
                    {...dropProps(d.id, d.id, d.teamspace_id)}
                >
                    {sub.length ? (
                        <button
                            type='button'
                            tabIndex={-1}
                            style={styles.small}
                            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${t}`}
                            onClick={() => setNode(d.id, !expanded)}
                        >
                            {expanded ? ICON_DOWN : ICON_RIGHT}
                        </button>
                    ) : <span style={{width: 20}}/>}
                    <button
                        type='button'
                        tabIndex={-1}
                        style={styles.link}
                        onClick={() => onSelect(d.id)}
                    >
                        {d.is_template ? `${t} (template)` : t}
                    </button>
                    <button
                        type='button'
                        tabIndex={-1}
                        style={styles.small}
                        aria-label={`Add sub-page to ${t}`}
                        onClick={() => newDoc(d.teamspace_id, d.id)}
                    >
                        {ICON_PLUS}
                    </button>
                    <button
                        type='button'
                        tabIndex={-1}
                        style={styles.small}
                        aria-label={`${d.is_template ? 'Unmark' : 'Mark'} ${t} as template`}
                        aria-pressed={d.is_template}
                        onClick={() => run(async () => {
                            await patchDocMeta(d.id, {is_template: !d.is_template});
                        })}
                    >
                        {ICON_COPY}
                    </button>
                    <button
                        type='button'
                        tabIndex={-1}
                        style={styles.small}
                        aria-label={`Delete ${t}`}
                        onClick={() => removeDoc(d)}
                    >
                        {ICON_TRASH}
                    </button>
                </div>
                {sub.length > 0 && expanded && (
                    <ul
                        role='group'
                        style={styles.list}
                    >
                        {sub.map((c) => renderDoc(c, level + 1))}
                    </ul>
                )}
            </li>
        );
    };

    const shown = results?.filter((d) => get(d.id) && Object.hasOwn(teamspaces, d.teamspace_id));
    const templates = Object.values(live).filter((d) => d.is_template).sort(byOrder);
    const starredDocs = [...starred].map(get).filter((d): d is DocMeta => Boolean(d)).sort((a, b) => title(a).localeCompare(title(b)));
    const recentDocs = recentIds(userId, teamId).map(get).filter((d): d is DocMeta => Boolean(d)).slice(0, MAX_RECENT_SHOWN);
    const spaces = ready ? Object.values(teamspaces).filter((s) => s.team_id === teamId).sort((a, b) => a.name.localeCompare(b.name)) : [];

    const quickList = (label: string, list: DocMeta[]) => list.length > 0 && (
        <section aria-label={label}>
            <div style={styles.section}>{label}</div>
            <ul style={styles.list}>
                {list.map((d) => (
                    <li key={d.id}>
                        <button
                            type='button'
                            style={styles.link}
                            onClick={() => onSelect(d.id)}
                        >
                            {title(d)}
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    );

    const renderSpace = (ts: {id: string; name: string}) => {
        const roots = kids(`ts:${ts.id}`);
        const expanded = isOpen(ts.id);
        return (
            <li
                key={ts.id}
                role='treeitem'
                aria-level={1}
                aria-selected={false}
                aria-expanded={expanded}
                tabIndex={0}
                onKeyDown={treeKeys(ts.id, true, () => setNode(ts.id, !expanded))}
            >
                <div
                    style={{...styles.row, fontWeight: 600, ...(dropOver === ts.id ? styles.dropTarget : {})}}
                    {...dropProps(ts.id, '', ts.id)}
                >
                    <button
                        type='button'
                        tabIndex={-1}
                        style={styles.small}
                        aria-label={`${expanded ? 'Collapse' : 'Expand'} ${ts.name}`}
                        onClick={() => setNode(ts.id, !expanded)}
                    >
                        {expanded ? ICON_DOWN : ICON_RIGHT}
                    </button>
                    {renaming?.id === ts.id ? (
                        <input
                            style={styles.input}
                            aria-label={`Rename ${ts.name}`}
                            value={renaming.name}
                            autoFocus={true}
                            onChange={(e) => setRenaming({id: ts.id, name: e.target.value})}
                            onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === 'Enter') {
                                    submitRename();
                                } else if (e.key === 'Escape') {
                                    setRenaming(null);
                                }
                            }}
                        />
                    ) : <span style={{...styles.link, cursor: 'default'}}>{ts.name}</span>}
                    <button
                        type='button'
                        tabIndex={-1}
                        style={styles.small}
                        aria-label={`New doc in ${ts.name}`}
                        onClick={() => newDoc(ts.id)}
                    >
                        {ICON_PLUS}
                    </button>
                    <button
                        type='button'
                        tabIndex={-1}
                        style={styles.small}
                        aria-label={`New from template in ${ts.name}`}
                        aria-expanded={picker === ts.id}
                        onClick={() => setPicker(picker === ts.id ? '' : ts.id)}
                    >
                        {ICON_COPY}
                    </button>
                    <button
                        type='button'
                        tabIndex={-1}
                        style={styles.small}
                        aria-label={`Rename ${ts.name}`}
                        onClick={() => setRenaming({id: ts.id, name: ts.name})}
                    >
                        {ICON_EDIT}
                    </button>
                    <button
                        type='button'
                        tabIndex={-1}
                        style={styles.small}
                        aria-label={`Delete teamspace ${ts.name}`}
                        onClick={() => removeTeamspace(ts.id, ts.name)}
                    >
                        {ICON_TRASH}
                    </button>
                </div>
                {picker === ts.id && (
                    <ul
                        style={styles.list}
                        aria-label='Templates'
                    >
                        {templates.length === 0 && <li style={styles.muted}>{'No templates yet'}</li>}
                        {templates.map((tpl) => (
                            <li key={tpl.id}>
                                <button
                                    type='button'
                                    style={styles.link}
                                    onClick={() => fromTemplate(ts.id, tpl.id)}
                                >
                                    {title(tpl)}
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
                {expanded && (
                    <ul
                        role='group'
                        style={styles.list}
                    >
                        {roots.map((d) => renderDoc(d, 2))}
                    </ul>
                )}
            </li>
        );
    };

    return (
        <nav
            style={styles.nav}
            aria-label='Documents'
        >
            <div style={styles.heading}>
                <span>{'Documents'}</span>
                <button
                    type='button'
                    style={styles.small}
                    onClick={() => setCreatingTs(true)}
                >
                    {'New teamspace'}
                </button>
            </div>
            <input
                style={styles.input}
                type='search'
                aria-label='Search documents'
                placeholder='Search documents'
                value={query}
                onChange={(e) => onQuery(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                        onQuery('');
                    }
                }}
            />
            {error && (
                <div
                    role='alert'
                    style={styles.error}
                >
                    {error}
                    <button
                        type='button'
                        style={styles.small}
                        aria-label='Dismiss'
                        onClick={() => setError('')}
                    >
                        {ICON_CLOSE}
                    </button>
                </div>
            )}
            {creatingTs && (
                <input
                    style={styles.input}
                    aria-label='New teamspace name'
                    placeholder='Teamspace name'
                    value={newTsName}
                    autoFocus={true}
                    onChange={(e) => setNewTsName(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            submitNewTeamspace();
                        } else if (e.key === 'Escape') {
                            setCreatingTs(false);
                            setNewTsName('');
                        }
                    }}
                />
            )}
            {results === null && !searchError ? (
                <>
                    {quickList('Starred', starredDocs)}
                    {quickList('Recent', recentDocs)}
                    <div style={styles.section}>{'Teamspaces'}</div>
                    <ul
                        role='tree'
                        aria-label='Teamspaces'
                        style={styles.list}
                    >
                        {spaces.map(renderSpace)}
                    </ul>
                </>
            ) : (
                <section aria-label='Search results'>
                    {searchError && <div role='alert'>{searchError}</div>}
                    {shown?.length === 0 && <p style={styles.muted}>{'No matches'}</p>}
                    <ul style={styles.list}>
                        {(shown ?? []).map((d) => (
                            <li key={d.id}>
                                <button
                                    type='button'
                                    style={styles.link}
                                    onClick={() => onSelect(d.id)}
                                >
                                    {title(d)}
                                </button>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </nav>
    );
};

export default DocsNav;

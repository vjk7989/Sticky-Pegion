// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useId, useRef, useState} from 'react';

import {onLinkClick} from './backlinks';
import {useHostSelector} from './tracker_main';

import {getDocBacklinks, getDocVersion, listDocVersions} from '../client';
import {addComment, editComment, loadComments, removeComment, useDocs} from '../docs_store';
import {sp} from '../style_tokens';
import type {DocComment, DocVersion, DocVersionMeta} from '../types';

export type AsideTab = 'comments' | 'history' | 'links';

type Props = {
    docId: string;
    teamName: string;
    currentUserId: string;
    tab: AsideTab;
    onTab: (tab: AsideTab) => void;
    onClose: () => void;
    onRestore: (version: DocVersion) => void;
};

const MAX_COMMENT = 4000;
const NEAR_LIMIT = 3800;
const TABS: Array<[AsideTab, string]> = [['comments', 'Comments'], ['history', 'History'], ['links', 'Links']];

const ICON_CLOSE = (
    <i
        className='icon icon-close'
        style={{fontSize: 16}}
    />
);

const styles = {
    aside: {width: 360, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: sp.space12, padding: sp.space16, overflowY: 'auto', borderLeft: `1px solid ${sp.divider}`, background: sp.panelBg, color: sp.text},
    top: {display: 'flex', alignItems: 'center', justifyContent: 'space-between'},
    tabs: {display: 'flex', gap: sp.space4},
    tab: {padding: `${sp.space4} 10px`, borderRadius: sp.radius4, border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer'},
    close: {border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: sp.fontSize18},
    col: {display: 'flex', flexDirection: 'column', gap: sp.space12},
    list: {listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: sp.space8},
    message: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'},
    textarea: {minHeight: 60, padding: sp.space8, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, background: 'transparent', color: 'inherit', font: 'inherit'},
    button: {padding: `${sp.space4} 10px`, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, background: 'transparent', color: 'inherit', cursor: 'pointer'},
    row: {display: 'flex', gap: sp.space8, alignItems: 'center'},
    link: {color: sp.link, textDecoration: 'none'},
    error: {color: sp.errorText, fontSize: sp.fontSize12},
    muted: {opacity: 0.7, fontSize: sp.fontSize12},
} satisfies Record<string, React.CSSProperties>;

type Profiles = Record<string, {username?: string; nickname?: string}>;
const NONE = {};

const len = (t: string) => [...t.trim()].length;
const when = (ms: number) => new Date(ms).toLocaleString();

// Text of a ProseMirror JSON document: text nodes joined, block nodes separated by newlines.
export function docText(node: unknown): string {
    const n = node as {text?: string; content?: unknown[]} | null;
    if (!n || typeof n !== 'object') {
        return '';
    }
    if (typeof n.text === 'string') {
        return n.text;
    }
    if (!Array.isArray(n.content)) {
        return '';
    }
    const typeOf = (c: unknown) => (c as {type?: string} | null)?.type;
    const inline = n.content.every((c) => typeOf(c) === 'text' || typeOf(c) === 'hardBreak');
    return n.content.map((c) => (typeOf(c) === 'hardBreak' ? '\n' : docText(c))).join(inline ? '' : '\n');
}

const errMsg = (e: unknown, fallback: string) => (e instanceof Error && e.message) || fallback;

const DocAside = ({docId, teamName, currentUserId, tab, onTab, onClose, onRestore}: Props) => {
    const profiles = useHostSelector((s) => (s as {entities?: {users?: {profiles?: Profiles}}})?.entities?.users?.profiles ?? NONE) as Profiles;
    const name = (id: string) => profiles[id]?.nickname || profiles[id]?.username || id;
    const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
    const uid = useId();
    const tabId = (id: string) => `${uid}-tab-${id}`;
    const panelId = `${uid}-panel`;

    const onTabKey = (e: React.KeyboardEvent) => {
        const i = TABS.findIndex(([id]) => id === tab);
        let j = -1;
        if (e.key === 'ArrowRight') {
            j = (i + 1) % TABS.length;
        } else if (e.key === 'ArrowLeft') {
            j = ((i + TABS.length) - 1) % TABS.length;
        } else if (e.key === 'Home') {
            j = 0;
        } else if (e.key === 'End') {
            j = TABS.length - 1;
        }
        if (j < 0) {
            return;
        }
        e.preventDefault();
        const next = TABS[j][0];
        onTab(next);
        tabRefs.current[next]?.focus();
    };

    return (
        <aside
            aria-label='Document panel'
            style={styles.aside}
        >
            <div style={styles.top}>
                <div
                    role='tablist'
                    aria-label='Document panel tabs'
                    style={styles.tabs}
                    onKeyDown={onTabKey}
                >
                    {TABS.map(([id, label]) => (
                        <button
                            key={id}
                            id={tabId(id)}
                            aria-controls={panelId}
                            ref={(el) => {
                                tabRefs.current[id] = el;
                            }}
                            type='button'
                            role='tab'
                            aria-selected={tab === id}
                            tabIndex={tab === id ? 0 : -1}
                            style={{...styles.tab, fontWeight: tab === id ? 700 : 400, borderBottom: tab === id ? `2px solid ${sp.primary}` : '2px solid transparent'}}
                            onClick={() => onTab(id)}
                        >
                            {label}
                        </button>
                    ))}
                </div>
                <button
                    type='button'
                    aria-label='Close'
                    style={styles.close}
                    onClick={onClose}
                >
                    {ICON_CLOSE}
                </button>
            </div>
            <div
                role='tabpanel'
                id={panelId}
                aria-labelledby={tabId(tab)}
            >
                {tab === 'comments' && (
                    <CommentsTab
                        key={docId}
                        docId={docId}
                        currentUserId={currentUserId}
                        name={name}
                    />
                )}
                {tab === 'history' && (
                    <HistoryTab
                        docId={docId}
                        name={name}
                        onRestore={onRestore}
                    />
                )}
                {tab === 'links' && (
                    <LinksTab
                        docId={docId}
                        teamName={teamName}
                    />
                )}
            </div>
        </aside>
    );
};

type NameFn = (id: string) => string;

const CommentsTab = ({docId, currentUserId, name}: {docId: string; currentUserId: string; name: NameFn}) => {
    const comments = useDocs().comments[docId];
    const [loadError, setLoadError] = useState('');
    const [draft, setDraft] = useState('');
    const [error, setError] = useState('');
    const [editing, setEditing] = useState<{id: string; text: string} | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        setLoadError('');
        setDraft('');
        setError('');
        setEditing(null);
        loadComments(docId).catch((e) => setLoadError(errMsg(e, 'Could not load comments.')));
    }, [docId]);

    useEffect(() => {
        setEditing(null);
    }, [currentUserId]);

    const run = async (fn: () => Promise<unknown>, onOk?: () => void) => {
        setBusy(true);
        setError('');
        try {
            await fn();
            onOk?.();
        } catch (e) {
            setError(errMsg(e, 'Something went wrong.'));
        } finally {
            setBusy(false);
        }
    };

    const send = () => {
        const text = draft.trim();
        if (busy || !text || len(draft) > MAX_COMMENT) {
            return;
        }
        run(() => addComment(docId, text), () => setDraft(''));
    };

    const save = () => {
        const text = editing?.text.trim();
        if (busy || !editing || !text || len(editing.text) > MAX_COMMENT) {
            return;
        }
        if (text === comments?.find((c) => c.id === editing.id)?.message.trim()) {
            setEditing(null);
            return;
        }
        run(() => editComment(docId, editing.id, text), () => setEditing(null));
    };

    const remove = (c: DocComment) => {
        // eslint-disable-next-line no-alert
        if (window.confirm('Delete this comment?')) {
            run(() => removeComment(docId, c.id));
        }
    };

    const count = len(draft);
    const tooLong = count > MAX_COMMENT;
    return (
        <div style={styles.col}>
            {loadError && (
                <div
                    role='alert'
                    style={styles.error}
                >
                    {loadError}
                </div>
            )}
            {comments && comments.length === 0 && !loadError && <div style={styles.muted}>{'No comments yet'}</div>}
            <ul
                aria-label='Comments'
                style={styles.list}
            >
                {(comments ?? []).map((c) => (
                    <li key={c.id}>
                        <div style={styles.muted}>{`${name(c.user_id)} · ${when(c.create_at)}${c.update_at > c.create_at ? ' (edited)' : ''}`}</div>
                        {editing?.id === c.id ? (
                            <div style={{display: 'flex', flexDirection: 'column', gap: sp.space4}}>
                                <textarea
                                    aria-label='Edit comment'
                                    style={styles.textarea}
                                    value={editing.text}
                                    autoFocus={true}
                                    onChange={(e) => setEditing({id: c.id, text: e.target.value})}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Escape') {
                                            e.stopPropagation();
                                            setEditing(null);
                                        } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                            e.preventDefault();
                                            save();
                                        }
                                    }}
                                />
                                <div style={styles.row}>
                                    <button
                                        type='button'
                                        style={styles.button}
                                        disabled={busy || !editing.text.trim() || len(editing.text) > MAX_COMMENT}
                                        onClick={save}
                                    >
                                        {'Save'}
                                    </button>
                                    <button
                                        type='button'
                                        style={styles.button}
                                        onClick={() => setEditing(null)}
                                    >
                                        {'Cancel'}
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div style={styles.message}>{c.message}</div>
                        )}
                        {c.user_id === currentUserId && editing?.id !== c.id && (
                            <div style={styles.row}>
                                <button
                                    type='button'
                                    style={styles.button}
                                    onClick={() => setEditing({id: c.id, text: c.message})}
                                >
                                    {'Edit'}
                                </button>
                                <button
                                    type='button'
                                    style={{...styles.button, color: sp.errorText}}
                                    disabled={busy}
                                    onClick={() => remove(c)}
                                >
                                    {'Delete'}
                                </button>
                            </div>
                        )}
                    </li>
                ))}
            </ul>
            {error && (
                <div
                    role='alert'
                    style={styles.error}
                >
                    {error}
                </div>
            )}
            <textarea
                aria-label='New comment'
                placeholder='Add a comment'
                style={styles.textarea}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        send();
                    }
                }}
            />
            <div style={styles.row}>
                <button
                    type='button'
                    style={styles.button}
                    disabled={busy || !draft.trim() || tooLong}
                    onClick={send}
                >
                    {'Send'}
                </button>
                {count >= NEAR_LIMIT && (
                    <span style={tooLong ? styles.error : styles.muted}>{`${count}/${MAX_COMMENT}`}</span>
                )}
            </div>
        </div>
    );
};

const HistoryTab = ({docId, name, onRestore}: {docId: string; name: NameFn; onRestore: (v: DocVersion) => void}) => {
    const [versions, setVersions] = useState<DocVersionMeta[] | null>(null);
    const [error, setError] = useState('');
    const [selected, setSelected] = useState<DocVersion | null>(null);
    const pick = useRef(0);

    useEffect(() => {
        let cancelled = false;
        pick.current++;
        setVersions(null);
        setError('');
        setSelected(null);
        listDocVersions(docId).then((v) => {
            if (!cancelled) {
                setVersions(Array.isArray(v) ? v.slice(0, 50) : []);
            }
        }).catch((e) => {
            if (!cancelled) {
                setError(errMsg(e, 'Could not load history.'));
            }
        });
        return () => {
            cancelled = true;
            pick.current++;
        };
    }, [docId]);

    const open = (v: DocVersionMeta) => {
        const token = ++pick.current;
        setError('');
        getDocVersion(docId, v.id).then((full) => {
            if (pick.current === token) {
                setSelected(full);
            }
        }).catch((e) => {
            if (pick.current === token) {
                setError(errMsg(e, 'Could not load this version.'));
            }
        });
    };

    return (
        <div style={styles.col}>
            {error && (
                <div
                    role='alert'
                    style={styles.error}
                >
                    {error}
                </div>
            )}
            {versions && versions.length === 0 && !error && <div style={styles.muted}>{'No earlier versions'}</div>}
            <ul
                aria-label='Versions'
                style={styles.list}
            >
                {(versions ?? []).map((v) => (
                    <li key={v.id}>
                        <button
                            type='button'
                            aria-pressed={selected?.id === v.id}
                            style={{...styles.button, width: '100%', textAlign: 'left'}}
                            onClick={() => open(v)}
                        >
                            <div>{v.title?.trim() || 'Untitled'}</div>
                            <div style={styles.muted}>{`${when(v.create_at)} · ${name(v.created_by)}`}</div>
                        </button>
                    </li>
                ))}
            </ul>
            {selected && (
                <section aria-label='Version preview'>
                    <h4 style={{margin: `0 0 ${sp.space4}`}}>{selected.title?.trim() || 'Untitled'}</h4>
                    <div
                        data-testid='version-preview'
                        style={styles.message}
                    >
                        {docText(selected.content)}
                    </div>
                    <button
                        type='button'
                        style={{...styles.button, marginTop: sp.space8}}
                        onClick={() => onRestore(selected)}
                    >
                        {'Restore this version'}
                    </button>
                </section>
            )}
        </div>
    );
};

const LinksTab = ({docId, teamName}: {docId: string; teamName: string}) => {
    const [links, setLinks] = useState<Array<{doc_id: string; title: string}> | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        let cancelled = false;
        setLinks(null);
        setError('');
        getDocBacklinks(docId).then((l) => {
            if (!cancelled) {
                setLinks((Array.isArray(l) ? l : []).flatMap((b) => (b.kind === 'doc' ? [{doc_id: b.doc_id, title: b.title}] : [])));
            }
        }).catch((e) => {
            if (!cancelled) {
                setError(errMsg(e, 'Could not load links.'));
            }
        });
        return () => {
            cancelled = true;
        };
    }, [docId]);

    return (
        <div style={styles.col}>
            {error && (
                <div
                    role='alert'
                    style={styles.error}
                >
                    {error}
                </div>
            )}
            {links && links.length === 0 && !error && <div style={styles.muted}>{'No documents link here'}</div>}
            <ul
                aria-label='Linked from'
                style={styles.list}
            >
                {(links ?? []).map((l, i) => {
                    const title = l.title?.trim() || 'Untitled';
                    const href = l.doc_id ? `/${encodeURIComponent(teamName)}/docs?doc=${encodeURIComponent(l.doc_id)}` : '';
                    return (
                        // eslint-disable-next-line react/no-array-index-key
                        <li key={`${i}:${l.doc_id}`}>
                            {href ? (
                                <a
                                    href={href}
                                    style={styles.link}
                                    onClick={(e) => onLinkClick(e, href)}
                                >
                                    {title}
                                </a>
                            ) : title}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
};

export default DocAside;

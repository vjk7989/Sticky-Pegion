// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {TaskItem, TaskList} from '@tiptap/extension-list';
import Placeholder from '@tiptap/extension-placeholder';
import type {Editor} from '@tiptap/react';
import {EditorContent, useEditor, useEditorState} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import React, {useCallback, useEffect, useRef, useState} from 'react';

import DocLinkPicker from './doc_link_picker';
import type {LinkChoice} from './doc_link_picker';

import {ApiError, getDoc, patchDoc} from '../client';
import {applyDocSaved, getDocs, recordRecent, toggleStar, useDocs} from '../docs_store';
import {sp} from '../style_tokens';
import type {Doc, DocMeta} from '../types';

type Props = {
    docId: string;
    teamId: string;
    teamName: string;
    userId: string;
    onToggleAside: (tab: 'comments' | 'history' | 'links') => void;
};

type SaveState = 'saved' | 'saving' | 'unsaved' | 'conflict';
type Status = 'loading' | 'ready' | 'notfound' | 'error';

const AUTOSAVE_MS = 1000;
const TAB_NAMES = {comments: 'Comments', history: 'History', links: 'Links'};

const SAVE_TEXT: Record<SaveState, string> = {saved: 'Saved', saving: 'Saving…', unsaved: 'Unsaved', conflict: 'Conflict'};

const EDITOR_CSS = `
.wb-doc-editor .ProseMirror { outline: none; min-height: 320px; line-height: 1.6; }
.wb-doc-editor .ProseMirror p.is-editor-empty:first-child::before { content: attr(data-placeholder); float: left; height: 0; pointer-events: none; opacity: 0.5; }
.wb-doc-editor .ProseMirror ul[data-type="taskList"] { list-style: none; padding-left: ${sp.space4}; }
.wb-doc-editor .ProseMirror ul[data-type="taskList"] li { display: flex; gap: ${sp.space8}; align-items: flex-start; }
.wb-doc-editor .ProseMirror ul[data-type="taskList"] li > label { margin-top: 3px; }
.wb-doc-editor .ProseMirror blockquote { margin: ${sp.space8} 0; padding-left: ${sp.space12}; border-left: 3px solid ${sp.border}; }
.wb-doc-editor .ProseMirror pre { padding: ${sp.space8} ${sp.space12}; border-radius: ${sp.radius4}; background: ${sp.selected}; overflow-x: auto; }
.wb-doc-editor .ProseMirror code { padding: 0 ${sp.space4}; border-radius: 3px; background: ${sp.selected}; }
.wb-doc-editor .ProseMirror pre code { padding: 0; background: transparent; }
.wb-doc-editor .ProseMirror a { color: ${sp.link}; text-decoration: underline; cursor: pointer; }
`;

const styles = {
    root: {position: 'relative', height: '100%', overflowY: 'auto', background: sp.panelBg, color: sp.text},
    column: {maxWidth: 800, margin: '0 auto', padding: `${sp.space24} 32px`},
    header: {display: 'flex', alignItems: 'center', gap: sp.space8, flexWrap: 'wrap', marginBottom: sp.space12},
    crumbs: {flex: 1, minWidth: 0, fontSize: sp.fontSize12, color: sp.textSecondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
    status: {fontSize: sp.fontSize12, opacity: 0.7},
    button: {padding: `${sp.space2} ${sp.space8}`, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, background: 'transparent', color: 'inherit', cursor: 'pointer'},
    pressed: {background: sp.navHover, fontWeight: 600},
    title: {width: '100%', fontSize: sp.fontSize20, fontWeight: 600, border: 'none', outline: 'none', background: 'transparent', color: 'inherit', padding: `${sp.space4} 0`, marginBottom: sp.space8},
    toolbar: {display: 'flex', flexWrap: 'wrap', gap: sp.space4, marginBottom: sp.space12, position: 'sticky', top: 0, background: sp.panelBg, zIndex: 5},
    bannerButton: {border: `1px solid ${sp.onWarning}`},
    banner: {display: 'flex', alignItems: 'center', gap: sp.space8, padding: `${sp.space8} ${sp.space12}`, marginBottom: sp.space12, borderRadius: sp.radius4, background: sp.warning, color: sp.onWarning},
    error: {color: sp.errorText, fontSize: sp.fontSize12},
    muted: {opacity: 0.7},
} satisfies Record<string, React.CSSProperties>;

type Command = (e: Editor) => void;
type ToolDef = {id: string; label: string; text: string; active: (e: Editor) => boolean; run: Command};

const TOOLS: ToolDef[] = [
    {id: 'bold', label: 'Bold', text: 'B', active: (e) => e.isActive('bold'), run: (e) => e.chain().focus().toggleBold().run()},
    {id: 'italic', label: 'Italic', text: 'I', active: (e) => e.isActive('italic'), run: (e) => e.chain().focus().toggleItalic().run()},
    {id: 'strike', label: 'Strikethrough', text: 'S', active: (e) => e.isActive('strike'), run: (e) => e.chain().focus().toggleStrike().run()},
    {id: 'code', label: 'Code', text: '<>', active: (e) => e.isActive('code'), run: (e) => e.chain().focus().toggleCode().run()},
    {id: 'h1', label: 'Heading 1', text: 'H1', active: (e) => e.isActive('heading', {level: 1}), run: (e) => e.chain().focus().toggleHeading({level: 1}).run()},
    {id: 'h2', label: 'Heading 2', text: 'H2', active: (e) => e.isActive('heading', {level: 2}), run: (e) => e.chain().focus().toggleHeading({level: 2}).run()},
    {id: 'h3', label: 'Heading 3', text: 'H3', active: (e) => e.isActive('heading', {level: 3}), run: (e) => e.chain().focus().toggleHeading({level: 3}).run()},
    {id: 'bullet', label: 'Bullet list', text: '• List', active: (e) => e.isActive('bulletList'), run: (e) => e.chain().focus().toggleBulletList().run()},
    {id: 'ordered', label: 'Numbered list', text: '1. List', active: (e) => e.isActive('orderedList'), run: (e) => e.chain().focus().toggleOrderedList().run()},
    {id: 'task', label: 'Task list', text: '☑ Tasks', active: (e) => e.isActive('taskList'), run: (e) => e.chain().focus().toggleTaskList().run()},
    {id: 'quote', label: 'Quote', text: '❝', active: (e) => e.isActive('blockquote'), run: (e) => e.chain().focus().toggleBlockquote().run()},
    {id: 'codeblock', label: 'Code block', text: '{ }', active: (e) => e.isActive('codeBlock'), run: (e) => e.chain().focus().toggleCodeBlock().run()},
];

type BrowserHistory = {push?: (path: string) => void};

// An in-app link inside the editor navigates through the host router instead of reloading the page.
function openInApp(e: React.MouseEvent) {
    const anchor = (e.target as HTMLElement).closest?.('a');
    const href = anchor?.getAttribute('href') ?? '';

    // Protocol-relative ("//host") and backslash forms are external, whatever the browser makes of them.
    if (!href.startsWith('/') || href.startsWith('//') || href.startsWith('/\\') || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
    }
    e.preventDefault();
    const history = (window as unknown as {WebappUtils?: {browserHistory?: BrowserHistory}}).WebappUtils?.browserHistory;
    try {
        if (typeof history?.push !== 'function') {
            throw new Error('no host history');
        }
        history.push(href);
    } catch {
        window.location.assign(href);
    }
}

const toMeta = (doc: Doc): DocMeta => {
    const {content, ...meta} = doc; // eslint-disable-line @typescript-eslint/no-unused-vars
    return meta;
};

// One per open doc. A session keeps running (an in-flight save, then its queued edits) after the editor
// has moved on to another doc or unmounted, so it captures everything it needs by itself.
type Session = {
    id: string;
    base: number;
    title: string;
    content?: unknown; // snapshot of the body, taken when the session is detached from the editor
    dirty: {title: boolean; content: boolean};
    inflight: boolean;
    conflict: boolean;
    loaded: boolean;
    detached: boolean; // the editor no longer shows this doc: no UI updates, body comes from `content`
    dead: boolean; // the doc was deleted remotely: nothing more is saved
    timer: ReturnType<typeof setTimeout> | null;
};

const newSession = (id: string): Session => ({id, base: 0, title: '', dirty: {title: false, content: false}, inflight: false, conflict: false, loaded: false, detached: false, dead: false, timer: null});

const DocEditor = ({docId, teamId, teamName, userId, onToggleAside}: Props) => {
    const {docs, teamspaces, starred, error: storeError} = useDocs();
    const [status, setStatus] = useState<Status>('loading');
    const [loadError, setLoadError] = useState('');
    const [title, setTitle] = useState('');
    const [save, setSave] = useState<SaveState>('saved');
    const [conflict, setConflict] = useState(false);
    const [saveError, setSaveError] = useState('');
    const [picking, setPicking] = useState(false);
    const [deleted, setDeleted] = useState(false);

    const session = useRef<Session>({...newSession(docId), detached: true});
    const editorRef = useRef<Editor | null>(null);
    const loadSeq = useRef(0);
    const metaSeenFor = useRef(''); // the doc id whose meta this editor has seen in the store
    const hasDirty = (s: Session) => s.dirty.title || s.dirty.content;

    // UI updates only for the doc the editor currently shows.
    const live = (s: Session) => s === session.current && !s.detached;

    const clearTimer = (s: Session) => {
        if (s.timer) {
            clearTimeout(s.timer);
            s.timer = null;
        }
    };

    const setConflictState = useCallback((s: Session, on: boolean) => {
        s.conflict = on;
        if (live(s)) {
            setConflict(on);
            if (on) {
                setSave('conflict');
            }
        }
    }, []);

    // Puts a server copy into the editor and title without marking anything dirty.
    const applyServerDoc = useCallback((s: Session, doc: Doc) => {
        clearTimer(s);
        s.base = doc.version;
        s.title = doc.title;
        s.dirty = {title: false, content: false};
        setTitle(doc.title);
        editorRef.current?.commands.setContent((doc.content ?? '') as never, {emitUpdate: false});
        setConflictState(s, false);
        setSaveError('');
        setSave('saved');
        applyDocSaved(toMeta(doc));
    }, [setConflictState]);

    // Another user saved a newer version: reload when clean, show the banner when there are unsaved edits.
    const checkRemote = useCallback((s: Session) => {
        const meta = getDocs().docs[s.id];
        if (!live(s) || s.dead || !s.loaded || s.conflict || s.inflight || !meta || meta.version <= s.base) {
            return; // an in-flight save re-checks when it returns
        }
        if (hasDirty(s)) {
            setConflictState(s, true);
            return;
        }
        getDoc(s.id).then((doc) => {
            if (live(s) && !s.dead && !hasDirty(s) && !s.inflight && doc.version > s.base) {
                applyServerDoc(s, doc);
            }
        }).catch(() => {});
    }, [applyServerDoc, setConflictState]);

    const runSave = useCallback((s: Session) => {
        if (s.inflight || s.conflict || s.dead || !s.loaded || !hasDirty(s)) {
            return;
        }
        clearTimer(s);
        const sent = {...s.dirty};
        const patch: {base_version: number; title?: string; content?: unknown} = {base_version: s.base};
        if (sent.title) {
            patch.title = s.title;
        }
        if (sent.content) {
            const editor = editorRef.current;
            if (s.detached) {
                patch.content = s.content;
            } else if (editor && !editor.isDestroyed) {
                patch.content = editor.getJSON();
            } else {
                sent.content = false;
            }
        }
        if (!sent.title && !sent.content) {
            return;
        }
        s.dirty = {title: s.dirty.title && !sent.title, content: s.dirty.content && !sent.content};
        s.inflight = true;
        if (live(s)) {
            setSave('saving');
        }
        patchDoc(s.id, patch).then((doc) => {
            s.inflight = false;
            s.base = doc.version; // before applyDocSaved, so our own bump is not seen as remote
            applyDocSaved(toMeta(doc));
            if (live(s)) {
                setSaveError('');
            }
            if (hasDirty(s)) {
                runSave(s); // edits queued during the save, with the new base version
            } else if (live(s)) {
                setSave('saved');
                checkRemote(s);
            }
        }).catch((err: Error) => {
            s.inflight = false;
            s.dirty = {title: s.dirty.title || sent.title, content: s.dirty.content || sent.content};
            if (!live(s)) {
                return;
            }
            if (err instanceof ApiError && err.status === 409) {
                setConflictState(s, true);
            } else {
                setSaveError(err.message);
                setSave('unsaved');
            }
        });
    }, [checkRemote, setConflictState]);

    const schedule = useCallback(() => {
        const s = session.current;
        setSave('unsaved');
        clearTimer(s);
        s.timer = setTimeout(() => runSave(s), AUTOSAVE_MS);
    }, [runSave]);

    const editor = useEditor({
        extensions: [
            StarterKit.configure({link: {openOnClick: false}}),
            TaskList,
            TaskItem.configure({nested: true}),
            Placeholder.configure({placeholder: 'Start writing…'}),
        ],
        content: '',
        editorProps: {attributes: {role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Document body'}},
        onUpdate: () => {
            session.current.dirty.content = true;
            schedule();
        },
        onBlur: () => runSave(session.current),
    });
    editorRef.current = editor;

    // Load (or switch to) a doc. The cleanup detaches the previous session: it snapshots the body and
    // flushes; an in-flight save keeps going and sends what was queued behind it when it returns.
    useEffect(() => {
        const s = newSession(docId);
        session.current = s;
        loadSeq.current += 1;
        const mine = loadSeq.current;
        setDeleted(false);
        setStatus('loading');
        setConflictState(s, false);
        setLoadError('');
        getDoc(docId).then((doc) => {
            if (mine !== loadSeq.current) {
                return;
            }
            applyServerDoc(s, doc);
            s.loaded = true;
            setStatus('ready');
            recordRecent(userId, teamId, docId);
            checkRemote(s);
        }).catch((err: Error) => {
            if (mine === loadSeq.current) {
                if (err instanceof ApiError && err.status === 404) {
                    setStatus('notfound');
                } else {
                    setLoadError(err.message);
                    setStatus('error');
                }
            }
        });
        return () => {
            const ed = editorRef.current;
            if (s.dirty.content && ed && !ed.isDestroyed) {
                s.content = ed.getJSON();
            }
            s.detached = true;
            clearTimer(s);
            runSave(s);
        };
    }, [docId]); // eslint-disable-line react-hooks/exhaustive-deps

    // The store meta moved ahead of what this editor holds.
    const meta = docs[docId];
    const metaVersion = meta?.version ?? 0;
    useEffect(() => {
        checkRemote(session.current);
    }, [metaVersion, checkRemote]);

    // The open doc vanished from the store (deleted remotely): stop saving and say so.
    if (meta) {
        metaSeenFor.current = docId;
    }
    const gone = metaSeenFor.current === docId && !meta;
    useEffect(() => {
        if (gone) {
            const s = session.current;
            s.dead = true;
            s.dirty = {title: false, content: false};
            clearTimer(s);
            setDeleted(true);
        }
    }, [gone]);

    const active = useEditorState({
        editor,
        selector: ({editor: e}) => Object.fromEntries([...TOOLS.map((t) => [t.id, Boolean(e && t.active(e))]), ['link', Boolean(e?.isActive('link'))]]) as Record<string, boolean>,
    });

    const keepMine = async () => {
        const s = session.current;
        try {
            let version = getDocs().docs[s.id]?.version ?? 0;
            if (version <= s.base) {
                version = (await getDoc(s.id)).version;
            }
            if (!live(s)) {
                return;
            }
            s.base = version;
            s.dirty = {title: true, content: true};
            setConflictState(s, false);
            runSave(s);
        } catch (err) {
            setSaveError(err instanceof Error ? err.message : 'Could not reload the document.');
        }
    };

    const loadLatest = async () => {
        const s = session.current;
        try {
            const doc = await getDoc(s.id);
            if (live(s)) {
                applyServerDoc(s, doc);
            }
        } catch (err) {
            setSaveError(err instanceof Error ? err.message : 'Could not reload the document.');
        }
    };

    const insertLink = (choice: LinkChoice) => {
        setPicking(false);
        if (!editor) {
            return;
        }
        const {from, to} = editor.state.selection;
        if (from === to) {
            editor.chain().focus().insertContent({type: 'text', text: choice.text, marks: [{type: 'link', attrs: {href: choice.href}}]}).run();
        } else {
            editor.chain().focus().setLink({href: choice.href}).run();
        }
    };

    if (deleted || gone) {
        return <div style={{...styles.column, ...styles.muted}}>{'This document was deleted.'}</div>;
    }

    if (status === 'notfound') {
        return <div style={{...styles.column, ...styles.muted}}>{'Document not found'}</div>;
    }
    if (status === 'error') {
        return <div style={styles.column}><div role='alert'>{loadError}</div></div>;
    }

    const trail: string[] = [];
    const seen = new Set<string>();
    for (let cur = meta?.parent_id ? docs[meta.parent_id] : undefined; cur && !seen.has(cur.id) && seen.size < 10; cur = cur.parent_id ? docs[cur.parent_id] : undefined) {
        seen.add(cur.id);
        trail.unshift(cur.title || 'Untitled');
    }
    const crumbs = [meta ? teamspaces[meta.teamspace_id]?.name : undefined, ...trail, title || 'Untitled'].filter((c): c is string => Boolean(c));
    const isStarred = starred.has(docId);

    return (
        <div
            className='wb-doc-editor'
            style={styles.root}
        >
            <style>{EDITOR_CSS}</style>
            <div style={styles.column}>
                <div style={styles.header}>
                    <nav
                        aria-label='Breadcrumb'
                        style={styles.crumbs}
                    >
                        {crumbs.join(' / ')}
                    </nav>
                    <span
                        role='status'
                        style={styles.status}
                    >
                        {status === 'loading' ? '' : SAVE_TEXT[save]}
                    </span>
                    {storeError && (
                        <span
                            role='alert'
                            style={styles.error}
                        >
                            {storeError}
                        </span>
                    )}
                    <button
                        type='button'
                        aria-label='Star'
                        aria-pressed={isStarred}
                        style={{...styles.button, ...(isStarred ? styles.pressed : {})}}
                        onClick={() => toggleStar(docId)}
                    >
                        {isStarred ? '★' : '☆'}
                    </button>
                    {(['comments', 'history', 'links'] as const).map((tab) => (
                        <button
                            key={tab}
                            type='button'
                            style={styles.button}
                            onClick={() => onToggleAside(tab)}
                        >
                            {TAB_NAMES[tab]}
                        </button>
                    ))}
                </div>
                {conflict && (
                    <div
                        role='alert'
                        style={styles.banner}
                    >
                        <span>{'This document changed elsewhere.'}</span>
                        <button
                            type='button'
                            style={{...styles.button, ...styles.bannerButton}}
                            onClick={loadLatest}
                        >
                            {'Load latest'}
                        </button>
                        <button
                            type='button'
                            style={{...styles.button, ...styles.bannerButton}}
                            onClick={keepMine}
                        >
                            {'Keep mine'}
                        </button>
                    </div>
                )}
                {saveError && <div style={styles.error}>{saveError}</div>}
                <input
                    aria-label='Title'
                    placeholder='Untitled'
                    style={styles.title}
                    value={title}
                    disabled={status === 'loading'}
                    onChange={(e) => {
                        session.current.title = e.target.value;
                        setTitle(e.target.value);
                        session.current.dirty.title = true;
                        schedule();
                    }}
                    onBlur={() => runSave(session.current)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            editor?.commands.focus('start');
                        }
                    }}
                />
                <div
                    role='toolbar'
                    aria-label='Formatting'
                    style={styles.toolbar}
                >
                    {TOOLS.map((t) => (
                        <button
                            key={t.id}
                            type='button'
                            aria-label={t.label}
                            aria-pressed={Boolean(active?.[t.id])}
                            style={{...styles.button, ...(active?.[t.id] ? styles.pressed : {})}}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => editor && t.run(editor)}
                        >
                            {t.text}
                        </button>
                    ))}
                    <button
                        type='button'
                        aria-label='Link'
                        aria-pressed={Boolean(active?.link)}
                        aria-haspopup='dialog'
                        style={{...styles.button, ...(active?.link ? styles.pressed : {})}}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setPicking((p) => !p)}
                    >
                        {'Link'}
                    </button>
                    {picking && (
                        <DocLinkPicker
                            teamId={teamId}
                            teamName={teamName}
                            docs={Object.values(docs).filter((d) => d.team_id === teamId && d.id !== docId)}
                            onPick={insertLink}
                            onClose={() => {
                                setPicking(false);
                                editor?.commands.focus();
                            }}
                        />
                    )}
                </div>

                {/* Clicks on in-app links navigate through the host router; the editor itself handles the keyboard. */}
                { /* eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events */ }
                <div onClick={openInApp}>
                    <EditorContent editor={editor}/>
                </div>
            </div>
        </div>
    );
};

export default DocEditor;

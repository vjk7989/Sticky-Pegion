// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';
import {useHostSelector} from './tracker_main';

import {addIssueComment, deleteIssueComment, editIssueComment, listIssueComments} from '../client';
import {useIssueDetail} from '../issue_events';
import {displayName, getPeopleState, loadPeople, usePeople} from '../people_store';
import {sp} from '../style_tokens';
import type {IssueComment, TeamUser} from '../types';
import {userTimezone} from '../tz';

const MAX_COMMENT = 4000;
const NEAR_LIMIT = 3800;

const styles = {
    section: {display: 'flex', flexDirection: 'column', gap: sp.space8},
    heading: {fontSize: sp.fontSize14, fontWeight: 600, margin: 0},
    list: {listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: sp.space8},
    message: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'},
    textarea: {minHeight: 60, padding: sp.space8, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, background: 'transparent', color: 'inherit', font: 'inherit'},
    button: {...control.button},
    row: {display: 'flex', gap: sp.space8, alignItems: 'center'},
    muted: {opacity: 0.7, fontSize: sp.fontSize12},
} satisfies Record<string, React.CSSProperties>;

const len = (t: string) => [...t.trim()].length;
const when = (ms: number, tz: string) => new Intl.DateTimeFormat(undefined, {timeZone: tz, dateStyle: 'medium', timeStyle: 'short'}).format(ms);

const NO_USERS: TeamUser[] = [];

// The team's people for names and admin rights, loaded once and shared by the panel's sections.
export function useTeamPeople(teamId: string) {
    const people = usePeople();
    useEffect(() => {
        const s = getPeopleState();
        if (teamId && (s.teamId !== teamId || s.error)) {
            loadPeople(teamId);
        }
    }, [teamId]);
    const mine = people.teamId === teamId;
    return {users: mine ? people.users : NO_USERS, canAdmin: mine && people.canAdmin};
}

type Props = {
    issueId: string;
    teamId: string;
    currentUserId: string;
};

const Comments = ({issueId, teamId, currentUserId}: Props) => {
    const {data: comments, failed, reload} = useIssueDetail(issueId, listIssueComments);
    const {users, canAdmin} = useTeamPeople(teamId);
    const [draft, setDraft] = useState('');
    const [editing, setEditing] = useState<{id: string; text: string} | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const tz = useHostSelector((s) => userTimezone(s as Parameters<typeof userTimezone>[0]));

    const name = (id: string) => {
        const user = users.find((u) => u.id === id);
        if (user) {
            return displayName(user);
        }
        return users.length > 0 ? 'Former member' : 'Someone';
    };

    const run = async (fn: () => Promise<unknown>, onOk?: () => void) => {
        setBusy(true);
        setError('');
        try {
            await fn();
            onOk?.();
            reload();
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const send = () => {
        const text = draft.trim();
        if (busy || !text || len(draft) > MAX_COMMENT) {
            return;
        }
        const sent = draft;
        run(() => addIssueComment(issueId, text), () => setDraft((d) => (d === sent ? '' : d)));
    };

    const save = () => {
        const text = editing?.text.trim();
        if (busy || !editing || !text || len(text) > MAX_COMMENT) {
            return;
        }
        if (text === comments?.find((c) => c.id === editing.id)?.message.trim()) {
            setEditing(null);
            return;
        }
        const {id, text: sent} = editing;
        run(() => editIssueComment(id, text), () => setEditing((e) => (e?.id === id && e.text === sent ? null : e)));
    };

    const remove = (c: IssueComment) => {
        // eslint-disable-next-line no-alert
        if (window.confirm('Delete this comment?')) {
            run(() => deleteIssueComment(c.id));
        }
    };

    const submitKey = (e: React.KeyboardEvent, submit: () => void) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
        }
    };

    const counter = (text: string) => len(text) >= NEAR_LIMIT && <span style={styles.muted}>{`${len(text)}/${MAX_COMMENT}`}</span>;
    const tooLong = len(draft) > MAX_COMMENT;
    return (
        <section style={styles.section}>
            <h3 style={styles.heading}>{'Comments'}</h3>
            {failed && comments === null && (
                <div style={styles.muted}>
                    {'Could not load comments. '}
                    <button
                        type='button'
                        style={styles.button}
                        aria-label='Retry comments'
                        onClick={reload}
                    >
                        {'Retry'}
                    </button>
                </div>
            )}
            {comments?.length === 0 && <div style={styles.muted}>{'No comments yet'}</div>}
            <ul
                aria-label='Comments'
                style={styles.list}
            >
                {comments?.map((c) => (
                    <li key={c.id}>
                        <div style={styles.muted}>{`${name(c.user_id)} · ${when(c.create_at, tz)}${c.update_at > c.create_at ? ' (edited)' : ''}`}</div>
                        {editing?.id === c.id ? (
                            <div style={styles.section}>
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
                                        }
                                        submitKey(e, save);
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
                                    {counter(editing.text)}
                                </div>
                            </div>
                        ) : (
                            <>
                                <div style={styles.message}>{c.message}</div>
                                <div style={styles.row}>
                                    {c.user_id === currentUserId && (
                                        <button
                                            type='button'
                                            style={styles.button}
                                            onClick={() => setEditing({id: c.id, text: c.message})}
                                        >
                                            {'Edit'}
                                        </button>
                                    )}
                                    {(c.user_id === currentUserId || canAdmin) && (
                                        <button
                                            type='button'
                                            style={styles.button}
                                            disabled={busy}
                                            onClick={() => remove(c)}
                                        >
                                            {'Delete'}
                                        </button>
                                    )}
                                </div>
                            </>
                        )}
                    </li>
                ))}
            </ul>
            <ErrorBanner message={error}/>
            <textarea
                aria-label='New comment'
                placeholder='Add a comment'
                style={styles.textarea}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Escape' && draft !== '') {
                        e.stopPropagation(); // keeps the draft: the panel stays open
                    }
                    submitKey(e, send);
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
                {counter(draft)}
            </div>
        </section>
    );
};

// Keyed by issue, so a draft or a late reply never carries over to another one.
const IssueComments = (props: Props) => (
    <Comments
        key={props.issueId}
        {...props}
    />
);

export default IssueComments;

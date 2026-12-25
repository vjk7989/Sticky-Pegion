// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect} from 'react';

import {onLinkClick} from './backlinks';
import Loading from './loading';
import {TelegramButton} from './telegram_dialog';
import {useCurrentTeamId, useHostSelector} from './tracker_main';

import {loadInbox, loadMoreInbox, markAllRead, markRead, useInbox} from '../inbox_store';
import {sp} from '../style_tokens';
import type {InboxItem} from '../types';
import {userTimezone} from '../tz';

const KIND_LABEL: Record<InboxItem['kind'], string> = {mention: 'Mention', reply: 'Reply', issue: 'Issue', doc: 'Document', event: 'Event', card: 'Card', survey: 'Survey'};

// Keys of the server's issue diff (api_issues.go issueDiff) as short phrases; unknown keys are ignored, never raw JSON.
const CHANGE_PHRASE: Record<string, string> = {
    title: 'renamed',
    status_id: 'status changed',
    priority: 'priority changed',
    assignee_id: 'assignee changed',
    description: 'description edited',
    due_date: 'due date changed',
    sprint_id: 'sprint changed',
};

function summarize(item: InboxItem): string {
    if (item.activity_kind === 'comment') {
        const words = item.snippet?.trim();
        return words ? `commented: ${words}` : 'commented';
    }
    const changes = item.changes;
    const phrases = changes && typeof changes === 'object' && !Array.isArray(changes) ? Object.keys(changes).filter((k) => k in CHANGE_PHRASE).map((k) => CHANGE_PHRASE[k]) : [];
    if (phrases.length > 0) {
        return phrases.join(', ');
    }
    return item.activity_kind === 'created' || item.activity_kind === 'deleted' ? item.activity_kind : '';
}

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]];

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

const EVENT_ACTIVITY: Record<string, string> = {invited: 'invited you', updated: 'updated', cancelled: 'cancelled'};

// The event's start as the user's zone shows it, or '' when the item carries none.
function eventWhen(ms: number | undefined, tz: string): string {
    return ms ? new Intl.DateTimeFormat(undefined, {timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23'}).format(ms) : '';
}

type Teams = Record<string, {name?: string}>;
type Profiles = Record<string, {username?: string; nickname?: string}>;
type HostState = {entities?: {teams?: {teams?: Teams}; users?: {profiles?: Profiles}}} | undefined;
const NONE = {};

const styles = {
    root: {height: '100%', overflowY: 'auto', padding: sp.space24, background: sp.panelBg, color: sp.text},
    header: {display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: sp.space12},
    title: {margin: 0, fontSize: sp.fontSize20, fontWeight: 600},
    button: {padding: `${sp.space4} ${sp.space12}`, borderRadius: sp.radius4, border: `1px solid ${sp.border}`, background: 'transparent', color: 'inherit', cursor: 'pointer'},
    list: {listStyle: 'none', margin: 0, padding: 0},
    row: {display: 'flex', alignItems: 'baseline', gap: 10, padding: `${sp.space8} ${sp.space4}`, borderBottom: `1px solid ${sp.divider}`, color: 'inherit', textDecoration: 'none'},
    dot: {width: 8, height: 8, borderRadius: '50%', flexShrink: 0, background: sp.primary},
    noDot: {width: 8, flexShrink: 0},
    kind: {width: 64, flexShrink: 0, fontSize: sp.fontSize12, opacity: 0.7},
    text: {flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
    time: {fontSize: sp.fontSize12, opacity: 0.7, flexShrink: 0},
    muted: {opacity: 0.7},
    error: {color: sp.errorText, margin: `${sp.space8} 0`},
} satisfies Record<string, React.CSSProperties>;

const InboxMain = () => {
    const inbox = useInbox();
    const currentTeamId = useCurrentTeamId();
    const teams = useHostSelector((s) => (s as HostState)?.entities?.teams?.teams ?? NONE) as Teams;
    const profiles = useHostSelector((s) => (s as HostState)?.entities?.users?.profiles ?? NONE) as Profiles;
    const tz = useHostSelector((s) => userTimezone(s as Parameters<typeof userTimezone>[0]));

    useEffect(() => {
        if (!inbox.loaded && !inbox.loading) {
            loadInbox(0);
        }

        // Load once on mount.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const hrefFor = (item: InboxItem): string | undefined => {
        const team = teams[item.team_id]?.name || teams[currentTeamId]?.name;
        if (!team) {
            return undefined;
        }
        if (item.kind === 'issue') {
            return item.issue_key ? `/${encodeURIComponent(team)}/tracker?issue=${encodeURIComponent(item.issue_key)}` : undefined;
        }
        if (item.kind === 'doc') {
            return item.doc_id ? `/${encodeURIComponent(team)}/docs?doc=${encodeURIComponent(item.doc_id)}` : undefined;
        }
        if (item.kind === 'event') {
            return item.event_id ? `/${encodeURIComponent(team)}/calendar?event=${encodeURIComponent(item.event_id)}${item.event_start_at ? `&at=${item.event_start_at}` : ''}` : undefined;
        }
        if (item.kind === 'card') {
            return item.card_id && item.card_title?.trim() ? `/${encodeURIComponent(team)}/cards?card=${encodeURIComponent(item.card_id)}` : undefined;
        }
        if (item.kind === 'survey') {
            return item.survey_id && item.survey_title?.trim() ? `/${encodeURIComponent(team)}/surveys?survey=${encodeURIComponent(item.survey_id)}` : undefined;
        }
        return item.post_id ? `/${encodeURIComponent(team)}/pl/${encodeURIComponent(item.post_id)}` : undefined;
    };

    const actorName = (id: string) => profiles[id]?.nickname || profiles[id]?.username || 'Someone';

    return (
        <div style={styles.root}>
            <div style={styles.header}>
                <h2 style={styles.title}>{'Inbox'}</h2>
                <TelegramButton/>
                <button
                    type='button'
                    style={styles.button}
                    disabled={inbox.unreadCount === 0}
                    onClick={() => markAllRead()}
                >
                    {'Mark all as read'}
                </button>
            </div>
            {inbox.error && (
                <div
                    role='alert'
                    style={styles.error}
                >
                    {inbox.error}
                    <button
                        type='button'
                        style={{...styles.button, marginLeft: sp.space8}}
                        onClick={() => (inbox.loaded && inbox.hasMore ? loadMoreInbox() : loadInbox(0))}
                    >
                        {'Retry'}
                    </button>
                </div>
            )}
            {!inbox.loaded && inbox.loading && <Loading style={styles.muted}/>}
            {inbox.loaded && inbox.items.length === 0 && !inbox.error && <p style={styles.muted}>{'You\'re all caught up'}</p>}
            <ul
                aria-label='Inbox items'
                style={styles.list}
            >
                {inbox.items.map((item) => {
                    const unread = !item.read_at;
                    const href = hrefFor(item);
                    let summary = item.kind === 'issue' ? summarize(item) : '';
                    let text = item.snippet;
                    if (item.kind === 'issue') {
                        text = `${item.issue_key ?? ''} ${item.issue_title ?? ''}`.trim();
                    } else if (item.kind === 'doc') {
                        const title = item.doc_title?.trim() || 'Untitled';
                        text = item.snippet?.trim() ? `${title} — ${item.snippet}` : title;
                    } else if (item.kind === 'card') {
                        const title = item.card_title?.trim() || 'Deleted card';
                        text = item.snippet?.trim() ? `${title} — ${item.snippet}` : title;
                    } else if (item.kind === 'survey') {
                        text = item.survey_title?.trim() || 'Deleted survey';
                    }
                    if (item.kind === 'event') {
                        const when = eventWhen(item.event_start_at, tz);
                        text = `${item.event_title?.trim() || '(no title)'}${when ? `, ${when}` : ''}`;
                        summary = item.activity_kind && Object.hasOwn(EVENT_ACTIVITY, item.activity_kind) ? EVENT_ACTIVITY[item.activity_kind] : 'Event';
                    }

                    // A bulk edit sends one notice for many issues: "and 49 more issues".
                    const more = item.kind === 'issue' && item.activity_kind === 'updated' && item.snippet?.trim() ? ` ${item.snippet}` : '';
                    const content = (
                        <>
                            {unread ? (
                                <span
                                    data-testid='unread-dot'
                                    aria-label='Unread'
                                    role='img'
                                    style={styles.dot}
                                />
                            ) : <span style={styles.noDot}/>}
                            <span style={styles.kind}>{KIND_LABEL[item.kind]}</span>
                            <span style={{...styles.text, fontWeight: unread ? 700 : 400}}>
                                {`${actorName(item.actor_id)}: ${text}${summary ? ` (${summary})` : ''}${more}`}
                            </span>
                            <span style={styles.time}>{relativeTime(item.create_at)}</span>
                        </>
                    );
                    return (
                        <li key={item.id}>
                            {href ? (
                                <a
                                    href={href}
                                    style={styles.row}
                                    onClick={(e) => {
                                        if (unread) {
                                            markRead([item.id]);
                                        }
                                        onLinkClick(e, href);
                                    }}
                                >
                                    {content}
                                </a>
                            ) : <div style={styles.row}>{content}</div>}
                        </li>
                    );
                })}
            </ul>
            {inbox.hasMore && !inbox.loading && (
                <button
                    type='button'
                    style={{...styles.button, marginTop: sp.space12}}
                    onClick={() => loadMoreInbox()}
                >
                    {'Load more'}
                </button>
            )}
        </div>
    );
};

export default InboxMain;

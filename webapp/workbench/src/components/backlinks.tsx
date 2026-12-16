// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import Loading from './loading';

import {getBacklinks} from '../client';
import {sp} from '../style_tokens';
import type {Backlink} from '../types';

type Props = {
    issueId: string;
    currentTeamId: string;
    teams: Record<string, {name?: string}>;
};

const styles = {
    heading: {fontSize: sp.fontSize14, fontWeight: 600, margin: `${sp.space8} 0 ${sp.space4}`},
    list: {listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: sp.space4},
    link: {display: 'flex', gap: sp.space8, color: sp.link, textDecoration: 'none', minWidth: 0},
    text: {overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'},
    muted: {opacity: 0.7, fontSize: sp.fontSize12},
    retry: {marginLeft: sp.space8, border: `1px solid ${sp.border}`, borderRadius: sp.radius4, background: 'transparent', color: 'inherit', cursor: 'pointer'},
} satisfies Record<string, React.CSSProperties>;

type BrowserHistory = {push?: (path: string) => void};

// Client-side navigation through the host router when available; otherwise the plain href applies.
export function onLinkClick(e: React.MouseEvent<HTMLAnchorElement>, href: string) {
    const history = (window as unknown as {WebappUtils?: {browserHistory?: BrowserHistory}}).WebappUtils?.browserHistory;
    if (typeof history?.push !== 'function' || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
    }
    e.preventDefault();
    try {
        history.push(href);
    } catch {
        window.location.assign(href);
    }
}

const Backlinks = ({issueId, currentTeamId, teams}: Props) => {
    const [links, setLinks] = useState<Backlink[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        setLinks([]);
        setLoading(true);
        setError('');
        let cancelled = false;
        getBacklinks(issueId).then((loaded) => {
            if (cancelled) {
                return;
            }
            if (Array.isArray(loaded)) {
                setLinks(loaded);
                setLoading(false);
            } else {
                setError('Could not load mentions.');
                setLoading(false);
            }
        }).catch((err: Error) => {
            if (!cancelled) {
                setError(err.message || 'Could not load mentions.');
                setLoading(false);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [issueId, attempt]);

    if (error) {
        return (
            <div style={styles.muted}>
                {'Could not load mentions.'}
                <button
                    type='button'
                    style={styles.retry}
                    onClick={() => setAttempt((n) => n + 1)}
                >
                    {'Retry'}
                </button>
            </div>
        );
    }
    if (loading) {
        return (
            <Loading
                size={24}
                style={styles.muted}
            />
        );
    }
    if (links.length === 0) {
        return null;
    }

    const teamName = (id: string) => teams[id]?.name || teams[currentTeamId]?.name;
    return (
        <section>
            <h4 style={styles.heading}>{`Mentioned in (${links.length})`}</h4>
            <ul
                aria-label='Mentioned in'
                style={styles.list}
            >
                {links.map((l, i) => {
                    if (l.kind === 'issue') {
                        const name = teamName(currentTeamId);
                        const href = name ? `/${encodeURIComponent(name)}/tracker?issue=${encodeURIComponent(l.key)}` : undefined;
                        const content = (
                            <>
                                <strong>{l.key}</strong>
                                <span style={styles.text}>{l.title}</span>
                            </>
                        );
                        return (
                            <li key={`issue:${l.issue_id}`}>
                                {href ? (
                                    <a
                                        href={href}
                                        style={styles.link}
                                        onClick={(e) => onLinkClick(e, href)}
                                    >
                                        {content}
                                    </a>
                                ) : <span style={{...styles.link, color: 'inherit'}}>{content}</span>}
                            </li>
                        );
                    }
                    if (l.kind === 'doc') {
                        const name = teamName(currentTeamId);
                        const href = name && l.doc_id ? `/${encodeURIComponent(name)}/docs?doc=${encodeURIComponent(l.doc_id)}` : undefined;
                        const title = <span style={styles.text}>{l.title?.trim() || 'Untitled'}</span>;
                        return (
                            // eslint-disable-next-line react/no-array-index-key
                            <li key={`doc:${i}`}>
                                {href ? (
                                    <a
                                        href={href}
                                        style={styles.link}
                                        onClick={(e) => onLinkClick(e, href)}
                                    >
                                        {title}
                                    </a>
                                ) : <span style={{...styles.link, color: 'inherit'}}>{title}</span>}
                            </li>
                        );
                    }
                    const name = teamName(l.team_id);
                    const href = name ? `/${encodeURIComponent(name)}/pl/${encodeURIComponent(l.post_id)}` : undefined;
                    const snippet = <span style={styles.text}>{l.snippet}</span>;
                    return (
                        <li key={`post:${l.post_id}`}>
                            {href ? (
                                <a
                                    href={href}
                                    style={styles.link}
                                    onClick={(e) => onLinkClick(e, href)}
                                >
                                    {snippet}
                                </a>
                            ) : <span style={{...styles.link, color: 'inherit'}}>{snippet}</span>}
                        </li>
                    );
                })}
            </ul>
        </section>
    );
};

export default Backlinks;

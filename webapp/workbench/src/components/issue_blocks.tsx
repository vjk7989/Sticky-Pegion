// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';
import IssueSearch from './issue_search';

import {addIssueBlock, getIssueBlocks, removeIssueBlock} from '../client';
import {useIssueDetail} from '../issue_events';
import {sp} from '../style_tokens';
import type {IssueLink, Project} from '../types';

const styles = {
    section: {display: 'flex', flexDirection: 'column', gap: sp.space8},
    heading: {fontSize: sp.fontSize14, fontWeight: 600, margin: 0},
    list: {listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: sp.space4},
    row: {display: 'flex', gap: sp.space8, alignItems: 'center'},
    name: {flex: 1, minWidth: 0, overflowWrap: 'anywhere'},
    button: {...control.button},
    add: {...control.button, alignSelf: 'flex-start'},
    muted: {opacity: 0.7, fontSize: sp.fontSize12},
} satisfies Record<string, React.CSSProperties>;

type Props = {
    issueId: string;
    teamId: string;
    projects: Project[]; // names the keys of search results
};

const Blocks = ({issueId, teamId, projects}: Props) => {
    const {data, failed, reload} = useIssueDetail(issueId, getIssueBlocks);
    const [adding, setAdding] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const run = async (fn: () => Promise<unknown>, onOk?: () => void) => {
        if (busy) {
            return;
        }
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

    const list = (title: string, links: IssueLink[], removable: boolean) => links.length > 0 && (
        <>
            <div style={styles.muted}>{title}</div>
            <ul
                aria-label={title}
                style={styles.list}
            >
                {links.map((l) => (
                    <li
                        key={l.id}
                        style={styles.row}
                    >
                        <span style={styles.name}>{`${l.key} ${l.title}`}</span>
                        <span style={styles.muted}>{l.status_name}</span>
                        {removable && (
                            <button
                                type='button'
                                style={styles.button}
                                aria-label={`Remove blocker ${l.key}`}
                                disabled={busy}
                                onClick={() => run(() => removeIssueBlock(issueId, l.id))}
                            >
                                {'Remove'}
                            </button>
                        )}
                    </li>
                ))}
            </ul>
        </>
    );

    return (
        <section style={styles.section}>
            <h3 style={styles.heading}>{'Dependencies'}</h3>
            {failed && data === null && (
                <div style={styles.muted}>
                    {'Could not load dependencies. '}
                    <button
                        type='button'
                        style={styles.button}
                        aria-label='Retry dependencies'
                        onClick={reload}
                    >
                        {'Retry'}
                    </button>
                </div>
            )}
            {data && list('Blocked by', data.blocked_by, true)}
            {data && list('Blocking', data.blocking, false)}
            <ErrorBanner message={error}/>
            {adding ? (
                <div style={styles.row}>
                    <IssueSearch
                        teamId={teamId}
                        projects={projects}
                        onOpen={(issue) => run(() => addIssueBlock(issueId, issue.id), () => setAdding(false))}
                    />
                    <button
                        type='button'
                        style={styles.button}
                        onClick={() => {
                            setAdding(false);
                            setError('');
                        }}
                    >
                        {'Cancel'}
                    </button>
                </div>
            ) : (
                <button
                    type='button'
                    style={styles.add}
                    onClick={() => setAdding(true)}
                >
                    {'Add blocker'}
                </button>
            )}
        </section>
    );
};

// Keyed by issue, so an open search or an error never carries over to another one.
const IssueBlocks = (props: Props) => (
    <Blocks
        key={props.issueId}
        {...props}
    />
);

export default IssueBlocks;

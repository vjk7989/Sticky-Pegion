// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';
import {useTeamPeople} from './issue_comments';

import {deleteIssueFile, issueFileDownloadUrl, listIssueFiles, uploadIssueFile} from '../client';
import {useIssueDetail} from '../issue_events';
import {sp} from '../style_tokens';
import type {IssueFile} from '../types';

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

const size = (bytes: number) => {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

type Props = {
    issueId: string;
    teamId: string;
    currentUserId: string;
};

const Files = ({issueId, teamId, currentUserId}: Props) => {
    const {data: files, failed, reload} = useIssueDetail(issueId, listIssueFiles);
    const {canAdmin} = useTeamPeople(teamId);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const input = useRef<HTMLInputElement>(null);

    const run = async (fn: () => Promise<unknown>) => {
        setBusy(true);
        setError('');
        try {
            await fn();
            reload();
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const remove = (f: IssueFile) => {
        // eslint-disable-next-line no-alert
        if (window.confirm(`Delete "${f.name}"?`)) {
            run(() => deleteIssueFile(f.id));
        }
    };

    return (
        <section style={styles.section}>
            <h3 style={styles.heading}>{'Files'}</h3>
            {failed && files === null && (
                <div style={styles.muted}>
                    {'Could not load files. '}
                    <button
                        type='button'
                        style={styles.button}
                        aria-label='Retry files'
                        onClick={reload}
                    >
                        {'Retry'}
                    </button>
                </div>
            )}
            {files?.length === 0 && <div style={styles.muted}>{'No files yet'}</div>}
            <ul
                aria-label='Files'
                style={styles.list}
            >
                {files?.map((f) => (
                    <li
                        key={f.id}
                        style={styles.row}
                    >
                        <a
                            style={styles.name}
                            href={issueFileDownloadUrl(f.id)}
                            download={true}
                        >
                            {f.name}
                        </a>
                        <span style={styles.muted}>{size(f.size)}</span>
                        {(f.created_by === currentUserId || canAdmin) && (
                            <button
                                type='button'
                                style={styles.button}
                                aria-label={`Delete ${f.name}`}
                                disabled={busy}
                                onClick={() => remove(f)}
                            >
                                {'Delete'}
                            </button>
                        )}
                    </li>
                ))}
            </ul>
            <ErrorBanner message={error}/>
            <button
                type='button'
                style={styles.add}
                disabled={busy}
                onClick={() => input.current?.click()}
            >
                {busy ? 'Working…' : 'Attach file'}
            </button>
            <input
                ref={input}
                type='file'
                hidden={true}
                aria-label='Attach file to issue'
                onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) {
                        run(() => uploadIssueFile(issueId, file));
                    }
                }}
            />
        </section>
    );
};

// Keyed by issue, so an error or a running upload never carries over to another one.
const IssueFiles = (props: Props) => (
    <Files
        key={props.issueId}
        {...props}
    />
);

export default IssueFiles;

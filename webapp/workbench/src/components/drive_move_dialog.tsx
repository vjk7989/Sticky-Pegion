// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';
import Loading from './loading';

import {getDrive} from '../client';
import {moveItem} from '../drive_store';
import {sp} from '../style_tokens';
import type {DriveListing} from '../types';

type Props = {
    teamId: string;
    item: {kind: 'folder' | 'file'; id: string; name: string};
    onClose: () => void;
};

const styles = {
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: sp.overlay},
    dialog: {width: 420, padding: sp.space24, borderRadius: sp.radius8, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowModal},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    crumbs: {display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: sp.space4, marginBottom: sp.space12},
    crumb: {...control.button},
    list: {listStyle: 'none', margin: 0, padding: 0, maxHeight: 240, overflowY: 'auto'},
    row: {...control.button, display: 'block', width: '100%', textAlign: 'left'},
    error: {color: sp.errorText, fontSize: sp.fontSize12, marginTop: sp.space8},
    actions: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8, marginTop: sp.space16},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

const DriveMoveDialog = ({teamId, item, onClose}: Props) => {
    const [folderId, setFolderId] = useState('');
    const [listing, setListing] = useState<DriveListing | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    const cancelRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        cancelRef.current?.focus();
    }, []);

    useEffect(() => {
        let stale = false;
        setLoading(true);
        setError('');
        getDrive(teamId, folderId).then((l) => {
            if (!stale) {
                setListing(l);
                setLoading(false);
            }
        }).catch((err) => {
            if (!stale) {
                setError(err instanceof Error ? err.message : 'Could not load folders.');
                setLoading(false);
            }
        });
        return () => {
            stale = true;
        };
    }, [teamId, folderId]);

    const moveHere = async () => {
        if (busyRef.current) {
            return;
        }
        busyRef.current = true;
        setBusy(true);
        setError('');
        try {
            await moveItem(item.kind, item.id, folderId);
            onClose();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not move the item.');
            busyRef.current = false;
            setBusy(false);
        }
    };

    return (
        <div style={styles.overlay}>
            <div
                role='dialog'
                aria-modal='true'
                aria-label={`Move ${item.name}`}
                style={styles.dialog}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                        onClose();
                    }
                }}
            >
                <h2 style={styles.title}>{icon('folder-move-outline')}{` Move "${item.name}"`}</h2>
                <nav
                    aria-label='Destination path'
                    style={styles.crumbs}
                >
                    <button
                        type='button'
                        style={styles.crumb}
                        onClick={() => setFolderId('')}
                    >
                        {'Root'}
                    </button>
                    {(listing?.path ?? []).map((seg) => (
                        <React.Fragment key={seg.id}>
                            {icon('chevron-right')}
                            <button
                                type='button'
                                style={styles.crumb}
                                onClick={() => setFolderId(seg.id)}
                            >
                                {seg.name}
                            </button>
                        </React.Fragment>
                    ))}
                </nav>
                {loading && <Loading/>}
                {!loading && listing && (
                    <ul style={styles.list}>
                        {listing.folders.map((f) => (
                            <li key={f.id}>
                                <button
                                    type='button'
                                    style={styles.row}
                                    disabled={item.kind === 'folder' && f.id === item.id}
                                    onClick={() => setFolderId(f.id)}
                                >
                                    {icon('folder-outline')}{` ${f.name}`}
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
                {error && (
                    <div
                        role='alert'
                        style={styles.error}
                    >
                        {error}
                    </div>
                )}
                <div style={styles.actions}>
                    <button
                        type='button'
                        ref={cancelRef}
                        style={control.button}
                        onClick={onClose}
                    >
                        {'Cancel'}
                    </button>
                    <button
                        type='button'
                        style={control.buttonPrimary}
                        disabled={busy || loading}
                        onClick={moveHere}
                    >
                        {'Move here'}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default DriveMoveDialog;

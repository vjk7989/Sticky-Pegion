// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';
import DriveMoveDialog from './drive_move_dialog';
import Loading from './loading';
import {useCurrentTeamId} from './tracker_main';

import {driveDownloadUrl} from '../client';
import {createFolder, deleteItem, openFolder, renameItem, uploadFiles, useDrive} from '../drive_store';
import {sp} from '../style_tokens';

type Kind = 'folder' | 'file';

type Row = {kind: Kind; id: string; name: string; size: number; update_at: number; created_by: string};

const styles = {
    root: {height: '100%', padding: sp.space24, overflowY: 'auto', background: sp.panelBg, color: sp.text, border: `1px solid ${sp.border}`, borderRadius: sp.radius8},
    header: {display: 'flex', alignItems: 'center', gap: sp.space8, marginBottom: sp.space16},
    crumbs: {display: 'flex', alignItems: 'center', flex: 1, minWidth: 0, fontSize: sp.fontSize18},
    crumb: {background: 'none', border: 'none', color: sp.text, cursor: 'pointer', font: 'inherit', padding: sp.space4},
    table: {width: '100%', borderCollapse: 'collapse'},
    th: {textAlign: 'left', padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize12, color: sp.textSecondary},
    td: {padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize14},
    link: {background: 'none', border: 'none', color: sp.link, cursor: 'pointer', font: 'inherit', padding: 0},
    error: {color: sp.errorText, marginBottom: sp.space12},
    muted: {color: sp.textSecondary},
    menu: {display: 'inline-flex', gap: sp.space4, marginLeft: sp.space4},
} satisfies Record<string, React.CSSProperties>;

const focusOnMount = (el: HTMLInputElement | null) => el?.focus();

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

const formatSize = (bytes: number): string => {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    const units = ['KB', 'MB', 'GB', 'TB'];
    let v = bytes / 1024;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) {
        v /= 1024;
        i++;
    }
    return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
};

const DriveMain = () => {
    const teamId = useCurrentTeamId();
    const {listing, loading, error} = useDrive();
    const [actionError, setActionError] = useState('');
    const [menuFor, setMenuFor] = useState('');
    const [confirmFor, setConfirmFor] = useState('');
    const [moving, setMoving] = useState<Row | null>(null);
    const [renaming, setRenaming] = useState('');
    const [renameValue, setRenameValue] = useState('');
    const [newName, setNewName] = useState<string | null>(null);
    const fileInput = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (teamId) {
            openFolder(teamId, '').catch(() => {});
        }
    }, [teamId]);

    const run = async (p: Promise<unknown>) => {
        setActionError('');
        try {
            await p;
        } catch (err) {
            setActionError((err as Error).message);
        }
    };

    const upload = (files: FileList | null) => {
        if (files && files.length > 0) {
            run(uploadFiles(Array.from(files)));
        }
    };

    const submitNewFolder = () => {
        const name = (newName ?? '').trim();
        setNewName(null);
        if (name) {
            run(createFolder(name));
        }
    };

    const submitRename = (row: Row) => {
        const name = renameValue.trim();
        setRenaming('');
        if (name && name !== row.name) {
            run(renameItem(row.kind, row.id, name));
        }
    };

    const remove = (row: Row) => {
        setConfirmFor('');
        run(deleteItem(row.kind, row.id));
    };

    const nameCell = (row: Row) => {
        if (renaming === row.id) {
            return (
                <input
                    style={control.input}
                    aria-label={`Rename ${row.name}`}
                    value={renameValue}
                    ref={focusOnMount}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={() => setRenaming('')}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            submitRename(row);
                        } else if (e.key === 'Escape') {
                            setRenaming('');
                        }
                    }}
                />
            );
        }
        if (row.kind === 'file') {
            return row.name;
        }
        return (
            <button
                type='button'
                style={styles.link}
                onClick={() => openFolder(teamId, row.id).catch(() => {})}
            >
                {row.name}
            </button>
        );
    };

    const rows: Row[] = listing ? [
        ...listing.folders.map((f): Row => ({kind: 'folder', id: f.id, name: f.name, size: 0, update_at: f.update_at, created_by: f.created_by})),
        ...listing.files.map((f): Row => ({kind: 'file', id: f.id, name: f.name, size: f.size, update_at: f.update_at, created_by: f.created_by})),
    ] : [];

    const shownError = actionError || error;

    return (
        <div
            style={styles.root}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
                e.preventDefault();
                upload(e.dataTransfer?.files ?? null);
            }}
        >
            <div style={styles.header}>
                <nav
                    aria-label='Folder path'
                    style={styles.crumbs}
                >
                    <button
                        type='button'
                        style={styles.crumb}
                        onClick={() => openFolder(teamId, '').catch(() => {})}
                    >
                        {'Root'}
                    </button>
                    {(listing?.path ?? []).map((seg) => (
                        <React.Fragment key={seg.id}>
                            {icon('chevron-right')}
                            <button
                                type='button'
                                style={styles.crumb}
                                onClick={() => openFolder(teamId, seg.id).catch(() => {})}
                            >
                                {seg.name}
                            </button>
                        </React.Fragment>
                    ))}
                </nav>
                {newName === null ? (
                    <button
                        type='button'
                        style={control.button}
                        aria-label='New folder'
                        onClick={() => setNewName('')}
                    >
                        {icon('folder-plus-outline')}{' New folder'}
                    </button>
                ) : (
                    <input
                        style={control.input}
                        aria-label='Folder name'
                        value={newName}
                        ref={focusOnMount}
                        onChange={(e) => setNewName(e.target.value)}
                        onBlur={() => setNewName(null)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                submitNewFolder();
                            } else if (e.key === 'Escape') {
                                setNewName(null);
                            }
                        }}
                    />
                )}
                <button
                    type='button'
                    style={control.buttonPrimary}
                    aria-label='Upload'
                    onClick={() => fileInput.current?.click()}
                >
                    {icon('upload-outline')}{' Upload'}
                </button>
                <input
                    ref={fileInput}
                    type='file'
                    multiple={true}
                    hidden={true}
                    aria-label='Upload files'
                    data-testid='drive-upload-input'
                    onChange={(e) => {
                        upload(e.target.files);
                        e.target.value = '';
                    }}
                />
            </div>
            {shownError && (
                <div
                    role='alert'
                    style={styles.error}
                >
                    {shownError}
                </div>
            )}
            {loading && !listing && <Loading style={styles.muted}/>}
            {listing && rows.length === 0 && <div style={styles.muted}>{'This folder is empty'}</div>}
            {listing && rows.length > 0 && (
                <table style={styles.table}>
                    <thead>
                        <tr>
                            <th
                                style={styles.th}
                                scope='col'
                            >{'Name'}</th>
                            <th
                                style={styles.th}
                                scope='col'
                            >{'Size'}</th>
                            <th
                                style={styles.th}
                                scope='col'
                            >{'Modified'}</th>
                            <th
                                style={styles.th}
                                scope='col'
                            >{'Creator'}</th>
                            <th
                                style={styles.th}
                                scope='col'
                            ><span className='sr-only'>{'Actions'}</span></th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => (
                            <tr key={`${row.kind}-${row.id}`}>
                                <td style={styles.td}>
                                    {icon(row.kind === 'folder' ? 'folder-outline' : 'file-generic-outline')}{' '}
                                    {nameCell(row)}
                                </td>
                                <td style={styles.td}>{row.kind === 'folder' ? '—' : formatSize(row.size)}</td>
                                <td style={styles.td}>{new Date(row.update_at).toLocaleDateString()}</td>
                                <td style={styles.td}>{row.created_by}</td>
                                <td style={styles.td}>
                                    <button
                                        type='button'
                                        style={control.button}
                                        aria-label={`Actions for ${row.name}`}
                                        aria-expanded={menuFor === row.id}
                                        onClick={() => setMenuFor(menuFor === row.id ? '' : row.id)}
                                    >
                                        {icon('dots-horizontal')}
                                    </button>
                                    {menuFor === row.id && (
                                        <span style={styles.menu}>
                                            <button
                                                type='button'
                                                style={control.button}
                                                aria-label={`Rename ${row.name}`}
                                                onClick={() => {
                                                    setMenuFor('');
                                                    setRenameValue(row.name);
                                                    setRenaming(row.id);
                                                }}
                                            >
                                                {icon('pencil-outline')}{' Rename'}
                                            </button>
                                            {row.kind === 'file' && (
                                                <a
                                                    style={control.button}
                                                    href={driveDownloadUrl(row.id)}
                                                    download={true}
                                                    aria-label={`Download ${row.name}`}
                                                >
                                                    {icon('download-outline')}{' Download'}
                                                </a>
                                            )}
                                            {confirmFor === row.id ? (
                                                <>
                                                    <span>{`Delete "${row.name}"?`}</span>
                                                    <button
                                                        type='button'
                                                        style={{...control.button, color: sp.errorText}}
                                                        aria-label={`Confirm delete ${row.name}`}
                                                        onClick={() => remove(row)}
                                                    >
                                                        {'Confirm delete'}
                                                    </button>
                                                    <button
                                                        type='button'
                                                        style={control.button}
                                                        aria-label='Cancel delete'
                                                        onClick={() => setConfirmFor('')}
                                                    >
                                                        {'Cancel'}
                                                    </button>
                                                </>
                                            ) : (
                                                <button
                                                    type='button'
                                                    style={{...control.button, color: sp.errorText}}
                                                    aria-label={`Delete ${row.name}`}
                                                    onClick={() => setConfirmFor(row.id)}
                                                >
                                                    {icon('trash-can-outline')}{' Delete'}
                                                </button>
                                            )}
                                            <button
                                                type='button'
                                                style={control.button}
                                                aria-label={`Move ${row.name}`}
                                                onClick={() => {
                                                    setMenuFor('');
                                                    setMoving(row);
                                                }}
                                            >
                                                {icon('folder-move-outline')}{' Move'}
                                            </button>
                                        </span>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {moving && (
                <DriveMoveDialog
                    teamId={teamId}
                    item={{kind: moving.kind, id: moving.id, name: moving.name}}
                    onClose={() => setMoving(null)}
                />
            )}
        </div>
    );
};

export default DriveMain;

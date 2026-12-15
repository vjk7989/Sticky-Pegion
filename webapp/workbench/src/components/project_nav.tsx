// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useRef, useState} from 'react';

import MetaManager from './meta_manager';

import type {Project} from '../types';

type Props = {
    projects: Project[];
    selectedId: string | null;
    onSelect: (id: string) => void;
    onNew?: () => void;
};

const styles = {
    nav: {
        width: 240,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--sidebar-bg)',
        color: 'var(--sidebar-text)',
        padding: '12px 0',
        overflowY: 'auto',
    },
    heading: {display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px 8px', fontWeight: 600},
    item: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        width: '100%',
        padding: '6px 16px',
        border: 'none',
        borderLeft: '3px solid transparent',
        background: 'transparent',
        color: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
    },
    badge: {
        fontSize: 11,
        fontWeight: 700,
        padding: '1px 6px',
        borderRadius: 4,
        background: 'var(--sidebar-text-hover-bg)',
    },
    row: {display: 'flex', alignItems: 'center'},
    manage: {border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: '4px 12px', opacity: 0.7},
    newButton: {
        margin: '8px 16px 0',
        padding: '6px 10px',
        border: '1px solid var(--sidebar-text-hover-bg)',
        borderRadius: 4,
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
    },
} satisfies Record<string, React.CSSProperties>;

const ProjectNav = ({projects, selectedId, onSelect, onNew}: Props) => {
    const [managingId, setManagingId] = useState<string | null>(null);
    const opener = useRef<HTMLElement | null>(null);
    const managing = projects.find((p) => p.id === managingId);
    const closeManager = () => {
        setManagingId(null);
        opener.current?.focus();
    };

    return (
        <nav
            aria-label='Projects'
            style={styles.nav}
        >
            <div style={styles.heading}>{'Projects'}</div>
            {projects.map((p) => {
                const active = p.id === selectedId;
                return (
                    <div
                        key={p.id}
                        style={styles.row}
                    >
                        <button
                            type='button'
                            aria-current={active ? 'page' : undefined}
                            onClick={() => onSelect(p.id)}
                            style={{
                                ...styles.item,
                                flex: 1,
                                width: 'auto',
                                background: active ? 'var(--sidebar-text-hover-bg)' : 'transparent',
                                borderLeftColor: active ? 'var(--sidebar-text-active-border)' : 'transparent',
                            }}
                        >
                            <span style={styles.badge}>{p.identifier}</span>
                            <span>{p.name}</span>
                        </button>
                        <button
                            type='button'
                            aria-label={`Manage labels, milestones and components for ${p.name}`}
                            title={`Manage labels, milestones and components for ${p.name}`}
                            style={styles.manage}
                            onClick={(e) => {
                                opener.current = e.currentTarget;
                                setManagingId(p.id);
                            }}
                        >
                            {'⚙'}
                        </button>
                    </div>
                );
            })}
            {onNew && (
                <button
                    type='button'
                    onClick={onNew}
                    style={styles.newButton}
                >
                    {'New project'}
                </button>
            )}
            {managing && (
                <MetaManager
                    project={managing}
                    onClose={closeManager}
                />
            )}
        </nav>
    );
};

export default ProjectNav;

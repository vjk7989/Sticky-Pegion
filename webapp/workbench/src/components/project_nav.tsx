// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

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

const ProjectNav = ({projects, selectedId, onSelect, onNew}: Props) => (
    <nav
        aria-label='Projects'
        style={styles.nav}
    >
        <div style={styles.heading}>{'Projects'}</div>
        {projects.map((p) => {
            const active = p.id === selectedId;
            return (
                <button
                    key={p.id}
                    type='button'
                    aria-current={active ? 'page' : undefined}
                    onClick={() => onSelect(p.id)}
                    style={{
                        ...styles.item,
                        background: active ? 'var(--sidebar-text-hover-bg)' : 'transparent',
                        borderLeftColor: active ? 'var(--sidebar-text-active-border)' : 'transparent',
                    }}
                >
                    <span style={styles.badge}>{p.identifier}</span>
                    <span>{p.name}</span>
                </button>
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
    </nav>
);

export default ProjectNav;

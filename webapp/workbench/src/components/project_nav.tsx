// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useRef, useState} from 'react';

import MetaManager from './meta_manager';

import {sp} from '../style_tokens';
import type {Project} from '../types';

type Props = {
    projects: Project[];
    selectedId: string | null;
    onSelect: (id: string) => void;
    onNew?: () => void;
};

const styles = {
    nav: {
        width: sp.navigatorWidth,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        background: sp.navBg,
        color: sp.navText,
        padding: `${sp.space12} 0`,
        overflowY: 'auto',
    },
    heading: {display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: `0 ${sp.space16} ${sp.space8}`, fontWeight: 600},
    item: {
        display: 'flex',
        alignItems: 'center',
        gap: sp.space8,
        width: '100%',
        padding: `${sp.space6} ${sp.space16}`,
        border: 'none',
        borderLeft: '3px solid transparent',
        background: 'transparent',
        color: 'inherit',
        textAlign: 'left',
        cursor: 'pointer',
    },
    badge: {
        fontSize: sp.fontSize11,
        fontWeight: 700,
        padding: `1px ${sp.space6}`,
        borderRadius: sp.radius4,
        background: sp.navHover,
    },
    row: {display: 'flex', alignItems: 'center'},
    manage: {border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: `${sp.space4} ${sp.space12}`, opacity: 0.7},
    newButton: {
        margin: `${sp.space8} ${sp.space16} 0`,
        padding: `${sp.space6} 10px`,
        border: `1px solid ${sp.navHover}`,
        borderRadius: sp.radius4,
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
                                background: active ? sp.navSelected : 'transparent',
                                borderLeftColor: active ? sp.navActive : 'transparent',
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

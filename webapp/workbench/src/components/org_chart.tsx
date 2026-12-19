// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import Loading from './loading';

import {departmentTree, displayName, usePeople} from '../people_store';
import {sp} from '../style_tokens';
import type {Department, HRProfile, TeamUser} from '../types';

export type OrgNode = {
    dept: Department;
    head?: TeamUser;
    members: TeamUser[];
    children: OrgNode[];
};

const byUserName = (a: TeamUser, b: TeamUser) => {
    const x = displayName(a).toLowerCase();
    const y = displayName(b).toLowerCase();
    if (x !== y) {
        return x < y ? -1 : 1;
    }
    if (a.id === b.id) {
        return 0;
    }
    return a.id < b.id ? -1 : 1;
};

// Nested department nodes (roots in departmentTree order) plus the users without a known department.
export function buildOrgTree(depts: Department[], profiles: Record<string, HRProfile>, users: TeamUser[]): {roots: OrgNode[]; unassigned: TeamUser[]} {
    const ids = new Set(depts.map((d) => d.id));
    const byId = new Map(users.map((u) => [u.id, u]));
    const nodes = new Map<string, OrgNode>();
    for (const d of depts) {
        nodes.set(d.id, {dept: d, head: byId.get(d.head_user_id), members: [], children: []});
    }
    const unassigned: TeamUser[] = [];
    for (const u of users) {
        const dep = profiles[u.id]?.department_id || '';
        const node = ids.has(dep) ? nodes.get(dep) : undefined;
        if (!node) {
            unassigned.push(u);
        } else if (node.head?.id !== u.id) {
            node.members.push(u);
        }
    }
    nodes.forEach((n) => n.members.sort(byUserName));
    unassigned.sort(byUserName);

    // departmentTree is pre-order and cycle-safe; a node's parent is the nearest earlier entry one level up.
    const roots: OrgNode[] = [];
    const stack: OrgNode[] = [];
    for (const {dept, depth} of departmentTree(depts)) {
        const node = nodes.get(dept.id)!;
        stack.length = depth;
        if (depth === 0) {
            roots.push(node);
        } else {
            stack[depth - 1].children.push(node);
        }
        stack[depth] = node;
    }
    return {roots, unassigned};
}

const styles: Record<string, React.CSSProperties> = {
    card: {border: `1px solid ${sp.border}`, borderRadius: sp.radius8, padding: sp.space12, marginBottom: sp.space8, background: sp.panelBg},
    children: {marginLeft: sp.space24, marginTop: sp.space8},
    name: {margin: 0, fontSize: sp.fontSize14, fontWeight: 600, color: sp.text},
    muted: {color: sp.textSecondary, fontSize: sp.fontSize12},
    list: {margin: `${sp.space4} 0 0`, paddingLeft: sp.space16, fontSize: sp.fontSize14, color: sp.text},
};

const Members = ({users}: {users: TeamUser[]}) => (
    <ul style={styles.list}>
        {users.map((u) => <li key={u.id}>{displayName(u)}</li>)}
    </ul>
);

const Card = ({node, profiles}: {node: OrgNode; profiles: Record<string, HRProfile>}) => {
    const head = node.head;
    const headTitle = head ? (profiles[head.id]?.title || head.position) : '';
    return (
        <div>
            <div style={styles.card}>
                <h3 style={styles.name}>{node.dept.name}</h3>
                {head && (
                    <div style={styles.muted}>
                        {'Head: '}{displayName(head)}{headTitle ? `, ${headTitle}` : ''}
                    </div>
                )}
                {node.members.length > 0 && <Members users={node.members}/>}
            </div>
            {node.children.length > 0 && (
                <div style={styles.children}>
                    {node.children.map((c) => (
                        <Card
                            key={c.dept.id}
                            node={c}
                            profiles={profiles}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};

const OrgChart = () => {
    const {departments, profiles, users, loading} = usePeople();
    const {roots, unassigned} = buildOrgTree(departments, profiles, users);
    if (loading && users.length === 0) {
        return <Loading style={styles.muted}/>;
    }
    return (
        <div>
            {roots.length === 0 && <div style={styles.muted}>{'No departments yet.'}</div>}
            {roots.map((n) => (
                <Card
                    key={n.dept.id}
                    node={n}
                    profiles={profiles}
                />
            ))}
            {unassigned.length > 0 && (
                <div style={styles.card}>
                    <h3 style={styles.name}>{'No department'}</h3>
                    <Members users={unassigned}/>
                </div>
            )}
        </div>
    );
};

export default OrgChart;

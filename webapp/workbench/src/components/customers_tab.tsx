// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import {control} from './controls';
import {FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';

import {addContact, useContacts} from '../contacts_store';
import {leadsForCustomer, useCrm} from '../crm_store';
import {displayName, usePeople} from '../people_store';
import {sp} from '../style_tokens';

type Props = {
    teamId: string;
};

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, color: sp.text},
    bar: {display: 'flex', alignItems: 'center', gap: sp.space8},
    searchInput: {...control.input, flex: 1, maxWidth: 360},
    table: {width: '100%', borderCollapse: 'collapse'},
    th: {textAlign: 'left', padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize12, color: sp.textSecondary},
    td: {padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize14, verticalAlign: 'middle'},
    muted: {color: sp.textSecondary},
    heading: {fontSize: sp.fontSize14, fontWeight: 600, margin: 0},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

const fields: FormField[] = [
    {key: 'name', label: 'Name', type: 'text', required: true, maxLength: 255},
    {key: 'email', label: 'Email', type: 'text', maxLength: 254},
    {key: 'phone', label: 'Phone', type: 'text', maxLength: 64},
];

function CustomersTab({teamId}: Props) {
    const {contacts} = useContacts();
    const {funnels, leads} = useCrm();
    const {users} = usePeople();
    const [term, setTerm] = useState('');
    const [selected, setSelected] = useState('');
    const [creating, setCreating] = useState(false);

    useEffect(() => {
        setSelected('');
        setCreating(false);
    }, [teamId]);

    const orgs = contacts.filter((c) => c.kind === 'organization');
    const needle = term.trim().toLowerCase();
    const rows = orgs.filter((o) => !needle || o.name.toLowerCase().includes(needle) || o.email.toLowerCase().includes(needle));
    const current = orgs.find((o) => o.id === selected);

    const stageName = (funnelId: string, stageId: string) => funnels.find((f) => f.id === funnelId)?.stages.find((s) => s.id === stageId)?.name ?? '';
    const ownerName = (id: string) => {
        const u = users.find((x) => x.id === id);
        return u ? displayName(u) : id;
    };
    const customerLeads = current ? leadsForCustomer(leads, current.id) : [];

    return (
        <div style={styles.root}>
            <div style={styles.bar}>
                {icon('magnify')}
                <input
                    type='search'
                    style={styles.searchInput}
                    aria-label='Search customers'
                    placeholder='Search customers'
                    value={term}
                    onChange={(e) => setTerm(e.target.value)}
                />
                <button
                    type='button'
                    style={control.buttonPrimary}
                    onClick={() => setCreating(true)}
                >
                    {icon('plus')}{' New customer'}
                </button>
            </div>
            {orgs.length === 0 && <div style={styles.muted}>{'No customers yet.'}</div>}
            {orgs.length > 0 && (
                <table style={styles.table}>
                    <thead>
                        <tr>
                            {['Name', 'Email', 'Phone', 'Open leads'].map((h) => (
                                <th
                                    key={h}
                                    style={styles.th}
                                    scope='col'
                                >{h}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((o) => (
                            <tr
                                key={o.id}
                                tabIndex={0}
                                aria-selected={o.id === selected}
                                onClick={() => setSelected(o.id)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        setSelected(o.id);
                                    }
                                }}
                            >
                                <td style={styles.td}>{icon('office-building-outline')}{` ${o.name}`}</td>
                                <td style={styles.td}>{o.email}</td>
                                <td style={styles.td}>{o.phone}</td>
                                <td style={styles.td}>{leadsForCustomer(leads, o.id).filter((l) => l.status === 'open').length}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {current && (
                <div>
                    <h3 style={styles.heading}>{`Leads for ${current.name}`}</h3>
                    {customerLeads.length === 0 && <div style={styles.muted}>{'No leads for this customer.'}</div>}
                    {customerLeads.length > 0 && (
                        <table style={styles.table}>
                            <thead>
                                <tr>
                                    {['Title', 'Funnel', 'Stage', 'Status', 'Owner'].map((h) => (
                                        <th
                                            key={h}
                                            style={styles.th}
                                            scope='col'
                                        >{h}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {customerLeads.map((l) => (
                                    <tr key={l.id}>
                                        <td style={styles.td}>{l.title}</td>
                                        <td style={styles.td}>{funnels.find((f) => f.id === l.funnel_id)?.name ?? ''}</td>
                                        <td style={styles.td}>{stageName(l.funnel_id, l.stage_id)}</td>
                                        <td style={styles.td}>{l.status}</td>
                                        <td style={styles.td}>{ownerName(l.owner_id)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
            )}
            {creating && (
                <FormDialog
                    title='New customer'
                    fields={fields}
                    initial={{}}
                    submitLabel='Create'
                    onSubmit={(v) => addContact({kind: 'organization', name: v.name, organization_id: '', title: '', email: v.email, phone: v.phone, location: '', notes: ''})}
                    onClose={() => setCreating(false)}
                />
            )}
        </div>
    );
}

export default CustomersTab;

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import {control} from './controls';
import {FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';

import {addContact, useContacts} from '../contacts_store';
import {applicationsForCandidate, useRecruiting} from '../recruiting_store';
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

function CandidatesTab({teamId}: Props) {
    const {contacts} = useContacts();
    const {vacancies, applications} = useRecruiting();
    const [term, setTerm] = useState('');
    const [selected, setSelected] = useState('');
    const [creating, setCreating] = useState(false);

    useEffect(() => {
        setSelected('');
        setCreating(false);
    }, [teamId]);

    const persons = contacts.filter((c) => c.kind === 'person');
    const needle = term.trim().toLowerCase();
    const rows = persons.filter((p) => !needle || p.name.toLowerCase().includes(needle) || p.email.toLowerCase().includes(needle));
    const current = persons.find((p) => p.id === selected);
    const currentApps = current ? applicationsForCandidate(applications, current.id) : [];

    return (
        <div style={styles.root}>
            <div style={styles.bar}>
                {icon('magnify')}
                <input
                    type='search'
                    style={styles.searchInput}
                    aria-label='Search candidates'
                    placeholder='Search candidates'
                    value={term}
                    onChange={(e) => setTerm(e.target.value)}
                />
                <button
                    type='button'
                    style={control.buttonPrimary}
                    onClick={() => setCreating(true)}
                >
                    {icon('plus')}{' New candidate'}
                </button>
            </div>
            {persons.length === 0 && <div style={styles.muted}>{'No candidates yet.'}</div>}
            {persons.length > 0 && (
                <table style={styles.table}>
                    <thead>
                        <tr>
                            {['Name', 'Email', 'Phone', 'Active applications'].map((h) => (
                                <th
                                    key={h}
                                    style={styles.th}
                                    scope='col'
                                >{h}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((p) => (
                            <tr
                                key={p.id}
                                tabIndex={0}
                                aria-selected={p.id === selected}
                                onClick={() => setSelected(p.id)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        setSelected(p.id);
                                    }
                                }}
                            >
                                <td style={styles.td}>{icon('account-outline')}{` ${p.name}`}</td>
                                <td style={styles.td}>{p.email}</td>
                                <td style={styles.td}>{p.phone}</td>
                                <td style={styles.td}>{applicationsForCandidate(applications, p.id).filter((a) => a.status === 'active').length}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {current && (
                <div>
                    <h3 style={styles.heading}>{`Applications for ${current.name}`}</h3>
                    {currentApps.length === 0 && <div style={styles.muted}>{'No applications for this candidate.'}</div>}
                    {currentApps.length > 0 && (
                        <table style={styles.table}>
                            <thead>
                                <tr>
                                    {['Vacancy', 'Stage', 'Status'].map((h) => (
                                        <th
                                            key={h}
                                            style={styles.th}
                                            scope='col'
                                        >{h}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {currentApps.map((a) => {
                                    const v = vacancies.find((x) => x.id === a.vacancy_id);
                                    return (
                                        <tr key={a.id}>
                                            <td style={styles.td}>{v?.title ?? ''}</td>
                                            <td style={styles.td}>{v?.stages.find((s) => s.id === a.stage_id)?.name ?? ''}</td>
                                            <td style={styles.td}>{a.status}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </div>
            )}
            {creating && (
                <FormDialog
                    title='New candidate'
                    fields={fields}
                    initial={{}}
                    submitLabel='Create'
                    onSubmit={(v) => addContact({kind: 'person', name: v.name, organization_id: '', title: '', email: v.email, phone: v.phone, location: '', notes: ''})}
                    onClose={() => setCreating(false)}
                />
            )}
        </div>
    );
}

export default CandidatesTab;

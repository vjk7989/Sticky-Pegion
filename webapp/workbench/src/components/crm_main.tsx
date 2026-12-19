// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import {control} from './controls';
import CustomersTab from './customers_tab';
import FunnelsTab from './funnels_tab';
import {ErrorBanner} from './hr_form_dialog';
import LeadsBoard from './leads_board';
import {useCurrentTeamId} from './tracker_main';

import {loadContacts, useContacts} from '../contacts_store';
import {loadCrm, useCrm} from '../crm_store';
import {loadPeople, usePeople} from '../people_store';
import {sp} from '../style_tokens';

const TABS = [
    {id: 'leads', label: 'Leads', Panel: LeadsBoard},
    {id: 'customers', label: 'Customers', Panel: CustomersTab},
    {id: 'funnels', label: 'Funnels', Panel: FunnelsTab},
];

const styles = {
    root: {height: '100%', padding: sp.space24, overflowY: 'auto', background: sp.panelBg, color: sp.text, border: `1px solid ${sp.border}`, borderRadius: sp.radius8},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    tabs: {display: 'flex', gap: sp.space8, marginBottom: sp.space16},
    active: {...control.buttonPrimary},
} satisfies Record<string, React.CSSProperties>;

function CrmMain() {
    const teamId = useCurrentTeamId();
    const crm = useCrm();
    const contacts = useContacts();
    const people = usePeople();
    const [tab, setTab] = useState('leads');

    useEffect(() => {
        if (teamId) {
            loadCrm(teamId).catch(() => {});
            loadContacts(teamId).catch(() => {});
            loadPeople(teamId).catch(() => {});
        }
    }, [teamId]);

    const Panel = (TABS.find((t) => t.id === tab) ?? TABS[0]).Panel;
    const error = crm.error || contacts.error || people.error;

    return (
        <div style={styles.root}>
            <h2 style={styles.title}>{'CRM'}</h2>
            <div
                role='tablist'
                style={styles.tabs}
            >
                {TABS.map((t) => (
                    <button
                        key={t.id}
                        type='button'
                        role='tab'
                        aria-selected={t.id === tab}
                        style={t.id === tab ? styles.active : control.button}
                        onClick={() => setTab(t.id)}
                    >
                        {t.label}
                    </button>
                ))}
            </div>
            <ErrorBanner message={error}/>
            <div role='tabpanel'>
                <Panel teamId={teamId}/>
            </div>
        </div>
    );
}

export default CrmMain;

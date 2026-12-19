// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import {control} from './controls';
import DepartmentsTab from './departments_tab';
import ExternalContactsTab from './external_contacts_tab';
import {ErrorBanner} from './hr_form_dialog';
import OrgChart from './org_chart';
import PeopleTab from './people_tab';
import TimeOffTab from './time_off_tab';
import {useCurrentTeamId} from './tracker_main';

import {loadPeople, usePeople} from '../people_store';
import {sp} from '../style_tokens';

const TABS = [
    {id: 'people', label: 'People', Panel: PeopleTab},
    {id: 'contacts', label: 'Contacts', Panel: ExternalContactsTab},
    {id: 'departments', label: 'Departments', Panel: DepartmentsTab},
    {id: 'org-chart', label: 'Org chart', Panel: OrgChart},
    {id: 'time-off', label: 'Time off', Panel: TimeOffTab},
];

const styles = {
    root: {height: '100%', padding: sp.space24, overflowY: 'auto', background: sp.panelBg, color: sp.text, border: `1px solid ${sp.border}`, borderRadius: sp.radius8},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    tabs: {display: 'flex', gap: sp.space8, marginBottom: sp.space16},
    active: {...control.buttonPrimary},
} satisfies Record<string, React.CSSProperties>;

function ContactsMain() {
    const teamId = useCurrentTeamId();
    const {error} = usePeople();
    const [tab, setTab] = useState('people');

    useEffect(() => {
        if (teamId) {
            loadPeople(teamId).catch(() => {});
        }
    }, [teamId]);

    const Panel = (TABS.find((t) => t.id === tab) ?? TABS[0]).Panel;

    return (
        <div style={styles.root}>
            <h2 style={styles.title}>{'Contacts'}</h2>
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
                <Panel/>
            </div>
        </div>
    );
}

export default ContactsMain;

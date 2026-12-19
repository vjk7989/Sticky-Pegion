// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import CandidatesTab from './candidates_tab';
import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';
import PipelineBoard from './pipeline_board';
import {useCurrentTeamId} from './tracker_main';
import VacanciesTab from './vacancies_tab';

import {loadContacts, useContacts} from '../contacts_store';
import {loadPeople, usePeople} from '../people_store';
import {loadRecruiting, useRecruiting} from '../recruiting_store';
import {sp} from '../style_tokens';

const TABS = [
    {id: 'pipeline', label: 'Pipeline', Panel: PipelineBoard},
    {id: 'vacancies', label: 'Vacancies', Panel: VacanciesTab},
    {id: 'candidates', label: 'Candidates', Panel: CandidatesTab},
];

const styles = {
    root: {height: '100%', padding: sp.space24, overflowY: 'auto', background: sp.panelBg, color: sp.text, border: `1px solid ${sp.border}`, borderRadius: sp.radius8},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    tabs: {display: 'flex', gap: sp.space8, marginBottom: sp.space16},
    active: {...control.buttonPrimary},
} satisfies Record<string, React.CSSProperties>;

function RecruitingMain() {
    const teamId = useCurrentTeamId();
    const recruiting = useRecruiting();
    const contacts = useContacts();
    const people = usePeople();
    const [tab, setTab] = useState('pipeline');

    useEffect(() => {
        if (teamId) {
            loadRecruiting(teamId).catch(() => {});
            loadContacts(teamId).catch(() => {});
            loadPeople(teamId).catch(() => {});
        }
    }, [teamId]);

    const Panel = (TABS.find((t) => t.id === tab) ?? TABS[0]).Panel;
    const error = recruiting.error || contacts.error || people.error;

    return (
        <div style={styles.root}>
            <h2 style={styles.title}>{'Recruiting'}</h2>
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

export default RecruitingMain;

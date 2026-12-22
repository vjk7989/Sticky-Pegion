// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useState} from 'react';

import {control} from './controls';
import {QaCases} from './qa_cases';
import {QaRuns} from './qa_runs';

import {sp} from '../style_tokens';
import type {Project, Status} from '../types';

const styles = {
    bar: {display: 'flex', gap: sp.space4, marginBottom: sp.space12},
    active: {background: sp.selected, fontWeight: 600},
} satisfies Record<string, React.CSSProperties>;

const TABS = ['Cases', 'Runs'] as const;

export function QaView({project, statuses}: {project: Project; statuses: Status[]}) {
    const [tab, setTab] = useState<typeof TABS[number]>('Cases');
    return (
        <section aria-label='Tests'>
            <div style={styles.bar}>
                {TABS.map((t) => (
                    <button
                        type='button'
                        key={t}
                        aria-pressed={tab === t}
                        style={{...control.button, ...(tab === t ? styles.active : {})}}
                        onClick={() => setTab(t)}
                    >
                        {t}
                    </button>
                ))}
            </div>
            {tab === 'Cases' ? (
                <QaCases project={project}/>
            ) : (
                <QaRuns
                    project={project}
                    statuses={statuses}
                />
            )}
        </section>
    );
}

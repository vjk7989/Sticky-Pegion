// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import {control} from './controls';

import {listIssueTemplates} from '../client';
import type {IssueTemplate} from '../types';

type Props = {
    projectId: string;
    onPick: (template: IssueTemplate) => void;
};

// The template list of the "New issue" row. Absent without templates, so a failed load changes nothing.
export default function TemplateSelect({projectId, onPick}: Props) {
    const [loaded, setLoaded] = useState<{projectId: string; templates: IssueTemplate[]} | null>(null);

    useEffect(() => {
        let current = true;
        listIssueTemplates(projectId).then((templates) => {
            if (current) {
                setLoaded({projectId, templates});
            }
        }, (err) => console.warn('workbench: loading templates failed', err)); // eslint-disable-line no-console
        return () => {
            current = false;
        };
    }, [projectId]);

    if (loaded?.projectId !== projectId || loaded.templates.length === 0) {
        return null;
    }
    return (
        <select
            aria-label='Template'
            style={control.select}
            value=''
            onChange={(e) => {
                const template = loaded.templates.find((t) => t.id === e.target.value);
                if (template) {
                    onPick(template);
                }
            }}
        >
            <option value=''>{'Template'}</option>
            {loaded.templates.map((t) => (
                <option
                    key={t.id}
                    value={t.id}
                >
                    {t.name}
                </option>
            ))}
        </select>
    );
}

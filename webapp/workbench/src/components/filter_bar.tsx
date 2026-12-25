// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {control} from './controls';
import {PRIORITIES} from './issue_list';

import {hasFilters, NONE} from '../filters';
import type {Filters} from '../filters';
import {closedSprints, CURRENT, NEXT, sprintName} from '../sprints';
import {sp} from '../style_tokens';
import type {Component, Label, Milestone, ProjectSprints, Status} from '../types';

type Props = {
    filters: Filters;
    onChange: (next: Filters) => void;
    statuses: Status[];
    assigneeIds: string[];
    names: Record<string, string>; // user id -> display name
    labels: Label[];
    milestones: Milestone[];
    components: Component[];
    sprints?: ProjectSprints;
};

type Option = {value: string; text: string};

const styles = {
    bar: {display: 'flex', flexWrap: 'wrap', gap: sp.space8, alignItems: 'center', margin: `${sp.space8} 0`},
    select: {...control.select},
    clear: {...control.button, textDecoration: 'underline'},
} satisfies Record<string, React.CSSProperties>;

const FilterBar = ({filters, onChange, statuses, assigneeIds, names, labels, milestones, components, sprints}: Props) => {
    const noneOption = {value: NONE, text: 'None'};
    const fields: Array<{key: keyof Filters; label: string; options: Option[]}> = [
        {key: 'status', label: 'Status', options: statuses.map((s) => ({value: s.id, text: s.name}))},
        {key: 'priority', label: 'Priority', options: PRIORITIES.map((p, i) => ({value: String(i), text: p.label}))},
        {key: 'assignee', label: 'Assignee', options: [noneOption, ...assigneeIds.map((id) => ({value: id, text: names[id] ?? id}))]},
        {key: 'label', label: 'Label', options: labels.map((l) => ({value: l.id, text: l.name}))},
        {key: 'milestone', label: 'Milestone', options: [noneOption, ...milestones.map((m) => ({value: m.id, text: m.name}))]},
        {key: 'component', label: 'Component', options: [noneOption, ...components.map((c) => ({value: c.id, text: c.name}))]},
    ];

    // Also shown without sprints while a sprint filter is set, so it can be seen and cleared.
    if (sprints?.items.length || filters.sprint) {
        const closed = closedSprints(sprints?.items ?? []).map((s) => ({value: s.id, text: sprintName(s)}));
        fields.push({key: 'sprint', label: 'Sprint', options: [{value: CURRENT, text: 'Current'}, {value: NEXT, text: 'Next'}, noneOption, ...closed]});
    }

    return (
        <div
            role='group'
            aria-label='Filters'
            style={styles.bar}
        >
            {fields.map(({key, label, options}) => {
                const value = filters[key] ?? '';
                const known = value === '' || options.some((o) => o.value === value);
                return (
                    <select
                        key={key}
                        aria-label={`Filter by ${label.toLowerCase()}`}
                        style={styles.select}
                        value={value}
                        onChange={(e) => onChange({...filters, [key]: e.target.value || undefined})}
                    >
                        <option value=''>{`${label}: any`}</option>
                        {options.map((o) => (
                            <option
                                key={o.value}
                                value={o.value}
                            >
                                {o.text}
                            </option>
                        ))}
                        {!known && <option value={value}>{'Unavailable'}</option>}
                    </select>
                );
            })}
            {hasFilters(filters) && (
                <button
                    type='button'
                    style={styles.clear}
                    onClick={() => onChange({})}
                >
                    {'Clear'}
                </button>
            )}
        </div>
    );
};

export default FilterBar;

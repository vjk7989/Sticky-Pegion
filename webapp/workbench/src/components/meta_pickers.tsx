// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {control} from './controls';

import {sp} from '../style_tokens';
import type {Label} from '../types';

const styles = {
    field: {display: 'flex', alignItems: 'center', gap: sp.space8},
    label: {width: 90, opacity: 0.7},
    labels: {display: 'flex', flexWrap: 'wrap', gap: sp.space8, alignItems: 'center'},
    chip: {display: 'inline-flex', alignItems: 'center', gap: sp.space4},
    swatch: {width: 10, height: 10, borderRadius: '50%', display: 'inline-block'},
    muted: {opacity: 0.7, fontSize: sp.fontSize12},
    remove: {...control.button, border: 'none', background: 'transparent', color: 'inherit', padding: `0 ${sp.space4}`, height: 'auto'},
    select: {...control.select},
    checkbox: {margin: 0},
} satisfies Record<string, React.CSSProperties>;

type SelectProps = {
    name: string;
    value: string;
    items: Array<{id: string; name: string}>; // milestones, components or sprints
    onChange: (id: string) => void;
    noChange?: string; // adds a "No change" option with this value
};

// A select over a project's milestones, components or sprints, plus None. An id that is no longer in the list shows as Unavailable.
export const MetaSelect = ({name, value, items, onChange, noChange}: SelectProps) => (
    <label style={styles.field}>
        <span style={styles.label}>{name}</span>
        <select
            style={styles.select}
            value={value}
            onChange={(e) => onChange(e.target.value)}
        >
            {noChange !== undefined && <option value={noChange}>{'No change'}</option>}
            <option value=''>{'None'}</option>
            {value !== '' && value !== noChange && !items.some((i) => i.id === value) && <option value={value}>{'Unavailable'}</option>}
            {items.map((i) => (
                <option
                    key={i.id}
                    value={i.id}
                >
                    {i.name}
                </option>
            ))}
        </select>
    </label>
);

type LabelsProps = {
    selected: string[];
    labels: Label[];
    onChange: (ids: string[]) => void; // the full, sorted set
    name?: string;
};

export const LabelPicker = ({selected, labels, onChange, name = 'Labels'}: LabelsProps) => {
    const toggle = (id: string, on: boolean) => onChange((on ? [...selected, id] : selected.filter((s) => s !== id)).sort());
    const unknown = selected.filter((id) => !labels.some((l) => l.id === id));
    return (
        <div style={styles.field}>
            <span style={styles.label}>{name}</span>
            <div
                role='group'
                aria-label={name}
                style={styles.labels}
            >
                {labels.length === 0 && (
                    <span style={styles.muted}>{'No labels yet. Add them from Manage labels, milestones and components in the project menu.'}</span>
                )}
                {labels.map((l) => (
                    <label
                        key={l.id}
                        style={styles.chip}
                    >
                        <input
                            type='checkbox'
                            style={styles.checkbox}
                            checked={selected.includes(l.id)}
                            onChange={(e) => toggle(l.id, e.target.checked)}
                        />
                        <span
                            aria-hidden={true}
                            style={{...styles.swatch, background: l.color}}
                        />
                        {l.name}
                    </label>
                ))}
                {unknown.map((id) => (
                    <span
                        key={id}
                        style={styles.chip}
                    >
                        {'Unavailable'}
                        <button
                            type='button'
                            aria-label={`Remove unavailable label ${id}`}
                            style={styles.remove}
                            onClick={() => toggle(id, false)}
                        >
                            {'×'}
                        </button>
                    </span>
                ))}
            </div>
        </div>
    );
};

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type {FormField} from './hr_form_dialog';

import {displayName} from '../people_store';
import type {CardField, TeamUser} from '../types';

type Options = Array<{value: string; label: string}>;

const YES_NO: Options = [{value: 'yes', label: 'Yes'}, {value: 'no', label: 'No'}];

const personName = (id: string, users: TeamUser[]) => {
    const user = users.find((u) => u.id === id);
    return user ? displayName(user) : 'Former member';
};

const select = (field: CardField, options: Options): FormField => ({key: field.id, label: field.label, type: 'select', options: [{value: '', label: 'None'}, ...options]});

// The edit form of the visible fields. values are the card's stored values.
export function cardFormFields(fields: CardField[], users: TeamUser[], values: Record<string, string> = {}): FormField[] {
    return fields.filter((f) => !f.hidden).map((f): FormField => {
        const base = {key: f.id, label: f.label};
        switch (f.kind) {
        case 'choice':
            return select(f, f.options.map((o) => ({value: o.id, label: o.label})));
        case 'yesno':
            return select(f, YES_NO);
        case 'person': {
            const options = users.map((u) => ({value: u.id, label: displayName(u)}));
            const stored = values[f.id];
            if (stored && !users.some((u) => u.id === stored)) {
                options.push({value: stored, label: personName(stored, users)});
            }
            return select(f, options);
        }
        case 'date':
            return {...base, type: 'date'};
        case 'text':
            return {...base, type: 'textarea', maxLength: 1000};
        case 'link':
            return {...base, type: 'text', maxLength: 1000};
        default:
            return {...base, type: 'text'};
        }
    });
}

export function cardValueText(field: CardField, value: string | undefined, users: TeamUser[]): string {
    if (!value) {
        return '';
    }
    switch (field.kind) {
    case 'choice':
        return field.options.find((o) => o.id === value)?.label ?? '';
    case 'yesno':
        return YES_NO.find((o) => o.value === value)?.label ?? '';
    case 'person':
        return personName(value, users);
    default:
        return value;
    }
}

// The visible fields whose value differs, as a patch body: '' clears a value.
export function changedCardValues(fields: CardField[], before: Record<string, string>, after: Record<string, string>): Record<string, string> {
    const changed: Record<string, string> = {};
    for (const f of fields) {
        const value = after[f.id] ?? '';
        if (!f.hidden && value !== (before[f.id] ?? '')) {
            changed[f.id] = value;
        }
    }
    return changed;
}

// A number of up to 15 digits and 6 decimals in millionths: a float would lose the last digits.
function millionths(value: string): bigint {
    const [whole, decimals = ''] = value.split('.');
    return BigInt(whole + decimals.padEnd(6, '0'));
}

// Sorts two stored values of one field. Empty values come last whichever the direction.
export function compareCardValues(field: CardField, a: string | undefined, b: string | undefined, users: TeamUser[], descending = false): number {
    const textA = cardValueText(field, a, users);
    const textB = cardValueText(field, b, users);
    if (!textA || !textB) {
        return Number(!textA) - Number(!textB);
    }
    let order: number;
    if (field.kind === 'number') {
        const x = millionths(textA);
        const y = millionths(textB);
        order = Number(x > y) - Number(x < y);
    } else {
        order = textA.localeCompare(textB);
    }
    return descending ? -order : order;
}

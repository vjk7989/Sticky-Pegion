// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type {Issue} from './types';

export type Filters = {
    status?: string;
    priority?: string;
    assignee?: string;
    label?: string;
    milestone?: string;
    component?: string;
    sprint?: string; // a sprint id, 'none', or 'current' / 'next' (see resolveSprintFilter)
};

export const NONE = 'none';

const KEYS = ['status', 'priority', 'assignee', 'label', 'milestone', 'component', 'sprint'] as const;

export const hasFilters = (f: Filters) => KEYS.some((k) => Boolean(f[k]));

// Reads the filter params from a location search string. Unknown params and empty values are ignored;
// priority is only accepted as 0..4.
export function parseFilters(search: string): Filters {
    const params = new URLSearchParams(search);
    const out: Filters = {};
    for (const k of KEYS) {
        const v = params.get(k);
        if (v && (k !== 'priority' || (/^[0-4]$/).test(v))) {
            out[k] = v;
        }
    }
    return out;
}

function decodeKey(part: string): string {
    const key = part.split('=')[0].replace(/\+/g, ' ');
    try {
        return decodeURIComponent(key);
    } catch {
        return key;
    }
}

// Sets or removes only the filter params. Every other param is kept byte for byte, in its place; a set filter
// replaces its first occurrence (repeats are dropped) or is appended. Returns '' or '?...'.
export function writeFilters(search: string, f: Filters): string {
    const raw = search.startsWith('?') ? search.slice(1) : search;
    const written = new Set<string>();
    const parts: string[] = [];
    for (const part of raw === '' ? [] : raw.split('&')) {
        const key = decodeKey(part) as (typeof KEYS)[number];
        if (!KEYS.includes(key)) {
            parts.push(part);
        } else if (f[key] && !written.has(key)) {
            written.add(key);
            parts.push(`${key}=${encodeURIComponent(f[key] as string)}`);
        }
    }
    for (const k of KEYS) {
        if (f[k] && !written.has(k)) {
            parts.push(`${k}=${encodeURIComponent(f[k] as string)}`);
        }
    }
    return parts.length ? `?${parts.join('&')}` : '';
}

const matchesRef = (value: string | undefined, wanted: string) => (wanted === NONE ? !value : value === wanted);

export function applyFilters(issues: Issue[], f: Filters): Issue[] {
    if (!hasFilters(f)) {
        return issues;
    }
    return issues.filter((i) =>
        (!f.status || i.status_id === f.status) &&
        (!f.priority || i.priority === Number(f.priority)) &&
        (!f.assignee || matchesRef(i.assignee_id, f.assignee)) &&
        (!f.label || (i.label_ids ?? []).includes(f.label)) &&
        (!f.milestone || matchesRef(i.milestone_id, f.milestone)) &&
        (!f.component || matchesRef(i.component_id, f.component)) &&
        (!f.sprint || matchesRef(i.sprint_id, f.sprint)),
    );
}

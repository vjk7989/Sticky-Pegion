// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {formatDueDate} from './due_date';
import type {Filters} from './filters';
import type {ProjectSprints, Sprint} from './types';
import {zonedParts} from './tz';

// The filter words that follow the sprints, so a saved view stays right after a rollover.
export const CURRENT = 'current';
export const NEXT = 'next';

const CLOSED_SHOWN = 10;

const openSprints = (items: Sprint[]) => items.filter((s) => !s.closed_at).sort((a, b) => a.number - b.number);

// The lowest-numbered open sprint, once it has started. None before the first day.
export function currentSprint(items: Sprint[], now: number): Sprint | undefined {
    const first = openSprints(items)[0];
    return first && first.start_at <= now ? first : undefined;
}

// The open sprint after the current one; the first open one while none has started.
export function nextSprint(items: Sprint[], now: number): Sprint | undefined {
    return openSprints(items)[currentSprint(items, now) ? 1 : 0];
}

// The last closed sprints, newest first.
export const closedSprints = (items: Sprint[]) => items.filter((s) => s.closed_at).sort((a, b) => b.number - a.number).slice(0, CLOSED_SHOWN);

export const sprintName = (s: Sprint) => `Sprint ${s.number}`;

// The sprints an issue can be put in (the open ones), plus the closed one it is already in so it reads right.
export const sprintOptions = (items: Sprint[], own?: string) => items.
    filter((s) => !s.closed_at || s.id === own).
    sort((a, b) => a.number - b.number).
    map((s) => ({id: s.id, name: sprintName(s)}));

const day = (ms: number, tz: string) => {
    const {y, m, d} = zonedParts(ms, tz);
    return formatDueDate(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
};

// First and last day in the given zone. end_at is the first moment after the sprint; one closed before that
// (sprints turned off) ends on the day it was closed. A single day is written once. Sprints that never
// started are deleted by the server, not closed.
export const sprintDates = (s: Sprint, tz: string) => {
    const early = s.closed_at >= s.start_at && s.closed_at < s.end_at;
    const first = day(s.start_at, tz);
    const last = day(early ? s.closed_at : s.end_at - 1, tz);
    return first === last ? first : `${first} – ${last}`;
};

// Turns 'current' and 'next' into a sprint id before applyFilters. A word with no sprint stays as it is: no
// issue has it as sprint_id, so it matches nothing. (An empty value would mean "no filter".)
export function resolveSprintFilter(f: Filters, sprints: ProjectSprints | undefined, now: number): Filters {
    if (f.sprint !== CURRENT && f.sprint !== NEXT) {
        return f;
    }
    const found = (f.sprint === CURRENT ? currentSprint : nextSprint)(sprints?.items ?? [], now);
    return found ? {...f, sprint: found.id} : f;
}

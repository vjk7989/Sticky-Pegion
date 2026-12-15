// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Zone math on native Intl only (ADR-037). Weekdays are 0=Monday..6=Sunday.

const DAY_MS = 86400000;
const MINUTE_MS = 60000;

type HostTimezone = {
    useAutomaticTimezone?: boolean | string;
    automaticTimezone?: string;
    manualTimezone?: string;
};

type HostState = {
    entities?: {
        users?: {
            currentUserId?: string;
            profiles?: Record<string, {timezone?: HostTimezone} | undefined>;
        };
    };
};

export type ZonedParts = {y: number; m: number; d: number; h: number; mi: number; weekday: number};

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
    let f = formatters.get(tz);
    if (!f) {
        f = new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            hourCycle: 'h23',
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
        });
        formatters.set(tz, f);
    }
    return f;
}

function isValidZone(tz: string): boolean {
    try {
        formatter(tz);
        return true;
    } catch {
        return false;
    }
}

function browserZone(): string {
    try {
        return new Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch {
        return '';
    }
}

export function userTimezone(hostState: HostState): string {
    const users = hostState?.entities?.users;
    const tz = users?.profiles?.[users.currentUserId || '']?.timezone;
    let chosen = '';
    if (tz) {
        const automatic = tz.useAutomaticTimezone === true || tz.useAutomaticTimezone === 'true';
        chosen = (automatic ? tz.automaticTimezone : tz.manualTimezone) || '';
    }
    const zone = chosen || browserZone() || 'UTC';
    return isValidZone(zone) ? zone : 'UTC';
}

export function zonedParts(ms: number, tz: string): ZonedParts {
    const v: Record<string, number> = {};
    for (const p of formatter(tz).formatToParts(ms)) {
        if (p.type !== 'literal') {
            v[p.type] = Number(p.value);
        }
    }
    return {
        y: v.year,
        m: v.month,
        d: v.day,
        h: v.hour,
        mi: v.minute,
        weekday: (new Date(Date.UTC(v.year, v.month - 1, v.day)).getUTCDay() + 6) % 7,
    };
}

// Zone offset from UTC in ms at the instant ms (minute precision).
function offsetAt(ms: number, tz: string): number {
    const p = zonedParts(ms, tz);
    return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - (Math.floor(ms / MINUTE_MS) * MINUTE_MS);
}

export function zonedTime(y: number, m: number, d: number, h: number, mi: number, tz: string): number {
    const wall = Date.UTC(y, m - 1, d, h, mi);
    const before = offsetAt(wall - DAY_MS, tz);
    const after = offsetAt(wall + DAY_MS, tz);
    let best = Infinity;
    for (const o of new Set([before, after])) {
        const t = wall - o;
        if (offsetAt(t, tz) === o && t < best) {
            best = t;
        }
    }

    // No offset fits: the wall time is in a DST gap. Use the pre-gap offset to move forward.
    return best === Infinity ? wall - before : best;
}

export function addCivilDays(y: number, m: number, d: number, n: number): {y: number; m: number; d: number} {
    const t = new Date(Date.UTC(y, m - 1, d + n));
    return {y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate()};
}

export function startOfZonedDay(ms: number, tz: string): number {
    const p = zonedParts(ms, tz);
    return zonedTime(p.y, p.m, p.d, 0, 0, tz);
}

export function weekStart(ms: number, tz: string): number {
    const p = zonedParts(ms, tz);
    const c = addCivilDays(p.y, p.m, p.d, -p.weekday);
    return zonedTime(c.y, c.m, c.d, 0, 0, tz);
}

export function runeLength(s: string): number {
    return [...s].length;
}

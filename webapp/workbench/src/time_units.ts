// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

const pad = (n: number) => String(n).padStart(2, '0');

// Decimal hours ("1,5" or "1.5") to whole minutes; null when not a non-negative number.
export function hoursToMinutes(text: string): number | null {
    const t = text.trim().replace(',', '.');
    if (!(/^(\d+\.?\d*|\.\d+)$/).test(t)) {
        return null;
    }
    const minutes = Math.round(Number(t) * 60);
    return Number.isFinite(minutes) ? minutes : null;
}

export function formatMinutes(min: number): string {
    const h = Math.floor(min / 60);
    const m = min % 60;
    if (h === 0 && m > 0) {
        return `${m}m`;
    }
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

// Today as local YYYY-MM-DD.
export function todayLocal(): string {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

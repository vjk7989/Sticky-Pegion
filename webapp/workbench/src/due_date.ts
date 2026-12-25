// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type {StatusCategory} from './types';
import {zonedParts} from './tz';

// A due date is a calendar day ('YYYY-MM-DD') without a time zone.

const pad = (n: number) => String(n).padStart(2, '0');

// Before today in the viewer's zone, and the work is still open. An unknown category is not overdue.
export function isOverdue(dueDate: string | undefined, category: StatusCategory | undefined, tz: string, now: number = Date.now()): boolean {
    if (!dueDate || !category || category === 'completed' || category === 'canceled') {
        return false;
    }
    const today = zonedParts(now, tz);
    return dueDate < `${today.y}-${pad(today.m)}-${pad(today.d)}`;
}

// The day as written, in the reader's locale; '' when there is none.
export function formatDueDate(dueDate: string | undefined): string {
    if (!dueDate) {
        return '';
    }
    const [y, m, d] = dueDate.split('-').map(Number);
    return new Intl.DateTimeFormat(undefined, {timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric'}).format(Date.UTC(y, m - 1, d));
}

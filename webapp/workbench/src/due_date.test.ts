// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {formatDueDate, isOverdue} from './due_date';

// 2026-03-05 23:30 UTC: already the 6th in Tokyo, still the 5th in New York.
const NOW = Date.UTC(2026, 2, 5, 23, 30);

test('overdue follows the viewer\'s day, not UTC', () => {
    expect(isOverdue('2026-03-05', 'started', 'Asia/Tokyo', NOW)).toBe(true);
    expect(isOverdue('2026-03-05', 'started', 'America/New_York', NOW)).toBe(false);
    expect(isOverdue('2026-03-04', 'backlog', 'UTC', NOW)).toBe(true);
    expect(isOverdue('2026-03-05', 'unstarted', 'UTC', NOW)).toBe(false);
});

test('finished, unknown or undated issues are never overdue', () => {
    expect(isOverdue('2000-01-01', 'completed', 'UTC', NOW)).toBe(false);
    expect(isOverdue('2000-01-01', 'canceled', 'UTC', NOW)).toBe(false);
    expect(isOverdue('2000-01-01', undefined, 'UTC', NOW)).toBe(false);
    expect(isOverdue('', 'started', 'UTC', NOW)).toBe(false);
    expect(isOverdue(undefined, 'started', 'UTC', NOW)).toBe(false);
});

test('a date is shown as the same day everywhere', () => {
    expect(formatDueDate('2026-03-05')).toBe(new Intl.DateTimeFormat(undefined, {timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric'}).format(Date.UTC(2026, 2, 5)));
    expect(formatDueDate('2026-03-05')).toContain('5');
    expect(formatDueDate('')).toBe('');
    expect(formatDueDate(undefined)).toBe('');
});

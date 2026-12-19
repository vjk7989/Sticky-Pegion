// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as api from './client';
import {addTimeOff, getTimeOffState, inclusiveDays, loadTimeOff, monthRange} from './time_off_store';
import type {TimeOff} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

const entry = (id: string): TimeOff => ({id, team_id: 't', user_id: 'u', kind: 'vacation', start_date: '2028-02-01', end_date: '2028-02-02', note: '', created_by: 'u', create_at: 0, update_at: 0});

test('loadTimeOff fills state', async () => {
    mocked.listTimeOff.mockResolvedValue([entry('a')]);
    await loadTimeOff('t1', '2028-02-01', '2028-02-29');
    expect(mocked.listTimeOff).toHaveBeenCalledWith('t1', '2028-02-01', '2028-02-29');
    expect(getTimeOffState().entries.map((e) => e.id)).toEqual(['a']);
    expect(getTimeOffState().loading).toBe(false);
});

test('response for a superseded range is ignored', async () => {
    let release: (v: TimeOff[]) => void = () => undefined;
    mocked.listTimeOff.mockReturnValueOnce(new Promise((r) => {
        release = r;
    }));
    const first = loadTimeOff('t2', '2028-01-01', '2028-01-31');
    mocked.listTimeOff.mockResolvedValue([entry('feb')]);
    await loadTimeOff('t2', '2028-02-01', '2028-02-29');
    release([entry('jan')]);
    await first;
    expect(getTimeOffState().from).toBe('2028-02-01');
    expect(getTimeOffState().entries.map((e) => e.id)).toEqual(['feb']);
});

test('team switch clears entries and a failed reload keeps them', async () => {
    mocked.listTimeOff.mockResolvedValue([entry('a')]);
    await loadTimeOff('t3', '2028-02-01', '2028-02-29');
    mocked.listTimeOff.mockRejectedValue(new Error('boom'));
    await loadTimeOff('t3', '2028-03-01', '2028-03-31');
    expect(getTimeOffState().error).toBe('boom');
    expect(getTimeOffState().entries.map((e) => e.id)).toEqual(['a']);
    mocked.listTimeOff.mockReturnValue(new Promise(() => undefined));
    loadTimeOff('t4', '2028-03-01', '2028-03-31');
    expect(getTimeOffState().entries).toEqual([]);
});

test('mutation rejection sets error and rethrows', async () => {
    mocked.listTimeOff.mockResolvedValue([]);
    await loadTimeOff('t5', '2028-02-01', '2028-02-29');
    mocked.createTimeOff.mockRejectedValue(new Error('nope'));
    await expect(addTimeOff({} as never)).rejects.toThrow('nope');
    expect(getTimeOffState().error).toBe('nope');
});

test('monthRange handles leap February and December', () => {
    expect(monthRange(2028, 2)).toEqual({from: '2028-02-01', to: '2028-02-29'});
    expect(monthRange(2027, 2).to).toBe('2027-02-28');
    expect(monthRange(2027, 12)).toEqual({from: '2027-12-01', to: '2027-12-31'});
});

test('inclusiveDays', () => {
    expect(inclusiveDays('2028-02-10', '2028-02-10')).toBe(1);
    expect(inclusiveDays('2028-01-30', '2028-02-02')).toBe(4);
});

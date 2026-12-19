// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as api from './client';
import {addTimeOff, editTimeOff, getTimeOffState, inclusiveDays, loadTimeOff, monthRange, removeTimeOff} from './time_off_store';
import type {TimeOff} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

const entry = (id: string): TimeOff => ({id, team_id: 't', user_id: 'u', kind: 'vacation', start_date: '2028-02-01', end_date: '2028-02-02', note: '', created_by: 'u', create_at: 0, update_at: 0});
const INPUT = {kind: 'sick' as const, start_date: '2028-02-03', end_date: '2028-02-04', note: ''};

function deferred<T>() {
    let resolve: (v: T) => void = () => undefined;
    let reject: (e: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

// Each list call answers with one entry tagged by its arguments.
function stubTagged() {
    mocked.listTimeOff.mockImplementation(async (t, f, to) => [entry(`${t}|${f}|${to}`)]);
}

const entryIds = () => getTimeOffState().entries.map((e) => e.id);

beforeEach(() => {
    jest.resetAllMocks();
});

describe('loadTimeOff staleness', () => {
    test.each([
        ['team', ['sA', '2028-01-01', '2028-01-31'], ['sB', '2028-01-01', '2028-01-31']],
        ['from', ['sC', '2028-01-01', '2028-01-31'], ['sC', '2028-01-02', '2028-01-31']],
        ['to', ['sD', '2028-01-01', '2028-01-31'], ['sD', '2028-01-01', '2028-01-30']],
    ])('a changed %s makes the slower first response stale', async (_n, a, b) => {
        stubTagged();
        const slow = deferred<TimeOff[]>();
        mocked.listTimeOff.mockReturnValueOnce(slow.promise);
        const first = loadTimeOff(a[0], a[1], a[2]);
        await loadTimeOff(b[0], b[1], b[2]);
        slow.resolve([entry('stale')]);
        await first;
        const s = getTimeOffState();
        expect(entryIds()).toEqual([b.join('|')]);
        expect([s.teamId, s.from, s.to]).toEqual(b);
        expect(s.loading).toBe(false);
    });

    test('first finishing first is overwritten by the second', async () => {
        const slow = deferred<TimeOff[]>();
        mocked.listTimeOff.
            mockResolvedValueOnce([entry('first')]).
            mockReturnValueOnce(slow.promise);
        const first = loadTimeOff('ooA', '2028-01-01', '2028-01-31');
        const second = loadTimeOff('ooA', '2028-02-01', '2028-02-29');
        await first;
        expect(entryIds()).toEqual([]);
        expect(getTimeOffState().loading).toBe(true);
        slow.resolve([entry('second')]);
        await second;
        expect(entryIds()).toEqual(['second']);
    });

    test('three racing loads resolving in reverse order keep only the last', async () => {
        const d = [deferred<TimeOff[]>(), deferred<TimeOff[]>(), deferred<TimeOff[]>()];
        d.forEach((x) => mocked.listTimeOff.mockReturnValueOnce(x.promise));
        const p = [
            loadTimeOff('r3', '2028-01-01', '2028-01-31'),
            loadTimeOff('r3', '2028-02-01', '2028-02-29'),
            loadTimeOff('r3', '2028-03-01', '2028-03-31'),
        ];
        d[2].resolve([entry('c')]);
        await p[2];
        d[1].resolve([entry('b')]);
        d[0].resolve([entry('a')]);
        await Promise.all(p);
        expect(entryIds()).toEqual(['c']);
        expect(getTimeOffState().from).toBe('2028-03-01');
    });

    test('a stale rejection does not set an error', async () => {
        stubTagged();
        const slow = deferred<TimeOff[]>();
        mocked.listTimeOff.mockReturnValueOnce(slow.promise);
        const first = loadTimeOff('srA', '2028-01-01', '2028-01-31');
        await loadTimeOff('srB', '2028-01-01', '2028-01-31');
        slow.reject(new Error('old'));
        await first;
        expect(getTimeOffState().error).toBe('');
        expect(entryIds()).toEqual(['srB|2028-01-01|2028-01-31']);
    });

    test('the request uses the new team and range', async () => {
        mocked.listTimeOff.mockResolvedValue([]);
        await loadTimeOff('args', '2100-02-01', '2100-02-28');
        expect(mocked.listTimeOff).toHaveBeenCalledWith('args', '2100-02-01', '2100-02-28');
        const s = getTimeOffState();
        expect([s.teamId, s.from, s.to]).toEqual(['args', '2100-02-01', '2100-02-28']);
    });
});

describe('team switch and errors', () => {
    test('a team switch clears entries synchronously and sets loading', async () => {
        stubTagged();
        await loadTimeOff('swA', '2028-01-01', '2028-01-31');
        expect(entryIds()).toHaveLength(1);
        const slow = deferred<TimeOff[]>();
        mocked.listTimeOff.mockReturnValueOnce(slow.promise);
        const p = loadTimeOff('swB', '2028-01-01', '2028-01-31');
        expect(entryIds()).toEqual([]);
        expect(getTimeOffState().loading).toBe(true);
        expect(getTimeOffState().teamId).toBe('swB');
        slow.resolve([entry('b')]);
        await p;
        expect(entryIds()).toEqual(['b']);
    });

    test('a range change on the same team keeps entries while loading', async () => {
        stubTagged();
        await loadTimeOff('keep', '2028-01-01', '2028-01-31');
        const slow = deferred<TimeOff[]>();
        mocked.listTimeOff.mockReturnValueOnce(slow.promise);
        const p = loadTimeOff('keep', '2028-02-01', '2028-02-29');
        expect(entryIds()).toEqual(['keep|2028-01-01|2028-01-31']);
        expect(getTimeOffState().from).toBe('2028-02-01');
        slow.resolve([]);
        await p;
    });

    test('an error keeps entries, sets error and clears loading', async () => {
        stubTagged();
        await loadTimeOff('err', '2028-01-01', '2028-01-31');
        mocked.listTimeOff.mockRejectedValueOnce(new Error('down'));
        await loadTimeOff('err', '2028-01-01', '2028-01-31');
        expect(getTimeOffState().error).toBe('down');
        expect(getTimeOffState().loading).toBe(false);
        expect(entryIds()).toEqual(['err|2028-01-01|2028-01-31']);
    });

    test('a non-Error rejection gives a generic message', async () => {
        mocked.listTimeOff.mockRejectedValueOnce(42);
        await loadTimeOff('gen', '2028-01-01', '2028-01-31');
        expect(getTimeOffState().error).toBe('Request failed');
    });

    test('the next load clears a previous error', async () => {
        mocked.listTimeOff.mockRejectedValueOnce(new Error('x')).mockResolvedValue([]);
        await loadTimeOff('clr', '2028-01-01', '2028-01-31');
        expect(getTimeOffState().error).toBe('x');
        await loadTimeOff('clr', '2028-01-01', '2028-01-31');
        expect(getTimeOffState().error).toBe('');
    });
});

describe('mutations', () => {
    type M = [string, () => Promise<void>, () => jest.Mock, unknown[]];
    const CASES: M[] = [
        ['addTimeOff', () => addTimeOff(INPUT), () => mocked.createTimeOff as unknown as jest.Mock, ['MUT', INPUT]],
        ['editTimeOff', () => editTimeOff('o1', {note: 'n'}), () => mocked.patchTimeOff as unknown as jest.Mock, ['o1', {note: 'n'}]],
        ['removeTimeOff', () => removeTimeOff('o1'), () => mocked.deleteTimeOff as unknown as jest.Mock, ['o1']],
    ];

    test.each(CASES)('%s calls the client then reloads the current team and range', async (_n, run, client, args) => {
        stubTagged();
        await loadTimeOff('MUT', '2028-02-01', '2028-02-29');
        jest.clearAllMocks();
        client().mockResolvedValue(undefined);
        await run();
        expect(client()).toHaveBeenCalledWith(...args);
        expect(mocked.listTimeOff).toHaveBeenCalledTimes(1);
        expect(mocked.listTimeOff).toHaveBeenCalledWith('MUT', '2028-02-01', '2028-02-29');
        expect(client().mock.invocationCallOrder[0]).toBeLessThan(mocked.listTimeOff.mock.invocationCallOrder[0]);
        expect(entryIds()).toEqual(['MUT|2028-02-01|2028-02-29']);
    });

    test.each(CASES)('%s reject sets error, rethrows, keeps entries and does not reload', async (_n, run, client) => {
        stubTagged();
        await loadTimeOff('MUTX', '2028-02-01', '2028-02-29');
        const before = getTimeOffState().entries;
        jest.clearAllMocks();
        const err = new Error('denied');
        client().mockRejectedValue(err);
        await expect(run()).rejects.toBe(err);
        expect(getTimeOffState().error).toBe('denied');
        expect(getTimeOffState().entries).toBe(before);
        expect(mocked.listTimeOff).not.toHaveBeenCalled();
    });

    test('a non-Error reject sets the generic message and rethrows the original', async () => {
        mocked.listTimeOff.mockResolvedValue([]);
        await loadTimeOff('MUTG', '2028-02-01', '2028-02-29');
        mocked.deleteTimeOff.mockRejectedValue('raw');
        await expect(removeTimeOff('o1')).rejects.toBe('raw');
        expect(getTimeOffState().error).toBe('Request failed');
    });
});

describe('monthRange', () => {
    const DAYS_2027 = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

    test.each(DAYS_2027.map((d, i) => [i + 1, d]))('2027 month %i ends on day %i', (m, d) => {
        const mm = String(m).padStart(2, '0');
        expect(monthRange(2027, m)).toEqual({from: `2027-${mm}-01`, to: `2027-${mm}-${d}`});
    });

    test('leap years: 2028 and 2000 have Feb 29, 2100 does not', () => {
        expect(monthRange(2028, 2).to).toBe('2028-02-29');
        expect(monthRange(2000, 2).to).toBe('2000-02-29');
        expect(monthRange(2100, 2).to).toBe('2100-02-28');
        expect(monthRange(1900, 2).to).toBe('1900-02-28');
    });

    test('single-digit months are zero padded, two-digit months are not', () => {
        expect(monthRange(2028, 1)).toEqual({from: '2028-01-01', to: '2028-01-31'});
        expect(monthRange(2028, 9)).toEqual({from: '2028-09-01', to: '2028-09-30'});
        expect(monthRange(2028, 10)).toEqual({from: '2028-10-01', to: '2028-10-31'});
    });

    test('December does not roll into the next year', () => {
        expect(monthRange(2099, 12)).toEqual({from: '2099-12-01', to: '2099-12-31'});
    });
});

describe('inclusiveDays', () => {
    test('same day is 1', () => {
        expect(inclusiveDays('2027-06-15', '2027-06-15')).toBe(1);
    });

    test('across a month boundary', () => {
        expect(inclusiveDays('2027-02-27', '2027-03-02')).toBe(4);
        expect(inclusiveDays('2028-02-28', '2028-03-01')).toBe(3);
    });

    test('across a year boundary', () => {
        expect(inclusiveDays('2027-12-30', '2028-01-02')).toBe(4);
    });

    test('a full leap year is 366 days, a full common year 365', () => {
        expect(inclusiveDays('2028-01-01', '2028-12-31')).toBe(366);
        expect(inclusiveDays('2027-01-01', '2027-12-31')).toBe(365);
        expect(inclusiveDays('2100-01-01', '2100-12-31')).toBe(365);
    });

    // The Jest process is pinned to TZ=UTC and Node will not switch zones at runtime here, so a fake Date
    // stands in for a zone with DST: local time is UTC-5 in winter and UTC-4 from April to October.
    describe('independent of TZ', () => {
        const RealDate = Date;
        const H = 3600000;
        const offsetForLocalMonth = (m: number) => (m >= 3 && m <= 9 ? -4 : -5);

        class DstDate extends RealDate {
            constructor(...args: unknown[]) {
                if (args.length > 1) {
                    const [y, m, d = 1, h = 0, mi = 0, s = 0, ms = 0] = args as number[];
                    super(RealDate.UTC(y, m, d, h, mi, s, ms) - (offsetForLocalMonth(m) * H));
                } else {
                    super(...(args as []));
                }
            }

            private local() {
                const guess = new RealDate(this.getTime() - (5 * H));
                return new RealDate(this.getTime() + (offsetForLocalMonth(guess.getUTCMonth()) * H));
            }

            getFullYear() {
                return this.local().getUTCFullYear();
            }

            getMonth() {
                return this.local().getUTCMonth();
            }

            getDate() {
                return this.local().getUTCDate();
            }

            getHours() {
                return this.local().getUTCHours();
            }

            getTimezoneOffset() {
                return -offsetForLocalMonth(this.local().getUTCMonth()) * 60;
            }
        }

        beforeEach(() => {
            (global as unknown as {Date: DateConstructor}).Date = DstDate as unknown as DateConstructor;
        });
        afterEach(() => {
            (global as unknown as {Date: DateConstructor}).Date = RealDate;
        });

        test('the fake zone really has DST (local-time day math would be off)', () => {
            expect(new Date(2027, 0, 1).getTimezoneOffset()).toBe(300);
            expect(new Date(2027, 5, 1).getTimezoneOffset()).toBe(240);
            const localDays = (new Date(2027, 4, 1).getTime() - new Date(2027, 0, 1).getTime()) / 86400000;
            expect(Number.isInteger(localDays)).toBe(false);
        });

        test('whole-day counts and month ranges across DST changes', () => {
            expect(inclusiveDays('2027-03-01', '2027-04-30')).toBe(61);
            expect(inclusiveDays('2027-10-25', '2027-11-08')).toBe(15);
            expect(inclusiveDays('2028-01-01', '2028-12-31')).toBe(366);
            expect(inclusiveDays('2027-04-01', '2027-04-01')).toBe(1);
            expect(monthRange(2027, 3)).toEqual({from: '2027-03-01', to: '2027-03-31'});
            expect(monthRange(2028, 2)).toEqual({from: '2028-02-01', to: '2028-02-29'});
        });
    });
});

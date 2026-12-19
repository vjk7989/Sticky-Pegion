// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as api from './client';
import {addLead, editLead, getCrmState, leadColumns, leadsForCustomer, loadCrm, moveLead, removeFunnel, removeLead, saveFunnel} from './crm_store';
import type {Funnel, FunnelStage, Lead} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

const stage = (id: string, position: number, funnelId = 'f1'): FunnelStage => ({id, funnel_id: funnelId, name: id, position});
const funnel = (id: string, stages: FunnelStage[] = []): Funnel => ({id, team_id: 't', name: id, stages, created_by: 'u', create_at: 0, update_at: 0});
const lead = (id: string, over: Partial<Lead> = {}): Lead => ({id, team_id: 't', funnel_id: 'f1', stage_id: 's1', customer_id: '', title: id, owner_id: '', status: 'open', created_by: 'u', create_at: 0, update_at: 0, ...over});

type Deferred<T> = {promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void};
function deferred<T>(): Deferred<T> {
    let resolve: (v: T) => void = () => undefined;
    let reject: (e: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

const flush = () => new Promise((r) => setTimeout(r, 0));

async function seed(teamId: string, funnels: Funnel[], leads: Lead[]) {
    mocked.listFunnels.mockResolvedValue(funnels);
    mocked.listLeads.mockResolvedValue(leads);
    await loadCrm(teamId);
    mocked.listFunnels.mockClear();
    mocked.listLeads.mockClear();
}

beforeEach(() => {
    jest.resetAllMocks();
});

describe('loadCrm', () => {
    test('fills funnels and leads for the team and clears loading/error', async () => {
        await seed('load-1', [funnel('f1')], [lead('a')]);
        const s = getCrmState();
        expect(s.teamId).toBe('load-1');
        expect(s.funnels.map((f) => f.id)).toEqual(['f1']);
        expect(s.leads.map((l) => l.id)).toEqual(['a']);
        expect(s.loading).toBe(false);
        expect(s.error).toBe('');
    });

    test('both lists are requested with the new team id', async () => {
        mocked.listFunnels.mockResolvedValue([]);
        mocked.listLeads.mockResolvedValue([]);
        await loadCrm('load-2');
        expect(mocked.listFunnels).toHaveBeenCalledWith('load-2');
        expect(mocked.listLeads).toHaveBeenCalledWith('load-2');
    });

    test('loading is true while the request is in flight, and team switch clears old data', async () => {
        await seed('load-3a', [funnel('f1')], [lead('a')]);
        const f = deferred<Funnel[]>();
        mocked.listFunnels.mockReturnValueOnce(f.promise);
        mocked.listLeads.mockResolvedValueOnce([]);
        const p = loadCrm('load-3b');
        expect(getCrmState().loading).toBe(true);
        expect(getCrmState().teamId).toBe('load-3b');
        expect(getCrmState().funnels).toEqual([]);
        expect(getCrmState().leads).toEqual([]);
        f.resolve([]);
        await p;
        expect(getCrmState().loading).toBe(false);
    });

    test('failed load sets error and clears loading; next success clears error', async () => {
        mocked.listFunnels.mockRejectedValueOnce(new Error('boom'));
        mocked.listLeads.mockResolvedValueOnce([]);
        await loadCrm('load-4');
        expect(getCrmState().error).toBe('boom');
        expect(getCrmState().loading).toBe(false);

        mocked.listFunnels.mockResolvedValueOnce([funnel('f1')]);
        mocked.listLeads.mockResolvedValueOnce([]);
        await loadCrm('load-4');
        expect(getCrmState().error).toBe('');
        expect(getCrmState().funnels.map((f) => f.id)).toEqual(['f1']);
    });

    test('non-Error rejection yields the generic message', async () => {
        mocked.listFunnels.mockResolvedValueOnce([]);
        mocked.listLeads.mockRejectedValueOnce('weird');
        await loadCrm('load-5');
        expect(getCrmState().error).toBe('Request failed');
    });

    test('stale guard: older team resolving after the newer one is ignored', async () => {
        const slowF = deferred<Funnel[]>();
        const slowL = deferred<Lead[]>();
        mocked.listFunnels.mockReturnValueOnce(slowF.promise);
        mocked.listLeads.mockReturnValueOnce(slowL.promise);
        const first = loadCrm('stale-a');

        mocked.listFunnels.mockResolvedValueOnce([funnel('fresh')]);
        mocked.listLeads.mockResolvedValueOnce([lead('fresh')]);
        await loadCrm('stale-b');

        slowF.resolve([funnel('old')]);
        slowL.resolve([lead('old')]);
        await first;
        const s = getCrmState();
        expect(s.teamId).toBe('stale-b');
        expect(s.funnels.map((f) => f.id)).toEqual(['fresh']);
        expect(s.leads.map((l) => l.id)).toEqual(['fresh']);
        expect(s.loading).toBe(false);
    });

    test('stale guard: older team resolving before the newer one does not leak in', async () => {
        const aF = deferred<Funnel[]>();
        const aL = deferred<Lead[]>();
        const bF = deferred<Funnel[]>();
        const bL = deferred<Lead[]>();
        mocked.listFunnels.mockReturnValueOnce(aF.promise).mockReturnValueOnce(bF.promise);
        mocked.listLeads.mockReturnValueOnce(aL.promise).mockReturnValueOnce(bL.promise);
        const first = loadCrm('order-a');
        const second = loadCrm('order-b');

        aF.resolve([funnel('old')]);
        aL.resolve([lead('old')]);
        await first;
        let s = getCrmState();
        expect(s.teamId).toBe('order-b');
        expect(s.funnels).toEqual([]);
        expect(s.leads).toEqual([]);
        expect(s.loading).toBe(true);

        bF.resolve([funnel('fresh')]);
        bL.resolve([lead('fresh')]);
        await second;
        s = getCrmState();
        expect(s.funnels.map((f) => f.id)).toEqual(['fresh']);
        expect(s.leads.map((l) => l.id)).toEqual(['fresh']);
        expect(s.loading).toBe(false);
    });

    test('stale guard: an older failing load does not set error on the new team', async () => {
        const aF = deferred<Funnel[]>();
        mocked.listFunnels.mockReturnValueOnce(aF.promise);
        mocked.listLeads.mockResolvedValueOnce([]);
        const first = loadCrm('err-a');

        mocked.listFunnels.mockResolvedValueOnce([funnel('fresh')]);
        mocked.listLeads.mockResolvedValueOnce([]);
        await loadCrm('err-b');

        aF.reject(new Error('stale failure'));
        await first;
        expect(getCrmState().error).toBe('');
        expect(getCrmState().funnels.map((f) => f.id)).toEqual(['fresh']);
    });
});

describe('mutations', () => {
    test('saveFunnel with empty id creates, with id puts, each then reloads', async () => {
        await seed('mut-1', [], []);
        mocked.createFunnel.mockResolvedValue(funnel('n'));
        mocked.putFunnel.mockResolvedValue(funnel('f1'));
        mocked.listFunnels.mockResolvedValue([funnel('n')]);
        mocked.listLeads.mockResolvedValue([]);
        const input = {name: 'N', stages: [{name: 'a'}]};

        await saveFunnel('', input);
        expect(mocked.createFunnel).toHaveBeenCalledWith('mut-1', input);
        expect(mocked.putFunnel).not.toHaveBeenCalled();
        expect(mocked.listFunnels).toHaveBeenCalledTimes(1);
        expect(getCrmState().funnels.map((f) => f.id)).toEqual(['n']);

        await saveFunnel('f1', input);
        expect(mocked.putFunnel).toHaveBeenCalledWith('f1', input);
        expect(mocked.createFunnel).toHaveBeenCalledTimes(1);
        expect(mocked.listFunnels).toHaveBeenCalledTimes(2);
        expect(mocked.listLeads).toHaveBeenCalledTimes(2);
    });

    test('removeFunnel, addLead, editLead, removeLead call the right client fn and reload', async () => {
        await seed('mut-2', [funnel('f1')], [lead('a')]);
        mocked.listFunnels.mockResolvedValue([]);
        mocked.listLeads.mockResolvedValue([]);
        mocked.deleteFunnel.mockResolvedValue(undefined);
        mocked.createLead.mockResolvedValue(lead('b'));
        mocked.patchLead.mockResolvedValue(lead('a'));
        mocked.deleteLead.mockResolvedValue(undefined);
        const input = {title: 'b', funnel_id: 'f1', stage_id: 's1', customer_id: '', owner_id: '', status: 'open' as const};

        await removeFunnel('f1');
        expect(mocked.deleteFunnel).toHaveBeenCalledWith('f1');
        await addLead(input);
        expect(mocked.createLead).toHaveBeenCalledWith('mut-2', input);
        await editLead('a', {title: 'x'});
        expect(mocked.patchLead).toHaveBeenCalledWith('a', {title: 'x'});
        await removeLead('a');
        expect(mocked.deleteLead).toHaveBeenCalledWith('a');
        expect(mocked.listFunnels).toHaveBeenCalledTimes(4);
        expect(mocked.listLeads).toHaveBeenCalledTimes(4);
    });

    test.each([
        ['saveFunnel create', () => saveFunnel('', {name: 'x', stages: []}), () => mocked.createFunnel],
        ['saveFunnel put', () => saveFunnel('f1', {name: 'x', stages: []}), () => mocked.putFunnel],
        ['removeFunnel', () => removeFunnel('f1'), () => mocked.deleteFunnel],
        ['addLead', () => addLead({title: 'b', funnel_id: 'f1', stage_id: 's1', customer_id: '', owner_id: '', status: 'open'}), () => mocked.createLead],
        ['editLead', () => editLead('a', {title: 'x'}), () => mocked.patchLead],
        ['removeLead', () => removeLead('a'), () => mocked.deleteLead],
    ])('%s failure sets error, rethrows, keeps data and does not reload', async (_name, run, fn) => {
        await seed('mut-fail', [funnel('f1')], [lead('a')]);
        (fn() as jest.Mock).mockRejectedValueOnce(new Error('denied'));
        await expect(run()).rejects.toThrow('denied');
        const s = getCrmState();
        expect(s.error).toBe('denied');
        expect(s.funnels.map((f) => f.id)).toEqual(['f1']);
        expect(s.leads.map((l) => l.id)).toEqual(['a']);
        expect(mocked.listFunnels).not.toHaveBeenCalled();
        expect(mocked.listLeads).not.toHaveBeenCalled();
    });

    test('success after a failed mutation clears error', async () => {
        await seed('mut-3', [], [lead('a')]);
        mocked.deleteLead.mockRejectedValueOnce(new Error('nope'));
        await expect(removeLead('a')).rejects.toThrow('nope');
        expect(getCrmState().error).toBe('nope');

        mocked.patchLead.mockResolvedValueOnce(lead('a'));
        mocked.listFunnels.mockResolvedValueOnce([]);
        mocked.listLeads.mockResolvedValueOnce([lead('a')]);
        await editLead('a', {title: 'ok'});
        expect(getCrmState().error).toBe('');
    });

    test('non-Error mutation rejection yields generic message and still rethrows', async () => {
        await seed('mut-4', [], []);
        mocked.deleteFunnel.mockRejectedValueOnce(42);
        await expect(removeFunnel('f1')).rejects.toBe(42);
        expect(getCrmState().error).toBe('Request failed');
    });
});

describe('moveLead', () => {
    test('same stage sends no request and leaves state untouched', async () => {
        await seed('mv-1', [], [lead('a', {stage_id: 's1'})]);
        const before = getCrmState();
        await moveLead('a', 's1');
        expect(mocked.patchLead).not.toHaveBeenCalled();
        expect(getCrmState()).toBe(before);
    });

    test('unknown lead id sends no request and leaves state untouched', async () => {
        await seed('mv-2', [], [lead('a')]);
        const before = getCrmState();
        await moveLead('missing', 's2');
        await moveLead('', 's2');
        expect(mocked.patchLead).not.toHaveBeenCalled();
        expect(getCrmState()).toBe(before);
    });

    test('optimistic stage change is visible before the request resolves; success clears error', async () => {
        await seed('mv-3', [], [lead('a'), lead('b')]);
        mocked.deleteLead.mockRejectedValueOnce(new Error('old error'));
        await expect(removeLead('b')).rejects.toThrow();
        expect(getCrmState().error).toBe('old error');

        const d = deferred<Lead>();
        mocked.patchLead.mockReturnValueOnce(d.promise);
        const p = moveLead('a', 's2');
        expect(getCrmState().leads.find((l) => l.id === 'a')?.stage_id).toBe('s2');
        expect(getCrmState().leads.find((l) => l.id === 'b')?.stage_id).toBe('s1');
        expect(mocked.patchLead).toHaveBeenCalledWith('a', {stage_id: 's2'});
        d.resolve(lead('a', {stage_id: 's2'}));
        await p;
        expect(getCrmState().error).toBe('');
        expect(getCrmState().leads.find((l) => l.id === 'a')?.stage_id).toBe('s2');
        expect(mocked.listLeads).not.toHaveBeenCalled();
    });

    test('rejection restores the exact previous lead, sets error, does not rethrow', async () => {
        const original = lead('a', {stage_id: 's1', title: 'keep'});
        await seed('mv-4', [], [original, lead('b')]);
        const prev = getCrmState().leads.find((l) => l.id === 'a');
        mocked.patchLead.mockRejectedValueOnce(new Error('locked'));
        await expect(moveLead('a', 's2')).resolves.toBeUndefined();
        const s = getCrmState();
        expect(s.leads.find((l) => l.id === 'a')).toBe(prev);
        expect(s.leads.find((l) => l.id === 'a')).toEqual(original);
        expect(s.leads.map((l) => l.id)).toEqual(['a', 'b']);
        expect(s.error).toBe('locked');
    });

    test('rejection after a team switch does not touch the new team state', async () => {
        await seed('mv-5a', [], [lead('a')]);
        const d = deferred<Lead>();
        mocked.patchLead.mockReturnValueOnce(d.promise);
        const p = moveLead('a', 's2');

        mocked.listFunnels.mockResolvedValueOnce([]);
        mocked.listLeads.mockResolvedValueOnce([lead('a', {team_id: 'other', stage_id: 's9'})]);
        await loadCrm('mv-5b');
        const before = getCrmState();

        d.reject(new Error('late'));
        await p;
        await flush();
        expect(getCrmState()).toBe(before);
        expect(getCrmState().error).toBe('');
        expect(getCrmState().leads[0].stage_id).toBe('s9');
    });
});

describe('leadColumns', () => {
    const f1 = funnel('f1', [stage('s3', 2), stage('s1', 0), stage('s2', 1)]);

    test('columns come out in stage position order even if stages are unsorted, without mutating input', () => {
        const cols = leadColumns(f1, [], 'all');
        expect(cols.map((c) => c.stage.id)).toEqual(['s1', 's2', 's3']);
        expect(f1.stages.map((s) => s.id)).toEqual(['s3', 's1', 's2']);
    });

    test('empty stages give empty columns; no stages give no columns', () => {
        expect(leadColumns(f1, [], 'all').every((c) => c.leads.length === 0)).toBe(true);
        expect(leadColumns(funnel('f1'), [lead('a')], 'all')).toEqual([]);
    });

    test('only leads of this funnel, grouped by stage; unknown stage ids dropped', () => {
        const leads = [
            lead('a', {stage_id: 's1'}),
            lead('b', {stage_id: 's3'}),
            lead('c', {stage_id: 's1'}),
            lead('other-funnel', {funnel_id: 'f2', stage_id: 's1'}),
            lead('orphan', {stage_id: 'gone'}),
            lead('empty-stage', {stage_id: ''}),
        ];
        const cols = leadColumns(f1, leads, 'all');
        expect(cols.map((c) => c.leads.map((l) => l.id))).toEqual([['a', 'c'], [], ['b']]);
    });

    test('status filter: all keeps every status, a specific status keeps only that', () => {
        const leads = [
            lead('o', {status: 'open'}),
            lead('w', {status: 'won'}),
            lead('l', {status: 'lost'}),
        ];
        expect(leadColumns(f1, leads, 'all')[0].leads.map((l) => l.id)).toEqual(['o', 'w', 'l']);
        expect(leadColumns(f1, leads, 'won')[0].leads.map((l) => l.id)).toEqual(['w']);
        expect(leadColumns(f1, leads, 'open')[0].leads.map((l) => l.id)).toEqual(['o']);
        expect(leadColumns(f1, leads, 'lost')[0].leads.map((l) => l.id)).toEqual(['l']);
    });
});

describe('leadsForCustomer', () => {
    const leads = [lead('a', {customer_id: 'c1'}), lead('b', {customer_id: 'c2'}), lead('none', {customer_id: ''})];

    test('returns only leads of that customer, preserving order', () => {
        expect(leadsForCustomer([...leads, lead('a2', {customer_id: 'c1'})], 'c1').map((l) => l.id)).toEqual(['a', 'a2']);
        expect(leadsForCustomer(leads, 'unknown')).toEqual([]);
        expect(leadsForCustomer([], 'c1')).toEqual([]);
    });

    // Documents current behaviour: an empty customer id matches leads that have no customer.
    test('empty customer id matches leads with no customer (current behaviour)', () => {
        expect(leadsForCustomer(leads, '').map((l) => l.id)).toEqual(['none']);
    });
});

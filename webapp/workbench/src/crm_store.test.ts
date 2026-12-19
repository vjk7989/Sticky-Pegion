// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as api from './client';
import {addLead, getCrmState, leadColumns, leadsForCustomer, loadCrm, moveLead, saveFunnel} from './crm_store';
import type {Funnel, Lead} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

const funnel = (id: string): Funnel => ({id, team_id: 't', name: id, stages: [{id: 's2', funnel_id: id, name: 'B', position: 1}, {id: 's1', funnel_id: id, name: 'A', position: 0}], created_by: 'u', create_at: 0, update_at: 0});
const lead = (id: string, over: Partial<Lead> = {}): Lead => ({id, team_id: 't', funnel_id: 'f', stage_id: 's1', customer_id: 'c', title: id, owner_id: 'u', status: 'open', created_by: 'u', create_at: 0, update_at: 0, ...over});

test('loadCrm fills both lists; stale team ignored', async () => {
    let release: (v: Funnel[]) => void = () => undefined;
    mocked.listFunnels.mockReturnValueOnce(new Promise((r) => {
        release = r;
    }));
    mocked.listLeads.mockResolvedValueOnce([lead('stale')]);
    const first = loadCrm('slow');
    mocked.listFunnels.mockResolvedValue([funnel('f')]);
    mocked.listLeads.mockResolvedValue([lead('a')]);
    await loadCrm('fast');
    release([funnel('old')]);
    await first;
    expect(getCrmState().teamId).toBe('fast');
    expect(getCrmState().funnels.map((f) => f.id)).toEqual(['f']);
    expect(getCrmState().leads.map((l) => l.id)).toEqual(['a']);
});

test('saveFunnel creates for empty id, puts otherwise, then reloads', async () => {
    mocked.createFunnel.mockResolvedValue(funnel('f'));
    mocked.putFunnel.mockResolvedValue(funnel('f'));
    mocked.listLeads.mockClear();
    await saveFunnel('', {name: 'n', stages: [{name: 'A'}]});
    expect(mocked.createFunnel).toHaveBeenCalledWith('fast', expect.objectContaining({name: 'n'}));
    await saveFunnel('f', {name: 'n', stages: []});
    expect(mocked.putFunnel).toHaveBeenCalledWith('f', expect.objectContaining({name: 'n'}));
    expect(mocked.listLeads).toHaveBeenCalledTimes(2);
});

test('rejected mutation sets error and rethrows', async () => {
    mocked.createLead.mockRejectedValueOnce(new Error('nope'));
    await expect(addLead({} as never)).rejects.toThrow('nope');
    expect(getCrmState().error).toBe('nope');
});

test('moveLead same stage is a no-op; success keeps move; reject rolls back', async () => {
    mocked.listFunnels.mockResolvedValue([funnel('f')]);
    mocked.listLeads.mockResolvedValue([lead('a')]);
    await loadCrm('mv');
    mocked.patchLead.mockClear();
    await moveLead('a', 's1');
    expect(mocked.patchLead).not.toHaveBeenCalled();
    mocked.patchLead.mockResolvedValueOnce(lead('a', {stage_id: 's2'}));
    await moveLead('a', 's2');
    expect(mocked.patchLead).toHaveBeenCalledWith('a', {stage_id: 's2'});
    expect(getCrmState().leads[0].stage_id).toBe('s2');
    expect(getCrmState().error).toBe('');
    mocked.patchLead.mockRejectedValueOnce(new Error('bad'));
    await moveLead('a', 's1');
    expect(getCrmState().leads[0].stage_id).toBe('s2');
    expect(getCrmState().error).toBe('bad');
});

test('leadColumns orders stages and filters funnel/status; leadsForCustomer', () => {
    const leads = [lead('a'), lead('b', {stage_id: 's2', status: 'won'}), lead('c', {funnel_id: 'x'})];
    const cols = leadColumns(funnel('f'), leads, 'all');
    expect(cols.map((c) => c.stage.id)).toEqual(['s1', 's2']);
    expect(cols.map((c) => c.leads.map((l) => l.id))).toEqual([['a'], ['b']]);
    expect(leadColumns(funnel('f'), leads, 'won').map((c) => c.leads.length)).toEqual([0, 1]);
    expect(leadsForCustomer(leads, 'c')).toHaveLength(3);
    expect(leadsForCustomer(leads, 'z')).toEqual([]);
});

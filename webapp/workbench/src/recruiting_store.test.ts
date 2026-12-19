// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as api from './client';
import {addApplication, applicationColumns, applicationsForCandidate, getRecruitingState, loadRecruiting, moveApplication, saveVacancy} from './recruiting_store';
import type {Application, Vacancy} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

const vacancy = (id: string): Vacancy => ({id, team_id: 't', title: id, department_id: '', hiring_manager_id: '', status: 'open', stages: [{id: 's2', vacancy_id: id, name: 'B', position: 1}, {id: 's1', vacancy_id: id, name: 'A', position: 0}], created_by: 'u', create_at: 0, update_at: 0});
const app = (id: string, over: Partial<Application> = {}): Application => ({id, team_id: 't', vacancy_id: 'v', stage_id: 's1', candidate_id: 'c', status: 'active', created_by: 'u', create_at: 0, update_at: 0, ...over});

test('loadRecruiting fills both lists; stale team ignored', async () => {
    let release: (v: Vacancy[]) => void = () => undefined;
    mocked.listVacancies.mockReturnValueOnce(new Promise((r) => {
        release = r;
    }));
    mocked.listApplications.mockResolvedValueOnce([app('stale')]);
    const first = loadRecruiting('slow');
    mocked.listVacancies.mockResolvedValue([vacancy('v')]);
    mocked.listApplications.mockResolvedValue([app('a')]);
    await loadRecruiting('fast');
    release([vacancy('old')]);
    await first;
    expect(getRecruitingState().teamId).toBe('fast');
    expect(getRecruitingState().vacancies.map((v) => v.id)).toEqual(['v']);
    expect(getRecruitingState().applications.map((a) => a.id)).toEqual(['a']);
});

test('saveVacancy creates for empty id, puts otherwise, then reloads', async () => {
    mocked.createVacancy.mockResolvedValue(vacancy('v'));
    mocked.putVacancy.mockResolvedValue(vacancy('v'));
    mocked.listApplications.mockClear();
    const input = {title: 'n', department_id: '', hiring_manager_id: '', status: 'open' as const, stages: [{name: 'A'}]};
    await saveVacancy('', input);
    expect(mocked.createVacancy).toHaveBeenCalledWith('fast', expect.objectContaining({title: 'n'}));
    await saveVacancy('v', input);
    expect(mocked.putVacancy).toHaveBeenCalledWith('v', expect.objectContaining({title: 'n'}));
    expect(mocked.listApplications).toHaveBeenCalledTimes(2);
});

test('rejected mutation sets error and rethrows', async () => {
    mocked.createApplication.mockRejectedValueOnce(new Error('nope'));
    await expect(addApplication({} as never)).rejects.toThrow('nope');
    expect(getRecruitingState().error).toBe('nope');
});

test('moveApplication same stage is a no-op; success keeps move; reject rolls back', async () => {
    mocked.listVacancies.mockResolvedValue([vacancy('v')]);
    mocked.listApplications.mockResolvedValue([app('a')]);
    await loadRecruiting('mv');
    mocked.patchApplication.mockClear();
    await moveApplication('a', 's1');
    expect(mocked.patchApplication).not.toHaveBeenCalled();
    mocked.patchApplication.mockResolvedValueOnce(app('a', {stage_id: 's2'}));
    await moveApplication('a', 's2');
    expect(mocked.patchApplication).toHaveBeenCalledWith('a', {stage_id: 's2'});
    expect(getRecruitingState().applications[0].stage_id).toBe('s2');
    expect(getRecruitingState().error).toBe('');
    mocked.patchApplication.mockRejectedValueOnce(new Error('bad'));
    await moveApplication('a', 's1');
    expect(getRecruitingState().applications[0].stage_id).toBe('s2');
    expect(getRecruitingState().error).toBe('bad');
});

test('applicationColumns orders stages and filters vacancy/status; applicationsForCandidate', () => {
    const apps = [app('a'), app('b', {stage_id: 's2', status: 'hired'}), app('c', {vacancy_id: 'x'})];
    const cols = applicationColumns(vacancy('v'), apps, 'all');
    expect(cols.map((c) => c.stage.id)).toEqual(['s1', 's2']);
    expect(cols.map((c) => c.applications.map((a) => a.id))).toEqual([['a'], ['b']]);
    expect(applicationColumns(vacancy('v'), apps, 'hired').map((c) => c.applications.length)).toEqual([0, 1]);
    expect(applicationsForCandidate(apps, 'c')).toHaveLength(3);
    expect(applicationsForCandidate(apps, 'z')).toEqual([]);
});

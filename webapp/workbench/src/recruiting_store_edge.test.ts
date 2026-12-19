// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import * as api from './client';
import {
    addApplication,
    applicationColumns,
    applicationsForCandidate,
    editApplication,
    getRecruitingState,
    loadRecruiting,
    moveApplication,
    removeApplication,
    removeVacancy,
    saveVacancy,
} from './recruiting_store';
import type {Application, Vacancy, VacancyStage} from './types';

jest.mock('./client');
const mocked = api as jest.Mocked<typeof api>;

const stage = (id: string, position: number, vacancyId = 'v1'): VacancyStage => ({id, vacancy_id: vacancyId, name: id, position});
const vacancy = (id: string, stages: VacancyStage[] = []): Vacancy => ({id, team_id: 't', title: id, department_id: '', hiring_manager_id: '', status: 'open', stages, created_by: 'u', create_at: 0, update_at: 0});
const app = (id: string, over: Partial<Application> = {}): Application => ({id, team_id: 't', vacancy_id: 'v1', stage_id: 's1', candidate_id: 'c1', status: 'active', created_by: 'u', create_at: 0, update_at: 0, ...over});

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

async function seed(teamId: string, vacancies: Vacancy[], apps: Application[]) {
    mocked.listVacancies.mockResolvedValue(vacancies);
    mocked.listApplications.mockResolvedValue(apps);
    await loadRecruiting(teamId);
    mocked.listVacancies.mockClear();
    mocked.listApplications.mockClear();
}

const vacancyInput = {title: 'N', department_id: '', hiring_manager_id: '', status: 'open' as const, stages: [{name: 'Applied'}]};
const appInput = {vacancy_id: 'v1', candidate_id: 'c9', stage_id: 's1', status: 'active' as const};

beforeEach(() => {
    jest.resetAllMocks();
});

describe('loadRecruiting', () => {
    test('state has exactly teamId, vacancies, applications, loading, error', async () => {
        await seed('load-1', [vacancy('v1')], [app('a')]);
        const s = getRecruitingState();
        expect(Object.keys(s).sort()).toEqual(['applications', 'error', 'loading', 'teamId', 'vacancies']);
        expect(s.teamId).toBe('load-1');
        expect(s.vacancies.map((v) => v.id)).toEqual(['v1']);
        expect(s.applications.map((a) => a.id)).toEqual(['a']);
        expect(s.loading).toBe(false);
        expect(s.error).toBe('');
    });

    test('both lists are requested with the new team id', async () => {
        mocked.listVacancies.mockResolvedValue([]);
        mocked.listApplications.mockResolvedValue([]);
        await loadRecruiting('load-2');
        expect(mocked.listVacancies).toHaveBeenCalledWith('load-2');
        expect(mocked.listApplications).toHaveBeenCalledWith('load-2');
    });

    test('loading is true in flight; a team switch clears the old team data at once', async () => {
        await seed('load-3a', [vacancy('v1')], [app('a')]);
        const v = deferred<Vacancy[]>();
        mocked.listVacancies.mockReturnValue(v.promise);
        mocked.listApplications.mockResolvedValue([]);
        const p = loadRecruiting('load-3b');
        const mid = getRecruitingState();
        expect(mid.teamId).toBe('load-3b');
        expect(mid.loading).toBe(true);
        expect(mid.vacancies).toEqual([]);
        expect(mid.applications).toEqual([]);
        v.resolve([]);
        await p;
        expect(getRecruitingState().loading).toBe(false);
    });

    test('reload of the same team keeps current data while loading', async () => {
        await seed('load-4', [vacancy('v1')], [app('a')]);
        const v = deferred<Vacancy[]>();
        mocked.listVacancies.mockReturnValue(v.promise);
        mocked.listApplications.mockResolvedValue([app('a')]);
        const p = loadRecruiting('load-4');
        expect(getRecruitingState().loading).toBe(true);
        expect(getRecruitingState().vacancies.map((x) => x.id)).toEqual(['v1']);
        v.resolve([vacancy('v1')]);
        await p;
    });

    test('a failing load sets error text and clears loading; non-Error rejection gets generic text', async () => {
        mocked.listVacancies.mockRejectedValue(new Error('boom'));
        mocked.listApplications.mockResolvedValue([]);
        await loadRecruiting('load-5');
        expect(getRecruitingState().error).toBe('boom');
        expect(getRecruitingState().loading).toBe(false);

        mocked.listVacancies.mockRejectedValue('str');
        await loadRecruiting('load-5b');
        expect(getRecruitingState().error).toBe('Request failed');
    });

    test('a later successful load clears an earlier error', async () => {
        mocked.listVacancies.mockRejectedValue(new Error('boom'));
        mocked.listApplications.mockResolvedValue([]);
        await loadRecruiting('load-6');
        expect(getRecruitingState().error).toBe('boom');
        await seed('load-6', [], []);
        expect(getRecruitingState().error).toBe('');
    });

    test('stale guard: a slower earlier team load does not overwrite the later team data', async () => {
        const slowV = deferred<Vacancy[]>();
        const slowA = deferred<Application[]>();
        mocked.listVacancies.mockReturnValueOnce(slowV.promise).mockResolvedValueOnce([vacancy('vB')]);
        mocked.listApplications.mockReturnValueOnce(slowA.promise).mockResolvedValueOnce([app('aB')]);
        const first = loadRecruiting('stale-a');
        await loadRecruiting('stale-b');
        slowV.resolve([vacancy('vA')]);
        slowA.resolve([app('aA')]);
        await first;
        const s = getRecruitingState();
        expect(s.teamId).toBe('stale-b');
        expect(s.vacancies.map((v) => v.id)).toEqual(['vB']);
        expect(s.applications.map((a) => a.id)).toEqual(['aB']);
        expect(s.loading).toBe(false);
    });

    test('stale guard: the later load still wins when the earlier load resolves first', async () => {
        const aV = deferred<Vacancy[]>();
        const aA = deferred<Application[]>();
        const bV = deferred<Vacancy[]>();
        const bA = deferred<Application[]>();
        mocked.listVacancies.mockReturnValueOnce(aV.promise).mockReturnValueOnce(bV.promise);
        mocked.listApplications.mockReturnValueOnce(aA.promise).mockReturnValueOnce(bA.promise);
        const first = loadRecruiting('order-a');
        const second = loadRecruiting('order-b');
        aV.resolve([vacancy('vA')]);
        aA.resolve([]);
        await first;
        expect(getRecruitingState().vacancies).toEqual([]);
        expect(getRecruitingState().loading).toBe(true);
        bV.resolve([vacancy('vB')]);
        bA.resolve([]);
        await second;
        expect(getRecruitingState().vacancies.map((v) => v.id)).toEqual(['vB']);
    });

    test('stale guard: an error from a stale load is ignored', async () => {
        const aV = deferred<Vacancy[]>();
        mocked.listVacancies.mockReturnValueOnce(aV.promise).mockResolvedValueOnce([vacancy('vB')]);
        mocked.listApplications.mockResolvedValue([]);
        const first = loadRecruiting('err-a');
        await loadRecruiting('err-b');
        aV.reject(new Error('stale failure'));
        await first;
        const s = getRecruitingState();
        expect(s.error).toBe('');
        expect(s.loading).toBe(false);
        expect(s.vacancies.map((v) => v.id)).toEqual(['vB']);
    });
});

describe('saveVacancy and mutations', () => {
    test("saveVacancy('') creates with the current team id and reloads", async () => {
        await seed('mut-1', [], []);
        mocked.createVacancy.mockResolvedValue(vacancy('vN'));
        mocked.listVacancies.mockResolvedValue([vacancy('vN')]);
        mocked.listApplications.mockResolvedValue([]);
        await saveVacancy('', vacancyInput);
        expect(mocked.createVacancy).toHaveBeenCalledWith('mut-1', vacancyInput);
        expect(mocked.putVacancy).not.toHaveBeenCalled();
        expect(mocked.listVacancies).toHaveBeenCalledWith('mut-1');
        expect(getRecruitingState().vacancies.map((v) => v.id)).toEqual(['vN']);
    });

    test('saveVacancy(id) puts by id and does not create', async () => {
        await seed('mut-2', [vacancy('v1')], []);
        mocked.putVacancy.mockResolvedValue(vacancy('v1'));
        mocked.listVacancies.mockResolvedValue([vacancy('v1')]);
        mocked.listApplications.mockResolvedValue([]);
        await saveVacancy('v1', vacancyInput);
        expect(mocked.putVacancy).toHaveBeenCalledWith('v1', vacancyInput);
        expect(mocked.createVacancy).not.toHaveBeenCalled();
    });

    test('a whitespace id is an id, not a create', async () => {
        await seed('mut-2b', [], []);
        mocked.putVacancy.mockResolvedValue(vacancy(' '));
        mocked.listVacancies.mockResolvedValue([]);
        mocked.listApplications.mockResolvedValue([]);
        await saveVacancy(' ', vacancyInput);
        expect(mocked.putVacancy).toHaveBeenCalledWith(' ', vacancyInput);
        expect(mocked.createVacancy).not.toHaveBeenCalled();
    });

    test('removeVacancy, addApplication, editApplication, removeApplication call the right API then reload', async () => {
        await seed('mut-3', [], []);
        mocked.listVacancies.mockResolvedValue([]);
        mocked.listApplications.mockResolvedValue([]);
        mocked.deleteVacancy.mockResolvedValue(undefined);
        mocked.createApplication.mockResolvedValue(app('n'));
        mocked.patchApplication.mockResolvedValue(app('a'));
        mocked.deleteApplication.mockResolvedValue(undefined);

        await removeVacancy('v1');
        expect(mocked.deleteVacancy).toHaveBeenCalledWith('v1');
        await addApplication(appInput);
        expect(mocked.createApplication).toHaveBeenCalledWith('mut-3', appInput);
        await editApplication('a', {status: 'hired'});
        expect(mocked.patchApplication).toHaveBeenCalledWith('a', {status: 'hired'});
        await removeApplication('a');
        expect(mocked.deleteApplication).toHaveBeenCalledWith('a');
        expect(mocked.listVacancies).toHaveBeenCalledTimes(4);
        expect(mocked.listApplications).toHaveBeenCalledTimes(4);
    });

    test.each([
        ['saveVacancy create', () => saveVacancy('', vacancyInput), () => mocked.createVacancy],
        ['saveVacancy put', () => saveVacancy('v1', vacancyInput), () => mocked.putVacancy],
        ['removeVacancy', () => removeVacancy('v1'), () => mocked.deleteVacancy],
        ['addApplication', () => addApplication(appInput), () => mocked.createApplication],
        ['editApplication', () => editApplication('a', {status: 'rejected'}), () => mocked.patchApplication],
        ['removeApplication', () => removeApplication('a'), () => mocked.deleteApplication],
    ] as Array<[string, () => Promise<void>, () => jest.Mock]>)('%s failure sets error, rethrows the same error, does not reload', async (_n, run, fn) => {
        await seed('mut-err', [vacancy('v1')], [app('a')]);
        const err = new Error('nope');
        fn().mockRejectedValue(err);
        await expect(run()).rejects.toBe(err);
        const s = getRecruitingState();
        expect(s.error).toBe('nope');
        expect(s.vacancies.map((v) => v.id)).toEqual(['v1']);
        expect(s.applications.map((a) => a.id)).toEqual(['a']);
        expect(mocked.listVacancies).not.toHaveBeenCalled();
    });

    test('non-Error rejection in a mutation sets generic text and still rethrows', async () => {
        await seed('mut-err2', [], []);
        mocked.deleteVacancy.mockRejectedValue({status: 500});
        await expect(removeVacancy('v1')).rejects.toEqual({status: 500});
        expect(getRecruitingState().error).toBe('Request failed');
    });

    test('a successful mutation after a failure clears the error via the reload', async () => {
        await seed('mut-4', [], []);
        mocked.deleteVacancy.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(undefined);
        await expect(removeVacancy('v1')).rejects.toThrow('x');
        mocked.listVacancies.mockResolvedValue([]);
        mocked.listApplications.mockResolvedValue([]);
        await removeVacancy('v1');
        expect(getRecruitingState().error).toBe('');
    });
});

describe('moveApplication', () => {
    test('same stage is a no-op: no API call, state object unchanged', async () => {
        await seed('mv-1', [], [app('a', {stage_id: 's1'})]);
        const before = getRecruitingState();
        await moveApplication('a', 's1');
        expect(mocked.patchApplication).not.toHaveBeenCalled();
        expect(getRecruitingState()).toBe(before);
    });

    test('unknown application id is a no-op', async () => {
        await seed('mv-2', [], [app('a')]);
        const before = getRecruitingState();
        await moveApplication('missing', 's2');
        expect(mocked.patchApplication).not.toHaveBeenCalled();
        expect(getRecruitingState()).toBe(before);
    });

    test('optimistic: stage changes before the API resolves, only the moved application', async () => {
        await seed('mv-3', [], [app('a', {stage_id: 's1'}), app('b', {stage_id: 's1'})]);
        const d = deferred<Application>();
        mocked.patchApplication.mockReturnValue(d.promise);
        const p = moveApplication('a', 's2');
        expect(mocked.patchApplication).toHaveBeenCalledWith('a', {stage_id: 's2'});
        const mid = getRecruitingState().applications;
        expect(mid.find((x) => x.id === 'a')?.stage_id).toBe('s2');
        expect(mid.find((x) => x.id === 'b')?.stage_id).toBe('s1');
        d.resolve(app('a', {stage_id: 's2'}));
        await p;
        expect(getRecruitingState().applications.find((x) => x.id === 'a')?.stage_id).toBe('s2');
        expect(mocked.listApplications).not.toHaveBeenCalled();
    });

    test('success clears a previous error', async () => {
        await seed('mv-4', [], [app('a')]);
        mocked.patchApplication.mockRejectedValueOnce(new Error('old')).mockResolvedValueOnce(app('a', {stage_id: 's2'}));
        await moveApplication('a', 's2');
        expect(getRecruitingState().error).toBe('old');
        await moveApplication('a', 's2');
        expect(getRecruitingState().error).toBe('');
        expect(getRecruitingState().applications[0].stage_id).toBe('s2');
    });

    test('reject: rolls back to the original object, sets error, does not rethrow', async () => {
        const original = app('a', {stage_id: 's1', status: 'active'});
        await seed('mv-5', [], [original, app('b', {stage_id: 's3'})]);
        const prev = getRecruitingState().applications.find((x) => x.id === 'a');
        mocked.patchApplication.mockRejectedValue(new Error('denied'));
        await expect(moveApplication('a', 's2')).resolves.toBeUndefined();
        const s = getRecruitingState();
        expect(s.applications.find((x) => x.id === 'a')).toBe(prev);
        expect(s.applications.find((x) => x.id === 'b')?.stage_id).toBe('s3');
        expect(s.applications.map((x) => x.id)).toEqual(['a', 'b']);
        expect(s.error).toBe('denied');
    });

    test('reject with non-Error sets generic text', async () => {
        await seed('mv-6', [], [app('a')]);
        mocked.patchApplication.mockRejectedValue(undefined);
        await moveApplication('a', 's2');
        expect(getRecruitingState().error).toBe('Request failed');
        expect(getRecruitingState().applications[0].stage_id).toBe('s1');
    });

    test('reject after a team switch does not touch the new team state', async () => {
        await seed('mv-7a', [], [app('a')]);
        const d = deferred<Application>();
        mocked.patchApplication.mockReturnValue(d.promise);
        const p = moveApplication('a', 's2');
        await seed('mv-7b', [], [app('a', {team_id: 'other', stage_id: 's9'})]);
        d.reject(new Error('late'));
        await p;
        await flush();
        const s = getRecruitingState();
        expect(s.teamId).toBe('mv-7b');
        expect(s.error).toBe('');
        expect(s.applications[0].stage_id).toBe('s9');
    });
});

describe('applicationColumns', () => {
    const v1 = vacancy('v1', [stage('s3', 2), stage('s1', 0), stage('s2', 1)]);

    test('stages are sorted by position, not input order, and the vacancy is not mutated', () => {
        const cols = applicationColumns(v1, [], 'all');
        expect(cols.map((c) => c.stage.id)).toEqual(['s1', 's2', 's3']);
        expect(v1.stages.map((s) => s.id)).toEqual(['s3', 's1', 's2']);
    });

    test('empty columns are kept', () => {
        const cols = applicationColumns(v1, [app('a', {stage_id: 's2'})], 'all');
        expect(cols).toHaveLength(3);
        expect(cols.map((c) => c.applications.length)).toEqual([0, 1, 0]);
    });

    test('vacancy with no stages gives no columns', () => {
        expect(applicationColumns(vacancy('v1'), [app('a')], 'all')).toEqual([]);
    });

    test("only this vacancy's applications; unknown stage ids are dropped", () => {
        const apps = [
            app('a', {stage_id: 's1'}),
            app('other', {vacancy_id: 'v2', stage_id: 's1'}),
            app('orphan', {stage_id: 'gone'}),
        ];
        const cols = applicationColumns(v1, apps, 'all');
        expect(cols.flatMap((c) => c.applications.map((a) => a.id))).toEqual(['a']);
    });

    test('status filter keeps only matching status; all keeps every status', () => {
        const apps = [
            app('act', {stage_id: 's1', status: 'active'}),
            app('hir', {stage_id: 's1', status: 'hired'}),
            app('rej', {stage_id: 's2', status: 'rejected'}),
        ];
        const ids = (st: Parameters<typeof applicationColumns>[2]) => applicationColumns(v1, apps, st).flatMap((c) => c.applications.map((a) => a.id));
        expect(ids('active')).toEqual(['act']);
        expect(ids('hired')).toEqual(['hir']);
        expect(ids('rejected')).toEqual(['rej']);
        expect(ids('all')).toEqual(['act', 'hir', 'rej']);
        expect(applicationColumns(v1, apps, 'hired')).toHaveLength(3);
    });

    test('application order within a column follows input order', () => {
        const apps = [app('z', {stage_id: 's1'}), app('a', {stage_id: 's1'})];
        expect(applicationColumns(v1, apps, 'all')[0].applications.map((a) => a.id)).toEqual(['z', 'a']);
    });
});

describe('applicationsForCandidate', () => {
    const apps = [app('a', {candidate_id: 'c1'}), app('b', {candidate_id: 'c2', vacancy_id: 'v2'}), app('c', {candidate_id: 'c1', vacancy_id: 'v3'})];

    test('returns every application of the candidate across vacancies', () => {
        expect(applicationsForCandidate(apps, 'c1').map((a) => a.id)).toEqual(['a', 'c']);
    });

    test('unknown or empty id returns empty; empty list returns empty', () => {
        expect(applicationsForCandidate(apps, 'nobody')).toEqual([]);
        expect(applicationsForCandidate(apps, '')).toEqual([]);
        expect(applicationsForCandidate([], 'c1')).toEqual([]);
    });
});

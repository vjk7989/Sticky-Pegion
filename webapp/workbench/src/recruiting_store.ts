// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import * as api from './client';
import type {Application, ApplicationInput, ApplicationPatch, ApplicationStatus, Vacancy, VacancyInput, VacancyStage} from './types';

export type RecruitingState = {
    teamId: string;
    vacancies: Vacancy[];
    applications: Application[];
    loading: boolean;
    error: string;
};

let state: RecruitingState = {teamId: '', vacancies: [], applications: [], loading: false, error: ''};
const listeners = new Set<() => void>();
let generation = 0; // bumped by every load; results of older loads are dropped

function set(patch: Partial<RecruitingState>) {
    state = {...state, ...patch};
    listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const getRecruitingState = () => state;

export const useRecruiting = () => useSyncExternalStore(subscribe, getRecruitingState);

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Request failed');

async function fetchAll() {
    generation += 1;
    const mine = generation;
    try {
        const [vacancies, applications] = await Promise.all([api.listVacancies(state.teamId), api.listApplications(state.teamId)]);
        if (mine === generation) {
            set({vacancies, applications, loading: false, error: ''});
        }
    } catch (err) {
        if (mine === generation) {
            set({loading: false, error: errorText(err)});
        }
    }
}

export async function loadRecruiting(teamId: string) {
    if (teamId === state.teamId) {
        set({loading: true, error: ''});
    } else {
        set({teamId, vacancies: [], applications: [], loading: true, error: ''});
    }
    await fetchAll();
}

async function mutate(fn: (teamId: string) => Promise<unknown>) {
    try {
        await fn(state.teamId);
    } catch (err) {
        set({error: errorText(err)});
        throw err;
    }
    await fetchAll();
}

export const saveVacancy = (id: string, input: VacancyInput) => mutate((t) => (id === '' ? api.createVacancy(t, input) : api.putVacancy(id, input)));

export const removeVacancy = (id: string) => mutate(() => api.deleteVacancy(id));

export const addApplication = (input: ApplicationInput) => mutate((t) => api.createApplication(t, input));

export const editApplication = (id: string, patch: ApplicationPatch) => mutate(() => api.patchApplication(id, patch));

export const removeApplication = (id: string) => mutate(() => api.deleteApplication(id));

export async function moveApplication(id: string, stageId: string) {
    const prev = state.applications.find((a) => a.id === id);
    if (!prev || prev.stage_id === stageId) {
        return;
    }
    const teamId = state.teamId;
    set({applications: state.applications.map((a) => (a.id === id ? {...a, stage_id: stageId} : a))});
    try {
        await api.patchApplication(id, {stage_id: stageId});
        if (teamId === state.teamId) {
            set({error: ''});
        }
    } catch (err) {
        if (teamId === state.teamId) {
            set({applications: state.applications.map((a) => (a.id === id ? prev : a)), error: errorText(err)});
        }
    }
}

export function applicationColumns(vacancy: Vacancy, apps: Application[], status: ApplicationStatus | 'all'): Array<{stage: VacancyStage; applications: Application[]}> {
    const mine = apps.filter((a) => a.vacancy_id === vacancy.id && (status === 'all' || a.status === status));
    return [...vacancy.stages].sort((a, b) => a.position - b.position).map((stage) => ({stage, applications: mine.filter((a) => a.stage_id === stage.id)}));
}

export const applicationsForCandidate = (apps: Application[], candidateId: string) => apps.filter((a) => a.candidate_id === candidateId);

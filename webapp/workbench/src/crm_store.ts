// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import * as api from './client';
import type {Funnel, FunnelInput, FunnelStage, Lead, LeadInput, LeadPatch, LeadStatus} from './types';

export type CrmState = {
    teamId: string;
    funnels: Funnel[];
    leads: Lead[];
    loading: boolean;
    error: string;
};

let state: CrmState = {teamId: '', funnels: [], leads: [], loading: false, error: ''};
const listeners = new Set<() => void>();
let generation = 0; // bumped by every load; results of older loads are dropped

function set(patch: Partial<CrmState>) {
    state = {...state, ...patch};
    listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const getCrmState = () => state;

export const useCrm = () => useSyncExternalStore(subscribe, getCrmState);

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Request failed');

async function fetchAll() {
    generation += 1;
    const mine = generation;
    try {
        const [funnels, leads] = await Promise.all([api.listFunnels(state.teamId), api.listLeads(state.teamId)]);
        if (mine === generation) {
            set({funnels, leads, loading: false, error: ''});
        }
    } catch (err) {
        if (mine === generation) {
            set({loading: false, error: errorText(err)});
        }
    }
}

export async function loadCrm(teamId: string) {
    if (teamId === state.teamId) {
        set({loading: true, error: ''});
    } else {
        set({teamId, funnels: [], leads: [], loading: true, error: ''});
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

export const saveFunnel = (id: string, input: FunnelInput) => mutate((t) => (id === '' ? api.createFunnel(t, input) : api.putFunnel(id, input)));

export const removeFunnel = (id: string) => mutate(() => api.deleteFunnel(id));

export const addLead = (input: LeadInput) => mutate((t) => api.createLead(t, input));

export const editLead = (id: string, patch: LeadPatch) => mutate(() => api.patchLead(id, patch));

export const removeLead = (id: string) => mutate(() => api.deleteLead(id));

export async function moveLead(id: string, stageId: string) {
    const prev = state.leads.find((l) => l.id === id);
    if (!prev || prev.stage_id === stageId) {
        return;
    }
    const teamId = state.teamId;
    set({leads: state.leads.map((l) => (l.id === id ? {...l, stage_id: stageId} : l))});
    try {
        await api.patchLead(id, {stage_id: stageId});
        if (teamId === state.teamId) {
            set({error: ''});
        }
    } catch (err) {
        if (teamId === state.teamId) {
            set({leads: state.leads.map((l) => (l.id === id ? prev : l)), error: errorText(err)});
        }
    }
}

export function leadColumns(funnel: Funnel, leads: Lead[], status: LeadStatus | 'all'): Array<{stage: FunnelStage; leads: Lead[]}> {
    const mine = leads.filter((l) => l.funnel_id === funnel.id && (status === 'all' || l.status === status));
    return [...funnel.stages].sort((a, b) => a.position - b.position).map((stage) => ({stage, leads: mine.filter((l) => l.stage_id === stage.id)}));
}

export const leadsForCustomer = (leads: Lead[], customerId: string) => leads.filter((l) => l.customer_id === customerId);

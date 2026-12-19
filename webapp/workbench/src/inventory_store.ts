// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

import * as api from './client';
import type {Product, ProductCategory, ProductInput} from './types';

export type InventoryState = {
    teamId: string;
    categories: ProductCategory[];
    products: Product[];
    loading: boolean;
    error: string;
};

let state: InventoryState = {teamId: '', categories: [], products: [], loading: false, error: ''};
const listeners = new Set<() => void>();
let generation = 0; // bumped by every load; results of older loads are dropped

function set(patch: Partial<InventoryState>) {
    state = {...state, ...patch};
    listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const getInventoryState = () => state;

export const useInventory = () => useSyncExternalStore(subscribe, getInventoryState);

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Request failed');

async function fetchAll() {
    generation += 1;
    const mine = generation;
    try {
        const [categories, products] = await Promise.all([api.listProductCategories(state.teamId), api.listProducts(state.teamId)]);
        if (mine === generation) {
            set({categories, products, loading: false, error: ''});
        }
    } catch (err) {
        if (mine === generation) {
            set({loading: false, error: errorText(err)});
        }
    }
}

export async function loadInventory(teamId: string) {
    if (teamId === state.teamId) {
        set({loading: true, error: ''});
    } else {
        set({teamId, categories: [], products: [], loading: true, error: ''});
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

export const saveCategory = (id: string, name: string) => mutate((t) => (id === '' ? api.createProductCategory(t, name) : api.renameProductCategory(id, name)));

export const removeCategory = (id: string) => mutate(() => api.deleteProductCategory(id));

export const saveProduct = (id: string, input: ProductInput) => mutate((t) => (id === '' ? api.createProduct(t, input) : api.putProduct(id, input)));

export const removeProduct = (id: string) => mutate(() => api.deleteProduct(id));

export const productsInCategory = (products: Product[], categoryId: string) => (categoryId === 'all' ? products : products.filter((p) => p.category_id === categoryId));

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import FunnelsTab from './funnels_tab';

import * as store from '../crm_store';
import type {Funnel} from '../types';

jest.mock('../crm_store', () => ({
    useCrm: jest.fn(),
    saveFunnel: jest.fn(),
    removeFunnel: jest.fn(),
}));
const mocked = store as jest.Mocked<typeof store>;

const mkFunnel = (id: string, name: string, stages: Array<[string, string, number]>): Funnel => ({
    id,
    team_id: 't',
    name,
    created_by: 'u',
    create_at: 1,
    update_at: 1,
    stages: stages.map(([sid, sname, position]) => ({id: sid, funnel_id: id, name: sname, position})),
});
const sales = mkFunnel('f1', 'Sales', [['s3', 'Won', 2], ['s1', 'New', 0], ['s2', 'Talk', 1]]);
const hiring = mkFunnel('f2', 'Hiring', [['h1', 'Apply', 0]]);
const lead = (id: string, funnelId: string) => ({id, team_id: 't', funnel_id: funnelId, stage_id: 's1', customer_id: '', title: id, owner_id: 'u', status: 'open' as const, created_by: 'u', create_at: 1, update_at: 1});

const setCrm = (funnels: Funnel[], leads: Array<ReturnType<typeof lead>>) => {
    mocked.useCrm.mockReturnValue({teamId: 't', funnels, leads, loading: false, error: ''});
};

function deferred<T = void>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

const btn = (label: string) => screen.getByLabelText(label) as HTMLButtonElement;
const textBtn = (text: string) => screen.getByText(text).closest('button') as HTMLButtonElement;
const dialog = () => screen.queryByRole('dialog');
const openNew = () => fireEvent.click(textBtn('New funnel'));
const openEdit = (name = 'Sales') => fireEvent.click(btn(`Edit ${name}`));
const setInput = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});

beforeEach(() => {
    jest.clearAllMocks();
    setCrm([sales, hiring], [lead('a', 'f1'), lead('b', 'f1'), lead('c', 'f1'), lead('d', 'other')]);
});

describe('list', () => {
    it('shows each funnel name, stages in position order and its own lead count', () => {
        render(<FunnelsTab teamId='t'/>);
        expect(screen.getByText('Sales')).toBeTruthy();
        expect(screen.getByText('New > Talk > Won')).toBeTruthy();
        expect(screen.getByText('3 leads')).toBeTruthy();
        expect(screen.getByText('Hiring')).toBeTruthy();
        expect(screen.getByText('Apply')).toBeTruthy();
        expect(screen.getByText('0 leads')).toBeTruthy();
    });

    it('empty funnels list renders without rows', () => {
        setCrm([], []);
        render(<FunnelsTab teamId='t'/>);
        expect(screen.queryByLabelText(/^Edit /)).toBeNull();
        expect(screen.getByText('No funnels yet.')).toBeTruthy();
    });

    it('does not mutate the store stage order when sorting', () => {
        render(<FunnelsTab teamId='t'/>);
        expect(sales.stages.map((s) => s.id)).toEqual(['s3', 's1', 's2']);
    });
});

describe('delete', () => {
    it('delete asks for inline confirm and sends nothing until confirmed', () => {
        render(<FunnelsTab teamId='t'/>);
        fireEvent.click(btn('Delete Sales'));
        expect(mocked.removeFunnel).not.toHaveBeenCalled();
        expect(screen.getByText('Delete "Sales"?')).toBeTruthy();
        expect(screen.queryByLabelText('Confirm delete Hiring')).toBeNull();
    });

    it('cancel confirm sends nothing and restores the delete button', () => {
        render(<FunnelsTab teamId='t'/>);
        fireEvent.click(btn('Delete Sales'));
        fireEvent.click(btn('Cancel delete'));
        expect(mocked.removeFunnel).not.toHaveBeenCalled();
        expect(screen.queryByLabelText('Confirm delete Sales')).toBeNull();
        expect(btn('Delete Sales')).toBeTruthy();
    });

    it('confirm calls removeFunnel with the funnel id', async () => {
        mocked.removeFunnel.mockResolvedValue(undefined);
        render(<FunnelsTab teamId='t'/>);
        fireEvent.click(btn('Delete Hiring'));
        fireEvent.click(btn('Confirm delete Hiring'));
        await waitFor(() => expect(mocked.removeFunnel).toHaveBeenCalledWith('f2'));
        expect(mocked.removeFunnel).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(screen.queryByLabelText('Confirm delete Hiring')).toBeNull());
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('409 "funnel has leads" shows in an error banner; next success clears it', async () => {
        mocked.removeFunnel.mockRejectedValueOnce(new Error('funnel has leads'));
        render(<FunnelsTab teamId='t'/>);
        fireEvent.click(btn('Delete Sales'));
        fireEvent.click(btn('Confirm delete Sales'));
        expect(await screen.findByText('funnel has leads')).toBeTruthy();

        mocked.removeFunnel.mockResolvedValueOnce(undefined);
        fireEvent.click(btn('Delete Hiring'));
        fireEvent.click(btn('Confirm delete Hiring'));
        await waitFor(() => expect(screen.queryByText('funnel has leads')).toBeNull());
    });

    it('rejection without a message shows a generic error', async () => {
        mocked.removeFunnel.mockRejectedValue('boom');
        render(<FunnelsTab teamId='t'/>);
        fireEvent.click(btn('Delete Sales'));
        fireEvent.click(btn('Confirm delete Sales'));
        expect(await screen.findByText('Something went wrong')).toBeTruthy();
    });
});

describe('dialog contents', () => {
    it('new funnel: labelled aria-modal dialog, empty name, one empty stage row, focus on Cancel', () => {
        render(<FunnelsTab teamId='t'/>);
        openNew();
        const d = dialog() as HTMLElement;
        expect(d.getAttribute('aria-modal')).toBe('true');
        const headingId = d.getAttribute('aria-labelledby') as string;
        expect(headingId).toBeTruthy();
        expect(document.getElementById(headingId)?.textContent).toBe('New funnel');
        expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('');
        expect((screen.getByLabelText('Stage 1 name') as HTMLInputElement).value).toBe('');
        expect(screen.queryByLabelText('Stage 2 name')).toBeNull();
        expect(document.activeElement).toBe(textBtn('Cancel'));
        expect(textBtn('Create').disabled).toBe(true);
    });

    it('edit funnel: prefilled name and stages in position order; heading says Edit', () => {
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        const d = dialog() as HTMLElement;
        expect(document.getElementById(d.getAttribute('aria-labelledby') as string)?.textContent).toBe('Edit funnel');
        expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Sales');
        expect(['Stage 1 name', 'Stage 2 name', 'Stage 3 name'].map((l) => (screen.getByLabelText(l) as HTMLInputElement).value)).toEqual(['New', 'Talk', 'Won']);
        expect(textBtn('Save').disabled).toBe(false);
    });

    it('up disabled on first row, down disabled on last, middle row both enabled', () => {
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        expect(btn('Move stage 1 up').disabled).toBe(true);
        expect(btn('Move stage 1 down').disabled).toBe(false);
        expect(btn('Move stage 2 up').disabled).toBe(false);
        expect(btn('Move stage 2 down').disabled).toBe(false);
        expect(btn('Move stage 3 up').disabled).toBe(false);
        expect(btn('Move stage 3 down').disabled).toBe(true);
    });

    it('single row: both up and down are disabled', () => {
        render(<FunnelsTab teamId='t'/>);
        openNew();
        expect(btn('Move stage 1 up').disabled).toBe(true);
        expect(btn('Move stage 1 down').disabled).toBe(true);
    });

    it('every control has an accessible name', () => {
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        for (const b of Array.from(document.querySelectorAll('button'))) {
            const label = b.getAttribute('aria-label') || (b.textContent ?? '').trim();
            expect(label).toBeTruthy();
        }
        for (const inp of Array.from(document.querySelectorAll('input'))) {
            const labelled = inp.getAttribute('aria-label') || (inp.id && document.querySelector(`label[for="${inp.id}"]`));
            expect(labelled).toBeTruthy();
        }
    });
});

describe('validation', () => {
    it('whitespace-only name keeps submit disabled', () => {
        render(<FunnelsTab teamId='t'/>);
        openNew();
        setInput('Stage 1 name', 'A');
        setInput('Name', '   ');
        expect(textBtn('Create').disabled).toBe(true);
        setInput('Name', 'X');
        expect(textBtn('Create').disabled).toBe(false);
    });

    it('any blank or whitespace-only stage name disables submit', () => {
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        setInput('Stage 2 name', '  ');
        expect(textBtn('Save').disabled).toBe(true);
        setInput('Stage 2 name', 'T');
        expect(textBtn('Save').disabled).toBe(false);
        fireEvent.click(textBtn('Add stage'));
        expect(textBtn('Save').disabled).toBe(true);
    });

    it('removing every stage disables submit, and submit via form sends nothing', () => {
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        fireEvent.click(btn('Remove stage 1'));
        fireEvent.click(btn('Remove stage 1'));
        fireEvent.click(btn('Remove stage 1'));
        expect(screen.queryByLabelText('Stage 1 name')).toBeNull();
        expect(textBtn('Save').disabled).toBe(true);
        fireEvent.submit(dialog() as HTMLElement);
        expect(mocked.saveFunnel).not.toHaveBeenCalled();
    });

    it('blank name: forced form submit sends nothing', () => {
        render(<FunnelsTab teamId='t'/>);
        openNew();
        setInput('Stage 1 name', 'A');
        fireEvent.submit(dialog() as HTMLElement);
        expect(mocked.saveFunnel).not.toHaveBeenCalled();
    });
});

describe('payload', () => {
    it('new funnel creates with empty id and stages without ids in row order', async () => {
        mocked.saveFunnel.mockResolvedValue(undefined);
        render(<FunnelsTab teamId='t'/>);
        openNew();
        setInput('Name', 'Deals');
        setInput('Stage 1 name', 'One');
        fireEvent.click(textBtn('Add stage'));
        setInput('Stage 2 name', 'Two');
        fireEvent.click(btn('Move stage 2 up'));
        fireEvent.click(textBtn('Create'));
        await waitFor(() => expect(mocked.saveFunnel).toHaveBeenCalledTimes(1));
        const [id, input] = mocked.saveFunnel.mock.calls[0];
        expect(id).toBe('');
        expect(input.name.trim()).toBe('Deals');
        expect(input.stages.map((s) => s.name.trim())).toEqual(['Two', 'One']);
        for (const s of input.stages) {
            expect('id' in s).toBe(false);
        }
    });

    it('moving the last row up and the first row down keeps ids attached to names', async () => {
        mocked.saveFunnel.mockResolvedValue(undefined);
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        fireEvent.click(btn('Move stage 3 up')); // New, Won, Talk
        fireEvent.click(btn('Move stage 1 down')); // Won, New, Talk
        setInput('Stage 3 name', 'Talking');
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(mocked.saveFunnel).toHaveBeenCalledTimes(1));
        expect(mocked.saveFunnel.mock.calls[0][0]).toBe('f1');
        expect(mocked.saveFunnel.mock.calls[0][1].stages).toEqual([{id: 's3', name: 'Won'}, {id: 's1', name: 'New'}, {id: 's2', name: 'Talking'}]);
    });

    it('removing a middle row drops only that id; added row has no id', async () => {
        mocked.saveFunnel.mockResolvedValue(undefined);
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        fireEvent.click(btn('Remove stage 2'));
        fireEvent.click(textBtn('Add stage'));
        setInput('Stage 3 name', 'Lost');
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(mocked.saveFunnel).toHaveBeenCalledTimes(1));
        expect(mocked.saveFunnel.mock.calls[0][1]).toEqual({name: 'Sales', stages: [{id: 's1', name: 'New'}, {id: 's3', name: 'Won'}, {name: 'Lost'}]});
    });

    it('a renamed row keeps its id even when its name equals another former name', async () => {
        mocked.saveFunnel.mockResolvedValue(undefined);
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        setInput('Stage 1 name', 'Won');
        setInput('Stage 3 name', 'New');
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(mocked.saveFunnel).toHaveBeenCalledTimes(1));
        expect(mocked.saveFunnel.mock.calls[0][1].stages).toEqual([{id: 's1', name: 'Won'}, {id: 's2', name: 'Talk'}, {id: 's3', name: 'New'}]);
    });
});

describe('pending, errors, close', () => {
    it('double submit sends once; while pending submit and Cancel are disabled and Escape is inert', async () => {
        const d = deferred();
        mocked.saveFunnel.mockReturnValue(d.promise);
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        const form = dialog() as HTMLElement;
        fireEvent.submit(form);
        fireEvent.submit(form);
        fireEvent.click(textBtn('Save'));
        expect(mocked.saveFunnel).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(textBtn('Save').disabled).toBe(true));
        expect(textBtn('Cancel').disabled).toBe(true);
        fireEvent.keyDown(form, {key: 'Escape'});
        fireEvent.click(textBtn('Cancel'));
        expect(dialog()).toBeTruthy();
        await act(async () => {
            d.resolve();
        });
        await waitFor(() => expect(dialog()).toBeNull());
    });

    it('rejected save keeps the dialog open with the error and re-enables submit', async () => {
        mocked.saveFunnel.mockRejectedValueOnce(new Error('funnel name already used'));
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        fireEvent.click(textBtn('Save'));
        expect(await screen.findByText('funnel name already used')).toBeTruthy();
        expect(dialog()).toBeTruthy();
        expect(textBtn('Save').disabled).toBe(false);
        expect(textBtn('Cancel').disabled).toBe(false);
        expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Sales');

        mocked.saveFunnel.mockResolvedValueOnce(undefined);
        fireEvent.click(textBtn('Save'));
        await waitFor(() => expect(dialog()).toBeNull());
        expect(mocked.saveFunnel).toHaveBeenCalledTimes(2);
    });

    it('rejected save without a message shows a generic error', async () => {
        mocked.saveFunnel.mockRejectedValueOnce(new Error(''));
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        fireEvent.click(textBtn('Save'));
        expect(await screen.findByText('Something went wrong')).toBeTruthy();
    });

    it('Escape and Cancel close when not pending and send nothing', () => {
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        fireEvent.keyDown(dialog() as HTMLElement, {key: 'Escape'});
        expect(dialog()).toBeNull();
        openNew();
        fireEvent.click(textBtn('Cancel'));
        expect(dialog()).toBeNull();
        expect(mocked.saveFunnel).not.toHaveBeenCalled();
    });

    it('other keys do not close the dialog', () => {
        render(<FunnelsTab teamId='t'/>);
        openNew();
        fireEvent.keyDown(dialog() as HTMLElement, {key: 'Enter'});
        expect(dialog()).toBeTruthy();
    });

    it('reopening after an edit-cancel starts fresh from the store', () => {
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        setInput('Name', 'Changed');
        fireEvent.click(btn('Remove stage 1'));
        fireEvent.click(textBtn('Cancel'));
        openEdit();
        expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Sales');
        expect((screen.getByLabelText('Stage 1 name') as HTMLInputElement).value).toBe('New');
    });
});

describe('source guards', () => {
    const src = fs.readFileSync(path.join(__dirname, 'funnels_tab.tsx'), 'utf8');

    it('uses no sp.errorText and no toLocale*String', () => {
        expect(src.includes('sp.errorText')).toBe(false);
        expect((/toLocale\w*String/).test(src)).toBe(false);
    });

    it('uses only the allowed icons', () => {
        const allowed = new Set(['plus', 'pencil-outline', 'trash-can-outline', 'chevron-up', 'chevron-down', 'close']);
        const used = [
            ...Array.from(src.matchAll(/icon\('([^']+)'\)/g), (m) => m[1]),
            ...Array.from(src.matchAll(/icon-([a-z0-9-]+)/g), (m) => m[1]),
        ];
        expect(used.length).toBeGreaterThan(0);
        expect(used.filter((n) => !allowed.has(n))).toEqual([]);
    });

    it('rendered icons are within the allowed set', () => {
        render(<FunnelsTab teamId='t'/>);
        openEdit();
        const allowed = ['plus', 'pencil-outline', 'trash-can-outline', 'chevron-up', 'chevron-down', 'close'];
        const classes = Array.from(document.querySelectorAll('i.icon'), (el) => Array.from(el.classList).find((c) => c.startsWith('icon-'))?.slice(5));
        expect(classes.filter((c) => !allowed.includes(c as string))).toEqual([]);
    });
});

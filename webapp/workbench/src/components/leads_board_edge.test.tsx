// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import LeadsBoard from './leads_board';
import {setHostStore} from './tracker_main';

import * as contacts from '../contacts_store';
import * as crm from '../crm_store';
import * as people from '../people_store';
import type {Funnel, Lead} from '../types';

jest.mock('../crm_store', () => ({
    useCrm: jest.fn(),
    moveLead: jest.fn(),
    addLead: jest.fn(),
    editLead: jest.fn(),
    removeLead: jest.fn(),
    leadColumns: jest.requireActual('../crm_store').leadColumns,
}));
jest.mock('../contacts_store', () => ({useContacts: jest.fn()}));
jest.mock('../people_store', () => ({
    usePeople: jest.fn(),
    displayName: jest.requireActual('../people_store').displayName,
}));
const mCrm = crm as jest.Mocked<typeof crm>;

const stage = (id: string, funnelId: string, name: string, position: number) => ({id, funnel_id: funnelId, name, position});
const mkFunnel = (id: string, name: string, stages: Array<ReturnType<typeof stage>>): Funnel => ({id, team_id: 't', name, created_by: 'u', create_at: 1, update_at: 1, stages} as Funnel);

// Stages deliberately listed out of position order.
const sales = mkFunnel('f1', 'Sales', [stage('s3', 'f1', 'Closing', 2), stage('s1', 'f1', 'New', 0), stage('s2', 'f1', 'Talk', 1)]);
const hiring = mkFunnel('f2', 'Hiring', [stage('h1', 'f2', 'Applied', 0)]);
const lead = (id: string, over: Partial<Lead> = {}): Lead => ({id, team_id: 't', funnel_id: 'f1', stage_id: 's1', customer_id: '', title: id, owner_id: 'u1', status: 'open', created_by: 'u', create_at: 1, update_at: 1, ...over});

const USERS = [
    {id: 'u1', username: 'ann', first_name: 'Ann', last_name: 'Lee', nickname: ''},
    {id: 'me', username: 'mo', first_name: 'Mo', last_name: 'Me', nickname: ''},
];
const CONTACTS = [
    {id: 'o1', kind: 'organization', name: 'Acme'},
    {id: 'p1', kind: 'person', name: 'Pat Person'},
];

let funnelsNow: Funnel[] = [];
let leadsNow: Lead[] = [];

const ui = (teamId = 't') => <LeadsBoard teamId={teamId}/>;

const show = (funnels: Funnel[], leads: Lead[]) => {
    funnelsNow = funnels;
    leadsNow = leads;
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: {}}, users: {currentUserId: 'me'}}}),
        subscribe: () => () => {},
    });
    mCrm.useCrm.mockImplementation(() => ({teamId: 't', funnels: funnelsNow, leads: leadsNow, loading: false, error: ''}));
    (contacts.useContacts as jest.Mock).mockReturnValue({contacts: CONTACTS, loading: false});
    (people.usePeople as jest.Mock).mockReturnValue({users: USERS});
    return render(ui());
};

const columnNames = () => screen.getAllByRole('region').map((s) => s.getAttribute('aria-label'));
const column = (name: string) => screen.getByRole('region', {name});
const card = (title: string) => screen.getByText(title, {selector: 'span'}).closest('button') as HTMLElement;
const dialog = () => screen.getByRole('dialog');

const dt = () => {
    const data: Record<string, string> = {};
    return {setData: (k: string, v: string) => {
        data[k] = v;
    },
    getData: (k: string) => data[k] ?? '',
    types: ['application/x-wb-lead']};
};

beforeEach(() => {
    jest.clearAllMocks();
    mCrm.removeLead.mockResolvedValue(undefined as never);
    mCrm.addLead.mockResolvedValue(undefined as never);
    mCrm.editLead.mockResolvedValue(undefined as never);
    mCrm.moveLead.mockResolvedValue(undefined as never);
});

describe('empty state', () => {
    test('exact text with no funnels, and no toolbar', () => {
        show([], [lead('A')]);
        expect(screen.getByText('No funnels yet. Create one in the Funnels tab.')).toBeTruthy();
        expect(screen.queryByLabelText('Funnel')).toBeNull();
        expect(screen.queryByText('A')).toBeNull();
    });

    test('board appears once a funnel arrives, and empty state returns when it is gone', () => {
        const r = show([], []);
        funnelsNow = [sales];
        r.rerender(ui());
        expect(screen.queryByText('No funnels yet. Create one in the Funnels tab.')).toBeNull();
        expect(columnNames()).toEqual(['New', 'Talk', 'Closing']);
        funnelsNow = [];
        r.rerender(ui());
        expect(screen.getByText('No funnels yet. Create one in the Funnels tab.')).toBeTruthy();
    });
});

describe('funnel select', () => {
    test('first funnel selected by default', () => {
        show([hiring, sales], []);
        expect((screen.getByLabelText('Funnel') as HTMLSelectElement).value).toBe('f2');
        expect(columnNames()).toEqual(['Applied']);
    });

    test('changing funnel shows its columns and only its leads', () => {
        show([sales, hiring], [lead('A'), lead('H', {funnel_id: 'f2', stage_id: 'h1'})]);
        expect(screen.queryByText('H')).toBeNull();
        fireEvent.change(screen.getByLabelText('Funnel'), {target: {value: 'f2'}});
        expect(columnNames()).toEqual(['Applied']);
        expect(screen.getByText('H')).toBeTruthy();
        expect(screen.queryByText('A')).toBeNull();
    });

    test('selection is kept while the funnel exists (refresh, reorder)', () => {
        const r = show([sales, hiring], []);
        fireEvent.change(screen.getByLabelText('Funnel'), {target: {value: 'f2'}});
        funnelsNow = [{...hiring}, {...sales}];
        r.rerender(ui());
        expect((screen.getByLabelText('Funnel') as HTMLSelectElement).value).toBe('f2');
        funnelsNow = [{...sales}, {...hiring}, mkFunnel('f3', 'Ops', [])];
        r.rerender(ui());
        expect((screen.getByLabelText('Funnel') as HTMLSelectElement).value).toBe('f2');
    });

    test('falls back to the first funnel when the selected one disappears', () => {
        const r = show([sales, hiring], []);
        fireEvent.change(screen.getByLabelText('Funnel'), {target: {value: 'f2'}});
        funnelsNow = [sales];
        r.rerender(ui());
        expect((screen.getByLabelText('Funnel') as HTMLSelectElement).value).toBe('f1');
        expect(columnNames()).toEqual(['New', 'Talk', 'Closing']);
    });

    test('funnel with zero stages renders no columns and no crash', () => {
        show([mkFunnel('f0', 'Empty', [])], [lead('A', {funnel_id: 'f0'})]);
        expect(screen.queryAllByRole('region')).toHaveLength(0);
        expect(screen.queryByText('A')).toBeNull();
    });
});

describe('status filter and columns', () => {
    const all = [lead('O1'), lead('O2', {stage_id: 's2'}), lead('W1', {status: 'won', stage_id: 's3'}), lead('L1', {status: 'lost'})];

    test('Open is the default; options are Open/Won/Lost/All', () => {
        show([sales], all);
        const sel = screen.getByLabelText('Status') as HTMLSelectElement;
        expect(sel.value).toBe('open');
        expect(Array.from(sel.options).map((o) => [o.value, o.text])).toEqual([['open', 'Open'], ['won', 'Won'], ['lost', 'Lost'], ['all', 'All']]);
        expect(screen.getByText('O1')).toBeTruthy();
        expect(screen.getByText('O2')).toBeTruthy();
        expect(screen.queryByText('W1')).toBeNull();
        expect(screen.queryByText('L1')).toBeNull();
    });

    test.each([
        ['won', ['W1'], ['O1', 'L1']],
        ['lost', ['L1'], ['O1', 'W1']],
        ['all', ['O1', 'O2', 'W1', 'L1'], []],
    ])('filter %s', (value, shown, hidden) => {
        show([sales], all);
        fireEvent.change(screen.getByLabelText('Status'), {target: {value}});
        shown.forEach((t) => expect(screen.getByText(t)).toBeTruthy());
        hidden.forEach((t) => expect(screen.queryByText(t)).toBeNull());
    });

    test('columns follow stage position with per-column counts of the filtered leads', () => {
        show([sales], all);
        expect(columnNames()).toEqual(['New', 'Talk', 'Closing']);
        const count = (name: string) => within(column(name)).getAllByText(/^\d+$/)[0].textContent;
        expect([count('New'), count('Talk'), count('Closing')]).toEqual(['1', '1', '0']);
        fireEvent.change(screen.getByLabelText('Status'), {target: {value: 'all'}});
        expect([count('New'), count('Talk'), count('Closing')]).toEqual(['2', '1', '1']);
        expect(within(column('New')).getByText('L1')).toBeTruthy();
        expect(within(column('Closing')).getByText('W1')).toBeTruthy();
    });

    test('lead pointing at an unknown stage is not rendered in any column', () => {
        show([sales], [lead('Ghost', {stage_id: 'gone'})]);
        expect(screen.queryByText('Ghost')).toBeNull();
    });
});

describe('card content', () => {
    test('customer name, "No customer" for none / person / unknown id', () => {
        show([sales], [lead('A', {customer_id: 'o1'}), lead('B'), lead('C', {customer_id: 'p1'}), lead('D', {customer_id: 'zzz'})]);
        expect(within(card('A')).getByText('Acme')).toBeTruthy();
        ['B', 'C', 'D'].forEach((t) => expect(within(card(t)).getByText('No customer')).toBeTruthy());
        expect(screen.queryByText('Pat Person')).toBeNull();
    });

    test('owner displayName, raw id when unknown', () => {
        show([sales], [lead('A'), lead('B', {owner_id: 'stranger-id'})]);
        expect(within(card('A')).getByText('Ann Lee')).toBeTruthy();
        expect(within(card('B')).getByText('stranger-id')).toBeTruthy();
    });

    test('won and lost badges with icons; open has none', () => {
        show([sales], [lead('O'), lead('W', {status: 'won'}), lead('L', {status: 'lost'})]);
        fireEvent.change(screen.getByLabelText('Status'), {target: {value: 'all'}});
        expect(within(card('W')).getByText(/Won/)).toBeTruthy();
        expect(card('W').querySelector('.icon-check-circle-outline')).toBeTruthy();
        expect(within(card('L')).getByText(/Lost/)).toBeTruthy();
        expect(card('L').querySelector('.icon-close-circle-outline')).toBeTruthy();
        expect(within(card('O')).queryByText(/Won|Lost/)).toBeNull();
        expect(card('O').querySelector('.icon-check-circle-outline, .icon-close-circle-outline')).toBeNull();
    });
});

describe('drag and drop', () => {
    test('dropping on another column calls moveLead exactly once with (leadId, stageId)', () => {
        show([sales], [lead('A')]);
        const d = dt();
        fireEvent.dragStart(card('A'), {dataTransfer: d});
        fireEvent.dragOver(column('Closing'), {dataTransfer: d});
        fireEvent.drop(column('Closing'), {dataTransfer: d});
        expect(mCrm.moveLead).toHaveBeenCalledTimes(1);
        expect(mCrm.moveLead).toHaveBeenCalledWith('A', 's3');
    });

    test('drop from another window (dataTransfer only) still moves the dragged lead', () => {
        show([sales], [lead('A')]);
        const d = dt();
        d.setData('application/x-wb-lead', 'A');
        fireEvent.drop(column('Talk'), {dataTransfer: d});
        expect(mCrm.moveLead).toHaveBeenCalledTimes(1);
        expect(mCrm.moveLead).toHaveBeenCalledWith('A', 's2');
    });

    test('dropping on its own column does nothing harmful', () => {
        show([sales], [lead('A')]);
        const d = dt();
        fireEvent.dragStart(card('A'), {dataTransfer: d});
        fireEvent.drop(column('New'), {dataTransfer: d});
        mCrm.moveLead.mock.calls.forEach((c) => expect(c).toEqual(['A', 's1']));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(within(column('New')).getByText('A')).toBeTruthy();
    });

    test('a drop with no drag payload does not call moveLead', () => {
        show([sales], [lead('A')]);
        fireEvent.drop(column('Talk'), {dataTransfer: {getData: () => '', types: []}});
        expect(mCrm.moveLead).not.toHaveBeenCalled();
    });

    test('second drop after the first does not re-move the old lead', () => {
        show([sales], [lead('A')]);
        const d = dt();
        fireEvent.dragStart(card('A'), {dataTransfer: d});
        fireEvent.drop(column('Talk'), {dataTransfer: d});
        fireEvent.drop(column('Closing'), {dataTransfer: {getData: () => '', types: []}});
        expect(mCrm.moveLead).toHaveBeenCalledTimes(1);
    });

    test('drag end without drop does not move', () => {
        show([sales], [lead('A')]);
        const d = dt();
        fireEvent.dragStart(card('A'), {dataTransfer: d});
        fireEvent.dragEnd(card('A'), {dataTransfer: d});
        expect(mCrm.moveLead).not.toHaveBeenCalled();
    });
});

describe('edit dialog', () => {
    test('click on a card opens the edit dialog prefilled', () => {
        show([sales], [lead('A', {customer_id: 'o1', stage_id: 's2'})]);
        fireEvent.click(card('A'));
        const d = within(dialog());
        expect(d.getByText('Edit A')).toBeTruthy();
        expect((d.getByLabelText('Title') as HTMLInputElement).value).toBe('A');
        expect((d.getByLabelText('Customer') as HTMLSelectElement).value).toBe('o1');
        expect((d.getByLabelText('Stage') as HTMLSelectElement).value).toBe('s2');
        expect((d.getByLabelText('Owner') as HTMLSelectElement).value).toBe('u1');
        expect((d.getByLabelText('Status') as HTMLSelectElement).value).toBe('open');
    });

    test('Enter on a focused card opens the edit dialog', async () => {
        const user = userEvent.setup();
        show([sales], [lead('A')]);
        card('A').focus();
        await user.keyboard('{Enter}');
        expect(within(dialog()).getByText('Edit A')).toBeTruthy();
    });

    test('dialog options: customer None + organizations only, stages in position order, status labels', () => {
        show([sales], [lead('A')]);
        fireEvent.click(card('A'));
        const d = within(dialog());
        const opts = (l: string) => Array.from((d.getByLabelText(l) as HTMLSelectElement).options).map((o) => o.text);
        expect(opts('Customer')).toEqual(['None', 'Acme']);
        expect(opts('Stage')).toEqual(['New', 'Talk', 'Closing']);
        expect(opts('Status')).toEqual(['Open', 'Won', 'Lost']);
        expect(opts('Owner')).toEqual(['Ann Lee', 'Mo Me']);
    });

    test('save sends editLead(id, full patch) once', async () => {
        show([sales], [lead('A')]);
        fireEvent.click(card('A'));
        const d = within(dialog());
        fireEvent.change(d.getByLabelText('Title'), {target: {value: 'A2'}});
        fireEvent.change(d.getByLabelText('Customer'), {target: {value: 'o1'}});
        fireEvent.change(d.getByLabelText('Stage'), {target: {value: 's3'}});
        fireEvent.change(d.getByLabelText('Owner'), {target: {value: 'me'}});
        fireEvent.change(d.getByLabelText('Status'), {target: {value: 'won'}});
        fireEvent.click(d.getByText('Save'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mCrm.editLead).toHaveBeenCalledTimes(1);
        expect(mCrm.editLead).toHaveBeenCalledWith('A', {title: 'A2', customer_id: 'o1', stage_id: 's3', owner_id: 'me', status: 'won'});
        expect(mCrm.addLead).not.toHaveBeenCalled();
    });

    test('a failed save keeps the dialog open with the error', async () => {
        mCrm.editLead.mockRejectedValue(new Error('conflict'));
        show([sales], [lead('A')]);
        fireEvent.click(card('A'));
        fireEvent.click(within(dialog()).getByText('Save'));
        await waitFor(() => expect(within(dialog()).getByRole('alert').textContent).toBe('conflict'));
    });

    test('blank title disables Save', () => {
        show([sales], [lead('A')]);
        fireEvent.click(card('A'));
        const d = within(dialog());
        fireEvent.change(d.getByLabelText('Title'), {target: {value: '   '}});
        expect((d.getByText('Save') as HTMLButtonElement).disabled).toBe(true);
    });
});

describe('create dialog', () => {
    test('defaults: first stage by position of the selected funnel, owner = current user, open, no customer', () => {
        show([hiring, sales], []);
        fireEvent.change(screen.getByLabelText('Funnel'), {target: {value: 'f1'}});
        fireEvent.click(screen.getByText(/New lead/));
        const d = within(dialog());
        expect(d.getByText('New lead')).toBeTruthy();
        expect((d.getByLabelText('Title') as HTMLInputElement).value).toBe('');
        expect((d.getByLabelText('Stage') as HTMLSelectElement).value).toBe('s1');
        expect((d.getByLabelText('Owner') as HTMLSelectElement).value).toBe('me');
        expect((d.getByLabelText('Customer') as HTMLSelectElement).value).toBe('');
        expect((d.getByLabelText('Status') as HTMLSelectElement).value).toBe('open');
        expect(d.queryByText(/Delete/)).toBeNull();
    });

    test('create sends addLead with the selected funnel id and defaults', async () => {
        show([sales, hiring], []);
        fireEvent.change(screen.getByLabelText('Funnel'), {target: {value: 'f2'}});
        fireEvent.click(screen.getByText(/New lead/));
        const d = within(dialog());
        expect((d.getByText('Create') as HTMLButtonElement).disabled).toBe(true);
        fireEvent.change(d.getByLabelText('Title'), {target: {value: 'Big deal'}});
        fireEvent.click(d.getByText('Create'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mCrm.addLead).toHaveBeenCalledTimes(1);
        expect(mCrm.addLead).toHaveBeenCalledWith({title: 'Big deal', funnel_id: 'f2', stage_id: 'h1', customer_id: '', owner_id: 'me', status: 'open'});
    });

    test('Cancel closes without calling the store', () => {
        show([sales], []);
        fireEvent.click(screen.getByText(/New lead/));
        fireEvent.click(within(dialog()).getByText('Cancel'));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mCrm.addLead).not.toHaveBeenCalled();
    });
});

describe('delete inside the dialog', () => {
    const openEdit = () => {
        fireEvent.click(card('A'));
        return within(dialog());
    };

    test('Delete and its inline confirm live inside the aria-modal dialog, before Cancel', () => {
        show([sales], [lead('A')]);
        const d = openEdit();
        expect(dialog().getAttribute('aria-modal')).toBe('true');
        const del = d.getByLabelText('Delete A');
        expect(del.querySelector('.icon-trash-can-outline')).toBeTruthy();
        const buttons = d.getAllByRole('button');
        expect(buttons.indexOf(del)).toBeLessThan(buttons.indexOf(d.getByText('Cancel')));
        fireEvent.click(del);
        expect(d.getByText('Delete "A"?')).toBeTruthy();
        expect(d.getByLabelText('Confirm delete A')).toBeTruthy();
        expect(d.getByLabelText('Cancel delete')).toBeTruthy();
        expect(d.queryByLabelText('Delete A')).toBeNull();
        expect(mCrm.removeLead).not.toHaveBeenCalled();
    });

    test('Cancel delete returns to the Delete button without deleting; dialog stays', () => {
        show([sales], [lead('A')]);
        const d = openEdit();
        fireEvent.click(d.getByLabelText('Delete A'));
        fireEvent.click(d.getByLabelText('Cancel delete'));
        expect(d.getByLabelText('Delete A')).toBeTruthy();
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect(mCrm.removeLead).not.toHaveBeenCalled();
    });

    test('confirm calls removeLead once with the id and closes', async () => {
        show([sales], [lead('A')]);
        const d = openEdit();
        fireEvent.click(d.getByLabelText('Delete A'));
        fireEvent.click(d.getByLabelText('Confirm delete A'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mCrm.removeLead).toHaveBeenCalledTimes(1);
        expect(mCrm.removeLead).toHaveBeenCalledWith('A');
        expect(mCrm.editLead).not.toHaveBeenCalled();
    });

    test('a rejected delete leaves the error visible and the lead still listed', async () => {
        mCrm.removeLead.mockRejectedValue(new Error('delete failed'));
        show([sales], [lead('A')]);
        const d = openEdit();
        fireEvent.click(d.getByLabelText('Delete A'));
        fireEvent.click(d.getByLabelText('Confirm delete A'));
        await waitFor(() => expect(screen.getAllByRole('alert').map((a) => a.textContent)).toContain('delete failed'));
        expect(screen.getByText('A', {selector: 'span'})).toBeTruthy();
        expect(mCrm.removeLead).toHaveBeenCalledTimes(1);
    });

    test('a rejection without a message shows the generic text', async () => {
        mCrm.removeLead.mockRejectedValue('x');
        show([sales], [lead('A')]);
        const d = openEdit();
        fireEvent.click(d.getByLabelText('Delete A'));
        fireEvent.click(d.getByLabelText('Confirm delete A'));
        await waitFor(() => expect(screen.getAllByRole('alert').map((a) => a.textContent)).toContain('Something went wrong'));
    });

    test('reopening another lead after a confirm-in-progress shows Delete, not the confirm', () => {
        show([sales], [lead('A'), lead('B')]);
        const d = openEdit();
        fireEvent.click(d.getByLabelText('Delete A'));
        fireEvent.keyDown(dialog(), {key: 'Escape'});
        expect(screen.queryByRole('dialog')).toBeNull();
        fireEvent.click(card('B'));
        expect(within(dialog()).getByLabelText('Delete B')).toBeTruthy();
        expect(within(dialog()).queryByLabelText('Confirm delete B')).toBeNull();
    });
});

describe('team change', () => {
    test('resets an open dialog and confirm state', () => {
        const r = show([sales], [lead('A')]);
        fireEvent.click(card('A'));
        fireEvent.click(within(dialog()).getByLabelText('Delete A'));
        r.rerender(ui('t2'));
        expect(screen.queryByRole('dialog')).toBeNull();
        fireEvent.click(card('A'));
        expect(within(dialog()).getByLabelText('Delete A')).toBeTruthy();
    });

    test('clears the board error banner', async () => {
        mCrm.removeLead.mockRejectedValue(new Error('delete failed'));
        const r = show([sales], [lead('A')]);
        fireEvent.click(card('A'));
        fireEvent.click(within(dialog()).getByLabelText('Delete A'));
        fireEvent.click(within(dialog()).getByLabelText('Confirm delete A'));
        await waitFor(() => expect(screen.queryAllByRole('alert')).toHaveLength(1));
        await act(async () => {
            r.rerender(ui('t2'));
        });
        expect(screen.queryAllByRole('alert')).toHaveLength(0);
    });
});

describe('guards', () => {
    const src = fs.readFileSync(path.join(__dirname, 'leads_board.tsx'), 'utf8');
    const ALLOWED = ['chart-line', 'plus', 'pencil-outline', 'trash-can-outline', 'chevron-up', 'chevron-down', 'magnify', 'close', 'office-building-outline', 'account-outline', 'filter-variant', 'check-circle-outline', 'close-circle-outline'];

    test('no sp.errorText and no toLocale*String', () => {
        expect(src).not.toMatch(/sp\.errorText/);
        expect(src).not.toMatch(/toLocale\w*String/);
    });

    test('only icons from the plan list', () => {
        const used = Array.from(src.matchAll(/icon\('([^']+)'/g)).map((m) => m[1]);
        expect(used.length).toBeGreaterThan(0);
        used.forEach((n) => expect(ALLOWED).toContain(n));
    });
});

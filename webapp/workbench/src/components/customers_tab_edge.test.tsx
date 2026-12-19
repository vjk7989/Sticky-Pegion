// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import CustomersTab from './customers_tab';
import {FormDialog} from './hr_form_dialog';

import * as contacts from '../contacts_store';
import * as crm from '../crm_store';
import * as people from '../people_store';

jest.mock('../contacts_store', () => ({useContacts: jest.fn(), addContact: jest.fn()}));
jest.mock('../crm_store', () => ({
    useCrm: jest.fn(),
    leadsForCustomer: jest.requireActual('../crm_store').leadsForCustomer,
}));
jest.mock('../people_store', () => ({
    usePeople: jest.fn(),
    displayName: jest.requireActual('../people_store').displayName,
}));
const mAdd = contacts.addContact as jest.Mock;

const org = (id: string, name: string, email = '', phone = '') => ({id, kind: 'organization', name, email, phone});
const lead = (id: string, over = {}) => ({id, funnel_id: 'f', stage_id: 's1', customer_id: 'o1', title: id, owner_id: 'u1', status: 'open', ...over});
const FUNNELS = [
    {id: 'f', name: 'Sales', stages: [{id: 's1', name: 'New'}, {id: 's2', name: 'Talk'}]},
    {id: 'g', name: 'Partners', stages: [{id: 'g1', name: 'Intro'}]},
];

let contactsNow: unknown[] = [];
let leadsNow: unknown[] = [];

const ui = (teamId = 't') => <CustomersTab teamId={teamId}/>;

const show = (orgs: unknown[], leads: unknown[] = [], extra: unknown[] = [{id: 'p', kind: 'person', name: 'Pat', email: 'pat@acme.io', phone: '1'}]) => {
    contactsNow = [...orgs, ...extra];
    leadsNow = leads;
    (contacts.useContacts as jest.Mock).mockImplementation(() => ({contacts: contactsNow}));
    (crm.useCrm as jest.Mock).mockImplementation(() => ({funnels: FUNNELS, leads: leadsNow}));
    (people.usePeople as jest.Mock).mockReturnValue({users: [{id: 'u1', username: 'ann', first_name: 'Ann', last_name: 'Lee', nickname: ''}]});
    return render(ui());
};

const bodyRows = () => {
    const table = screen.getAllByRole('table')[0];
    return within(table).getAllByRole('row').slice(1);
};
const rowText = (r: HTMLElement) => within(r).getAllByRole('cell').map((c) => (c.textContent ?? '').trim());
const row = (name: string) => screen.getByText((_, el) => el?.tagName === 'TD' && (el.textContent ?? '').trim() === name && el.querySelector('.icon') !== null).closest('tr') as HTMLElement;
const search = (v: string) => fireEvent.change(screen.getByLabelText('Search customers'), {target: {value: v}});

beforeEach(() => {
    jest.clearAllMocks();
    mAdd.mockResolvedValue(undefined);
});

describe('list', () => {
    test('only organizations are listed; persons never appear', () => {
        show([org('o1', 'Acme')]);
        expect(bodyRows()).toHaveLength(1);
        expect(screen.queryByText(/Pat/)).toBeNull();
    });

    test('"No customers yet." when only persons exist, and no table', () => {
        show([]);
        expect(screen.getByText('No customers yet.')).toBeTruthy();
        expect(screen.queryByRole('table')).toBeNull();
    });

    test('columns: Name, Email, Phone, Open leads; cells in that order with icon', () => {
        show([org('o1', 'Acme', 'hi@acme.io', '555-1')], [lead('L1')]);
        const heads = within(screen.getByRole('table')).getAllByRole('columnheader').map((h) => h.textContent);
        expect(heads).toEqual(['Name', 'Email', 'Phone', 'Open leads']);
        expect(rowText(row('Acme'))).toEqual(['Acme', 'hi@acme.io', '555-1', '1']);
        expect(row('Acme').querySelector('.icon-office-building-outline')).toBeTruthy();
    });

    test('open-lead count counts only open leads of that customer', () => {
        show([org('o1', 'Acme'), org('o2', 'Zed')], [
            lead('L1'), lead('L2'), lead('W', {status: 'won'}), lead('X', {status: 'lost'}), lead('Z', {customer_id: 'o2', status: 'won'}), lead('N', {customer_id: ''}),
        ]);
        expect(rowText(row('Acme'))[3]).toBe('2');
        expect(rowText(row('Zed'))[3]).toBe('0');
    });
});

describe('search', () => {
    test('case-insensitive on name', () => {
        show([org('o1', 'Acme'), org('o2', 'Zed')]);
        search('aCM');
        expect(bodyRows().map((r) => rowText(r)[0])).toEqual(['Acme']);
    });

    test('case-insensitive on email', () => {
        show([org('o1', 'Acme', 'Sales@Acme.IO'), org('o2', 'Zed', 'z@z.io')]);
        search('sales@acme');
        expect(bodyRows().map((r) => rowText(r)[0])).toEqual(['Acme']);
    });

    test('does not match on phone', () => {
        show([org('o1', 'Acme', '', '999')]);
        search('999');
        expect(bodyRows()).toHaveLength(0);
    });

    test('whitespace-only term shows everything; surrounding spaces are ignored', () => {
        show([org('o1', 'Acme'), org('o2', 'Zed')]);
        search('   ');
        expect(bodyRows()).toHaveLength(2);
        search('  zed  ');
        expect(bodyRows().map((r) => rowText(r)[0])).toEqual(['Zed']);
    });

    test('no match leaves the header but no rows, and never shows the empty-customers text', () => {
        show([org('o1', 'Acme')]);
        search('nothing');
        expect(bodyRows()).toHaveLength(0);
        expect(screen.queryByText('No customers yet.')).toBeNull();
    });

    test('a person matching the term is still not listed', () => {
        show([org('o1', 'Acme')]);
        search('pat');
        expect(bodyRows()).toHaveLength(0);
    });

    test('regex characters are matched literally', () => {
        show([org('o1', 'A.*B'), org('o2', 'Axxb')]);
        search('.*');
        expect(bodyRows().map((r) => rowText(r)[0])).toEqual(['A.*B']);
    });
});

describe('selection', () => {
    test('row click shows that customer\'s leads with funnel, stage, status, owner', () => {
        show([org('o1', 'Acme'), org('o2', 'Zed')], [
            lead('L1', {stage_id: 's2'}), lead('L2', {funnel_id: 'g', stage_id: 'g1', status: 'won', owner_id: 'ghost'}), lead('Other', {customer_id: 'o2'}),
        ]);
        fireEvent.click(row('Acme'));
        expect(screen.getByText('Leads for Acme')).toBeTruthy();
        expect(row('Acme').getAttribute('aria-selected')).toBe('true');
        expect(row('Zed').getAttribute('aria-selected')).toBe('false');
        const detail = screen.getAllByRole('table')[1];
        expect(within(detail).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Title', 'Funnel', 'Stage', 'Status', 'Owner']);
        const rows = within(detail).getAllByRole('row').slice(1).map(rowText);
        expect(rows).toEqual([
            ['L1', 'Sales', 'Talk', 'open', 'Ann Lee'],
            ['L2', 'Partners', 'Intro', 'won', 'ghost'],
        ]);
    });

    test('Enter on a focused row selects it; other keys do not', async () => {
        const user = userEvent.setup();
        show([org('o1', 'Acme')], [lead('L1')]);
        row('Acme').focus();
        await user.keyboard(' ');
        expect(screen.queryByText('Leads for Acme')).toBeNull();
        await user.keyboard('{Enter}');
        expect(screen.getByText('Leads for Acme')).toBeTruthy();
    });

    test('rows are keyboard focusable', () => {
        show([org('o1', 'Acme')]);
        expect(row('Acme').tabIndex).toBe(0);
    });

    test('"No leads for this customer." when the customer has none', () => {
        show([org('o1', 'Acme'), org('o2', 'Zed')], [lead('L1')]);
        fireEvent.click(row('Zed'));
        expect(screen.getByText('No leads for this customer.')).toBeTruthy();
        expect(screen.getAllByRole('table')).toHaveLength(1);
    });

    test('switching selection replaces the lead list', () => {
        show([org('o1', 'Acme'), org('o2', 'Zed')], [lead('L1'), lead('Z1', {customer_id: 'o2'})]);
        fireEvent.click(row('Acme'));
        fireEvent.click(row('Zed'));
        expect(screen.getByText('Leads for Zed')).toBeTruthy();
        expect(screen.queryByText('L1')).toBeNull();
        expect(screen.getByText('Z1')).toBeTruthy();
    });

    test('lead with unknown funnel/stage renders blank cells, no crash', () => {
        show([org('o1', 'Acme')], [lead('L1', {funnel_id: 'gone', stage_id: 'gone'})]);
        fireEvent.click(row('Acme'));
        const detail = screen.getAllByRole('table')[1];
        expect(rowText(within(detail).getAllByRole('row')[1])).toEqual(['L1', '', '', 'open', 'Ann Lee']);
    });

    test('selected customer removed from contacts hides the detail', () => {
        const r = show([org('o1', 'Acme'), org('o2', 'Zed')], [lead('L1')]);
        fireEvent.click(row('Acme'));
        contactsNow = [org('o2', 'Zed')];
        r.rerender(ui());
        expect(screen.queryByText('Leads for Acme')).toBeNull();
    });

    test('team change clears the selection and closes the create dialog', () => {
        const r = show([org('o1', 'Acme')], [lead('L1')]);
        fireEvent.click(row('Acme'));
        fireEvent.click(screen.getByText(/New customer/));
        r.rerender(ui('t2'));
        expect(screen.queryByText('Leads for Acme')).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('new customer', () => {
    test('dialog fields Name (required), Email, Phone; Create disabled until a non-blank name', () => {
        show([]);
        fireEvent.click(screen.getByText(/New customer/));
        const d = within(screen.getByRole('dialog'));
        expect(d.getByText('New customer')).toBeTruthy();
        const create = d.getByText('Create') as HTMLButtonElement;
        expect(create.disabled).toBe(true);
        fireEvent.change(d.getByLabelText('Name'), {target: {value: '   '}});
        expect(create.disabled).toBe(true);
        fireEvent.submit(screen.getByRole('dialog'));
        expect(mAdd).not.toHaveBeenCalled();
        fireEvent.change(d.getByLabelText('Name'), {target: {value: 'N'}});
        expect(create.disabled).toBe(false);
        expect(d.getByLabelText('Email')).toBeTruthy();
        expect(d.getByLabelText('Phone')).toBeTruthy();
    });

    test('Create calls addContact once with kind organization and the form values', async () => {
        show([]);
        fireEvent.click(screen.getByText(/New customer/));
        const d = within(screen.getByRole('dialog'));
        fireEvent.change(d.getByLabelText('Name'), {target: {value: 'Globex'}});
        fireEvent.change(d.getByLabelText('Email'), {target: {value: 'g@x.io'}});
        fireEvent.change(d.getByLabelText('Phone'), {target: {value: '42'}});
        fireEvent.click(d.getByText('Create'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(mAdd).toHaveBeenCalledTimes(1);
        expect(mAdd).toHaveBeenCalledWith(expect.objectContaining({kind: 'organization', name: 'Globex', email: 'g@x.io', phone: '42'}));
    });

    test('optional fields left empty are sent as empty strings', async () => {
        show([]);
        fireEvent.click(screen.getByText(/New customer/));
        const d = within(screen.getByRole('dialog'));
        fireEvent.change(d.getByLabelText('Name'), {target: {value: 'Solo'}});
        fireEvent.click(d.getByText('Create'));
        await waitFor(() => expect(mAdd).toHaveBeenCalledTimes(1));
        const arg = mAdd.mock.calls[0][0];
        expect(arg.kind).toBe('organization');
        expect(arg.email).toBe('');
        expect(arg.phone).toBe('');
    });

    test('a rejected create keeps the dialog open with the error', async () => {
        mAdd.mockRejectedValue(new Error('name taken'));
        show([]);
        fireEvent.click(screen.getByText(/New customer/));
        const d = within(screen.getByRole('dialog'));
        fireEvent.change(d.getByLabelText('Name'), {target: {value: 'Dup'}});
        fireEvent.click(d.getByText('Create'));
        await waitFor(() => expect(d.getByRole('alert').textContent).toBe('name taken'));
        expect(screen.getByRole('dialog')).toBeTruthy();
    });

    test('Cancel closes without calling addContact', () => {
        show([]);
        fireEvent.click(screen.getByText(/New customer/));
        fireEvent.click(within(screen.getByRole('dialog')).getByText('Cancel'));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mAdd).not.toHaveBeenCalled();
    });
});

describe('FormDialog extraActions', () => {
    const base = {title: 'T', fields: [{key: 'n', label: 'N', type: 'text' as const}], initial: {}, submitLabel: 'Go', onSubmit: jest.fn().mockResolvedValue(undefined), onClose: jest.fn()};

    test('renders inside the dialog, before Cancel', () => {
        render(
            <FormDialog
                {...base}
                extraActions={<button type='button'>{'Extra'}</button>}
            />,
        );
        const d = within(screen.getByRole('dialog'));
        expect(d.getAllByRole('button').map((b) => b.textContent)).toEqual(['Extra', 'Cancel', 'Go']);
    });

    test('clicking an extra action does not submit or close', () => {
        const onSubmit = jest.fn().mockResolvedValue(undefined);
        const onClose = jest.fn();
        const extra = jest.fn();
        render(
            <FormDialog
                {...base}
                initial={{n: 'x'}}
                onSubmit={onSubmit}
                onClose={onClose}
                extraActions={(
                    <button
                        type='button'
                        onClick={extra}
                    >
                        {'Extra'}
                    </button>
                )}
            />,
        );
        fireEvent.click(screen.getByText('Extra'));
        expect(extra).toHaveBeenCalledTimes(1);
        expect(onSubmit).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
    });

    test('absent prop leaves the actions row unchanged (Cancel, submit only), initial focus on Cancel', () => {
        render(<FormDialog {...base}/>);
        const d = screen.getByRole('dialog');
        const cancel = within(d).getByText('Cancel');
        const actions = cancel.parentElement as HTMLElement;
        expect(Array.from(actions.childNodes).map((n) => (n as HTMLElement).textContent)).toEqual(['Cancel', 'Go']);
        expect(document.activeElement).toBe(cancel);
    });

    test('null / false extraActions render nothing extra', () => {
        const r = render(
            <FormDialog
                {...base}
                extraActions={null}
            />,
        );
        const before = r.container.innerHTML.replace(/hr-form-[a-z0-9]+/g, 'ID');
        r.unmount();
        const r2 = render(
            <FormDialog
                {...base}
                extraActions={false}
            />,
        );
        const after = r2.container.innerHTML.replace(/hr-form-[a-z0-9]+/g, 'ID');
        r2.unmount();
        const r3 = render(<FormDialog {...base}/>);
        expect(r3.container.innerHTML.replace(/hr-form-[a-z0-9]+/g, 'ID')).toBe(before);
        expect(after).toBe(before);
    });
});

describe('guards', () => {
    const src = fs.readFileSync(path.join(__dirname, 'customers_tab.tsx'), 'utf8');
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

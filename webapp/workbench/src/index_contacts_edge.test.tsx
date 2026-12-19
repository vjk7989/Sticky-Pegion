// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {render} from '@testing-library/react';
import React from 'react';

type IndexModule = typeof import('./index');

// Positional order of PluginRegistry.registerProduct (same list as index_edge.test.tsx).
const REGISTER_PRODUCT_ARGS = [
    'baseURL',
    'switcherIcon',
    'switcherText',
    'switcherLinkURL',
    'mainComponent',
    'headerCentreComponent',
    'headerRightComponent',
    'showTeamSidebar',
    'showAppBar',
    'wrapped',
    'publicComponent',
    'isTeamScoped',
] as const;

const named = (args: unknown[]) => Object.fromEntries(REGISTER_PRODUCT_ARGS.map((name, i) => [name, args[i]]));

// Loads index and the ContactsMain module in one isolated registry, so component identity is comparable.
function initialize() {
    window.registerPlugin = jest.fn();
    const registerProduct = jest.fn();
    let contactsMain: unknown;
    jest.isolateModules(() => {
        const {Plugin} = require('./index') as IndexModule;
        contactsMain = require('./components/contacts_main').default;
        new Plugin().initialize({registerProduct});
    });
    return {registerProduct, contactsMain};
}

describe('H8.22 edge: /contacts registration', () => {
    test('registered 7th, exactly once', () => {
        const {registerProduct} = initialize();
        expect(registerProduct).toHaveBeenCalledTimes(10);
        const bases = registerProduct.mock.calls.map((c) => c[0]);
        expect(bases.indexOf('/contacts')).toBe(6);
        expect(bases.filter((b) => b === '/contacts').length).toBe(1);
        expect(bases[5]).toBe('/inbox');
        expect(bases[7]).toBe('/crm');
    });

    test('label, link and component are Contacts, /contacts and ContactsMain', () => {
        const {registerProduct, contactsMain} = initialize();
        const args = named(registerProduct.mock.calls[6]);
        expect(args.baseURL).toBe('/contacts');
        expect(args.switcherText).toBe('Contacts');
        expect(args.switcherLinkURL).toBe('/contacts');
        expect(args.mainComponent).toBe(contactsMain);
    });

    test('icon renders icon-account-multiple-outline', () => {
        const {registerProduct} = initialize();
        const {container} = render(<>{registerProduct.mock.calls[6][1]}</>);
        const i = container.querySelector('i');
        expect(i?.className).toBe('icon icon-account-multiple-outline');
    });

    test('flags match Inbox exactly: header slots, sidebar, app bar, wrapped, public, team scoped', () => {
        const {registerProduct} = initialize();
        const contacts = named(registerProduct.mock.calls[6]);
        const inbox = named(registerProduct.mock.calls[5]);
        for (const k of ['headerCentreComponent', 'headerRightComponent', 'showTeamSidebar', 'showAppBar', 'wrapped', 'publicComponent', 'isTeamScoped'] as const) {
            expect([k, contacts[k]]).toEqual([k, inbox[k]]);
        }
        expect(contacts.isTeamScoped).toBe(true);
        expect(contacts.showTeamSidebar).toBe(true);
        expect(contacts.showAppBar).toBe(false);
        expect(contacts.wrapped).toBe(true);
        expect(registerProduct.mock.calls[6].length).toBe(REGISTER_PRODUCT_ARGS.length);
    });

    test('a host without registerProduct does not throw', () => {
        window.registerPlugin = jest.fn();
        jest.isolateModules(() => {
            const {Plugin} = require('./index') as IndexModule;
            expect(() => new Plugin().initialize({} as never)).not.toThrow();
        });
    });
});

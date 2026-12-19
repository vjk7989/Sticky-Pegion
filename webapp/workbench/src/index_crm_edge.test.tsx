// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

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

// Loads index and the CrmMain module in one isolated registry, so component identity is comparable.
function initialize() {
    window.registerPlugin = jest.fn();
    const registerProduct = jest.fn();
    let crmMain: unknown;
    jest.isolateModules(() => {
        const {Plugin} = require('./index') as IndexModule;
        crmMain = require('./components/crm_main').default;
        new Plugin().initialize({registerProduct});
    });
    return {registerProduct, crmMain};
}

describe('H9.12 edge: /crm registration', () => {
    test('registered 8th (index 7), exactly once, right after /contacts and last', () => {
        const {registerProduct} = initialize();
        expect(registerProduct).toHaveBeenCalledTimes(8);
        const bases = registerProduct.mock.calls.map((c) => c[0]);
        expect(bases.indexOf('/crm')).toBe(7);
        expect(bases.filter((b) => b === '/crm').length).toBe(1);
        expect(bases[6]).toBe('/contacts');
        expect(bases[bases.length - 1]).toBe('/crm');
    });

    test('label, link and component are CRM, /crm and CrmMain', () => {
        const {registerProduct, crmMain} = initialize();
        const args = named(registerProduct.mock.calls[7]);
        expect(args.baseURL).toBe('/crm');
        expect(args.switcherText).toBe('CRM');
        expect(args.switcherLinkURL).toBe('/crm');
        expect(typeof crmMain).toBe('function');
        expect(args.mainComponent).toBe(crmMain);
    });

    test('icon renders exactly icon-chart-line', () => {
        const {registerProduct} = initialize();
        const {container} = render(<>{registerProduct.mock.calls[7][1]}</>);
        const icons = container.querySelectorAll('i');
        expect(icons.length).toBe(1);
        expect(icons[0].className).toBe('icon icon-chart-line');
    });

    test('the CRM icon differs from every other product icon', () => {
        const {registerProduct} = initialize();
        const classes = registerProduct.mock.calls.map((c) => render(<>{c[1]}</>).container.querySelector('i')?.className);
        expect(new Set(classes).size).toBe(classes.length);
    });

    test('flags match Contacts exactly, with explicit values and full arity', () => {
        const {registerProduct} = initialize();
        const crm = named(registerProduct.mock.calls[7]);
        const contacts = named(registerProduct.mock.calls[6]);
        for (const k of ['headerCentreComponent', 'headerRightComponent', 'showTeamSidebar', 'showAppBar', 'wrapped', 'publicComponent', 'isTeamScoped'] as const) {
            expect([k, crm[k]]).toEqual([k, contacts[k]]);
        }
        expect(crm.headerCentreComponent).toBeNull();
        expect(crm.headerRightComponent).toBeNull();
        expect(crm.showTeamSidebar).toBe(true);
        expect(crm.showAppBar).toBe(false);
        expect(crm.wrapped).toBe(true);
        expect(crm.publicComponent).toBeUndefined();
        expect(crm.isTeamScoped).toBe(true);
        expect(registerProduct.mock.calls[7].length).toBe(REGISTER_PRODUCT_ARGS.length);
    });

    test('a host without registerProduct does not throw', () => {
        window.registerPlugin = jest.fn();
        jest.isolateModules(() => {
            const {Plugin} = require('./index') as IndexModule;
            expect(() => new Plugin().initialize({} as never)).not.toThrow();
        });
    });

    test('guard: chart-line is the only icon class index adds for CRM', () => {
        const src = fs.readFileSync(path.join(__dirname, 'index.tsx'), 'utf8');
        expect((src.match(/icon-chart-line/g) ?? []).length).toBe(1);
        expect(src).toMatch(/const CrmIcon = \(\) => <i className='icon icon-chart-line'\/>;/);
    });
});

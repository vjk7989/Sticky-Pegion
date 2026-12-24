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

// Loads index and the RecruitingMain/CrmMain modules in one isolated registry, so component identity is comparable.
function initialize() {
    window.registerPlugin = jest.fn();
    const registerProduct = jest.fn();
    let recruitingMain: unknown;
    let crmMain: unknown;
    jest.isolateModules(() => {
        const {Plugin} = require('./index') as IndexModule;
        recruitingMain = require('./components/recruiting_main').default;
        crmMain = require('./components/crm_main').default;
        new Plugin().initialize({registerProduct});
    });
    return {registerProduct, recruitingMain, crmMain};
}

describe('H10.12 edge: /recruiting registration', () => {
    test('thirteen products; Recruiting is 9th (index 8), exactly once, right after /crm', () => {
        const {registerProduct} = initialize();
        expect(registerProduct).toHaveBeenCalledTimes(13);
        const bases = registerProduct.mock.calls.map((c) => c[0]);
        expect(bases.indexOf('/recruiting')).toBe(8);
        expect(bases.filter((b) => b === '/recruiting').length).toBe(1);
        expect(bases[7]).toBe('/crm');
        expect(new Set(bases).size).toBe(bases.length);
    });

    test('CRM is still index 7 with CrmMain', () => {
        const {registerProduct, crmMain} = initialize();
        const crm = named(registerProduct.mock.calls[7]);
        expect(crm.baseURL).toBe('/crm');
        expect(crm.switcherText).toBe('CRM');
        expect(crm.mainComponent).toBe(crmMain);
    });

    test('label, link and component are Recruiting, /recruiting and RecruitingMain', () => {
        const {registerProduct, recruitingMain} = initialize();
        const args = named(registerProduct.mock.calls[8]);
        expect(args.baseURL).toBe('/recruiting');
        expect(args.switcherText).toBe('Recruiting');
        expect(args.switcherLinkURL).toBe('/recruiting');
        expect(typeof recruitingMain).toBe('function');
        expect(args.mainComponent).toBe(recruitingMain);
        expect(args.mainComponent).not.toBe(named(registerProduct.mock.calls[7]).mainComponent);
    });

    test('icon renders exactly icon-account-multiple-plus-outline', () => {
        const {registerProduct} = initialize();
        const {container} = render(<>{registerProduct.mock.calls[8][1]}</>);
        const icons = container.querySelectorAll('i');
        expect(icons.length).toBe(1);
        expect(icons[0].className).toBe('icon icon-account-multiple-plus-outline');
        expect(container.textContent).toBe('');
    });

    test('the Recruiting icon differs from every other product icon', () => {
        const {registerProduct} = initialize();
        const classes = registerProduct.mock.calls.map((c) => render(<>{c[1]}</>).container.querySelector('i')?.className);
        expect(new Set(classes).size).toBe(classes.length);
    });

    test('flags match CRM exactly, with explicit values and full arity', () => {
        const {registerProduct} = initialize();
        const rec = named(registerProduct.mock.calls[8]);
        const crm = named(registerProduct.mock.calls[7]);
        for (const k of ['headerCentreComponent', 'headerRightComponent', 'showTeamSidebar', 'showAppBar', 'wrapped', 'publicComponent', 'isTeamScoped'] as const) {
            expect([k, rec[k]]).toEqual([k, crm[k]]);
        }
        expect(rec.headerCentreComponent).toBeNull();
        expect(rec.headerRightComponent).toBeNull();
        expect(rec.showTeamSidebar).toBe(true);
        expect(rec.showAppBar).toBe(false);
        expect(rec.wrapped).toBe(true);
        expect(rec.publicComponent).toBeUndefined();
        expect(rec.isTeamScoped).toBe(true);
        expect(registerProduct.mock.calls[8].length).toBe(REGISTER_PRODUCT_ARGS.length);
        expect(registerProduct.mock.calls[8].length).toBe(registerProduct.mock.calls[7].length);
    });

    test('initialize called twice registers 26, Recruiting at indexes 8 and 21', () => {
        window.registerPlugin = jest.fn();
        const registerProduct = jest.fn();
        jest.isolateModules(() => {
            const {Plugin} = require('./index') as IndexModule;
            const plugin = new Plugin();
            plugin.initialize({registerProduct});
            plugin.initialize({registerProduct});
        });
        expect(registerProduct).toHaveBeenCalledTimes(26);
        const bases = registerProduct.mock.calls.map((c) => c[0]);
        expect(bases[8]).toBe('/recruiting');
        expect(bases[21]).toBe('/recruiting');
        expect(bases.filter((b) => b === '/recruiting').length).toBe(2);
    });

    test('a host without registerProduct does not throw', () => {
        window.registerPlugin = jest.fn();
        jest.isolateModules(() => {
            const {Plugin} = require('./index') as IndexModule;
            expect(() => new Plugin().initialize({} as never)).not.toThrow();
        });
    });

    test('guard: account-multiple-plus-outline is the only icon class index adds for Recruiting', () => {
        const src = fs.readFileSync(path.join(__dirname, 'index.tsx'), 'utf8');
        expect((src.match(/icon-account-multiple-plus-outline/g) ?? []).length).toBe(1);
        expect(src).toMatch(/const RecruitingIcon = \(\) => <i className='icon icon-account-multiple-plus-outline'\/>;/);
        expect(src).toMatch(/import RecruitingMain from '\.\/components\/recruiting_main';/);
    });
});

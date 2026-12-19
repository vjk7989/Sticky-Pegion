// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {render, screen} from '@testing-library/react';
import React from 'react';

import {pluginId} from './manifest';

type IndexModule = typeof import('./index');

// Positional order of PluginRegistry.registerProduct (webapp/channels/src/plugins/registry.ts, reArg list).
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

// Copies of the host's reserved first path segments:
// server/public/model/utils.go reservedName and webapp/channels/src/utils/constants.tsx RESERVED_TEAM_NAMES.
const SERVER_RESERVED_NAMES = ['admin', 'api', 'channel', 'claim', 'error', 'files', 'help', 'landing', 'login', 'mfa', 'oauth', 'plug', 'plugins', 'post', 'signup', 'boards', 'playbooks'];

// Core top-level routes from webapp/channels/src/components/root/root.tsx and other core products.
const CORE_ROUTE_SEGMENTS = ['admin_console', 'login', 'signup', 'boards', 'playbooks', 'plug', 'landing', 'mfa', 'oauth', 'error', 'select_team', 'create_team', 'reset_password', 'terms_of_service', 'preparing-workspace', 'claim', 'help', 'access_problem', 'do_verify_email', 'should_verify_email'];

// The host's team path pattern (webapp/channels/src/utils/path.ts TEAM_NAME_PATH_PATTERN).
const TEAM_NAME_PATH_PATTERN = /^[a-z0-9\-_]+$/;

function loadIndex(registerPlugin: jest.Mock = jest.fn()): IndexModule {
    window.registerPlugin = registerPlugin;
    let mod: IndexModule | undefined;
    jest.isolateModules(() => {
        mod = require('./index');
    });
    return mod!;
}

function namedArgs(registerProduct: jest.Mock, call = 0): Record<string, unknown> {
    const args = registerProduct.mock.calls[call];
    return Object.fromEntries(REGISTER_PRODUCT_ARGS.map((name, i) => [name, args[i]]));
}

function initializeWith(registerProduct: jest.Mock): Record<string, unknown> {
    const {Plugin} = loadIndex();
    new Plugin().initialize({registerProduct});
    return namedArgs(registerProduct);
}

// Shares the React instance with Testing Library (isolateModules would load a second copy, breaking hooks).
function initializeShared(registerProduct: jest.Mock): Record<string, unknown> {
    window.registerPlugin = jest.fn();
    const {Plugin} = require('./index') as IndexModule;
    new Plugin().initialize({registerProduct});
    return namedArgs(registerProduct);
}

describe('workbench plugin entry: module load', () => {
    test('calls window.registerPlugin exactly once with the manifest id and a Plugin instance', () => {
        const registerPlugin = jest.fn();
        const {Plugin} = loadIndex(registerPlugin);

        expect(registerPlugin).toHaveBeenCalledTimes(1);
        expect(registerPlugin).toHaveBeenCalledWith('com.stickypigeon.workbench', expect.any(Plugin));
        const instance = registerPlugin.mock.calls[0][1];
        expect(typeof instance.initialize).toBe('function');
        expect(typeof instance.uninitialize).toBe('function');
    });

    test('does not call initialize on its own at load', () => {
        const registerPlugin = jest.fn();
        const {Plugin} = loadIndex(registerPlugin);
        const spy = jest.spyOn(Plugin.prototype, 'initialize');

        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
    });

    test('throws at load when the host has not defined window.registerPlugin', () => {
        // Characterization: the bundle assumes the host global exists.
        (window as Partial<Window>).registerPlugin = undefined;
        expect(() => jest.isolateModules(() => {
            require('./index');
        })).toThrow(TypeError);
    });
});

describe('workbench plugin entry: manifest id', () => {
    test('equals workbench/plugin.json id exactly, with no surrounding whitespace', () => {
        const file = path.resolve(__dirname, '../../../workbench/plugin.json');
        const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));

        expect(pluginId).toBe(manifest.id);
        expect(pluginId).toBe(pluginId.trim());
        expect(pluginId).not.toBe('');
    });
});

describe('workbench plugin entry: initialize', () => {
    test('registers the Tracker product (call 0, before Inbox) with the AC arguments by name', () => {
        const registerProduct = jest.fn();
        const args = initializeWith(registerProduct);

        expect(registerProduct).toHaveBeenCalledTimes(11);
        expect(args.baseURL).toBe('/tracker');
        expect(args.switcherText).toBe('Tracker');
        expect(args.switcherLinkURL).toBe('/tracker');
        expect(typeof args.mainComponent).toBe('function');
        expect(args.headerCentreComponent).toBeNull();
        expect(args.headerRightComponent).toBeNull();
        expect(args.showTeamSidebar).toBe(true);
        expect(args.showAppBar).toBe(false);
        expect(args.wrapped).toBe(true);
    });

    test('accepts the host (registry, store) call shape and ignores the store', () => {
        const registerProduct = jest.fn();
        const {Plugin} = loadIndex();
        const plugin = new Plugin();
        const store = {getState: jest.fn(), dispatch: jest.fn(), subscribe: jest.fn()};

        (plugin.initialize as (...a: unknown[]) => void).call(plugin, {registerProduct}, store);

        expect(registerProduct).toHaveBeenCalledTimes(11);
        expect(store.getState).not.toHaveBeenCalled();
        expect(store.dispatch).not.toHaveBeenCalled();
    });

    test('passes 12 positional args: publicComponent undefined and isTeamScoped true', () => {
        // Team-scoped: the host routes /:team/tracker and prefixes the team to baseURL and switcherLinkURL.
        const registerProduct = jest.fn();
        const args = initializeWith(registerProduct);

        expect(registerProduct.mock.calls[0]).toHaveLength(12);
        expect(args.publicComponent).toBeUndefined();
        expect(args.isTeamScoped).toBe(true);
    });

    test('mainComponent renders the Tracker empty state', () => {
        const registerProduct = jest.fn();
        const {mainComponent} = initializeShared(registerProduct);
        const Main = mainComponent as React.ComponentType;

        render(<Main/>);

        expect(screen.getByText('Create your first project')).toBeTruthy();
    });

    test('mainComponent renders twice independently (no shared state between mounts)', () => {
        const registerProduct = jest.fn();
        const {mainComponent} = initializeShared(registerProduct);
        const Main = mainComponent as React.ComponentType;

        render(<Main/>);
        render(<Main/>);

        expect(screen.getAllByText('Create your first project')).toHaveLength(2);
    });

    test('switcherIcon is a React element that renders a compass icon', () => {
        const registerProduct = jest.fn();
        const {switcherIcon} = initializeWith(registerProduct);

        expect(React.isValidElement(switcherIcon)).toBe(true);
        expect(typeof switcherIcon).not.toBe('string');

        const {container} = render(<>{switcherIcon as React.ReactElement}</>);
        const icon = container.querySelector('i');
        expect(icon).not.toBeNull();
        expect(icon!.classList.contains('icon')).toBe(true);
        expect(icon!.className).toMatch(/\bicon-[a-z-]+\b/);
    });

    test('switcherText is a non-empty string', () => {
        const registerProduct = jest.fn();
        const {switcherText} = initializeWith(registerProduct);

        expect(typeof switcherText).toBe('string');
        expect((switcherText as string).trim()).not.toBe('');
    });

    test('propagates an error thrown by registry.registerProduct', () => {
        // Characterization: initialize has no try/catch; the host's plugin loader sees the error.
        const registerProduct = jest.fn(() => {
            throw new Error('boom');
        });
        const {Plugin} = loadIndex();

        expect(() => new Plugin().initialize({registerProduct})).toThrow('boom');
        expect(registerProduct).toHaveBeenCalledTimes(1);
    });

    test('ignores the id returned by registerProduct', () => {
        const registerProduct = jest.fn(() => 'product-id');
        const {Plugin} = loadIndex();

        expect(new Plugin().initialize({registerProduct})).toBeUndefined();
    });

    test('called twice on one instance registers all products twice (no guard)', () => {
        // Characterization: the host calls initialize once per load; a second call would add a second rail item.
        const registerProduct = jest.fn();
        const {Plugin} = loadIndex();
        const plugin = new Plugin();

        plugin.initialize({registerProduct});
        plugin.initialize({registerProduct});

        expect(registerProduct).toHaveBeenCalledTimes(22);
        expect(registerProduct.mock.calls[11]).toEqual(registerProduct.mock.calls[0].map((a: unknown, i: number) => (i === 1 ? expect.anything() : a)));
    });
});

describe('workbench plugin entry: route validity for the host', () => {
    let args: Record<string, unknown>;

    beforeEach(() => {
        args = initializeWith(jest.fn());
    });

    test.each(['baseURL', 'switcherLinkURL'])('%s starts with a single "/" and has no trailing slash or whitespace', (name) => {
        const url = args[name] as string;

        expect(url.startsWith('/')).toBe(true);
        expect(url.startsWith('//')).toBe(false);
        expect(url.endsWith('/')).toBe(false);
        expect(url).toBe(url.trim());
    });

    test('baseURL is unchanged by the host standardization ("/" + strip leading slash)', () => {
        const url = args.baseURL as string;
        const standardized = '/' + (url.trim()[0] === '/' ? url.trim().substring(1) : url.trim());

        expect(standardized).toBe(url);
    });

    test('switcherLinkURL is inside baseURL, so the rail link lands on the product route', () => {
        const base = args.baseURL as string;
        const link = args.switcherLinkURL as string;

        expect(link === base || link.startsWith(base + '/')).toBe(true);
    });

    test('baseURL is a single lowercase segment that does not collide with a core route', () => {
        const segments = (args.baseURL as string).split('/').filter(Boolean);

        expect(segments).toHaveLength(1);
        expect(segments[0]).toMatch(TEAM_NAME_PATH_PATTERN);
        expect(CORE_ROUTE_SEGMENTS).not.toContain(segments[0]);
        expect(SERVER_RESERVED_NAMES).not.toContain(segments[0]);
    });

    test('is team-scoped, so a team named "tracker" is not shadowed by a global /tracker route', () => {
        // root.tsx only declares global routes for products that are not team-scoped.
        expect(args.isTeamScoped).toBe(true);
    });
});

describe('workbench plugin entry: uninitialize', () => {
    test('is safe before initialize', () => {
        const {Plugin} = loadIndex();

        expect(() => new Plugin().uninitialize()).not.toThrow();
    });

    test('is safe when called twice after initialize', () => {
        const {Plugin} = loadIndex();
        const plugin = new Plugin();
        plugin.initialize({registerProduct: jest.fn()});

        expect(() => plugin.uninitialize()).not.toThrow();
        expect(() => plugin.uninitialize()).not.toThrow();
    });

    test('is safe on the instance the module registered, without initialize', () => {
        const registerPlugin = jest.fn();
        loadIndex(registerPlugin);
        const instance = registerPlugin.mock.calls[0][1];

        expect(() => instance.uninitialize()).not.toThrow();
        expect(() => instance.uninitialize()).not.toThrow();
    });

    test('does not call back into the registry', () => {
        const registerProduct = jest.fn();
        const {Plugin} = loadIndex();
        const plugin = new Plugin();
        plugin.initialize({registerProduct});
        plugin.uninitialize();

        expect(registerProduct).toHaveBeenCalledTimes(11);
    });
});

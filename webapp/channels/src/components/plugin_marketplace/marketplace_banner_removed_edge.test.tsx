// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for 3b.7.16 (ADR-069): the web-marketplace banner and its external link are gone from the
// App Marketplace modal in every licence and cloud state, the list still renders, the plugin description
// keeps 4.5:1 in both built-in themes, and the two marketplace_modal.web_marketplace_link ids are gone.
// Also holds the en.json cross-cutting checks for 3b.7.16/17/18 (parse, descriptions, key order).

import fs from 'fs';
import path from 'path';

import React from 'react';

import type {MarketplacePlugin} from '@mattermost/types/marketplace';
import {AuthorType, ReleaseStage} from '@mattermost/types/marketplace';

import Preferences from 'mattermost-redux/constants/preferences';

import {fetchListing} from 'actions/marketplace';

import {renderWithContext, screen, waitFor} from 'tests/react_testing_utils';
import {ModalIdentifiers} from 'utils/constants';

import type {GlobalState} from 'types/store';

import MarketplaceModal from './marketplace_modal';

jest.mock('actions/marketplace', () => ({
    ...jest.requireActual('actions/marketplace') as typeof import('actions/marketplace'),
    fetchListing: jest.fn(),
}));

const mockedFetchListing = jest.mocked(fetchListing);

const SRC = path.resolve(__dirname, '../..');
const EN_JSON = path.join(SRC, 'i18n', 'en.json');

const BANNER_IDS = [
    'marketplace_modal.web_marketplace_link.desc',
    'marketplace_modal.web_marketplace_link.title',
];

// All ids removed by 3b.7.16, 3b.7.17 and 3b.7.18 (3b.7.17 removes none).
const REMOVED_IDS = [
    ...BANNER_IDS,
    'error.oauth_missing_code.forum',
    'error.oauth_missing_code.forum.link',
    'error.oauth_missing_code.google',
    'error.oauth_missing_code.google.link',
];

const plugin = (id: string, name: string, installed = ''): MarketplacePlugin => ({
    homepage_url: `https://github.com/example/${id}`,
    download_url: `https://github.com/example/${id}/releases/download/v1.0.0/${id}-1.0.0.tar.gz`,
    author_type: AuthorType.Community,
    release_stage: ReleaseStage.Production,
    enterprise: false,
    manifest: {
        id,
        name,
        description: `${name} description`,
        version: '1.0.0',
        min_server_version: '5.14.0',
    },
    installed_version: installed,
});

type LicenceCase = {label: string; license: Record<string, string>};

const LICENCE_CASES: LicenceCase[] = [
    {label: 'self-hosted, unlicensed', license: {IsLicensed: 'false', Cloud: 'false'}},
    {label: 'self-hosted, empty licence object', license: {}},
    {label: 'self-hosted, licensed', license: {IsLicensed: 'true', Cloud: 'false', SkuShortName: 'enterprise'}},
    {label: 'cloud, licensed', license: {IsLicensed: 'true', Cloud: 'true', SkuShortName: 'professional'}},
    {label: 'cloud flag without IsLicensed', license: {Cloud: 'true'}},
];

function stateFor(license: Record<string, string>, plugins: MarketplacePlugin[] = []): GlobalState {
    return {
        views: {
            modals: {modalState: {[ModalIdentifiers.PLUGIN_MARKETPLACE]: {open: true}}},
            marketplace: {plugins, apps: []},
        },
        entities: {
            general: {firstAdminCompleteSetup: false, config: {}, license},
            admin: {pluginStatuses: {}},
            users: {currentUserId: 'user1', profiles: {user1: {id: 'user1', roles: 'system_admin'}}},
            preferences: {myPreferences: {}},
        },
    } as unknown as GlobalState;
}

async function renderLoaded(state: GlobalState) {
    const result = renderWithContext(<MarketplaceModal/>, state);
    await waitFor(() => {
        expect(screen.queryByTestId('loading-screen')).not.toBeInTheDocument();
    });
    return result;
}

function expectNoBanner(root: HTMLElement) {
    expect(root.querySelector('.WebMarketplaceBanner')).toBeNull();
    expect(root.querySelector('.with-web-marketplace-link')).toBeNull();
    expect(root.querySelector('a[href*="mattermost.com"]')).toBeNull();
    expect(root.querySelector('a[href*="marketplace"]')).toBeNull();
    expect(root.innerHTML).not.toMatch(/mattermost\.com\/marketplace/i);
    expect(screen.queryByRole('link', {name: /visit/i})).not.toBeInTheDocument();
    expect(screen.queryByText(/Discover community integrations/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Connect the tools you use most/i)).not.toBeInTheDocument();
}

describe('3b.7.16 AC: no web-marketplace banner or external link in any licence state', () => {
    beforeEach(() => {
        mockedFetchListing.mockImplementation(() => async () => ({data: []}));
    });

    test.each(LICENCE_CASES)('$label: empty listing', async ({license}) => {
        const {baseElement} = await renderLoaded(stateFor(license));
        expectNoBanner(baseElement);
    });

    test.each(LICENCE_CASES)('$label: with plugins', async ({license}) => {
        const {baseElement} = await renderLoaded(stateFor(license, [plugin('a.one', 'Alpha'), plugin('b.two', 'Bravo', '1.0.0')]));
        expectNoBanner(baseElement);

        // Only the plugins' own homepage links remain as external anchors.
        const hrefs = Array.from(baseElement.querySelectorAll('a[href^="http"]')).map((a) => a.getAttribute('href'));
        for (const href of hrefs) {
            expect(href).toMatch(/^https:\/\/github\.com\/example\//);
        }
    });

    test('no licence slice at all (null licence) still renders without a banner', async () => {
        const state = stateFor({});
        (state.entities.general as unknown as {license: unknown}).license = null;
        const {baseElement} = await renderLoaded(state);
        expectNoBanner(baseElement);
    });

    test('listing fetch error: error text shows, still no banner', async () => {
        mockedFetchListing.mockImplementation(() => async () => ({error: new Error('boom')}));
        const {baseElement} = await renderLoaded(stateFor({IsLicensed: 'false', Cloud: 'false'}));
        expect(screen.getByText('System Console', {exact: false})).toBeInTheDocument();
        expectNoBanner(baseElement);
    });

    test('modal root carries only the two streamlined classes', async () => {
        const {baseElement} = await renderLoaded(stateFor({IsLicensed: 'false', Cloud: 'false'}));
        const modal = baseElement.querySelector('.marketplace-modal');
        expect(modal).not.toBeNull();
        expect(modal).toHaveClass('streamlined-marketplace');
        expect(modal!.className).not.toMatch(/web-marketplace/);
    });
});

describe('3b.7.16 edge: the modal still works', () => {
    beforeEach(() => {
        mockedFetchListing.mockImplementation(() => async () => ({data: []}));
    });

    test.each(['false', 'true'])('title and plugin list render (Cloud=%s)', async (cloud) => {
        await renderLoaded(stateFor({Cloud: cloud}, [plugin('a.one', 'Alpha'), plugin('b.two', 'Bravo')]));
        expect(screen.getAllByText('App Marketplace').length).toBeGreaterThan(0);
        expect(screen.getByText('Alpha')).toBeInTheDocument();
        expect(screen.getByText('Bravo')).toBeInTheDocument();
        expect(screen.getByText('Alpha description')).toBeInTheDocument();
    });

    test('empty listing shows the no-plugins message', async () => {
        await renderLoaded(stateFor({Cloud: 'false'}));
        expect(screen.getByText('No plugins found')).toBeInTheDocument();
    });

    test('search stays hidden in the streamlined modal (pre-existing design, unchanged)', async () => {
        const {baseElement} = await renderLoaded(stateFor({Cloud: 'false'}, [plugin('a.one', 'Alpha')]));
        expect(baseElement.querySelector('#searchMarketplaceTextbox')).toBeNull();
    });
});

// ---- contrast of the plugin description in both built-in themes ----

const MODAL_SCSS = fs.readFileSync(path.join(__dirname, 'marketplace_modal.scss'), 'utf8');
const TOKENS_SCSS = fs.readFileSync(path.join(SRC, 'sass', 'base', '_sp_tokens.scss'), 'utf8');

type RGBA = [number, number, number, number];

function parseColor(value: string): RGBA {
    const v = value.trim();
    const hex = (/^#([0-9a-f]{6})$/i).exec(v);
    if (hex) {
        const h = hex[1];
        return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
    }
    const rgba = (/^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/).exec(v);
    if (rgba) {
        return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
    }
    throw new Error('unsupported colour ' + v);
}

function over(top: RGBA, bottom: RGBA): RGBA {
    const a = top[3];
    return [0, 1, 2].map((i) => (top[i] * a) + (bottom[i] * (1 - a))).concat(1) as RGBA;
}

function luminance(c: RGBA): number {
    const ch = [c[0], c[1], c[2]].map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)));
    return (0.2126 * ch[0]) + (0.7152 * ch[1]) + (0.0722 * ch[2]);
}

function contrast(a: RGBA, b: RGBA): number {
    const la = luminance(a);
    const lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function themeBlock(selector: RegExp): string {
    const m = selector.exec(TOKENS_SCSS);
    if (!m) {
        throw new Error('theme block not found: ' + selector);
    }
    const start = m.index + m[0].length;
    return TOKENS_SCSS.slice(start, TOKENS_SCSS.indexOf('}', start));
}

function token(block: string, name: string): string {
    const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(block);
    if (!m) {
        throw new Error(`token --${name} not found`);
    }
    return m[1].trim();
}

describe('3b.7.16 AC: plugin description reaches 4.5:1 in both built-in themes', () => {
    test('the description uses --sp-text-secondary on a --sp-card-bg row', () => {
        expect(MODAL_SCSS).toMatch(/\.more-modal__description\s*\{[^}]*color:\s*var\(--sp-text-secondary\)/);
        expect(MODAL_SCSS).toMatch(/\.more-modal__row\s*\{[^}]*background-color:\s*var\(--sp-card-bg\)/);
        expect(TOKENS_SCSS).toMatch(/--sp-text-secondary:\s*rgba\(var\(--sp-text-base-rgb\),\s*0\.72\)/);
    });

    const themes: Array<[string, RegExp, string]> = [
        ['light', /:root,\s*html\[data-sp-theme="light"\]\s*\{/, Preferences.THEMES.sticky_pigeon_light.centerChannelColor],
        ['dark', /html\[data-sp-theme="dark"\]\s*\{/, Preferences.THEMES.sticky_pigeon_dark.centerChannelColor],
    ];

    test.each(themes)('%s theme', (_name, selector, centerColor) => {
        const block = themeBlock(selector);
        const popup = parseColor(token(block, 'sp-popup'));
        const row = over(parseColor(token(block, 'sp-card-bg')), popup);
        const base = parseColor(centerColor);
        const text = over([base[0], base[1], base[2], 0.72], row);
        expect(contrast(text, row)).toBeGreaterThanOrEqual(4.5);
    });
});

// ---- static checks over src ----

function walk(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
        if (e.name === 'node_modules' || e.name.startsWith('.')) {
            continue;
        }
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            walk(p, out);
        } else {
            out.push(p);
        }
    }
    return out;
}

const SELF = path.resolve(__filename);
const ERROR_EDGE = path.join(SRC, 'components', 'error_page', 'oauth_copy_edge.test.tsx');
const CODE_FILES = walk(SRC).filter((f) => (/\.(tsx?|jsx?|mjs|scss)$/).test(f) && ![SELF, path.resolve(ERROR_EDGE)].includes(path.resolve(f)));
const rel = (f: string) => path.relative(SRC, f).split(path.sep).join('/');

describe('3b.7.16 AC: the deleted component and its ids are not referenced', () => {
    test('web_marketplace_banner.tsx is deleted', () => {
        expect(fs.existsSync(path.join(__dirname, 'web_marketplace_banner.tsx'))).toBe(false);
    });

    test('nothing imports web_marketplace_banner or uses WebMarketplaceBanner / with-web-marketplace-link', () => {
        const hits = CODE_FILES.filter((f) => (/web_marketplace_banner|WebMarketplaceBanner|with-web-marketplace-link/).test(fs.readFileSync(f, 'utf8'))).map(rel);
        expect(hits).toEqual([]);
    });

    test('marketplace_modal.tsx no longer reads the licence', () => {
        const text = fs.readFileSync(path.join(__dirname, 'marketplace_modal.tsx'), 'utf8');
        expect(text).not.toMatch(/getLicense|isCloudLicense|appendedContent/);
    });
});

describe('cross-cutting (3b.7.16/17/18): en.json', () => {
    const text = fs.readFileSync(EN_JSON, 'utf8');

    test('parses', () => {
        expect(() => JSON.parse(text)).not.toThrow();
    });

    const en = JSON.parse(text) as Record<string, {defaultMessage?: string; description?: string}>;

    test.each(REMOVED_IDS)('%s is absent from en.json', (id) => {
        expect(en).not.toHaveProperty([id]);
    });

    test('no key remains under the removed prefixes', () => {
        const left = Object.keys(en).filter((k) => k.startsWith('marketplace_modal.web_marketplace_link') ||
            k.startsWith('error.oauth_missing_code.forum') || k.startsWith('error.oauth_missing_code.google'));
        expect(left).toEqual([]);
    });

    test('neighbouring ids survive (no over-deletion)', () => {
        for (const id of [
            'error.oauth_missing_code',
            'error.oauth_missing_code.gitlab',
            'error.oauth_missing_code.gitlab.link',
            'error.oauth_missing_code.office365',
            'error.oauth_missing_code.office365.link',
            'marketplace_modal.title',
            'marketplace_modal.no_plugins',
            'marketplace_modal.app_error',
        ]) {
            expect(en).toHaveProperty([id]);
        }
    });

    test.each(REMOVED_IDS)('%s is not referenced by any code file under src', (id) => {
        const re = new RegExp(`['"\`]${id.replace(/\./g, '\\.')}['"\`]`);
        const hits = CODE_FILES.filter((f) => re.test(fs.readFileSync(f, 'utf8'))).map(rel);
        expect(hits).toEqual([]);
    });

    test('every entry has a non-empty defaultMessage and description', () => {
        const bad = Object.entries(en).filter(([, v]) => typeof v !== 'object' || v === null ||
            typeof v.description !== 'string' || !v.description.trim() || typeof v.defaultMessage !== 'string').map(([k]) => k);
        expect(bad).toEqual([]);
    });

    test('keys stay in localeCompare order (one known pre-existing case pair allowed)', () => {
        const keys = Object.keys(en);
        const outOfOrder: string[] = [];
        for (let i = 1; i < keys.length; i++) {
            if (keys[i - 1].localeCompare(keys[i]) > 0) {
                outOfOrder.push(`${keys[i - 1]} > ${keys[i]}`);
            }
        }
        expect(outOfOrder.filter((p) => p !== 'admin.userManagement.userDetail.openId > admin.userManagement.userDetail.openid')).toEqual([]);
    });

    test('no duplicate keys in the raw text', () => {
        const raw = Array.from(text.matchAll(/^ {2}"([^"]+)": \{/gm)).map((m) => m[1]);
        expect(raw.length).toBe(Object.keys(en).length);
    });
});

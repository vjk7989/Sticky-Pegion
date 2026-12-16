// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for 3b.7.14: the edition menu item and the TEAM/ENTRY EDITION badge are gone for every
// licence state, the product menu no longer fetches the previous trial licence, and the four
// editionMenuitem message ids are gone from en.json with nothing else in it changed.

import {execFileSync} from 'child_process';
import fs from 'fs';
import path from 'path';

import React from 'react';
import type {AnyAction} from 'redux';

import type {DeepPartial} from '@mattermost/types/utilities';

import * as adminActions from 'mattermost-redux/actions/admin';
import {Client4} from 'mattermost-redux/client';

import {renderWithContext, screen, userEvent} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import type {GlobalState} from 'types/store';

import {ProductBranding} from './product_branding/product_branding';
import {SwitchProductMenu} from './switch_product_menu/switch_product_menu';

const SRC = path.resolve(__dirname, '../../..');
const EN_JSON = path.join(SRC, 'i18n', 'en.json');
const BASE = '81d1982dd410ca54f9e12bb6541da3d543be7c22';

// Shallow CI clone lacks the baseline commit; the test that reads it runs locally.
const hasBaseline = (() => {
    try {
        execFileSync('git', ['cat-file', '-e', BASE + '^{commit}'], {cwd: SRC, stdio: 'ignore'});
        return true;
    } catch {
        return false;
    }
})();
const testIfBase: typeof test = hasBaseline ? test : (() => {}) as unknown as typeof test;

const REMOVED_IDS = [
    'globalHeader.productSwitcherMenu.editionMenuitem.entry',
    'globalHeader.productSwitcherMenu.editionMenuitem.entryEditionBadge',
    'globalHeader.productSwitcherMenu.editionMenuitem.teamEditionBadge',
    'globalHeader.productSwitcherMenu.editionMenuitem.unsupported',
];

// Removed from en.json in the same working tree by another sub-task (system users export, not 3b.7.14).
// Listed so this test checks the 3b.7.14 removal exactly without failing on that unrelated change.
const OTHER_TASK_REMOVED_IDS = [
    'admin.system_users.exportButton.notLicensed.hint',
    'admin.system_users.exportButton.notLicensed.title',
];

type LicenceCase = {label: string; license: Record<string, string>; cloud?: boolean};

const LICENCE_CASES: LicenceCase[] = [
    {label: 'unlicensed', license: {IsLicensed: 'false', SkuShortName: ''}},
    {label: 'Entry SKU', license: {IsLicensed: 'true', SkuShortName: 'entry'}},
    {label: 'Professional', license: {IsLicensed: 'true', SkuShortName: 'professional'}},
    {label: 'Enterprise', license: {IsLicensed: 'true', SkuShortName: 'enterprise'}},
    {label: 'cloud', license: {IsLicensed: 'true', Cloud: 'true', SkuShortName: 'professional'}, cloud: true},
];

function stateFor(c: LicenceCase, config: Record<string, string> = {}): DeepPartial<GlobalState> {
    return {
        entities: {
            general: {
                config,
                license: TestHelper.getLicenseMock(c.license),
            },
            users: {
                currentUserId: 'user_id',
                profiles: {
                    user_id: TestHelper.getUserMock({id: 'user_id', roles: 'system_user system_admin'}),
                },
            },
            teams: {
                currentTeamId: 'team_id',
                teams: {
                    team_id: TestHelper.getTeamMock({id: 'team_id'}),
                },
            },
            ...(c.cloud ? {cloud: {subscription: TestHelper.getSubscriptionMock({is_free_trial: 'false'})}} : {}),
        },
    };
}

function expectNoEditionText() {
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/edition/i);
    expect(text).not.toMatch(/unsupported/i);
    expect(text).not.toMatch(/see pricing/i);
    expect(document.querySelector('[class*="editionMenuItem"]')).toBeNull();
    expect(document.querySelector('[class*="freeEdition"]')).toBeNull();
    expect(document.querySelector('.badgeLabel')).toBeNull();
}

describe('3b.7.14 AC: the product menu shows no edition item for any licence state', () => {
    const spies = {} as {client: jest.SpyInstance; action: jest.SpyInstance};

    beforeEach(() => {
        spies.client = jest.spyOn(Client4, 'getPrevTrialLicense').mockResolvedValue({} as any);
        spies.action = jest.spyOn(adminActions, 'getPrevTrialLicense');
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    for (const c of LICENCE_CASES) {
        for (const inRail of [false, true]) {
            test(`${c.label}${inRail ? ' (rail button)' : ''}: open menu has no edition item and no trial-licence fetch`, async () => {
                const {store} = renderWithContext(
                    <SwitchProductMenu
                        productId={null}
                        inRail={inRail}
                    />,
                    stateFor(c),
                    {useMockedStore: true},
                );

                await userEvent.click(screen.getByRole('button', {name: 'Open product menu'}));
                const menu = screen.getByRole('menu', {name: 'Product menu'});
                expect(menu).toBeInTheDocument();

                // The menu still renders its normal items, so the absence below is meaningful.
                expect(menu.textContent).toMatch(/About/);

                expectNoEditionText();

                const actions = (store as any).getActions() as AnyAction[];
                expect(actions.filter((a) => (/TRIAL_LICENSE/).test(String(a.type)))).toEqual([]);
                expect(spies.action).not.toHaveBeenCalled();
                expect(spies.client).not.toHaveBeenCalled();
            });
        }
    }

    test('no trial-licence fetch on mount alone (menu never opened), even after a rerender', () => {
        const {rerender} = renderWithContext(
            <SwitchProductMenu productId={null}/>,
            stateFor(LICENCE_CASES[0]),
        );
        rerender(<SwitchProductMenu productId={null}/>);

        expect(spies.action).not.toHaveBeenCalled();
        expect(spies.client).not.toHaveBeenCalled();
    });

    test('a real (non-mocked) store keeps admin.prevTrialLicense untouched', async () => {
        const {store} = renderWithContext(
            <SwitchProductMenu productId={null}/>,
            stateFor(LICENCE_CASES[0]),
        );
        const before = (store.getState() as GlobalState).entities.admin.prevTrialLicense;
        await userEvent.click(screen.getByRole('button', {name: 'Open product menu'}));

        expect((store.getState() as GlobalState).entities.admin.prevTrialLicense).toBe(before);
        expect(spies.client).not.toHaveBeenCalled();
    });
});

describe('3b.7.14 AC: the global header shows no TEAM or ENTRY EDITION badge', () => {
    afterEach(() => {
        jest.restoreAllMocks();
    });

    for (const c of LICENCE_CASES) {
        test(`${c.label}: branding names the product and shows no badge`, () => {
            renderWithContext(<ProductBranding/>, stateFor(c));

            expect(screen.getByText('Channels')).toBeInTheDocument();
            expectNoEditionText();
        });

        test(`${c.label}: with the product rail shown, branding names the site and shows no badge`, () => {
            renderWithContext(<ProductBranding/>, stateFor(c, {FeatureFlagProductRail: 'true', SiteName: 'Acme Chat'}));

            expect(screen.getByText('Acme Chat')).toBeInTheDocument();
            expectNoEditionText();
        });
    }

    test('empty SiteName with the rail shown falls back to the product name, not a badge', () => {
        renderWithContext(<ProductBranding/>, stateFor(LICENCE_CASES[0], {FeatureFlagProductRail: 'true', SiteName: ''}));

        expect(screen.getByText('Sticky Pigeon')).toBeInTheDocument();
        expectNoEditionText();
    });

    test('a licence object with no fields at all (null-ish state) still renders without a badge', () => {
        renderWithContext(<ProductBranding/>, {entities: {general: {config: {}, license: {}}}});

        expect(screen.getByText('Channels')).toBeInTheDocument();
        expectNoEditionText();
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
const ALL_FILES = walk(SRC);
const CODE_FILES = ALL_FILES.filter((f) => (/\.(tsx?|jsx?|mjs)$/).test(f) && path.resolve(f) !== SELF);
const rel = (f: string) => path.relative(SRC, f).split(path.sep).join('/');

describe('3b.7.14 AC: the deleted modules and ids are not referenced under src', () => {
    test('the deleted files are gone', () => {
        for (const f of [
            'components/global_header/left_controls/switch_product_menu/switch_product_edition_menuitem.tsx',
            'components/global_header/left_controls/switch_product_menu/switch_product_edition_menuitem.test.tsx',
            'components/global_header/left_controls/product_branding/product_branding_free_edition.tsx',
            'components/global_header/left_controls/product_branding/product_branding_free_edition_legibility.test.tsx',
        ]) {
            expect(fs.existsSync(path.join(SRC, f))).toBe(false);
        }
    });

    test('no code file imports switch_product_edition_menuitem or product_branding_free_edition', () => {
        const hits = CODE_FILES.filter((f) => (/switch_product_edition_menuitem|product_branding_free_edition/).test(fs.readFileSync(f, 'utf8'))).map(rel);
        expect(hits).toEqual([]);
    });

    test('no code file uses an editionMenuitem message id or the old component names', () => {
        const hits = CODE_FILES.filter((f) => (/editionMenuitem|ProductSwitcherEditionMenuItem|ProductSwitcherEditionFooter|ProductBrandingFreeEdition/).test(fs.readFileSync(f, 'utf8'))).map(rel);
        expect(hits).toEqual([]);
    });

    test('switch_product_menu.tsx neither imports nor calls getPrevTrialLicense or useDispatch', () => {
        const text = fs.readFileSync(path.join(SRC, 'components/global_header/left_controls/switch_product_menu/switch_product_menu.tsx'), 'utf8');
        expect(text).not.toMatch(/getPrevTrialLicense/);
        expect(text).not.toMatch(/useDispatch/);
    });
});

describe('3b.7.14 AC: en.json drops exactly the four editionMenuitem ids', () => {
    const currentText = fs.readFileSync(EN_JSON, 'utf8');
    const headText = hasBaseline ? execFileSync('git', ['show', `${BASE}:webapp/channels/src/i18n/en.json`], {cwd: SRC, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024}) : '{}';

    test('en.json is valid JSON', () => {
        expect(() => JSON.parse(currentText)).not.toThrow();
    });

    testIfBase('equals HEAD minus those four keys (and the other sub-task\'s two), order and values kept', () => {
        const head = JSON.parse(headText) as Record<string, unknown>;
        const current = JSON.parse(currentText) as Record<string, unknown>;

        for (const id of REMOVED_IDS) {
            expect(head).toHaveProperty([id]);
            expect(current).not.toHaveProperty([id]);
        }

        const drop = new Set([...REMOVED_IDS, ...OTHER_TASK_REMOVED_IDS]);
        const expected = Object.entries(head).filter(([k]) => !drop.has(k));

        expect(Object.keys(current)).toEqual(expected.map(([k]) => k));
        expect(Object.entries(current)).toEqual(expected);
    });

    test('no key under globalHeader.productSwitcherMenu.editionMenuitem remains (prefix boundary)', () => {
        const current = JSON.parse(currentText) as Record<string, unknown>;
        expect(Object.keys(current).filter((k) => k.startsWith('globalHeader.productSwitcherMenu.editionMenuitem'))).toEqual([]);

        // The id right after the removed block survives.
        expect(current).toHaveProperty(['globalHeader.productSwitcherMenu.integrationsMenuItem.label']);
    });
});

// Findings, not failures: leftovers the AC does not cover.
const SCSS_LEFTOVERS = ALL_FILES.filter((f) => f.endsWith('.scss')).flatMap((f) => {
    return fs.readFileSync(f, 'utf8').split(/\r?\n/).
        map((line, i) => ({line, n: i + 1})).
        filter(({line}) => (/freeEdition|editionMenuItem/).test(line)).
        map(({line, n}) => `${rel(f)}:${n} ${line.trim()}`);
});
const LOCALE_LEFTOVERS = ALL_FILES.filter((f) => (/[\\/]i18n[\\/][^\\/]+\.json$/).test(f) && !f.endsWith('en.json')).
    filter((f) => fs.readFileSync(f, 'utf8').includes('editionMenuitem')).
    map(rel);

describe('3b.7.14 findings (todo)', () => {
    test('no dead SCSS selector for the removed edition UI remains', () => {
        expect(SCSS_LEFTOVERS).toEqual([]);
    });

    if (LOCALE_LEFTOVERS.length) {
        test.todo(`${LOCALE_LEFTOVERS.length} non-English locale catalogs still carry editionMenuitem ids (e.g. ${LOCALE_LEFTOVERS.slice(0, 3).join(', ')})`);
    }
});

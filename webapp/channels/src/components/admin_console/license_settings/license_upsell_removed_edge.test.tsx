// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import React from 'react';

import type {ClientLicense} from '@mattermost/types/config';

import {fakeDate} from 'tests/helpers/date';
import {renderWithContext} from 'tests/react_testing_utils';
import {LicenseSkus} from 'utils/constants';

import LicenseSettings from './license_settings';

// Edge cases for 3b.8.9: the licence page drops the Team Edition upsell (right panel, Compare Plans,
// EE Terms / Privacy Policy line). Licensed, Starter, trial and expired paths must be unchanged.

const channelsRoot = path.resolve(__dirname, '..', '..', '..', '..');
const srcDir = path.join(channelsRoot, 'src');
const repoRoot = path.resolve(channelsRoot, '..', '..');
const teamEditionDir = path.join(__dirname, 'team_edition');
const enJsonPath = path.join(srcDir, 'i18n', 'en.json');

const REMOVED_IDS = [
    'admin.license.enterprise.license_required_upgrade',
    'admin.license.enterprise.upgrade',
    'admin.licenseSettings.teamEdition.teamEditionRightPanel.learnMore',
];

// The ids that sat directly before and after the removed ones in en.json.
const NEIGHBOUR_IDS = [
    'admin.license.diff.startsAt',
    'admin.license.diff.users',
    'admin.license.enterpriseEdition.add.seats',
    'admin.license.enterprisePlanSubtitle',
    'admin.license.userSeatAlert.successMessage',
    'admin.license.userSeatAlert.successTitle',
    'admin.lockTeammateNameDisplay',
];

const FORBIDDEN_UPSELL = [/upgrade/i, /Enterprise Edition Terms/i, /Compare Plans/i, /Contact sales/i, /Learn more/i];

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2021-04-14T12:00:00Z').getTime();
const TRIAL_DURATION = (30 * DAY) + (8 * 60 * 60 * 1000);

function licensed(sku: string, overrides: Partial<ClientLicense> = {}): ClientLicense {
    return {
        IsLicensed: 'true',
        IssuedAt: String(NOW - (100 * DAY)),
        StartsAt: String(NOW - (100 * DAY)),
        ExpiresAt: String(NOW + (365 * DAY)),
        SkuShortName: sku,
        Name: 'LicenseName',
        Company: 'Mattermost Inc.',
        Users: '100',
        ...overrides,
    };
}

type LicenseCase = {
    name: string;
    license: ClientLicense;
    unlicensed: boolean;

    // Expected when enterpriseReady is true (unchanged paths).
    eeRightPanel: boolean;
    eeTerms: boolean;
    eeCompare: boolean;
};

const LICENSE_CASES: LicenseCase[] = [
    {name: 'none (IsLicensed false)', license: {IsLicensed: 'false'}, unlicensed: true, eeRightPanel: true, eeTerms: true, eeCompare: true},
    {name: 'none (empty license object)', license: {} as ClientLicense, unlicensed: true, eeRightPanel: true, eeTerms: true, eeCompare: true},
    {name: 'Starter sku', license: licensed(LicenseSkus.Starter), unlicensed: false, eeRightPanel: true, eeTerms: true, eeCompare: true},
    {name: 'E10', license: licensed(LicenseSkus.E10), unlicensed: false, eeRightPanel: true, eeTerms: true, eeCompare: true},
    {name: 'E20', license: licensed(LicenseSkus.E20), unlicensed: false, eeRightPanel: true, eeTerms: true, eeCompare: false},
    {name: 'Professional', license: licensed(LicenseSkus.Professional), unlicensed: false, eeRightPanel: true, eeTerms: true, eeCompare: true},
    {name: 'Enterprise', license: licensed(LicenseSkus.Enterprise), unlicensed: false, eeRightPanel: true, eeTerms: true, eeCompare: false},
    {name: 'Entry', license: licensed(LicenseSkus.Entry), unlicensed: false, eeRightPanel: true, eeTerms: true, eeCompare: false},
    {
        name: 'trial (IsTrial flag)',
        license: licensed(LicenseSkus.Enterprise, {IsTrial: 'true', ExpiresAt: String(NOW + (10 * DAY))}),
        unlicensed: false,
        eeRightPanel: true,
        eeTerms: false,
        eeCompare: false,
    },
    {
        name: 'trial (30d+8h duration, Professional)',
        license: licensed(LicenseSkus.Professional, {StartsAt: String(NOW - DAY), ExpiresAt: String((NOW - DAY) + TRIAL_DURATION)}),
        unlicensed: false,
        eeRightPanel: true,
        eeTerms: false,
        eeCompare: true,
    },
    {
        name: 'expired Professional',
        license: licensed(LicenseSkus.Professional, {ExpiresAt: String(NOW - (10 * DAY))}),
        unlicensed: false,
        eeRightPanel: true,
        eeTerms: true,
        eeCompare: true,
    },
    {
        name: 'expiring soon Enterprise',
        license: licensed(LicenseSkus.Enterprise, {ExpiresAt: String(NOW + (5 * DAY))}),
        unlicensed: false,
        eeRightPanel: true,
        eeTerms: true,
        eeCompare: false,
    },
];

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        if (entry.name === 'node_modules') {
            continue;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(full, out);
        } else if ((/\.(tsx?|jsx?|scss)$/).test(entry.name)) {
            out.push(full);
        }
    }
    return out;
}

function loadSass() {
    // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
    const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
    const entry = candidates.find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error('sass.node.js not found');
    }
    return require(entry);
}

describe('license_settings: Team Edition upsell removed (3b.8.9 edge)', () => {
    let resetFakeDate: {(): void};

    beforeAll(() => {
        resetFakeDate = fakeDate(new Date(NOW));
    });

    afterAll(() => {
        resetFakeDate();
    });

    const baseProps: React.ComponentProps<typeof LicenseSettings> = {
        isDisabled: false,
        license: {IsLicensed: 'false'},
        prevTrialLicense: {IsLicensed: 'false'},
        upgradedFromTE: false,
        enterpriseReady: false,
        totalUsers: 10,
        environmentConfig: {},
        actions: {
            getLicenseConfig: jest.fn(),
            uploadLicense: jest.fn(),
            removeLicense: jest.fn(),
            getPrevTrialLicense: jest.fn(),
            openModal: jest.fn(),
            getFilteredUsersStats: jest.fn(),
            getServerLimits: jest.fn(),
        },
    };

    function renderPage(enterpriseReady: boolean, license: ClientLicense) {
        return renderWithContext(
            <LicenseSettings
                {...baseProps}
                enterpriseReady={enterpriseReady}
                license={license}
            />,
        );
    }

    function topWrapper(container: HTMLElement): HTMLElement {
        const el = container.querySelector('.top-wrapper') as HTMLElement | null;
        expect(el).not.toBeNull();
        return el!;
    }

    describe('AC1: enterpriseReady=false renders no right panel, Compare Plans or terms line (every license state)', () => {
        test.each(LICENSE_CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
            const {container} = renderPage(false, c.license);
            const top = topWrapper(container);

            expect(container.querySelector('.right-panel')).toBeNull();
            expect(top.childElementCount).toBe(1);
            expect(top.firstElementChild).toHaveClass('left-panel');
            expect(container.querySelectorAll('.left-panel > .panel-card')).toHaveLength(1);
            expect(container.querySelector('.TeamEditionLeftPanel')).not.toBeNull();
            expect(container.querySelector('.TeamEditionRightPanel')).toBeNull();

            expect(container.querySelector('.compare-plans-text')).toBeNull();
            expect(container.querySelector('.terms-and-policy')).toBeNull();
            expect(container).not.toHaveTextContent('Compare Plans');
            expect(container).not.toHaveTextContent('Enterprise Edition Terms');
            expect(container).not.toHaveTextContent('Privacy Policy');
            expect(container).not.toHaveTextContent('Curious about upgrading');

            // The page body (panels) carries no upsell copy in any state.
            for (const re of FORBIDDEN_UPSELL) {
                expect(top.textContent ?? '').not.toMatch(re);
            }
        });
    });

    describe('AC1: unlicensed states contain no upsell copy anywhere on the page', () => {
        test.each(LICENSE_CASES.filter((c) => c.unlicensed).map((c) => [c.name, c] as const))('%s', (_name, c) => {
            const {container} = renderPage(false, c.license);
            const text = container.textContent ?? '';
            for (const re of FORBIDDEN_UPSELL) {
                expect(text).not.toMatch(re);
            }

            // Banner section stays empty: no trial banner, renew card or seat alert for Team Edition.
            const banner = container.querySelector('.admin-console__banner_section');
            expect(banner).not.toBeNull();
            expect(banner!.childElementCount).toBe(0);
        });

        test('prevTrialLicense licensed does not bring back any upsell for Team Edition', () => {
            const {container} = renderWithContext(
                <LicenseSettings
                    {...baseProps}
                    prevTrialLicense={licensed(LicenseSkus.Enterprise, {IsTrial: 'true'})}
                    upgradedFromTE={true}
                />,
            );
            expect(container.querySelector('.right-panel')).toBeNull();
            for (const re of FORBIDDEN_UPSELL) {
                expect(container.textContent ?? '').not.toMatch(re);
            }
        });
    });

    describe('AC3: enterpriseReady=true paths are unchanged', () => {
        test.each(LICENSE_CASES.map((c) => [c.name, c] as const))('%s', (_name, c) => {
            const {container} = renderPage(true, c.license);

            expect(Boolean(container.querySelector('.right-panel'))).toBe(c.eeRightPanel);
            expect(container.querySelectorAll('.right-panel > .panel-card')).toHaveLength(c.eeRightPanel ? 1 : 0);
            expect(Boolean(container.querySelector('.terms-and-policy'))).toBe(c.eeTerms);
            expect(Boolean(container.querySelector('.compare-plans-text'))).toBe(c.eeCompare);
            expect(container.querySelector('.TeamEditionLeftPanel')).toBeNull();

            if (c.eeTerms) {
                expect(container.querySelector('.terms-and-policy')).toHaveTextContent('Enterprise Edition Terms of Use');
                expect(container.querySelector('.terms-and-policy')).toHaveTextContent('Privacy Policy');
            }
            if (c.eeCompare) {
                expect(container.querySelector('.right-panel .compare-plans-text')).toHaveTextContent('Compare Plans');
            }
        });
    });

    describe('empty rightPanel never renders an empty .right-panel wrapper', () => {
        test.each([true, false].flatMap((ready) => LICENSE_CASES.map((c) => [ready, c.name, c] as const)))('enterpriseReady=%s, %s', (ready, _name, c) => {
            const {container} = renderPage(ready, c.license);
            const panels = container.querySelectorAll('.right-panel');
            expect(panels.length).toBeLessThanOrEqual(1);
            panels.forEach((panel) => {
                const card = panel.querySelector(':scope > .panel-card');
                expect(card).not.toBeNull();
                expect(card!.childElementCount).toBeGreaterThan(0);
                expect((card!.textContent ?? '').trim()).not.toBe('');
            });
        });
    });

    describe('AC2: left panel legal notices are verbatim and match LICENSE.txt naming', () => {
        const licenseTxt = fs.readFileSync(path.join(repoRoot, 'LICENSE.txt'), 'utf8');

        test('title is exactly "Team Edition"', () => {
            const {container} = renderPage(false, {IsLicensed: 'false'});
            const title = container.querySelector('.TeamEditionLeftPanel__Title');
            expect(title).not.toBeNull();
            expect(title!.textContent).toBe('Team Edition');
        });

        test('keeps "Mattermost MIT Compiled License" and the MIT-COMPILED-LICENSE.md file name from LICENSE.txt', () => {
            const {container} = renderPage(false, {IsLicensed: 'false'});
            const notices = container.querySelector('.TeamEditionLeftPanel__LicenseNotices');
            expect(notices).not.toBeNull();
            const text = notices!.textContent ?? '';

            expect(text).toContain('Mattermost MIT Compiled License');
            expect(licenseTxt).toMatch(/MIT LICENSE/);

            const referenced = licenseTxt.match(/MIT-COMPILED-LICENSE\.md/);
            expect(referenced).not.toBeNull();
            expect(text).toContain(referenced![0]);
        });

        test('NOTICE.txt named in the panel exists at the repo root', () => {
            const {container} = renderPage(false, {IsLicensed: 'false'});
            expect(container.querySelector('.TeamEditionLeftPanel__LicenseNotices')).toHaveTextContent('See NOTICE.txt');
            expect(fs.existsSync(path.join(repoRoot, 'NOTICE.txt'))).toBe(true);
        });

        test('three notice paragraphs remain, with the EE licence modal link', () => {
            const {container} = renderPage(false, {IsLicensed: 'false'});
            expect(container.querySelectorAll('.TeamEditionLeftPanel__LicenseNotices > p')).toHaveLength(3);
            expect(container.querySelector('.TeamEditionLeftPanel__LicenseNotices a.openEELicenseModal')).toHaveTextContent('here');
        });
    });

    describe('AC4: en.json ids removed and unreferenced', () => {
        const en = JSON.parse(fs.readFileSync(enJsonPath, 'utf8')) as Record<string, unknown>;
        const sourceFiles = walk(srcDir).filter((f) => (/\.tsx?$/).test(f) && path.resolve(f) !== path.resolve(__filename));
        const nonTestSources = sourceFiles.filter((f) => !(/\.test\.tsx?$/).test(f));
        const contents = new Map(sourceFiles.map((f) => [f, fs.readFileSync(f, 'utf8')]));

        test.each(REMOVED_IDS)('%s is absent from en.json', (id) => {
            expect(Object.prototype.hasOwnProperty.call(en, id)).toBe(false);
        });

        test.each(REMOVED_IDS)('%s is not referenced by any src ts/tsx file', (id) => {
            const users = sourceFiles.filter((f) => contents.get(f)!.includes(id));
            expect(users).toEqual([]);
        });

        test.each(NEIGHBOUR_IDS)('neighbour id %s is still present and referenced', (id) => {
            expect(Object.prototype.hasOwnProperty.call(en, id)).toBe(true);
            const users = nonTestSources.filter((f) => contents.get(f)!.includes(`'${id}'`));
            expect(users.length).toBeGreaterThan(0);
        });
    });

    describe('AC5: team_edition.scss', () => {
        const scssPath = path.join(teamEditionDir, 'team_edition.scss');
        const source = fs.readFileSync(scssPath, 'utf8');

        test('compiles, has no .TeamEditionRightPanel selector, keeps .TeamEditionLeftPanel', () => {
            const sass = loadSass();
            const css: string = sass.compileString(source, {
                loadPaths: [path.join(srcDir, 'sass'), srcDir],
                url: new URL(`file:///${scssPath.replace(/\\/g, '/')}`),
                quietDeps: true,
                logger: sass.Logger.silent,
            }).css;

            expect(source).not.toMatch(/TeamEditionRightPanel/);
            expect(css).not.toMatch(/TeamEditionRightPanel/);
            for (const sel of ['.TeamEditionLeftPanel__Header', '.TeamEditionLeftPanel__Title', '.TeamEditionLeftPanel__LicenseNotices']) {
                expect(css).toContain(sel);
            }
            expect(css).toMatch(/\.TeamEditionLeftPanel__LicenseNotices\s*\{[^}]*margin-top:\s*20px/);
        });
    });

    describe('deleted team_edition_right_panel.tsx', () => {
        test('file is gone', () => {
            expect(fs.existsSync(path.join(teamEditionDir, 'team_edition_right_panel.tsx'))).toBe(false);
        });

        test('no file in src imports or names it', () => {
            const offenders = walk(srcDir).
                filter((f) => path.resolve(f) !== path.resolve(__filename)).
                filter((f) => {
                    const text = fs.readFileSync(f, 'utf8');
                    return text.includes('team_edition_right_panel') || text.includes('TeamEditionRightPanel');
                });
            expect(offenders).toEqual([]);
        });
    });
});

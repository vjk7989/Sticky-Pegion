// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.7.15 edge cases: the unlicensed console hides lock/upsell items, the Users
// Export button renders only with a licence, and the users page uses tokens.

import fs from 'fs';
import path from 'path';

import React from 'react';

import type {ExperimentalSettings, PluginSettings} from '@mattermost/types/config';

import {Client4} from 'mattermost-redux/client';
import {RESOURCE_KEYS} from 'mattermost-redux/constants/permissions_sysconsole';

import AdminDefinition from 'components/admin_console/admin_definition';
import AdminSidebar from 'components/admin_console/admin_sidebar/admin_sidebar';
import type {Props as OriginalProps} from 'components/admin_console/admin_sidebar/admin_sidebar';
import {SystemUsersExport} from 'components/admin_console/system_users/system_users_export';

import {renderWithContext, screen, userEvent} from 'tests/react_testing_utils';
import {generateIndex} from 'utils/admin_console_index';
import {getHistory} from 'utils/browser_history';
import {TestHelper} from 'utils/test_helper';

jest.mock('utils/admin_console_index');

type Props = Omit<OriginalProps, 'intl'>;

const srcDir = path.resolve(__dirname, '..', '..', '..');
const systemUsersDir = path.join(srcDir, 'components', 'admin_console', 'system_users');

const allRead: Record<string, boolean> = {};
Object.values(RESOURCE_KEYS).forEach((group) => {
    Object.values(group).forEach((value) => {
        allRead[value as string] = true;
    });
});

const baseProps: Props = {
    license: {},
    config: {
        ExperimentalSettings: {RestrictSystemAdmin: false} as ExperimentalSettings,
        PluginSettings: {Enable: false, EnableUploads: false} as PluginSettings,
        FeatureFlags: {},
    },
    adminDefinition: AdminDefinition,
    buildEnterpriseReady: false,
    navigationBlocked: false,
    siteName: 'edge',
    isCurrentUserSystemAdmin: true,
    plugins: {},
    onSearchChange: jest.fn(),
    actions: {getPlugins: jest.fn()},
    consoleAccess: {read: {...allRead}, write: {...allRead}},
    cloud: {limits: {limitsLoaded: false, limits: {}}, errors: {}},
    showTaskList: false,
} as unknown as Props;

const schema = {id: 'Edge', component: () => null};
const blocked = {value: () => <span className='edge-indicator'/>, shouldDisplay: () => true};
const notBlocked = {value: () => <span className='edge-indicator'/>, shouldDisplay: () => false};

// A small synthetic definition so section/header behaviour is isolated from the real one.
function syntheticDefinition(extraItems: Record<string, unknown> = {}) {
    return {
        all_locked: {
            icon: <i/>,
            sectionTitle: 'Locked Section',
            isHidden: false,
            subsections: {
                a: {url: 'locked/a', title: 'Locked A', schema, restrictedIndicator: blocked},
                b: {url: 'locked/b', title: 'Locked B', schema, restrictedIndicator: blocked},
            },
        },
        mixed: {
            icon: <i/>,
            sectionTitle: 'Mixed Section',
            isHidden: false,
            subsections: {
                plain: {url: 'mixed/plain', title: 'Plain Item', schema},
                open: {url: 'mixed/open', title: 'Open Item', schema, restrictedIndicator: notBlocked},
                locked: {url: 'mixed/locked', title: 'Mixed Locked', schema, restrictedIndicator: blocked},
                ...extraItems,
            },
        },
    } as unknown as Props['adminDefinition'];
}

const enterpriseLicense = {
    IsLicensed: 'true',
    SkuShortName: 'enterprise',
    LDAP: 'true',
    LDAPGroups: 'true',
    SAML: 'true',
    DataRetention: 'true',
    Compliance: 'true',
};

describe('AdminSidebar 3b.7.15 edge cases', () => {
    beforeEach(() => {
        (generateIndex as jest.Mock).mockReset();
    });

    test('AC: unlicensed real definition renders no link to a url only a blocked item provides', () => {
        const {container} = renderWithContext(<AdminSidebar {...baseProps}/>);
        const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href') || '');

        const isShown = (item: any) => !item.restrictedIndicator?.shouldDisplay() &&
            !(typeof item.isHidden === 'function' && item.isHidden(baseProps.config, {}, baseProps.license, false, baseProps.consoleAccess, baseProps.cloud, true));
        const allItems = Object.values(AdminDefinition).flatMap((section) => Object.values(section.subsections));
        const blockedUrls = allItems.filter((item) => item.restrictedIndicator?.shouldDisplay()).map((item) => item.url);
        expect(blockedUrls.length).toBeGreaterThan(0);

        for (const url of blockedUrls) {
            if (allItems.some((item) => item.url === url && isShown(item))) {
                continue;
            }
            expect(hrefs.filter((href) => href.endsWith('/admin_console/' + url))).toEqual([]);
        }
    });

    test('AC: blocked items are skipped, items with no or non-displaying restrictedIndicator still show', () => {
        const {container} = renderWithContext(
            <AdminSidebar
                {...baseProps}
                adminDefinition={syntheticDefinition()}
            />,
        );

        expect(screen.getByText('Plain Item')).toBeInTheDocument();
        expect(screen.getByText('Open Item')).toBeInTheDocument();
        expect(screen.queryByText('Mixed Locked')).not.toBeInTheDocument();
        expect(screen.queryByText('Locked A')).not.toBeInTheDocument();
        expect(screen.queryByText('Locked B')).not.toBeInTheDocument();

        // the indicator is never rendered, even for the item whose shouldDisplay() is false
        expect(container.querySelector('.edge-indicator')).not.toBeInTheDocument();
    });

    test('edge: a section whose every item is hidden loses its header too', () => {
        renderWithContext(
            <AdminSidebar
                {...baseProps}
                adminDefinition={syntheticDefinition()}
            />,
        );

        expect(screen.queryByText('Locked Section')).not.toBeInTheDocument();
        expect(screen.getByText('Mixed Section')).toBeInTheDocument();
    });

    test('edge: real definition, unlicensed: every rendered section header has at least one item', () => {
        const {container} = renderWithContext(<AdminSidebar {...baseProps}/>);
        const categories = container.querySelectorAll('.AdminSidebarCategory, li.sidebar-category, [class*="sidebar-category"]');
        for (const category of Array.from(categories)) {
            if (category.querySelector('.sidebar-category')) {
                continue; // wrapper of a nested category
            }
            expect(category.querySelectorAll('a').length).toBeGreaterThan(0);
        }
    });

    describe('edge: Enterprise licence brings the real items back', () => {
        test.each([
            ['Groups'],
            ['SAML 2.0'],
            ['Data Retention Policies'],
        ])('%s is shown with an Enterprise licence', (title) => {
            renderWithContext(
                <AdminSidebar
                    {...baseProps}
                    license={enterpriseLicense}
                    buildEnterpriseReady={true}
                />,
            );
            expect(screen.getByText(title)).toBeInTheDocument();
        });

        test.each([
            ['Groups'],
            ['SAML 2.0'],
            ['Data Retention Policy'],
            ['Data Retention Policies'],
        ])('%s is absent without a licence', (title) => {
            renderWithContext(<AdminSidebar {...baseProps}/>);
            expect(screen.queryByText(title)).not.toBeInTheDocument();
        });
    });

    describe('edge: sidebar search', () => {
        test('a search hit on a hidden item does not render it', async () => {
            (generateIndex as jest.Mock).mockReturnValue({search: jest.fn().mockReturnValue(['mixed/locked', 'locked/a', 'mixed/plain'])});
            const {container} = renderWithContext(
                <AdminSidebar
                    {...baseProps}
                    adminDefinition={syntheticDefinition()}
                />,
            );

            await userEvent.type(container.querySelector('#adminSidebarFilter') as HTMLInputElement, 'lock');

            expect(screen.getByText('Plain Item')).toBeInTheDocument();
            expect(screen.queryByText('Mixed Locked')).not.toBeInTheDocument();
            expect(screen.queryByText('Locked A')).not.toBeInTheDocument();
            expect(screen.queryByText('Locked Section')).not.toBeInTheDocument();
        });

        test('a search hit on unlicensed SAML / Groups / Data Retention renders none of them', async () => {
            (generateIndex as jest.Mock).mockReturnValue({search: jest.fn().mockReturnValue(['authentication/saml', 'user_management/groups', 'compliance/data_retention'])});
            const {container} = renderWithContext(<AdminSidebar {...baseProps}/>);

            await userEvent.type(container.querySelector('#adminSidebarFilter') as HTMLInputElement, 'saml');

            expect(screen.queryByText('SAML 2.0')).not.toBeInTheDocument();
            expect(screen.queryByText('Groups')).not.toBeInTheDocument();
            expect(screen.queryByText('Data Retention Policy')).not.toBeInTheDocument();
        });

        test('a search whose only hits are hidden items does not navigate to a hidden item page', async () => {
            const replace = jest.spyOn(getHistory(), 'replace').mockImplementation(() => {});
            (generateIndex as jest.Mock).mockReturnValue({search: jest.fn().mockReturnValue(['mixed/locked', 'locked/a'])});
            const {container} = renderWithContext(
                <AdminSidebar
                    {...baseProps}
                    adminDefinition={syntheticDefinition()}
                />,
            );

            await userEvent.type(container.querySelector('#adminSidebarFilter') as HTMLInputElement, 'l');

            expect(replace).not.toHaveBeenCalledWith('/admin_console/mixed/locked');
            expect(replace).not.toHaveBeenCalledWith('/admin_console/locked/a');
            replace.mockRestore();
        });
    });

    describe('edge: restrictedIndicator contract', () => {
        test('every restrictedIndicator in AdminDefinition has a callable shouldDisplay that returns a boolean', () => {
            let count = 0;
            for (const section of Object.values(AdminDefinition)) {
                for (const item of Object.values(section.subsections)) {
                    if (item.restrictedIndicator) {
                        count++;
                        expect(typeof item.restrictedIndicator.shouldDisplay).toBe('function');
                        expect(typeof item.restrictedIndicator.shouldDisplay()).toBe('boolean');
                    }
                }
            }
            expect(count).toBeGreaterThan(0);
        });

        test('restrictedIndicator set to undefined explicitly is treated as absent', () => {
            renderWithContext(
                <AdminSidebar
                    {...baseProps}
                    adminDefinition={syntheticDefinition({undef: {url: 'mixed/undef', title: 'Undefined Indicator', schema, restrictedIndicator: undefined}})}
                />,
            );
            expect(screen.getByText('Undefined Indicator')).toBeInTheDocument();
        });

        // admin_sidebar.tsx:185 calls item.restrictedIndicator?.shouldDisplay() with no guard on
        // shouldDisplay itself, so an indicator object without shouldDisplay, or one whose
        // shouldDisplay throws, throws during render. types.ts:214-217 makes shouldDisplay
        // required and getRestrictedIndicator (admin_definition_helpers.tsx:128) returns a constant,
        // so neither input occurs today; the same unguarded call existed before the diff.
        test.todo('finding: admin_sidebar.tsx:185 crashes render if restrictedIndicator.shouldDisplay is undefined or throws (out of contract, pre-existing)');
    });
});

describe('SystemUsersExport 3b.7.15 edge cases', () => {
    const renderExport = (license: Record<string, string> | undefined, usersLenght = 3) => renderWithContext(
        <SystemUsersExport
            currentUserId='user1'
            usersLenght={usersLenght}
        />,
        {entities: {general: {license: license === undefined ? {} : TestHelper.getLicenseMock(license)}}},
    );

    let requestTrial: jest.SpyInstance;
    let prevTrial: jest.SpyInstance;

    beforeEach(() => {
        requestTrial = jest.spyOn(Client4, 'requestTrialLicense').mockResolvedValue({} as never);
        prevTrial = jest.spyOn(Client4, 'getPrevTrialLicense').mockResolvedValue({} as never);
    });

    afterEach(() => {
        requestTrial.mockRestore();
        prevTrial.mockRestore();
    });

    test.each([
        ['Professional', {IsLicensed: 'true', SkuShortName: 'professional'}],
        ['Enterprise', {IsLicensed: 'true', SkuShortName: 'enterprise'}],
        ['Enterprise Advanced', {IsLicensed: 'true', SkuShortName: 'advanced'}],
    ])('renders the Export button with a %s licence', (_name, license) => {
        renderExport(license);
        expect(screen.getByRole('button', {name: /Export/})).toBeInTheDocument();
    });

    test.each([
        ['absent (empty licence object)', undefined],
        ['explicitly unlicensed', {IsLicensed: 'false'}],
        ['expired and dropped by the server (IsLicensed false, past ExpiresAt)', {IsLicensed: 'false', SkuShortName: 'enterprise', ExpiresAt: '1'}],
        ['licensed below Professional (no sku)', {IsLicensed: 'true', SkuShortName: ''}],
        ['IsLicensed with unexpected casing', {IsLicensed: 'TRUE', SkuShortName: 'enterprise'}],
    ])('renders null when the licence is %s', (_name, license) => {
        const {container} = renderExport(license as Record<string, string> | undefined);
        expect(container).toBeEmptyDOMElement();
    });

    test('zero users with a licence: button present but disabled', () => {
        renderExport({IsLicensed: 'true', SkuShortName: 'professional'}, 0);
        expect(screen.getByRole('button', {name: /Export/})).toBeDisabled();
    });

    test('never calls the trial-licence API, licensed or not, including on click', async () => {
        const {unmount} = renderExport(undefined);
        unmount();
        renderExport({IsLicensed: 'true', SkuShortName: 'professional'});
        await userEvent.click(screen.getByRole('button', {name: /Export/}));

        expect(requestTrial).not.toHaveBeenCalled();
        expect(prevTrial).not.toHaveBeenCalled();
    });

    test('source no longer opens the upgrade modal or references trial / upsell code', () => {
        const source = fs.readFileSync(path.join(systemUsersDir, 'system_users_export', 'index.tsx'), 'utf8');
        expect(source).not.toMatch(/UpgradeExportDataModal|upgrade_export_data_modal/);
        expect(source).not.toMatch(/Trial/i);
        expect(source).not.toMatch(/notLicensed/);
        expect(source).not.toMatch(/system_users_export\.scss/);
    });
});

describe('3b.7.15 leftovers and styles', () => {
    function walk(dir: string, out: string[] = []): string[] {
        for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== 'node_modules') {
                    walk(full, out);
                }
            } else if ((/\.(tsx?|jsx?|scss)$/).test(entry.name) && !(/\.test\.(tsx?|jsx?)$/).test(entry.name)) {
                out.push(full);
            }
        }
        return out;
    }

    const sources = walk(srcDir).map((file) => ({file, text: fs.readFileSync(file, 'utf8')}));

    test('the deleted system_users_export.scss is gone and nothing imports it', () => {
        expect(fs.existsSync(path.join(systemUsersDir, 'system_users_export', 'system_users_export.scss'))).toBe(false);
        const importers = sources.filter(({text}) => text.includes('system_users_export.scss')).map(({file}) => path.relative(srcDir, file));
        expect(importers).toEqual([]);
    });

    test('the removed notLicensed ids are gone from en.json and from source', () => {
        const en = JSON.parse(fs.readFileSync(path.join(srcDir, 'i18n', 'en.json'), 'utf8'));
        expect(en['admin.system_users.exportButton.notLicensed.title']).toBeUndefined();
        expect(en['admin.system_users.exportButton.notLicensed.hint']).toBeUndefined();
        const users = sources.filter(({text}) => text.includes('exportButton.notLicensed')).map(({file}) => path.relative(srcDir, file));
        expect(users).toEqual([]);
    });

    test('the kept admin.system_users.exportButton id still exists', () => {
        const en = JSON.parse(fs.readFileSync(path.join(srcDir, 'i18n', 'en.json'), 'utf8'));
        expect(en['admin.system_users.exportButton']?.defaultMessage ?? en['admin.system_users.exportButton']).toBe('Export');
    });

    test('UpgradeExportDataModal has no importers left (dead code, see todo)', () => {
        const importers = sources.filter(({file, text}) => !path.basename(file).startsWith('upgrade_export_data_modal') && ((/from\s+'[^']*upgrade_export_data_modal'/).test(text) || (/\bUpgradeExportDataModal\b/).test(text))).map(({file}) => path.relative(srcDir, file));
        expect(importers).toEqual([]);
    });

    test.todo('finding: system_users_export/upgrade_export_data_modal.tsx (+ .scss, upgrade_export_data_modal.* i18n ids) is unused after 3b.7.15; remove in a follow-up');

    describe('system_users.scss tokens', () => {
        const scss = fs.readFileSync(path.join(systemUsersDir, 'system_users.scss'), 'utf8');

        test('user name (.displayName) colour is var(--sp-link), not the old denim token', () => {
            const m = (/\.displayName\s*\{([^}]*)\}/).exec(scss);
            expect(m).not.toBeNull();
            expect(m![1]).toMatch(/color:\s*var\(--sp-link\)/);
            expect(scss).not.toContain('--sys-denim-button-bg');
        });

        test('Revoke All Sessions destructive button uses --sp-danger-text for normal and hover', () => {
            const m = (/\.admin-console \.SystemUsers button\[class\*='_button--destructive_'\]\s*\{\s*&,\s*&:hover\s*\{\s*color:\s*var\(--sp-danger-text\);/).exec(scss);
            expect(m).not.toBeNull();
        });

        test('the attribute selector still matches the compass-ui destructive class name', () => {
            const cssPath = path.resolve(srcDir, '..', '..', 'node_modules', '@mattermost', 'compass-ui', 'dist', 'components', 'button', 'Button.css');
            const css = fs.readFileSync(cssPath, 'utf8');
            expect(css).toMatch(/\._button--destructive_[A-Za-z0-9]+_\d+/);
        });
    });
});

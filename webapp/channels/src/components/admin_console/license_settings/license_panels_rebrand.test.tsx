// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import type {GlobalState} from '@mattermost/types/store';
import type {DeepPartial} from '@mattermost/types/utilities';

import {Client4} from 'mattermost-redux/client';
import {General} from 'mattermost-redux/constants';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import EnterpriseEditionLeftPanel from './enterprise_edition/enterprise_edition_left_panel';
import type {EnterpriseEditionProps} from './enterprise_edition/enterprise_edition_left_panel';
import StarterLeftPanel from './starter_edition/starter_left_panel';
import TeamEditionLeftPanel from './team_edition/team_edition_left_panel';

jest.mock('react-router-dom', () => ({
    ...jest.requireActual('react-router-dom') as typeof import('react-router-dom'),
    useLocation: () => ({pathname: ''}),
}));

function scanForMattermost(root: HTMLElement, allowlist: string[]) {
    const strip = (t: string) => allowlist.reduce((acc, legal) => acc.split(legal).join(''), t);

    expect(strip(root.textContent ?? '')).not.toMatch(/Mattermost/);

    const offenders: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
        const value = node.nodeValue ?? '';
        if ((/Mattermost/).test(strip(value))) {
            offenders.push(value);
        }
        node = walker.nextNode();
    }
    expect(offenders).toEqual([]);

    const attrOffenders = Array.from(root.querySelectorAll('[aria-label], [title], [alt]')).
        map((el) => [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('alt')].join(' ')).
        filter((t) => (/Mattermost/).test(strip(t)));
    expect(attrOffenders).toEqual([]);
}

describe('license_settings left panels rebrand (WLIT-1)', () => {
    describe('TeamEditionLeftPanel', () => {
        const LICENSE_NOTICE = 'Sticky Pigeon is licensed under AGPL v3.0 (server) and Apache 2.0 (webapp and admin tools). See LICENSE.txt and NOTICE.txt in your install directory.';

        test('AC2: shows "Sticky Pigeon Team Edition" and shows the AGPL and Apache licence notice', () => {
            renderWithContext(<TeamEditionLeftPanel openEELicenseModal={jest.fn()}/>);
            expect(screen.getByText(LICENSE_NOTICE)).toBeInTheDocument();
        });

        test('AC2: shows "Sticky Pigeon Enterprise Edition" commercial notice', () => {
            renderWithContext(<TeamEditionLeftPanel openEELicenseModal={jest.fn()}/>);
            expect(screen.getByText('When using Sticky Pigeon Enterprise Edition, the software is offered under a commercial license. See', {exact: false})).toBeInTheDocument();
        });

        test('title stays the bare edition name', () => {
            const {container} = renderWithContext(<TeamEditionLeftPanel openEELicenseModal={jest.fn()}/>);
            expect(container.querySelector('.TeamEditionLeftPanel__Title')?.textContent).toBe('Team Edition');
        });

        test('AC3: no "Mattermost" text', () => {
            const {container} = renderWithContext(<TeamEditionLeftPanel openEELicenseModal={jest.fn()}/>);
            scanForMattermost(container, []);
        });

        test('AC3: no "Mattermost" occurs', () => {
            const {container} = renderWithContext(<TeamEditionLeftPanel openEELicenseModal={jest.fn()}/>);
            expect((container.textContent ?? '').match(/Mattermost/g)).toBeNull();
        });

        test('P4.1.13b AC3: the first notice paragraph is exactly the AGPL and Apache licence string', () => {
            const {container} = renderWithContext(<TeamEditionLeftPanel openEELicenseModal={jest.fn()}/>);
            const paragraphs = container.querySelectorAll('.TeamEditionLeftPanel__LicenseNotices > p');
            expect(paragraphs[0]?.textContent).toBe(LICENSE_NOTICE);
        });

        test('P4.1.13b AC3: the licence string renders exactly once', () => {
            const {container} = renderWithContext(<TeamEditionLeftPanel openEELicenseModal={jest.fn()}/>);
            expect(screen.queryAllByText(LICENSE_NOTICE)).toHaveLength(1);
            expect((container.textContent ?? '').split(LICENSE_NOTICE)).toHaveLength(2);
        });

        test('P4.1.13b AC3: no "MIT", "MIT-COMPILED" or "Mattermost" anywhere in the panel', () => {
            const {container} = renderWithContext(<TeamEditionLeftPanel openEELicenseModal={jest.fn()}/>);
            const text = container.textContent ?? '';
            expect(text).not.toMatch(/\bMIT\b/i);
            expect(text).not.toMatch(/MIT-COMPILED/i);
            expect(text).not.toMatch(/Mattermost/i);
        });

        test('P4.1.13b AC3: Enterprise Edition and NOTICE paragraphs are unchanged', () => {
            const openEELicenseModal = jest.fn();
            const {container} = renderWithContext(<TeamEditionLeftPanel openEELicenseModal={openEELicenseModal}/>);
            const paragraphs = Array.from(container.querySelectorAll('.TeamEditionLeftPanel__LicenseNotices > p')).map((p) => p.textContent);
            expect(paragraphs).toEqual([
                LICENSE_NOTICE,
                'When using Sticky Pigeon Enterprise Edition, the software is offered under a commercial license. See here for “Enterprise Edition License” for details.',
                'See NOTICE.txt for information about open source software used in the system.',
            ]);
            const link = container.querySelector('.TeamEditionLeftPanel__LicenseNotices a.openEELicenseModal');
            expect(link?.textContent).toBe('here');
            (link as HTMLElement).click();
            expect(openEELicenseModal).toHaveBeenCalledTimes(1);
        });
    });

    describe('StarterLeftPanel', () => {
        const baseProps = {
            openEELicenseModal: jest.fn(),
            currentPlan: <span>{'Current plan'}</span>,
            fileInputRef: React.createRef<HTMLInputElement>(),
            handleChange: jest.fn(),
        };

        test('AC2: upgradedFromTE=true shows "Sticky Pigeon Enterprise Edition" notice', () => {
            renderWithContext(
                <StarterLeftPanel
                    {...baseProps}
                    upgradedFromTE={true}
                />,
            );
            expect(screen.getByText('When using Sticky Pigeon Enterprise Edition, the software is offered under a commercial license. See', {exact: false})).toBeInTheDocument();
        });

        test('upgradedFromTE=false shows the generic notice without any product name', () => {
            const {container} = renderWithContext(
                <StarterLeftPanel
                    {...baseProps}
                    upgradedFromTE={false}
                />,
            );
            expect(container.textContent).not.toContain('Sticky Pigeon Enterprise Edition');
            expect(screen.getByText('This software is offered under a commercial license.', {exact: false})).toBeInTheDocument();
        });

        test.each([true, false])('AC3: upgradedFromTE=%s has no "Mattermost" text', (upgradedFromTE) => {
            const {container} = renderWithContext(
                <StarterLeftPanel
                    {...baseProps}
                    upgradedFromTE={upgradedFromTE}
                />,
            );
            scanForMattermost(container, []);
        });
    });

    describe('EnterpriseEditionLeftPanel', () => {
        const license = {
            IsLicensed: 'true',
            IssuedAt: '1517714643650',
            StartsAt: '1517714643650',
            ExpiresAt: '1620335443650',
            SkuShortName: 'enterprise',
            Name: 'LicenseName',
            Company: 'Acme Corp',
            Users: '1000',
        };

        const initialState: DeepPartial<GlobalState> = {
            entities: {
                users: {
                    currentUserId: 'current_user',
                    profiles: {current_user: {roles: General.SYSTEM_ADMIN_ROLE, id: 'currentUser'}},
                    filteredStats: {total_users_count: 0},
                },
                general: {license, config: {BuildEnterpriseReady: 'true'}},
                preferences: {myPreferences: {}},
                cloud: {subscription: undefined},
                limits: {
                    serverLimits: {activeUserCount: 0, maxUsersLimit: 0, singleChannelGuestCount: 0, singleChannelGuestLimit: 0},
                },
            },
        };

        const baseProps: EnterpriseEditionProps = {
            license,
            openEELicenseModal: jest.fn(),
            upgradedFromTE: false,
            isTrialLicense: false,
            handleRemove: jest.fn(),
            isDisabled: false,
            removing: false,
            handleChange: jest.fn(),
            fileInputRef: React.createRef(),
            statsActiveUsers: 1,
            isLicenseSetByEnvVar: false,
        };

        beforeEach(() => {
            // Keep the prop license: the unsanitized-license fetch fails and is swallowed.
            jest.spyOn(Client4, 'getClientLicenseOld').mockRejectedValue(new Error('offline'));
        });

        afterEach(() => {
            jest.restoreAllMocks();
        });

        function renderPanel(licensePatch: Record<string, string | undefined>, propsPatch: Partial<EnterpriseEditionProps> = {}) {
            const lic = {...license, ...licensePatch} as EnterpriseEditionProps['license'];
            return renderWithContext(
                <EnterpriseEditionLeftPanel
                    {...baseProps}
                    {...propsPatch}
                    license={lic}
                />,
                {...initialState, entities: {...initialState.entities, general: {license: lic, config: {BuildEnterpriseReady: 'true'}}}},
            );
        }

        function titleText(container: HTMLElement) {
            return container.querySelector('.EnterpriseEditionLeftPanel__Title')?.textContent;
        }

        function editionValue() {
            const legend = screen.getByText('EDITION:');
            return legend.nextElementSibling?.textContent;
        }

        test.each([
            ['E10', 'Enterprise E10'],
            ['E20', 'Enterprise E20'],
            ['starter', 'Starter'],
            ['professional', 'Professional'],
            ['enterprise', 'Enterprise'],
            ['advanced', 'Enterprise Advanced'],
        ])('AC2: sku %s -> title and EDITION read "Sticky Pigeon %s"', (sku, display) => {
            const {container} = renderPanel({SkuShortName: sku});
            expect(titleText(container)).toBe(`Sticky Pigeon ${display}`);
            expect(editionValue()).toBe(`Sticky Pigeon ${display}`);
            scanForMattermost(container, []);
        });

        test('AC2: entry sku -> simplified panel titled "Sticky Pigeon Entry"', () => {
            const {container} = renderPanel({SkuShortName: 'entry'});
            expect(titleText(container)).toBe('Sticky Pigeon Entry');
            expect(screen.queryByText('EDITION:')).not.toBeInTheDocument();
            scanForMattermost(container, []);
        });

        test('entry gov sku -> "Sticky Pigeon Entry Gov"', () => {
            const {container} = renderPanel({SkuShortName: 'entry', IsGovSku: 'true'});
            expect(titleText(container)).toBe('Sticky Pigeon Entry Gov');
        });

        test.each([
            ['professional', 'Professional Gov'],
            ['advanced', 'Enterprise Advanced Gov'],
        ])('gov sku %s -> "Sticky Pigeon %s"', (sku, display) => {
            const {container} = renderPanel({SkuShortName: sku, IsGovSku: 'true'});
            expect(titleText(container)).toBe(`Sticky Pigeon ${display}`);
            expect(editionValue()).toBe(`Sticky Pigeon ${display}`);
        });

        test('unknown sku: title shows it raw, EDITION shows it title-cased, both branded', () => {
            const {container} = renderPanel({SkuShortName: 'custom-PLAN'});
            expect(titleText(container)).toBe('Sticky Pigeon custom-PLAN');
            expect(editionValue()).toBe('Sticky Pigeon Custom-plan');
            scanForMattermost(container, []);
        });

        test('empty sku: title is the brand with a trailing space, EDITION value is empty', () => {
            const {container} = renderPanel({SkuShortName: ''});
            expect(titleText(container)).toBe('Sticky Pigeon ');
            expect(editionValue()).toBe('');
            scanForMattermost(container, []);
        });

        test('trial license: EDITION reads "Sticky Pigeon Enterprise License Trial" and the title carries a Trial tag', () => {
            const {container} = renderPanel({SkuShortName: 'enterprise'}, {isTrialLicense: true});
            expect(editionValue()).toBe('Sticky Pigeon Enterprise License Trial');
            expect(titleText(container)).toMatch(/^Sticky Pigeon Enterprise/);
            expect(titleText(container)).toMatch(/Trial/i);
            scanForMattermost(container, []);
        });

        test('AC2: upgradedFromTE=true shows the "Sticky Pigeon Enterprise Edition" notice', () => {
            const {container} = renderPanel({}, {upgradedFromTE: true});
            expect(screen.getByText('When using Sticky Pigeon Enterprise Edition, the software is offered under a commercial license. See', {exact: false})).toBeInTheDocument();
            scanForMattermost(container, []);
        });

        test('upgradedFromTE=false shows the generic commercial notice', () => {
            const {container} = renderPanel({}, {upgradedFromTE: false});
            expect(container.textContent).not.toContain('Sticky Pigeon Enterprise Edition');
            expect(screen.getByText('This software is offered under a commercial license.', {exact: false})).toBeInTheDocument();
        });

        test('licensee company text is data, not rebranded', () => {
            renderPanel({Company: 'Mattermost Inc.'});
            expect(screen.getByText('Mattermost Inc.')).toBeInTheDocument();
        });
    });
});

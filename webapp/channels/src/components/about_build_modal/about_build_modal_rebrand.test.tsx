// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import React from 'react';

import type {ClientConfig, ClientLicense} from '@mattermost/types/config';

import {Client4} from 'mattermost-redux/client';

import AboutBuildModal from 'components/about_build_modal/about_build_modal';

import {renderWithContext, screen} from 'tests/react_testing_utils';
import {AboutLinks} from 'utils/constants';

import AboutBuildModalCloud from './about_build_modal_cloud/about_build_modal_cloud';

// Legal names that must stay verbatim. Everything else must not say "Mattermost".
const LEGAL_ALLOWLIST = ['Mattermost, Inc.'];

function textWithoutAllowlist(text: string) {
    return LEGAL_ALLOWLIST.reduce((acc, legal) => acc.split(legal).join(''), text);
}

function visibleTextNodes(root: Node): string[] {
    const out: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
        const value = node.nodeValue ?? '';
        if (value.trim()) {
            out.push(value);
        }
        node = walker.nextNode();
    }
    return out;
}

function expectNoMattermostOutsideAllowlist() {
    // Whole rendered body (the modal is portaled into document.body).
    expect(textWithoutAllowlist(document.body.textContent ?? '')).not.toMatch(/Mattermost/);

    // And per text node, so a split node cannot hide a match.
    const offenders = visibleTextNodes(document.body).filter((t) => (/Mattermost/).test(textWithoutAllowlist(t)));
    expect(offenders).toEqual([]);

    // Accessible names: aria-label / title attributes are visible to AT users.
    const attrOffenders = Array.from(document.body.querySelectorAll('[aria-label], [title], [alt]')).
        map((el) => [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('alt')].join(' ')).
        filter((t) => (/Mattermost/).test(textWithoutAllowlist(t)));
    expect(attrOffenders).toEqual([]);
}

function getEditionHeading() {
    const heading = document.querySelector('.about-modal__title');
    expect(heading).not.toBeNull();
    return heading as HTMLElement;
}

function getModalTitle() {
    const title = document.getElementById('aboutModalLabel');
    expect(title).not.toBeNull();
    return title as HTMLElement;
}

// jest maps *i18n*.json imports to a mock, so read the shipped catalog from disk.
const enCatalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../../i18n/en.json'), 'utf8'));

// Runtime catalog shape: id -> translation string.
const enMessages: Record<string, string> = Object.fromEntries(
    Object.entries(enCatalog as Record<string, unknown>).map(([id, entry]) => {
        if (typeof entry === 'string') {
            return [id, entry];
        }
        return [id, (entry as {defaultMessage?: string; translation?: string}).translation ?? (entry as {defaultMessage?: string}).defaultMessage ?? ''];
    }),
);

describe('components/AboutBuildModal rebrand (WLIT-1)', () => {
    const RealDate: DateConstructor = Date;

    function mockDate(date: Date) {
        function mock() {
            return new RealDate(date);
        }
        mock.now = () => date.getTime();
        global.Date = mock as any;
    }

    let config: Partial<ClientConfig>;
    let license: ClientLicense;

    beforeEach(() => {
        mockDate(new Date(2017, 6, 1));
        jest.spyOn(Client4, 'getLicenseLoadMetric').mockResolvedValue({load: 0});

        config = {
            BuildEnterpriseReady: 'true',
            Version: '3.6.0',
            SchemaVersion: '77',
            BuildNumber: '123456',
            SQLDriverName: 'Postgres',
            BuildHash: 'abcdef1234567890',
            BuildHashEnterprise: '0123456789abcdef',
            BuildDate: '21 January 2017',
            TermsOfServiceLink: AboutLinks.TERMS_OF_SERVICE,
            PrivacyPolicyLink: AboutLinks.PRIVACY_POLICY,
        };

        // Company deliberately free of the brand so the text scan only sees component text.
        license = {
            IsLicensed: 'true',
            Company: 'Acme Corp',
            SkuShortName: 'entry',
        };
    });

    afterEach(() => {
        global.Date = RealDate;
        jest.restoreAllMocks();
    });

    function renderSelfHosted(cfg: Partial<ClientConfig>, lic: ClientLicense, intlMessages?: Record<string, string>) {
        const state = {
            entities: {
                general: {config: cfg, license: lic},
                users: {currentUserId: ''},
            },
        };
        return renderWithContext(
            <AboutBuildModal
                config={cfg}
                license={lic}
                socketStatus={{connected: true, serverHostname: 'mock.localhost'}}
                onExited={jest.fn()}
            />,
            state,
            intlMessages ? {intlMessages} : undefined,
        );
    }

    function renderCloud(cfg: Partial<ClientConfig>, lic: ClientLicense, customerName?: string) {
        const state = {
            entities: {
                general: {config: cfg, license: lic},
                users: {currentUserId: ''},
                cloud: customerName ? {customer: {name: customerName}} : {},
            },
        };
        return renderWithContext(
            <AboutBuildModalCloud
                config={cfg}
                license={lic}
                show={true}
                onExited={jest.fn()}
                doHide={jest.fn()}
            />,
            state as any,
        );
    }

    describe('AC1 self-hosted edition heading', () => {
        test('team edition (BuildEnterpriseReady=false, unlicensed)', () => {
            renderSelfHosted({...config, BuildEnterpriseReady: 'false', BuildHashEnterprise: ''}, {});
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon Team Edition');
            expect(getEditionHeading().textContent).not.toMatch(/Mattermost/);
            expect(screen.getByText('Join the Sticky Pigeon community at', {exact: false})).toBeInTheDocument();
            expectNoMattermostOutsideAllowlist();
        });

        test('team edition when BuildEnterpriseReady is undefined', () => {
            const {BuildEnterpriseReady, ...rest} = config; // eslint-disable-line @typescript-eslint/no-unused-vars
            renderSelfHosted(rest, {});
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon Team Edition');
        });

        test('team edition ignores a license when the build is not enterprise-ready', () => {
            renderSelfHosted({...config, BuildEnterpriseReady: 'false'}, {...license, SkuShortName: 'professional'});
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon Team Edition');
        });

        test('enterprise edition, unlicensed (IsLicensed=false)', () => {
            renderSelfHosted(config, {IsLicensed: 'false'});
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon Enterprise Edition');
            expect(screen.getByText('Learn more about Enterprise Edition at', {exact: false})).toBeInTheDocument();
            expectNoMattermostOutsideAllowlist();
        });

        test('enterprise edition, license object empty', () => {
            renderSelfHosted(config, {});
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon Enterprise Edition');
        });

        test.each([
            ['E10', 'Enterprise E10'],
            ['E20', 'Enterprise E20'],
            ['starter', 'Starter'],
            ['professional', 'Professional'],
            ['enterprise', 'Enterprise'],
            ['advanced', 'Enterprise Advanced'],
            ['entry', 'Entry'],
        ])('licensed sku %s -> "Sticky Pigeon %s"', (sku, display) => {
            renderSelfHosted(config, {...license, SkuShortName: sku});
            expect(getEditionHeading().textContent).toBe(`Sticky Pigeon ${display}`);
            expect(screen.getByText(`Learn more about Sticky Pigeon ${display} at`, {exact: false})).toBeInTheDocument();
            expectNoMattermostOutsideAllowlist();
        });

        test.each([
            ['professional', 'Professional Gov'],
            ['enterprise', 'Enterprise Gov'],
            ['advanced', 'Enterprise Advanced Gov'],
        ])('gov sku %s -> "Sticky Pigeon %s"', (sku, display) => {
            renderSelfHosted(config, {...license, SkuShortName: sku, IsGovSku: 'true'});
            expect(getEditionHeading().textContent).toBe(`Sticky Pigeon ${display}`);
            expectNoMattermostOutsideAllowlist();
        });

        test('unknown sku passes through raw after the brand', () => {
            renderSelfHosted(config, {...license, SkuShortName: 'custom-plan'});
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon custom-plan');
            expectNoMattermostOutsideAllowlist();
        });

        test('sku is case-sensitive: "Enterprise" (capitalised) is treated as unknown and shown raw', () => {
            renderSelfHosted(config, {...license, SkuShortName: 'Enterprise'});
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon Enterprise');
        });

        test('licensed with empty sku -> heading is the brand plus a trailing space, never "Mattermost"', () => {
            renderSelfHosted(config, {...license, SkuShortName: ''});
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon ');
            expectNoMattermostOutsideAllowlist();
        });

        test('licensed with undefined sku -> same as empty sku', () => {
            const {SkuShortName, ...rest} = license; // eslint-disable-line @typescript-eslint/no-unused-vars
            renderSelfHosted(config, rest);
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon ');
        });
    });

    describe('AC1 cloud edition heading', () => {
        test('AboutBuildModal routes Cloud=true licenses to the cloud modal with "Sticky Pigeon Cloud"', () => {
            const cloudLicense = {...license, Cloud: 'true'};
            const state = {
                entities: {
                    general: {config, license: cloudLicense},
                    users: {currentUserId: ''},
                },
            };
            renderWithContext(
                <AboutBuildModal
                    config={config}
                    license={cloudLicense}
                    socketStatus={{connected: true, serverHostname: 'x'}}
                    onExited={jest.fn()}
                />,
                state,
            );
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon Cloud');
            expect(screen.getByTestId('aboutModalVersion')).toHaveTextContent('Sticky Pigeon Version: 3.6.0');
            expectNoMattermostOutsideAllowlist();
        });

        test('Cloud="false" stays on the self-hosted modal', () => {
            renderSelfHosted(config, {...license, Cloud: 'false'});
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon Entry');
            expect(screen.queryByTestId('aboutModalVersion')).not.toBeInTheDocument();
        });

        test('cloud heading ignores the sku', () => {
            renderCloud(config, {...license, Cloud: 'true', SkuShortName: 'professional'});
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon Cloud');
        });

        test('cloud customer name replaces license company, still no stray brand', () => {
            renderCloud(config, {...license, Cloud: 'true'}, 'Customer Co');
            expect(screen.getByText('Customer Co', {exact: false})).toBeInTheDocument();
            expectNoMattermostOutsideAllowlist();
        });
    });

    describe('AC1 site-name fallback in modal title', () => {
        test.each([
            ['undefined', undefined],
            ['empty string', ''],
        ])('self-hosted: SiteName %s -> "About Sticky Pigeon"', (_label, siteName) => {
            renderSelfHosted({...config, SiteName: siteName}, license);
            expect(getModalTitle().textContent).toBe('About Sticky Pigeon');
        });

        test.each([
            ['undefined', undefined],
            ['empty string', ''],
        ])('cloud: SiteName %s -> "About Sticky Pigeon"', (_label, siteName) => {
            renderCloud({...config, SiteName: siteName}, {...license, Cloud: 'true'});
            expect(getModalTitle().textContent).toBe('About Sticky Pigeon');
        });

        test('self-hosted: custom SiteName wins', () => {
            renderSelfHosted({...config, SiteName: 'Acme Chat'}, license);
            expect(getModalTitle().textContent).toBe('About Acme Chat');
        });

        test('cloud: custom SiteName wins', () => {
            renderCloud({...config, SiteName: 'Acme Chat'}, {...license, Cloud: 'true'});
            expect(getModalTitle().textContent).toBe('About Acme Chat');
        });

        test('custom SiteName does not change the edition heading brand', () => {
            renderSelfHosted({...config, SiteName: 'Acme Chat'}, license);
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon Entry');
        });

        test('SiteName "Mattermost" set by an admin is honoured (admin data, not component text)', () => {
            renderSelfHosted({...config, SiteName: 'Mattermost'}, license);
            expect(getModalTitle().textContent).toBe('About Mattermost');
        });

        // Current behaviour: whitespace-only SiteName is truthy, so it is used as-is and the fallback is NOT applied.
        test('self-hosted: whitespace-only SiteName is used verbatim (no fallback)', () => {
            renderSelfHosted({...config, SiteName: '   '}, license);
            expect(getModalTitle().textContent).toBe('About    ');
            expect(getModalTitle().textContent).not.toContain('Sticky Pigeon');
        });

        test('cloud: whitespace-only SiteName is used verbatim (no fallback)', () => {
            renderCloud({...config, SiteName: '   '}, {...license, Cloud: 'true'});
            expect(getModalTitle().textContent).toBe('About    ');
        });
    });

    describe('AC2 legal names kept verbatim', () => {
        test('self-hosted copyright keeps "Mattermost, Inc."', () => {
            renderSelfHosted(config, license);
            expect(document.querySelector('.about-modal__copyright')?.textContent).toBe('Copyright 2015 - 2017 Mattermost, Inc. All rights reserved');
        });

        test('cloud copyright keeps "Mattermost, Inc."', () => {
            renderCloud(config, {...license, Cloud: 'true'});
            expect(document.querySelector('.copy-right')?.textContent).toBe('Copyright 2015 - 2017 Mattermost, Inc. All rights reserved');
        });
    });

    describe('AC3 full-text scan with the shipped en.json catalog', () => {
        test('catalog loaded', () => {
            expect(enMessages['about.title']).toBe('About {appTitle}');
        });

        test.each([
            ['team', {BuildEnterpriseReady: 'false'}, {}],
            ['enterprise unlicensed', {}, {IsLicensed: 'false'}],
            ['licensed entry', {}, {IsLicensed: 'true', SkuShortName: 'entry', Company: 'Acme Corp'}],
            ['licensed professional gov', {}, {IsLicensed: 'true', SkuShortName: 'professional', IsGovSku: 'true', Company: 'Acme Corp'}],
        ])('self-hosted %s: no "Mattermost" outside the legal allowlist', (_label, cfgPatch, lic) => {
            renderSelfHosted({...config, ...cfgPatch}, lic as ClientLicense, enMessages);
            expectNoMattermostOutsideAllowlist();
            expect(document.body.textContent).toContain('Mattermost, Inc.');
        });

        test('cloud via AboutBuildModal with en.json: no "Mattermost" outside the legal allowlist', () => {
            const cloudLicense = {...license, Cloud: 'true'};
            renderWithContext(
                <AboutBuildModal
                    config={config}
                    license={cloudLicense}
                    socketStatus={{connected: true, serverHostname: 'x'}}
                    onExited={jest.fn()}
                />,
                {entities: {general: {config, license: cloudLicense}, users: {currentUserId: ''}}},
                {intlMessages: enMessages},
            );
            expect(getEditionHeading().textContent).toBe('Sticky Pigeon Cloud');
            expectNoMattermostOutsideAllowlist();
            expect(document.body.textContent).toContain('Mattermost, Inc.');
        });
    });
});

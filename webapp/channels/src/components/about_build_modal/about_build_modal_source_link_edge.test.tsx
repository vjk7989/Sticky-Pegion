// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import React from 'react';

import type {ClientConfig, ClientLicense} from '@mattermost/types/config';

import {Client4} from 'mattermost-redux/client';

import AboutBuildModal from 'components/about_build_modal/about_build_modal';

import {renderWithContext, screen} from 'tests/react_testing_utils';

// P4.1.13a: AGPL section 13 source offer in the About dialog.
const REPO = 'https://github.com/stickypigeon/sticky-pigeon';

const enCatalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../../i18n/en.json'), 'utf8'));

describe('components/AboutBuildModal source code link (P4.1.13a)', () => {
    let config: Partial<ClientConfig>;
    let license: ClientLicense;

    beforeEach(() => {
        jest.spyOn(Client4, 'getLicenseLoadMetric').mockResolvedValue({load: 0});
        config = {
            BuildEnterpriseReady: 'false',
            Version: '3.6.0',
            SchemaVersion: '77',
            BuildNumber: '123456',
            SQLDriverName: 'Postgres',
            BuildHash: 'abcdef1234567890',
            BuildHashEnterprise: '',
            BuildDate: '21 January 2017',
        };
        license = {};
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    function renderModal(overrides: {config?: Partial<ClientConfig>; license?: ClientLicense; intlMessages?: Record<string, string>} = {}) {
        const allConfig = overrides.config ?? config;
        const allLicense = overrides.license ?? license;
        const state = {
            entities: {
                general: {
                    config: allConfig,
                    license: allLicense,
                },
                users: {
                    currentUserId: 'user1',
                },
            },
        };

        return renderWithContext(
            <AboutBuildModal
                onExited={jest.fn()}
                config={allConfig}
                license={allLicense}
                socketStatus={{connected: true, serverHostname: 'mock.localhost'}}
            />,
            state,
            overrides.intlMessages ? {intlMessages: overrides.intlMessages} : undefined,
        );
    }

    function withHash(hash: string | undefined) {
        const next = {...config};
        if (hash === undefined) {
            delete next.BuildHash;
        } else {
            next.BuildHash = hash;
        }
        return next;
    }

    function sourceLink() {
        return screen.getByRole('link', {name: 'Source code'});
    }

    // AC1
    test('non-cloud About dialog shows a "Source code" link', () => {
        renderModal();
        expect(screen.getAllByRole('link', {name: 'Source code'})).toHaveLength(1);
    });

    test('enterprise (licensed, non-cloud) About dialog also shows the link', () => {
        renderModal({
            config: {...config, BuildEnterpriseReady: 'true', BuildHashEnterprise: '0123'},
            license: {IsLicensed: 'true', SkuShortName: 'entry'},
        });
        expect(sourceLink()).toHaveAttribute('href', `${REPO}/tree/abcdef1234567890`);
    });

    // AC2
    test('real hash pins the href to /tree/<BuildHash>', () => {
        renderModal();
        expect(sourceLink()).toHaveAttribute('href', `${REPO}/tree/abcdef1234567890`);
    });

    test('full 40-char hash is used verbatim, not truncated', () => {
        const hash = '0123456789abcdef0123456789abcdef01234567';
        expect(hash).toHaveLength(40);
        renderModal({config: withHash(hash)});
        expect(sourceLink()).toHaveAttribute('href', `${REPO}/tree/${hash}`);
    });

    test('single-character hash (just past the empty boundary) is pinned', () => {
        renderModal({config: withHash('a')});
        expect(sourceLink()).toHaveAttribute('href', `${REPO}/tree/a`);
    });

    // AC3
    test.each([
        ['empty string', ''],
        ['missing (undefined)', undefined],
        ['dev', 'dev'],
        ['none', 'none'],
    ])('unpinned BuildHash (%s) links to the exact repo root', (_label, hash) => {
        renderModal({config: withHash(hash)});
        const href = sourceLink().getAttribute('href');
        expect(href).toBe(REPO);
        expect(href).not.toContain('/tree');
        expect(href!.endsWith('/')).toBe(false);
    });

    test('null BuildHash (bad server payload) links to the repo root', () => {
        renderModal({config: {...config, BuildHash: null as unknown as string}});
        expect(sourceLink()).toHaveAttribute('href', REPO);
    });

    // Case as stored: only exact lowercase sentinels are unpinned.
    test.each(['Dev', 'DEV', 'None', 'NONE'])('mixed-case sentinel %s is treated as a real hash (case as stored)', (hash) => {
        renderModal({config: withHash(hash)});
        expect(sourceLink()).toHaveAttribute('href', `${REPO}/tree/${hash}`);
    });

    // Whitespace is not trimmed: documents current behaviour.
    test.each([
        ['leading/trailing spaces around dev', ' dev ', `${REPO}/tree/ dev `],
        ['whitespace-only', ' ', `${REPO}/tree/ `],
        ['hash with trailing newline', 'abc123\n', `${REPO}/tree/abc123\n`],
    ])('whitespace hash (%s) is not trimmed and is treated as real', (_label, hash, expected) => {
        renderModal({config: withHash(hash)});
        expect(sourceLink().getAttribute('href')).toBe(expected);
    });

    test('sentinel-like substrings (devel, nonexistent) are real hashes', () => {
        const {unmount} = renderModal({config: withHash('devel')});
        expect(sourceLink()).toHaveAttribute('href', `${REPO}/tree/devel`);
        unmount();
        renderModal({config: withHash('nonexistent')});
        expect(sourceLink()).toHaveAttribute('href', `${REPO}/tree/nonexistent`);
    });

    // AC4
    test('opens in a new tab with noopener and noreferrer', () => {
        renderModal();
        const link = sourceLink();
        expect(link).toHaveAttribute('target', '_blank');
        const rel = (link.getAttribute('rel') ?? '').split(/\s+/);
        expect(rel).toEqual(expect.arrayContaining(['noopener', 'noreferrer']));
    });

    test('ExternalLink appends no UTM or query params to the github href', () => {
        renderModal({config: {...config, TelemetryId: 'tel-1'}});
        const href = sourceLink().getAttribute('href')!;
        expect(href).toBe(`${REPO}/tree/abcdef1234567890`);
        expect(href).not.toContain('?');
        expect(href).not.toContain('utm_');
        expect(href).not.toContain('#');
    });

    test('repo-root href also has no appended params', () => {
        renderModal({config: {...config, BuildHash: 'dev', TelemetryId: 'tel-1'}});
        expect(sourceLink().getAttribute('href')).toBe(REPO);
    });

    // AC5
    test('en.json has about.sourceCode with defaultMessage "Source code" and a description', () => {
        const entry = enCatalog['about.sourceCode'];
        expect(entry).toBeDefined();
        expect(entry.defaultMessage).toBe('Source code');
        expect(typeof entry.description).toBe('string');
        expect(entry.description.trim().length).toBeGreaterThan(0);
    });

    test('link text comes from the about.sourceCode i18n id, not hard-coded English', () => {
        renderModal({intlMessages: {'about.sourceCode': 'Quellcode'}});
        const link = screen.getByRole('link', {name: 'Quellcode'});
        expect(link).toHaveAttribute('href', `${REPO}/tree/abcdef1234567890`);
        expect(screen.queryByRole('link', {name: 'Source code'})).not.toBeInTheDocument();
    });
});

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import React from 'react';

import Preferences from 'mattermost-redux/constants/preferences';

import {renderWithContext} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import ProductBrandingFreeEdition from './product_branding_free_edition';

// Jest maps every .png to one stub module, so the rendered src cannot tell
// logo.png from logoWhite.png. The asset choice is read from the source instead.
const srcRoot = path.resolve(__dirname, '..', '..', '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(srcRoot, rel), 'utf8').replace(/\r\n/g, '\n');
const BRANDING_SOURCES = [
    'components/global_header/left_controls/product_branding/product_branding_free_edition.tsx',
    'components/common/svg_images_components/logo_dark_blue_svg.tsx',
];

// Wordmark text colour of each asset, measured from the PNG (most common opaque
// pixel in the text area, the right 70% of the image).
const WORDMARK_TEXT_COLOUR: Record<string, string> = {
    'images/logo.png': '#131a2a', // dark navy text
    'images/logoWhite.png': '#ffffff', // white text
};

// WCAG 2.x minimum contrast for graphical objects and large text.
const MIN_CONTRAST = 3;

function luminance(hex: string): number {
    const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return (0.2126 * channels[0]) + (0.7152 * channels[1]) + (0.0722 * channels[2]);
}

function contrast(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

function wordmarkAssets(): string[] {
    const assets = new Set<string>();
    for (const rel of BRANDING_SOURCES) {
        for (const m of read(rel).matchAll(/from\s+'(images\/[^']+\.png)'/g)) {
            assets.add(m[1]);
        }
    }
    return [...assets];
}

// The branding picks its asset from the theme (getTheme / isDarkTheme / theme prop).
function readsTheme(): boolean {
    return BRANDING_SOURCES.some((rel) => (/\b(getTheme|isDarkTheme|useTheme|theme)\b/).test(read(rel).replace(/\/\/.*$/gm, '')));
}

// The left_controls.scss rule that used to recolour the wordmark per theme. An
// equivalent adaptive treatment (filter/invert/blend) on the logo also counts.
function hasAdaptiveCss(): boolean {
    const scss = read('components/global_header/left_controls/left_controls.scss');
    const logoRule = (/(?:&-logo|freeEdition-logo)\s*\{([\s\S]*?)\n\s*\}/).exec(scss);
    return Boolean(logoRule && (/\b(filter|mix-blend-mode|content)\s*:/).test(logoRule[1]));
}

describe('ProductBrandingFreeEdition wordmark legibility in the global header (AC4)', () => {
    // The global header background is --global-header-background: var(--sidebar-teambar-bg).
    test.each([
        'sticky_pigeon_light',
        'sticky_pigeon_dark',
    ] as const)('%s theme: some wordmark used in the global header has at least 3:1 contrast with its background', (themeKey) => {
        if (hasAdaptiveCss()) {
            return;
        }

        const assets = wordmarkAssets();
        expect(assets.length).toBeGreaterThan(0);
        const unknown = assets.filter((a) => !WORDMARK_TEXT_COLOUR[a]);
        expect(unknown).toEqual([]);

        // With one fixed asset the same image shows on every theme; with several,
        // the code has to read the theme to choose between them.
        if (assets.length > 1) {
            expect(readsTheme()).toBe(true);
        }

        const background = Preferences.THEMES[themeKey].sidebarTeamBarBg;
        const ratios = assets.map((src) => ({src, background, ratio: contrast(WORDMARK_TEXT_COLOUR[src], background)}));
        const best = Math.max(...ratios.map((r) => r.ratio));
        expect({themeKey, ratios, legible: best >= MIN_CONTRAST}).toEqual({themeKey, ratios, legible: true});
    });

    test.each([
        ['unlicensed', {IsLicensed: 'false'}, 'TEAM EDITION'],
        ['entry', {IsLicensed: 'true', SkuShortName: 'entry'}, 'ENTRY EDITION'],
    ])('%s: renders the wordmark img at the 116x20 global-header size with the class hook', (_label, license, badge) => {
        const {container} = renderWithContext(<ProductBrandingFreeEdition/>, {
            entities: {
                general: {
                    config: {DefaultTheme: 'sticky_pigeon_dark'},
                    license: TestHelper.getLicenseMock(license),
                },
            },
        });
        const img = container.querySelector('img.globalHeader-leftControls-productBranding-freeEdition-logo');

        expect(img).not.toBeNull();
        expect(img).toHaveAttribute('width', '116');
        expect(img).toHaveAttribute('height', '20');
        expect(container).toHaveTextContent(badge);
    });
});

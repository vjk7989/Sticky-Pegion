// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import type {ComponentProps} from 'react';

import {Preferences} from 'mattermost-redux/constants';

import {renderWithContext, screen, userEvent} from 'tests/react_testing_utils';
import Constants from 'utils/constants';

import PremadeThemeChooser from './index';

// Edge cases for the Sticky Pigeon theme picker (plan phase-1 §2, TH2b).

const renderChooser = (config: Record<string, string> = {}, props: Partial<ComponentProps<typeof PremadeThemeChooser>> = {}) => {
    const updateTheme = jest.fn();
    renderWithContext(
        <PremadeThemeChooser
            theme={Preferences.THEMES.sticky_pigeon_light}
            updateTheme={updateTheme}
            {...props}
        />,
        {entities: {general: {config}}},
    );
    return updateTheme;
};

const buttonIds = () => Array.from(document.querySelectorAll('button.premadeThemeButton')).map((b) => b.id);

describe('premade theme chooser: Sticky Pigeon rebrand', () => {
    test('shows exactly 2 premade themes with the expected element ids', () => {
        renderChooser();

        expect(buttonIds()).toEqual(['premadeThemeStickyPigeonLight', 'premadeThemeStickyPigeonDark']);
        expect(document.getElementById('premadeThemeStickyPigeonLight')).toHaveAttribute('aria-label', 'Sticky Pigeon Light');
        expect(document.getElementById('premadeThemeStickyPigeonDark')).toHaveAttribute('aria-label', 'Sticky Pigeon Dark');
    });

    test('ids contain no spaces (all spaces removed, not just the first)', () => {
        renderChooser();

        for (const id of buttonIds()) {
            expect(id).not.toMatch(/\s/);
        }
    });

    test('idPrefix is prepended to both ids', () => {
        renderChooser({}, {idPrefix: 'dark-'});

        expect(buttonIds()).toEqual(['dark-premadeThemeStickyPigeonLight', 'dark-premadeThemeStickyPigeonDark']);
    });

    test('labels show the theme names, and no old preset name appears', () => {
        renderChooser();

        expect(screen.getByText('Sticky Pigeon Light')).toBeInTheDocument();
        expect(screen.getByText('Sticky Pigeon Dark')).toBeInTheDocument();
        for (const old of ['Denim', 'Sapphire', 'Quartz', 'Indigo', 'Onyx']) {
            expect(screen.queryByText(old)).not.toBeInTheDocument();
        }
    });

    test.each([
        ['light', 'premadeThemeStickyPigeonLight'],
        ['dark', 'premadeThemeStickyPigeonDark'],
    ] as const)('scheme=%s shows only its preset', (scheme, id) => {
        renderChooser({}, {scheme});

        expect(buttonIds()).toEqual([id]);
    });

    test('AllowedThemes with old keys only (denim,onyx) still shows one preset, not an empty picker', () => {
        renderChooser({AllowedThemes: 'denim,onyx'});

        expect(buttonIds()).toEqual(['premadeThemeStickyPigeonLight']);
    });

    test('AllowedThemes with old keys only and a dark default shows the dark preset', () => {
        renderChooser({AllowedThemes: 'denim,onyx', DefaultTheme: 'sticky_pigeon_dark'});

        expect(buttonIds()).toEqual(['premadeThemeStickyPigeonDark']);
    });

    test('AllowedThemes with old keys only: the dark-slot picker falls back to the allowed light preset', () => {
        renderChooser({AllowedThemes: 'denim,onyx'}, {scheme: 'dark'});

        expect(buttonIds()).toEqual(['premadeThemeStickyPigeonLight']);
    });

    test('AllowedThemes is case-insensitive and trimmed', () => {
        renderChooser({AllowedThemes: '  STICKY_PIGEON_DARK , nope '});

        expect(buttonIds()).toEqual(['premadeThemeStickyPigeonDark']);
    });

    test('AllowedThemes of only separators shows all presets', () => {
        renderChooser({AllowedThemes: ' , , '});

        expect(buttonIds()).toHaveLength(2);
    });

    test('active preset is marked pressed, the other is not', () => {
        renderChooser({}, {theme: Preferences.THEMES.sticky_pigeon_dark});

        expect(document.getElementById('premadeThemeStickyPigeonDark')).toHaveAttribute('aria-pressed', 'true');
        expect(document.getElementById('premadeThemeStickyPigeonLight')).toHaveAttribute('aria-pressed', 'false');
    });

    test('a custom theme marks no preset as active', () => {
        renderChooser({}, {theme: {...Preferences.THEMES.sticky_pigeon_light, type: 'custom'}});

        expect(document.querySelectorAll('.premadeThemeButton.active')).toHaveLength(0);
    });

    test('clicking a preset passes the exact preset object to updateTheme', async () => {
        const updateTheme = renderChooser();

        await userEvent.click(document.getElementById('premadeThemeStickyPigeonDark')!);

        expect(updateTheme).toHaveBeenCalledTimes(1);
        expect(updateTheme).toHaveBeenCalledWith(Preferences.THEMES.sticky_pigeon_dark);
    });

    test('every preset codeTheme is in the code theme list', () => {
        const codeThemes = Constants.THEME_ELEMENTS.find((element) => element.id === 'codeTheme')?.themes?.map((t) => t.id);

        for (const theme of Object.values(Preferences.THEMES)) {
            expect(codeThemes).toContain(theme.codeTheme);
        }
    });
});

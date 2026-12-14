// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import type {ComponentProps} from 'react';

import {Preferences} from 'mattermost-redux/constants';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import PremadeThemeChooser from './index';

const allThemeKeys = Object.keys(Preferences.THEMES);

const renderChooser = (allowedThemes?: string, props: Partial<ComponentProps<typeof PremadeThemeChooser>> = {}) => {
    return renderWithContext(
        <PremadeThemeChooser
            theme={Preferences.THEMES.sticky_pigeon_light}
            updateTheme={jest.fn()}
            {...props}
        />,
        {
            entities: {
                general: {
                    config: allowedThemes === undefined ? {} : {AllowedThemes: allowedThemes},
                },
            },
        },
    );
};

const offeredThemes = () => screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'));

describe('components/user_settings/display/premade_theme_chooser', () => {
    test('renders every premade theme when ThemeSettings.AllowedThemes is unset', () => {
        renderChooser();

        expect(document.querySelectorAll('.premade-themes')).toHaveLength(allThemeKeys.length);
    });

    test('renders every premade theme when ThemeSettings.AllowedThemes is empty', () => {
        renderChooser('');

        expect(document.querySelectorAll('.premade-themes')).toHaveLength(allThemeKeys.length);
    });

    test('renders only the themes listed in ThemeSettings.AllowedThemes', () => {
        renderChooser('sticky_pigeon_light,sticky_pigeon_dark');

        expect(document.querySelectorAll('.premade-themes')).toHaveLength(2);
        expect(screen.getByText('Sticky Pigeon Light')).toBeInTheDocument();
        expect(screen.getByText('Sticky Pigeon Dark')).toBeInTheDocument();
        expect(screen.queryByText('Sapphire')).not.toBeInTheDocument();
        expect(screen.queryByText('Quartz')).not.toBeInTheDocument();
        expect(screen.queryByText('Indigo')).not.toBeInTheDocument();
    });

    test('enforces a single allowed theme regardless of case or unrecognized entries', () => {
        renderChooser('unknown, Sticky_Pigeon_DARK');

        expect(document.querySelectorAll('.premade-themes')).toHaveLength(1);
        expect(screen.getByText('Sticky Pigeon Dark')).toBeInTheDocument();
        expect(screen.queryByText('Sticky Pigeon Light')).not.toBeInTheDocument();
    });

    test('offers the default theme rather than an empty picker for an old invalid list', () => {
        renderChooser('unknown');
        expect(screen.getAllByRole('button')).toHaveLength(1);
        expect(screen.getByRole('button', {name: 'Sticky Pigeon Light'})).toBeVisible();
    });

    test('ignores the whitespace surrounding the themes listed in ThemeSettings.AllowedThemes', () => {
        renderChooser(' sticky_pigeon_light , sticky_pigeon_dark ');

        expect(document.querySelectorAll('.premade-themes')).toHaveLength(2);
        expect(screen.getByText('Sticky Pigeon Light')).toBeInTheDocument();
        expect(screen.getByText('Sticky Pigeon Dark')).toBeInTheDocument();
        expect(screen.queryByText('Sapphire')).not.toBeInTheDocument();
    });

    test('ignores the empty entries in ThemeSettings.AllowedThemes', () => {
        renderChooser('sticky_pigeon_dark,,');

        expect(document.querySelectorAll('.premade-themes')).toHaveLength(1);
        expect(screen.getByText('Sticky Pigeon Dark')).toBeInTheDocument();
        expect(screen.queryByText('Sticky Pigeon Light')).not.toBeInTheDocument();
    });

    test('renders every premade theme when ThemeSettings.AllowedThemes is only whitespace', () => {
        renderChooser(' , ');

        expect(document.querySelectorAll('.premade-themes')).toHaveLength(allThemeKeys.length);
    });

    test.each([
        ['light', ['Sticky Pigeon Light']],
        ['dark', ['Sticky Pigeon Dark']],
    ] as const)('offers only the %s themes to the %s picker', (scheme, expected) => {
        renderChooser(undefined, {scheme, theme: Preferences.THEMES[scheme === 'dark' ? 'sticky_pigeon_dark' : 'sticky_pigeon_light']});

        expect(offeredThemes()).toEqual(expected);
    });

    test('never lists a theme from the other scheme, even the one in use', () => {
        renderChooser(undefined, {scheme: 'dark', theme: Preferences.THEMES.sticky_pigeon_light});

        expect(offeredThemes()).toEqual(['Sticky Pigeon Dark']);
        expect(screen.queryByRole('button', {pressed: true})).not.toBeInTheDocument();
    });

    test('offers only the scheme’s themes to a picker showing a custom theme', () => {
        renderChooser(undefined, {scheme: 'light', theme: {...Preferences.THEMES.sticky_pigeon_dark, type: 'custom'}});

        expect(offeredThemes()).toEqual(['Sticky Pigeon Light']);
    });

    test('drops a theme the administrator no longer allows from the other scheme', () => {
        renderChooser('sticky_pigeon_light,sticky_pigeon_dark', {scheme: 'dark', theme: Preferences.THEMES.sticky_pigeon_light});

        expect(offeredThemes()).toEqual(['Sticky Pigeon Dark']);
    });

    test('falls back to the allowed themes when the list has none of the scheme', () => {
        renderChooser('sticky_pigeon_light', {scheme: 'dark', theme: Preferences.THEMES.sticky_pigeon_light});

        expect(offeredThemes()).toEqual(['Sticky Pigeon Light']);
    });
});

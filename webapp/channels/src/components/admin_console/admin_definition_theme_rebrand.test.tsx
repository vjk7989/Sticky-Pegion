// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import type {MessageDescriptor} from 'react-intl';

import type {CloudState} from '@mattermost/types/cloud';
import type {AdminConfig} from '@mattermost/types/config';

import {RESOURCE_KEYS} from 'mattermost-redux/constants/permissions_sysconsole';
import Preferences from 'mattermost-redux/constants/preferences';

import {defaultIntl} from 'tests/helpers/intl-test-helper';
import {renderWithContext, screen, userEvent} from 'tests/react_testing_utils';

import AdminDefinition from './admin_definition';
import SchemaAdminSettings, {SchemaAdminSettings as SchemaAdminSettingsClass} from './schema_admin_settings';
import type {
    AdminDefinitionSetting,
    AdminDefinitionSettingDropdownOption,
    AdminDefinitionSettingInput,
    AdminDefinitionSubSectionSchema,
    ConsoleAccess,
} from './types';

const OLD_THEME_KEYS = ['denim', 'sapphire', 'quartz', 'indigo', 'onyx'];
const NEW_THEME_KEYS = ['sticky_pigeon_light', 'sticky_pigeon_dark'];

const customizationSchema = AdminDefinition.site.subsections.customization.schema as AdminDefinitionSubSectionSchema;
const customizationSettings: AdminDefinitionSetting[] = ('settings' in customizationSchema && customizationSchema.settings) ? customizationSchema.settings : [];

const findSetting = (key: string) => customizationSettings.find((setting) => setting.key === key);

const defaultThemeSetting = findSetting('ThemeSettings.DefaultTheme') as AdminDefinitionSetting & {options: AdminDefinitionSettingDropdownOption[]};
const allowedThemesSetting = findSetting('ThemeSettings.AllowedThemes') as AdminDefinitionSettingInput;

const DefaultProps = {
    cloud: {} as CloudState,
    consoleAccess: {read: {[RESOURCE_KEYS.SITE.CUSTOMIZATION]: true}, write: {[RESOURCE_KEYS.SITE.CUSTOMIZATION]: true}} as unknown as ConsoleAccess,
    editRole: jest.fn(),
    enterpriseReady: true,
    isCurrentUserSystemAdmin: true,
    isDisabled: false,

    // A non-starter licensed server, so the theme settings are not hidden.
    license: {IsLicensed: 'true', SkuShortName: 'professional'},
    roles: {},
    setNavigationBlocked: jest.fn(),
    environmentConfig: {},
};

// Collect every string (defaultMessage, plain string value) reachable from a value, without following cycles.
function collectStrings(value: unknown, out: string[], seen = new WeakSet<object>()): string[] {
    if (typeof value === 'string') {
        out.push(value);
        return out;
    }
    if (!value || typeof value !== 'object') {
        return out;
    }
    if (seen.has(value as object)) {
        return out;
    }
    seen.add(value as object);
    for (const v of Object.values(value as Record<string, unknown>)) {
        collectStrings(v, out, seen);
    }
    return out;
}

function renderSettings(settings: AdminDefinitionSetting[], config: Partial<AdminConfig>) {
    const ref = React.createRef<SchemaAdminSettingsClass>();
    const schema = {...customizationSchema, settings} as AdminDefinitionSubSectionSchema;
    const utils = renderWithContext(
        <SchemaAdminSettingsClass
            {...DefaultProps}
            ref={ref}
            config={config}
            schema={schema}
            patchConfig={jest.fn()}
            intl={defaultIntl}
        />,
    );
    return {...utils, ref};
}

describe('AdminDefinition - Sticky Pigeon theme rebrand (THadm)', () => {
    describe('AC1: Default Theme dropdown options', () => {
        test('is a dropdown with exactly two options', () => {
            expect(defaultThemeSetting).toBeDefined();
            expect(defaultThemeSetting.type).toBe('dropdown');
            expect(defaultThemeSetting.options).toHaveLength(2);
        });

        test('option values are sticky_pigeon_light first, then sticky_pigeon_dark', () => {
            expect(defaultThemeSetting.options.map((o) => o.value)).toEqual(['sticky_pigeon_light', 'sticky_pigeon_dark']);
        });

        test.each([
            ['sticky_pigeon_light', 'Sticky Pigeon Light'],
            ['sticky_pigeon_dark', 'Sticky Pigeon Dark'],
        ])('option %s is labelled by the matching admin.customization.defaultTheme.options id', (value, defaultMessage) => {
            const option = defaultThemeSetting.options.find((o) => o.value === value);
            expect(option).toBeDefined();
            const descriptor = option!.display_name as MessageDescriptor;
            expect(descriptor.id).toBe(`admin.customization.defaultTheme.options.${value}`);
            expect(descriptor.defaultMessage).toBe(defaultMessage);
        });

        test('option values equal the keys of Preferences.THEMES exactly (no orphan option, no missing theme)', () => {
            const optionValues = defaultThemeSetting.options.map((o) => o.value).sort();
            const themeKeys = Object.keys(Preferences.THEMES).sort();
            expect(optionValues).toEqual(themeKeys);
        });

        test('Preferences.THEMES has no old theme key', () => {
            for (const oldKey of OLD_THEME_KEYS) {
                expect(Preferences.THEMES).not.toHaveProperty(oldKey);
            }
        });

        test('no option is hidden or duplicated', () => {
            const values = defaultThemeSetting.options.map((o) => o.value);
            expect(new Set(values).size).toBe(values.length);
            for (const option of defaultThemeSetting.options) {
                expect(option.isHidden).toBeUndefined();
            }
        });
    });

    describe('AC2: Allowed Themes help text and placeholder', () => {
        test('help text names both new keys and no old key', () => {
            const descriptor = allowedThemesSetting.help_text as MessageDescriptor;
            expect(descriptor.id).toBe('admin.customization.allowedThemesDesc');
            const text = String(descriptor.defaultMessage);
            for (const key of NEW_THEME_KEYS) {
                expect(text).toContain(`\`${key}\``);
            }
            for (const key of OLD_THEME_KEYS) {
                expect(text).not.toMatch(new RegExp(`\\b${key}\\b`, 'i'));
            }
        });

        test('placeholder is an example of exactly the two new keys', () => {
            const descriptor = allowedThemesSetting.placeholder as MessageDescriptor;
            expect(descriptor.id).toBe('admin.customization.allowedThemesPlaceholder');
            expect(descriptor.defaultMessage).toBe('E.g.: "sticky_pigeon_light,sticky_pigeon_dark"');
        });

        test('placeholder example only lists valid Preferences.THEMES keys', () => {
            const descriptor = allowedThemesSetting.placeholder as MessageDescriptor;
            const match = (/"([^"]*)"/).exec(String(descriptor.defaultMessage));
            expect(match).not.toBeNull();
            const listed = match![1].split(',');
            expect(listed.length).toBeGreaterThan(0);
            for (const key of listed) {
                expect(Object.keys(Preferences.THEMES)).toContain(key);
            }
        });

        test('no string anywhere in the admin definition names an old theme key', () => {
            const strings = collectStrings(AdminDefinition, []);
            expect(strings.length).toBeGreaterThan(0);
            const offenders = strings.filter((s) => OLD_THEME_KEYS.some((key) => new RegExp(`\\b${key}\\b`, 'i').test(s)));
            expect(offenders).toEqual([]);
        });
    });

    describe('Rendering the Default Theme dropdown', () => {
        test('renders the two options in order with their English labels', () => {
            renderSettings([defaultThemeSetting], {ThemeSettings: {DefaultTheme: 'sticky_pigeon_light'}} as unknown as Partial<AdminConfig>);

            const select = screen.getByTestId('ThemeSettings.DefaultThemedropdown') as HTMLSelectElement;
            const options = Array.from(select.options);
            expect(options.map((o) => o.value)).toEqual(['sticky_pigeon_light', 'sticky_pigeon_dark']);
            expect(options.map((o) => o.textContent)).toEqual(['Sticky Pigeon Light', 'Sticky Pigeon Dark']);
            expect(select.value).toBe('sticky_pigeon_light');
        });

        test('a stored sticky_pigeon_dark is shown as selected', () => {
            const {ref} = renderSettings([defaultThemeSetting], {ThemeSettings: {DefaultTheme: 'sticky_pigeon_dark'}} as unknown as Partial<AdminConfig>);

            const select = screen.getByTestId('ThemeSettings.DefaultThemedropdown') as HTMLSelectElement;
            expect(select.value).toBe('sticky_pigeon_dark');
            expect(select.options[select.selectedIndex].textContent).toBe('Sticky Pigeon Dark');
            expect((ref.current!.state as Record<string, unknown>)['ThemeSettings.DefaultTheme']).toBe('sticky_pigeon_dark');
        });

        test('a missing DefaultTheme falls back to the first option', () => {
            renderSettings([defaultThemeSetting], {ThemeSettings: {}} as unknown as Partial<AdminConfig>);

            const select = screen.getByTestId('ThemeSettings.DefaultThemedropdown') as HTMLSelectElement;
            expect(select.value).toBe('sticky_pigeon_light');
        });

        // Edge: a server upgraded from a stock install keeps an old key ("denim"), and the
        // server-side default is "default". Neither matches an option. Document what the
        // console shows and what it would save.
        test.each(['denim', 'onyx', 'default', 'not_a_theme', ''])('a stored unmatched value %p is not blank: the browser shows the first option, but the console state keeps the stored value', (stored) => {
            const {ref} = renderSettings([defaultThemeSetting], {ThemeSettings: {DefaultTheme: stored}} as unknown as Partial<AdminConfig>);

            const select = screen.getByTestId('ThemeSettings.DefaultThemedropdown') as HTMLSelectElement;
            expect(select.options).toHaveLength(2);

            // No option is rendered for the stale value...
            expect(Array.from(select.options).map((o) => o.value)).not.toContain(stored);

            // ...so the select displays the first option rather than a blank entry.
            expect(select.selectedIndex).toBe(0);
            expect(select.options[select.selectedIndex].textContent).toBe('Sticky Pigeon Light');

            // The console state still holds the stale value: saving without touching the
            // dropdown writes it back unchanged.
            expect((ref.current!.state as Record<string, unknown>)['ThemeSettings.DefaultTheme']).toBe(stored);
        });

        test('choosing Sticky Pigeon Dark from a stale value updates the console state', async () => {
            const {ref} = renderSettings([defaultThemeSetting], {ThemeSettings: {DefaultTheme: 'denim'}} as unknown as Partial<AdminConfig>);

            const select = screen.getByTestId('ThemeSettings.DefaultThemedropdown') as HTMLSelectElement;
            expect(select).toBeEnabled();
            await userEvent.selectOptions(select, 'sticky_pigeon_dark');

            expect(select.value).toBe('sticky_pigeon_dark');
            expect((ref.current!.state as Record<string, unknown>)['ThemeSettings.DefaultTheme']).toBe('sticky_pigeon_dark');
        });
    });

    describe('Rendering the Allowed Themes field', () => {
        test('help text renders the new keys as code and the placeholder lists them', () => {
            const {container} = renderSettings(
                [allowedThemesSetting],
                {ThemeSettings: {EnableThemeSelection: true, AllowedThemes: []}} as unknown as Partial<AdminConfig>,
            );

            const codes = Array.from(container.querySelectorAll('code')).map((c) => c.textContent);
            expect(codes).toEqual(expect.arrayContaining(NEW_THEME_KEYS));
            for (const oldKey of OLD_THEME_KEYS) {
                expect(container.textContent).not.toMatch(new RegExp(`\\b${oldKey}\\b`, 'i'));
            }

            const input = container.querySelector('input#ThemeSettings\\.AllowedThemes') as HTMLInputElement;
            expect(input).not.toBeNull();
            expect(input.placeholder).toBe('E.g.: "sticky_pigeon_light,sticky_pigeon_dark"');
        });

        test('the connected component also renders the settings for a licensed server', () => {
            renderWithContext(
                <SchemaAdminSettings
                    {...DefaultProps}
                    config={{ThemeSettings: {EnableThemeSelection: true, AllowedThemes: [], DefaultTheme: 'sticky_pigeon_light'}} as unknown as Partial<AdminConfig>}
                    schema={{...customizationSchema, settings: [allowedThemesSetting, defaultThemeSetting]} as AdminDefinitionSubSectionSchema}
                    patchConfig={jest.fn()}
                />,
            );

            expect(screen.getByTestId('ThemeSettings.DefaultThemedropdown')).toBeInTheDocument();
            expect(screen.getByText('Sticky Pigeon Dark')).toBeInTheDocument();
        });
    });
});

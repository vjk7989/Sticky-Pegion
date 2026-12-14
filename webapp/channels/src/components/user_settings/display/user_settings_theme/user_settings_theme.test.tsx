// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useState} from 'react';
import type {ComponentProps} from 'react';

import {isDesktopApp} from '@mattermost/shared/utils/user_agent';

import {Preferences} from 'mattermost-redux/constants';

import {act, renderWithContext, screen, userEvent, waitFor, within} from 'tests/react_testing_utils';
import {applyTheme} from 'utils/utils';

import UserSettingsTheme from './user_settings_theme';

import ConnectedUserSettingsTheme from './index';

jest.mock('utils/utils', () => ({
    applyTheme: jest.fn(),
    toTitleCase: jest.fn(),
    a11yFocus: jest.fn(),
}));

jest.mock('@mattermost/shared/utils/user_agent', () => ({
    ...jest.requireActual('@mattermost/shared/utils/user_agent'),
    isDesktopApp: jest.fn(),
}));

describe('components/user_settings/display/user_settings_theme/user_settings_theme', () => {
    const requiredProps: ComponentProps<typeof UserSettingsTheme> = {
        theme: Preferences.THEMES.sticky_pigeon_light,
        manualTheme: Preferences.THEMES.sticky_pigeon_light,
        lightTheme: Preferences.THEMES.sticky_pigeon_light,
        darkTheme: Preferences.THEMES.sticky_pigeon_dark,
        savedLightTheme: Preferences.THEMES.sticky_pigeon_light,
        savedDarkTheme: Preferences.THEMES.sticky_pigeon_dark,
        syncEnabled: false,
        systemDarkMode: false,
        hasManualTheme: true,
        currentTeamId: 'teamId',
        currentUserId: 'userId',
        allowedThemeKeys: ['sticky_pigeon_light', 'sticky_pigeon_dark'],
        selected: false,
        updateSection: jest.fn(),
        setRequireConfirm: jest.fn(),
        actions: {
            saveTheme: jest.fn().mockResolvedValue({data: true}),
            deleteTeamSpecificThemes: jest.fn().mockResolvedValue({data: true}),
            saveSystemThemePreferences: jest.fn().mockResolvedValue({data: true}),
            notifySaveFailed: jest.fn(),
        },
        allowCustomThemes: true,
        showAllTeamsCheckbox: true,
        applyToAllTeams: true,
        areAllSectionsInactive: false,
    };

    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(isDesktopApp).mockReturnValue(false);
    });

    it('should saveTheme', async () => {
        const props = {
            ...requiredProps,
            selected: true,
        };

        renderWithContext(
            <UserSettingsTheme {...props}/>,
        );

        // Click the Save button to trigger submitTheme
        const saveButton = screen.getByText('Save');
        await userEvent.click(saveButton);

        await waitFor(() => {
            expect(requiredProps.setRequireConfirm).toHaveBeenCalledWith(false);
        });

        expect(requiredProps.updateSection).toHaveBeenCalledWith('');
        expect(requiredProps.actions.saveTheme).toHaveBeenCalled();
    });

    it('should show premade themes when custom themes are disabled', () => {
        const props = {
            ...requiredProps,
            selected: true,
            allowCustomThemes: false,
        };

        renderWithContext(
            <UserSettingsTheme {...props}/>,
        );

        // Premade theme chooser should still be rendered
        expect(screen.getByText('Save')).toBeInTheDocument();
        expect(screen.queryByLabelText('Premade themes')).not.toBeInTheDocument();
        expect(screen.queryByLabelText('Custom theme')).not.toBeInTheDocument();

        // The premade themes should be visible (theme thumbnails are rendered)
        const premadeThemes = document.querySelectorAll('.premade-themes');
        expect(premadeThemes.length).toBeGreaterThan(0);
    });

    it('should switch between premade and custom theme radios', async () => {
        const props = {
            ...requiredProps,
            selected: true,
        };

        renderWithContext(
            <UserSettingsTheme {...props}/>,
        );

        const premadeRadio = screen.getByLabelText('Premade themes');
        const customRadio = screen.getByLabelText('Custom theme');

        expect(premadeRadio).toBeChecked();
        expect(customRadio).not.toBeChecked();
        expect(document.querySelectorAll('.premade-themes').length).toBeGreaterThan(0);

        await userEvent.click(customRadio);

        expect(customRadio).toBeChecked();
        expect(premadeRadio).not.toBeChecked();
        expect(document.getElementById('customThemesSection')).toBeInTheDocument();
        expect(document.querySelectorAll('.premade-themes').length).toBe(0);

        await userEvent.click(premadeRadio);

        expect(premadeRadio).toBeChecked();
        expect(document.querySelectorAll('.premade-themes').length).toBeGreaterThan(0);
    });

    it('follows a remote switch between premade and custom themes in the open picker', () => {
        const props = {...requiredProps, selected: true, manualTheme: Preferences.THEMES.sticky_pigeon_dark};
        const {rerender} = renderWithContext(<UserSettingsTheme {...props}/>);
        expect(screen.getByLabelText('Premade themes')).toBeChecked();

        const customTheme = {...Preferences.THEMES.sticky_pigeon_dark, type: 'custom' as const, sidebarBg: '#aa0000'};
        rerender(
            <UserSettingsTheme
                {...props}
                manualTheme={customTheme}
            />,
        );
        expect(screen.getByLabelText('Custom theme')).toBeChecked();
        expect(document.getElementById('customThemesSection')).toBeInTheDocument();

        rerender(
            <UserSettingsTheme
                {...props}
                manualTheme={Preferences.THEMES.sticky_pigeon_dark}
            />,
        );
        expect(screen.getByLabelText('Premade themes')).toBeChecked();
        expect(screen.getByRole('button', {name: 'Sticky Pigeon Dark', pressed: true})).toBeVisible();
    });

    it('should deleteTeamSpecificThemes if applyToAllTeams is enabled', async () => {
        const props = {
            ...requiredProps,
            selected: true,
            actions: {
                ...requiredProps.actions,
                saveTheme: jest.fn().mockResolvedValue({data: true}),
                deleteTeamSpecificThemes: jest.fn().mockResolvedValue({data: true}),
                saveSystemThemePreferences: jest.fn(),
            },
        };

        renderWithContext(
            <UserSettingsTheme {...props}/>,
        );

        // The applyToAllTeams checkbox should be checked by default (from props)
        const checkbox = screen.getByRole('checkbox', {name: 'Apply new theme to all my teams'});
        expect(checkbox).toBeChecked();

        // Click Save to trigger submitTheme
        const saveButton = screen.getByText('Save');
        await userEvent.click(saveButton);

        await waitFor(() => {
            expect(props.actions.deleteTeamSpecificThemes).toHaveBeenCalled();
        });
    });

    const syncCheckbox = () => screen.getByRole('checkbox', {name: 'Sync with OS appearance'});
    const lightPicker = () => within(screen.getByRole('group', {name: 'Choose a light theme'}));
    const darkPicker = () => within(screen.getByRole('group', {name: 'Choose a dark theme'}));
    const presets = (idPrefix: string) => Array.from(
        document.getElementById(`${idPrefix}premadeThemesSection`)!.querySelectorAll('button'),
        (button) => button.getAttribute('aria-label'),
    );

    it('saves independent themes across teams and previews only the active scheme', async () => {
        renderWithContext(
            <UserSettingsTheme
                {...requiredProps}
                selected={true}
            />,
        );

        expect(syncCheckbox()).not.toBeChecked();
        expect(syncCheckbox()).toHaveAccessibleDescription(/Your operating system is currently set to light/);
        await userEvent.click(syncCheckbox());
        expect(applyTheme).toHaveBeenLastCalledWith(requiredProps.lightTheme, true);
        expect(screen.queryByRole('checkbox', {name: /all my teams/})).not.toBeInTheDocument();

        await userEvent.click(lightPicker().getByRole('button', {name: 'Sticky Pigeon Light'}));
        expect(applyTheme).toHaveBeenLastCalledWith(Preferences.THEMES.sticky_pigeon_light, true);
        jest.mocked(applyTheme).mockClear();
        await userEvent.click(darkPicker().getByRole('button', {name: 'Sticky Pigeon Dark'}));
        expect(applyTheme).not.toHaveBeenCalled();
        expect(lightPicker().getByRole('button', {name: 'Sticky Pigeon Light', pressed: true})).toBeVisible();
        expect(darkPicker().getByRole('button', {name: 'Sticky Pigeon Dark', pressed: true})).toBeVisible();
        expect(requiredProps.actions.saveSystemThemePreferences).not.toHaveBeenCalled();

        await userEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect(requiredProps.actions.saveSystemThemePreferences).toHaveBeenCalledWith({enabled: true, light: Preferences.THEMES.sticky_pigeon_light, dark: Preferences.THEMES.sticky_pigeon_dark});
        expect(requiredProps.actions.saveTheme).not.toHaveBeenCalled();
        expect(requiredProps.actions.deleteTeamSpecificThemes).not.toHaveBeenCalled();
    });

    it('keeps both custom pickers independently labelled and editable', async () => {
        const {container} = renderWithContext(
            <UserSettingsTheme
                {...requiredProps}
                selected={true}
                syncEnabled={true}
                systemDarkMode={true}
            />,
        );
        expect(syncCheckbox()).toHaveAccessibleDescription(/Your operating system is currently set to dark/);
        await userEvent.click(lightPicker().getByRole('radio', {name: 'Custom theme'}));
        expect(darkPicker().getByRole('radio', {name: 'Premade themes'})).toBeChecked();
        await userEvent.click(darkPicker().getByRole('radio', {name: 'Custom theme'}));
        expect(lightPicker().getByRole('radio', {name: 'Custom theme'})).toBeChecked();
        const ids = Array.from(container.querySelectorAll('[id]'), (node) => node.id);
        expect(new Set(ids).size).toBe(ids.length);

        await userEvent.click(lightPicker().getByRole('button', {name: /Center Channel Styles/}));
        await userEvent.selectOptions(lightPicker().getByRole('combobox', {name: 'Code Theme'}), 'monokai');
        expect(applyTheme).not.toHaveBeenCalled();
        await userEvent.click(darkPicker().getByRole('button', {name: /Center Channel Styles/}));
        await userEvent.selectOptions(darkPicker().getByRole('combobox', {name: 'Code Theme'}), 'github');
        const light = {...requiredProps.lightTheme, codeTheme: 'monokai', type: 'custom'};
        const dark = {...requiredProps.darkTheme, codeTheme: 'github', type: 'custom'};
        expect(applyTheme).toHaveBeenLastCalledWith(dark, true);
        await userEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect(requiredProps.actions.saveSystemThemePreferences).toHaveBeenCalledWith({enabled: true, light, dark});
    });

    it('respects disabled custom themes and the administrator’s allowed list in both pickers', () => {
        renderWithContext(
            <UserSettingsTheme
                {...requiredProps}
                selected={true}
                syncEnabled={true}
                allowCustomThemes={false}
            />,
            {entities: {general: {config: {AllowedThemes: 'sticky_pigeon_light,sticky_pigeon_dark'}}}},
        );
        for (const picker of [lightPicker(), darkPicker()]) {
            expect(picker.queryByRole('radio', {name: 'Custom theme'})).not.toBeInTheDocument();
            expect(picker.getAllByRole('button', {name: /Sticky Pigeon/})).toHaveLength(1);
        }
        expect(lightPicker().getByRole('button', {name: 'Sticky Pigeon Light'})).toBeVisible();
        expect(lightPicker().queryByRole('button', {name: 'Sticky Pigeon Dark'})).not.toBeInTheDocument();
        expect(darkPicker().getByRole('button', {name: 'Sticky Pigeon Dark'})).toBeVisible();
        expect(darkPicker().queryByRole('button', {name: 'Sticky Pigeon Light'})).not.toBeInTheDocument();
    });

    it('offers each scheme only its own presets', () => {
        renderWithContext(
            <UserSettingsTheme
                {...requiredProps}
                selected={true}
                syncEnabled={true}
            />,
        );

        expect(presets('light-')).toEqual(['Sticky Pigeon Light']);
        expect(presets('dark-')).toEqual(['Sticky Pigeon Dark']);
    });

    it('lists every allowed preset in the single picker shown when sync is off', () => {
        renderWithContext(
            <UserSettingsTheme
                {...requiredProps}
                selected={true}
            />,
        );
        expect(presets('')).toEqual(['Sticky Pigeon Light', 'Sticky Pigeon Dark']);
    });

    it('selects and previews an allowed fallback when a fresh account enables sync on a dark device', async () => {
        renderWithContext(
            <ConnectedUserSettingsTheme
                selected={true}
                areAllSectionsInactive={false}
                updateSection={jest.fn()}
                allowCustomThemes={false}
            />,
            {entities: {general: {systemDarkMode: true, config: {AllowedThemes: 'sticky_pigeon_light', AllowCustomThemes: 'false'}}}},
        );
        await userEvent.click(syncCheckbox());
        expect(applyTheme).toHaveBeenLastCalledWith(Preferences.THEMES.sticky_pigeon_light, true);
        for (const picker of [lightPicker(), darkPicker()]) {
            expect(picker.getByRole('button', {name: 'Sticky Pigeon Light', pressed: true})).toBeVisible();
            expect(picker.queryByRole('button', {name: 'Sticky Pigeon Dark'})).not.toBeInTheDocument();
        }
    });

    it('carries a dark manual theme into the dark slot when sync is turned on', async () => {
        const manual = {user_id: 'userId', category: 'theme', name: '', value: JSON.stringify(Preferences.THEMES.sticky_pigeon_dark)};
        renderWithContext(
            <ConnectedUserSettingsTheme
                selected={true}
                areAllSectionsInactive={false}
                updateSection={jest.fn()}
                allowCustomThemes={true}
            />,
            {entities: {preferences: {myPreferences: {'theme--': manual}}}},
        );
        await userEvent.click(syncCheckbox());
        expect(lightPicker().getByRole('button', {name: 'Sticky Pigeon Light', pressed: true})).toBeVisible();
        expect(darkPicker().getByRole('button', {name: 'Sticky Pigeon Dark', pressed: true})).toBeVisible();
        expect(lightPicker().queryByRole('button', {name: 'Sticky Pigeon Dark'})).not.toBeInTheDocument();
    });

    it('revalidates an active draft when the allowed built-ins change and keeps a valid edit in the other slot', async () => {
        const savedLightSlot = Preferences.THEMES.sticky_pigeon_dark;
        const savedDarkSlot = {...Preferences.THEMES.sticky_pigeon_dark, type: 'custom' as const, sidebarBg: '#123456'};
        const props = {...requiredProps, selected: true, syncEnabled: true, theme: savedLightSlot, lightTheme: savedLightSlot, savedLightTheme: savedLightSlot, darkTheme: savedDarkSlot, savedDarkTheme: savedDarkSlot};
        const {rerender, updateStoreState} = renderWithContext(<UserSettingsTheme {...props}/>);
        await userEvent.click(lightPicker().getByRole('button', {name: 'Sticky Pigeon Light'}));
        await userEvent.click(darkPicker().getByRole('radio', {name: 'Premade themes'}));
        await userEvent.click(darkPicker().getByRole('button', {name: 'Sticky Pigeon Dark'}));
        expect(applyTheme).toHaveBeenLastCalledWith(Preferences.THEMES.sticky_pigeon_light, true);

        updateStoreState({entities: {general: {config: {AllowedThemes: 'sticky_pigeon_dark'}}}});
        rerender(
            <UserSettingsTheme
                {...props}
                allowedThemeKeys={['sticky_pigeon_dark']}
                lightTheme={Preferences.THEMES.sticky_pigeon_dark}
            />,
        );
        expect(lightPicker().getByRole('alert')).toHaveTextContent(/no longer allows your selected light theme/);
        expect(lightPicker().queryByRole('button', {name: 'Sticky Pigeon Light'})).not.toBeInTheDocument();
        await waitFor(() => expect(applyTheme).toHaveBeenLastCalledWith(Preferences.THEMES.sticky_pigeon_dark, true));
        expect(darkPicker().getByRole('button', {name: 'Sticky Pigeon Dark', pressed: true})).toBeVisible();
        const save = screen.getByRole('button', {name: 'Save'});
        expect(save).toBeDisabled();
        await userEvent.click(save);
        expect(props.actions.saveSystemThemePreferences).not.toHaveBeenCalled();

        await userEvent.click(lightPicker().getByRole('button', {name: 'Sticky Pigeon Dark'}));
        expect(lightPicker().queryByRole('alert')).not.toBeInTheDocument();
        await userEvent.click(save);
        expect(props.actions.saveSystemThemePreferences).toHaveBeenCalledWith({enabled: true, dark: Preferences.THEMES.sticky_pigeon_dark});
    });

    it('requires a valid replacement for a revoked custom draft without writing an untouched slot', async () => {
        const savedDarkSlot = Preferences.THEMES.sticky_pigeon_light;
        const props = {...requiredProps, selected: true, syncEnabled: true, systemDarkMode: true, theme: savedDarkSlot, darkTheme: savedDarkSlot, savedDarkTheme: savedDarkSlot};
        const {rerender} = renderWithContext(<UserSettingsTheme {...props}/>);
        await userEvent.click(darkPicker().getByRole('radio', {name: 'Custom theme'}));
        await userEvent.click(darkPicker().getByRole('button', {name: /Center Channel Styles/}));
        await userEvent.selectOptions(darkPicker().getByRole('combobox', {name: 'Code Theme'}), 'github');
        expect(applyTheme).toHaveBeenLastCalledWith(expect.objectContaining({type: 'custom'}), true);

        rerender(
            <UserSettingsTheme
                {...props}
                allowCustomThemes={false}
            />,
        );
        expect(darkPicker().queryByRole('radio', {name: 'Custom theme'})).not.toBeInTheDocument();
        expect(darkPicker().getByRole('alert')).toHaveTextContent(/no longer allows your selected dark theme/);
        await waitFor(() => expect(applyTheme).toHaveBeenLastCalledWith(props.darkTheme, true));
        const save = screen.getByRole('button', {name: 'Save'});
        expect(save).toBeDisabled();
        await userEvent.click(darkPicker().getByRole('button', {name: 'Sticky Pigeon Dark'}));
        await userEvent.click(save);
        expect(props.actions.saveSystemThemePreferences).toHaveBeenCalledWith({enabled: true, dark: Preferences.THEMES.sticky_pigeon_dark});
    });

    it('returns to the manual team theme when disabling sync without rewriting any overrides', async () => {
        renderWithContext(
            <UserSettingsTheme
                {...requiredProps}
                selected={true}
                syncEnabled={true}
                theme={requiredProps.darkTheme}
                systemDarkMode={true}
                applyToAllTeams={false}
            />,
        );
        await userEvent.click(syncCheckbox());
        expect(screen.getByRole('checkbox', {name: /all my teams/})).not.toBeChecked();
        expect(applyTheme).toHaveBeenLastCalledWith(requiredProps.manualTheme, true);
        await userEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect(requiredProps.actions.saveSystemThemePreferences).toHaveBeenCalledWith({enabled: false});
        expect(requiredProps.actions.saveTheme).not.toHaveBeenCalled();
        expect(requiredProps.actions.deleteTeamSpecificThemes).not.toHaveBeenCalled();
    });

    it.each([
        ['dark', true, 'darkTheme'],
        ['light', false, 'lightTheme'],
    ] as const)('keeps the %s theme on screen when sync is disabled with nothing saved to restore', async (name, systemDarkMode, slot) => {
        const props = {...requiredProps, selected: true, syncEnabled: true, hasManualTheme: false, systemDarkMode, theme: requiredProps[slot], manualTheme: Preferences.THEMES[systemDarkMode ? 'sticky_pigeon_light' : 'sticky_pigeon_dark']};
        renderWithContext(<UserSettingsTheme {...props}/>);

        await userEvent.click(syncCheckbox());
        expect(applyTheme).toHaveBeenLastCalledWith(props[slot], true);
        expect(screen.getByRole('button', {name: props[slot].type!, pressed: true})).toBeVisible();

        await userEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect(props.actions.saveSystemThemePreferences).toHaveBeenCalledWith({enabled: false, manual: props[slot], teamId: ''});
        expect(props.actions.saveTheme).not.toHaveBeenCalled();
    });

    it('leaves the manual theme untouched when sync is only toggled within the editor', async () => {
        const props = {...requiredProps, selected: true, hasManualTheme: false, systemDarkMode: true};
        renderWithContext(<UserSettingsTheme {...props}/>);

        await userEvent.click(syncCheckbox());
        await userEvent.click(syncCheckbox());
        expect(applyTheme).toHaveBeenLastCalledWith(props.manualTheme, false);
        expect(screen.getByRole('button', {name: 'Sticky Pigeon Light', pressed: true})).toBeVisible();
        expect(props.setRequireConfirm).toHaveBeenLastCalledWith(false);
    });

    it('summarizes the saved selection while the section is collapsed', () => {
        const {rerender} = renderWithContext(<UserSettingsTheme {...requiredProps}/>);
        expect(screen.getByText('Sticky Pigeon Light')).toBeVisible();

        rerender(
            <UserSettingsTheme
                {...requiredProps}
                syncEnabled={true}
            />,
        );
        expect(screen.getByText('Sync with OS: Sticky Pigeon Light (light), Sticky Pigeon Dark (dark)')).toBeVisible();

        rerender(
            <UserSettingsTheme
                {...requiredProps}
                manualTheme={{...Preferences.THEMES.sticky_pigeon_light, type: 'custom'}}
            />,
        );
        expect(screen.getByText('Custom Theme')).toBeVisible();
    });

    it('follows remote changes to the previewed manual theme until the user edits it', async () => {
        const props = {...requiredProps, selected: true, syncEnabled: true, systemDarkMode: true, theme: requiredProps.darkTheme};
        const {rerender} = renderWithContext(<UserSettingsTheme {...props}/>);
        await userEvent.click(syncCheckbox());
        expect(applyTheme).toHaveBeenLastCalledWith(props.manualTheme, true);

        const updated = {...props, manualTheme: Preferences.THEMES.sticky_pigeon_light};
        rerender(<UserSettingsTheme {...updated}/>);
        expect(screen.getByRole('button', {name: 'Sticky Pigeon Light', pressed: true})).toBeVisible();
        await waitFor(() => expect(applyTheme).toHaveBeenLastCalledWith(updated.manualTheme, true));

        jest.mocked(applyTheme).mockClear();
        const inactiveUpdate = {...updated, lightTheme: Preferences.THEMES.sticky_pigeon_dark, savedLightTheme: Preferences.THEMES.sticky_pigeon_dark};
        rerender(<UserSettingsTheme {...inactiveUpdate}/>);
        await new Promise(requestAnimationFrame);
        expect(applyTheme).not.toHaveBeenCalled();

        await userEvent.click(screen.getByRole('button', {name: 'Sticky Pigeon Dark'}));
        expect(applyTheme).toHaveBeenLastCalledWith(Preferences.THEMES.sticky_pigeon_dark, true);
        jest.mocked(applyTheme).mockClear();
        rerender(
            <UserSettingsTheme
                {...inactiveUpdate}
                manualTheme={props.manualTheme}
            />,
        );
        await new Promise(requestAnimationFrame);
        expect(screen.getByRole('button', {name: 'Sticky Pigeon Dark', pressed: true})).toBeVisible();
        expect(applyTheme).not.toHaveBeenCalled();
    });

    it('saves an explicitly changed global manual theme together with disabling sync', async () => {
        renderWithContext(
            <UserSettingsTheme
                {...requiredProps}
                manualTheme={Preferences.THEMES.sticky_pigeon_dark}
                selected={true}
                syncEnabled={true}
            />,
        );
        await userEvent.click(syncCheckbox());
        await userEvent.click(screen.getByRole('button', {name: 'Sticky Pigeon Light'}));
        await userEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect(requiredProps.actions.saveSystemThemePreferences).toHaveBeenCalledWith({enabled: false, manual: Preferences.THEMES.sticky_pigeon_light, teamId: ''});
        expect(requiredProps.actions.saveTheme).not.toHaveBeenCalled();
        await waitFor(() => expect(requiredProps.actions.deleteTeamSpecificThemes).toHaveBeenCalledTimes(1));
    });

    it.each([true, false])('saves a scope-only change to all teams: %s when disabling sync', async (allTeams) => {
        renderWithContext(
            <UserSettingsTheme
                {...requiredProps}
                selected={true}
                syncEnabled={true}
                applyToAllTeams={!allTeams}
            />,
        );
        await userEvent.click(syncCheckbox());
        await userEvent.click(screen.getByRole('checkbox', {name: /all my teams/}));
        await userEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect(requiredProps.actions.saveSystemThemePreferences).toHaveBeenCalledWith({
            enabled: false,
            manual: requiredProps.manualTheme,
            teamId: allTeams ? '' : requiredProps.currentTeamId,
        });
        expect(requiredProps.actions.deleteTeamSpecificThemes).toHaveBeenCalledTimes(allTeams ? 1 : 0);
    });

    it('does not write or delete a team override when disabling sync fails', async () => {
        const save = jest.fn().mockResolvedValue({error: new Error('offline')});
        renderWithContext(
            <UserSettingsTheme
                {...requiredProps}
                manualTheme={Preferences.THEMES.sticky_pigeon_dark}
                selected={true}
                syncEnabled={true}
                applyToAllTeams={false}
                theme={requiredProps.lightTheme}
                actions={{...requiredProps.actions, saveSystemThemePreferences: save}}
            />,
        );
        await userEvent.click(syncCheckbox());
        await userEvent.click(screen.getByRole('button', {name: 'Sticky Pigeon Light'}));
        await userEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect(screen.getByText('Could not save your theme settings. Try again.')).toBeVisible();
        expect(save).toHaveBeenCalledWith({enabled: false, manual: Preferences.THEMES.sticky_pigeon_light, teamId: 'teamId'});
        expect(applyTheme).toHaveBeenLastCalledWith(requiredProps.lightTheme, true);
        expect(requiredProps.actions.saveTheme).not.toHaveBeenCalled();
        expect(requiredProps.actions.deleteTeamSpecificThemes).not.toHaveBeenCalled();
    });

    it('restores the latest effective theme on cancel and on close', async () => {
        const darkSlot = Preferences.THEMES.sticky_pigeon_light;
        function Settings({dark}: {dark: boolean}) {
            const [selected, setSelected] = useState(true);
            return (
                <UserSettingsTheme
                    {...requiredProps}
                    darkTheme={darkSlot}
                    savedDarkTheme={darkSlot}
                    syncEnabled={true}
                    theme={dark ? darkSlot : requiredProps.lightTheme}
                    systemDarkMode={dark}
                    selected={selected}
                    updateSection={(section) => setSelected(section === 'theme')}
                />
            );
        }

        const {rerender, unmount} = renderWithContext(<Settings dark={false}/>);
        await userEvent.click(darkPicker().getByRole('button', {name: 'Sticky Pigeon Dark'}));
        rerender(<Settings dark={true}/>);
        await waitFor(() => expect(applyTheme).toHaveBeenLastCalledWith(Preferences.THEMES.sticky_pigeon_dark, true));

        await userEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(applyTheme).toHaveBeenLastCalledWith(darkSlot, true);
        await userEvent.click(screen.getByRole('button', {name: /Edit/}));
        expect(darkPicker().queryByRole('button', {pressed: true})).not.toBeInTheDocument();
        await userEvent.click(syncCheckbox());
        unmount();
        expect(applyTheme).toHaveBeenLastCalledWith(darkSlot, true);
        expect(requiredProps.actions.saveSystemThemePreferences).not.toHaveBeenCalled();
        expect(requiredProps.actions.saveTheme).not.toHaveBeenCalled();
        expect(requiredProps.actions.deleteTeamSpecificThemes).not.toHaveBeenCalled();
    });

    it.each([
        ['close section', true],
        ['unmount', true],
        ['unmount', false],
    ] as const)('finishes a submitted all-teams save after %s only on success: %s', async (exit, succeeds) => {
        let finishSave!: (result: {data: true} | {error: Error}) => void;
        const save = jest.fn(() => new Promise<{data: true} | {error: Error}>((resolve) => {
            finishSave = resolve;
        }));
        const props = {...requiredProps, syncEnabled: true, applyToAllTeams: false, actions: {...requiredProps.actions, saveSystemThemePreferences: save}};
        const {rerender, unmount} = renderWithContext(
            <UserSettingsTheme
                {...props}
                selected={true}
            />,
        );
        await userEvent.click(syncCheckbox());
        await userEvent.click(screen.getByRole('checkbox', {name: /all my teams/}));
        expect(props.setRequireConfirm).toHaveBeenLastCalledWith(true);
        await userEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect(save).toHaveBeenCalledWith({enabled: false, manual: props.manualTheme, teamId: ''});
        expect(props.setRequireConfirm).toHaveBeenLastCalledWith(false);
        expect(screen.getByRole('button', {name: 'Cancel'})).toBeDisabled();
        jest.mocked(props.setRequireConfirm!).mockClear();
        rerender(
            <UserSettingsTheme
                {...props}
                selected={true}
                syncEnabled={false}
                applyToAllTeams={true}
            />,
        );
        rerender(
            <UserSettingsTheme
                {...props}
                selected={true}
            />,
        );
        expect(props.setRequireConfirm).not.toHaveBeenCalled();
        if (exit === 'close section') {
            rerender(
                <UserSettingsTheme
                    {...props}
                    selected={false}
                />,
            );
        } else {
            unmount();
        }
        await act(async () => finishSave(succeeds ? {data: true} : {error: new Error('offline')}));
        if (succeeds) {
            expect(props.actions.deleteTeamSpecificThemes).toHaveBeenCalledWith(props.currentUserId);
            expect(props.actions.notifySaveFailed).not.toHaveBeenCalled();
        } else {
            expect(props.actions.deleteTeamSpecificThemes).not.toHaveBeenCalled();
            expect(props.actions.notifySaveFailed).toHaveBeenCalledWith(props.currentUserId);
        }
        expect(props.updateSection).not.toHaveBeenCalled();
    });

    it('saves only edited slots and reapplies the draft when the persisted palette changes', async () => {
        const darkPalette = Preferences.THEMES.sticky_pigeon_dark;
        const changedPalette = {...darkPalette, type: 'custom' as const, sidebarBg: '#123456'};
        const props = {...requiredProps, selected: true, syncEnabled: true, theme: darkPalette, lightTheme: darkPalette, savedLightTheme: darkPalette};
        const {rerender, unmount} = renderWithContext(<UserSettingsTheme {...props}/>);
        await userEvent.click(lightPicker().getByRole('button', {name: 'Sticky Pigeon Light'}));
        jest.mocked(applyTheme).mockClear();
        rerender(
            <UserSettingsTheme
                {...props}
                theme={changedPalette}
                lightTheme={changedPalette}
                darkTheme={Preferences.THEMES.sticky_pigeon_dark}
            />,
        );
        await waitFor(() => expect(applyTheme).toHaveBeenLastCalledWith(Preferences.THEMES.sticky_pigeon_light, true));
        expect(darkPicker().getByRole('button', {name: 'Sticky Pigeon Dark', pressed: true})).toBeVisible();
        await userEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect(props.actions.saveSystemThemePreferences).toHaveBeenCalledWith({enabled: true, light: Preferences.THEMES.sticky_pigeon_light});
        unmount();
        expect(applyTheme).toHaveBeenLastCalledWith(changedPalette, true);
    });

    it('recalculates the discard prompt for changes to the saved mode and to an inactive slot', async () => {
        const props = {...requiredProps, selected: true, systemDarkMode: true, lightTheme: Preferences.THEMES.sticky_pigeon_dark, savedLightTheme: Preferences.THEMES.sticky_pigeon_dark};
        const {rerender} = renderWithContext(<UserSettingsTheme {...props}/>);
        await userEvent.click(syncCheckbox());
        await userEvent.click(lightPicker().getByRole('button', {name: 'Sticky Pigeon Light'}));
        await userEvent.click(syncCheckbox());
        expect(props.setRequireConfirm).toHaveBeenLastCalledWith(false);

        const synced = {...props, syncEnabled: true, theme: props.darkTheme};
        rerender(<UserSettingsTheme {...synced}/>);
        expect(lightPicker().getByRole('button', {name: 'Sticky Pigeon Light', pressed: true})).toBeVisible();
        expect(props.setRequireConfirm).toHaveBeenLastCalledWith(true);
        rerender(
            <UserSettingsTheme
                {...synced}
                lightTheme={Preferences.THEMES.sticky_pigeon_light}
                savedLightTheme={Preferences.THEMES.sticky_pigeon_light}
            />,
        );
        expect(props.setRequireConfirm).toHaveBeenLastCalledWith(false);
        rerender(<UserSettingsTheme {...synced}/>);
        expect(props.setRequireConfirm).toHaveBeenLastCalledWith(true);
    });

    it('releases the desktop pin on opt-in, follows the resulting scheme change, and restores manual mode on close', async () => {
        jest.mocked(isDesktopApp).mockReturnValue(true);

        // A light slot may contain a dark palette: applying it must not pin the media query back to dark.
        const props = {...requiredProps, selected: true, systemDarkMode: true, lightTheme: Preferences.THEMES.sticky_pigeon_dark, savedLightTheme: Preferences.THEMES.sticky_pigeon_dark};
        const {rerender, unmount} = renderWithContext(<UserSettingsTheme {...props}/>);
        expect(syncCheckbox()).not.toHaveAccessibleDescription(/currently set to/);
        await userEvent.click(syncCheckbox());
        expect(applyTheme).toHaveBeenLastCalledWith(props.darkTheme, true);
        rerender(
            <UserSettingsTheme
                {...props}
                systemDarkMode={false}
            />,
        );
        await waitFor(() => expect(applyTheme).toHaveBeenLastCalledWith(Preferences.THEMES.sticky_pigeon_dark, true));
        expect(syncCheckbox()).toHaveAccessibleDescription(/currently set to light/);

        await userEvent.click(lightPicker().getByRole('button', {name: 'Sticky Pigeon Light'}));
        expect(applyTheme).toHaveBeenLastCalledWith(Preferences.THEMES.sticky_pigeon_light, true);
        expect(jest.mocked(applyTheme).mock.calls.every(([, system]) => system)).toBe(true);
        unmount();
        expect(applyTheme).toHaveBeenLastCalledWith(props.theme, false);
    });

    it('restores the effective theme on save failure and lets the user retry', async () => {
        const save = jest.fn().mockResolvedValueOnce({error: new Error('offline')}).mockResolvedValue({data: true});
        renderWithContext(
            <UserSettingsTheme
                {...requiredProps}
                selected={true}
                actions={{...requiredProps.actions, saveSystemThemePreferences: save}}
            />,
        );
        await userEvent.click(syncCheckbox());
        await userEvent.click(lightPicker().getByRole('button', {name: 'Sticky Pigeon Light'}));
        await userEvent.click(screen.getByRole('button', {name: 'Save'}));
        expect(screen.getByText('Could not save your theme settings. Try again.')).toBeVisible();
        expect(applyTheme).toHaveBeenLastCalledWith(requiredProps.theme, false);
        expect(requiredProps.setRequireConfirm).toHaveBeenLastCalledWith(true);
        expect(requiredProps.actions.deleteTeamSpecificThemes).not.toHaveBeenCalled();
        expect(requiredProps.updateSection).not.toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', {name: 'Save'}));

        // Turning sync on saves the whole pair shown.
        expect(save).toHaveBeenLastCalledWith({enabled: true, light: Preferences.THEMES.sticky_pigeon_light, dark: Preferences.THEMES.sticky_pigeon_dark});
        expect(requiredProps.updateSection).toHaveBeenCalledWith('');
        expect(requiredProps.setRequireConfirm).toHaveBeenLastCalledWith(false);
    });
});

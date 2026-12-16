// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for 3b.7.17: the auth footer reads "© {year} Sticky Pigeon" with the current year (across a
// year rollover), no Mattermost text renders in it, the Ask-the-community help text drops "Mattermost"
// while keeping its description, and about.copyright is unchanged (AGPL §5(d)).

import fs from 'fs';
import path from 'path';

import React from 'react';

import {act, renderWithContext, screen} from 'tests/react_testing_utils';

import Footer from './footer';

const SRC = path.resolve(__dirname, '../..');
const EN = JSON.parse(fs.readFileSync(path.join(SRC, 'i18n', 'en.json'), 'utf8')) as Record<string, {defaultMessage: string; description: string}>;

const ALL_LINKS = {
    AboutLink: 'https://about.example/',
    PrivacyPolicyLink: 'https://privacy.example/',
    TermsOfServiceLink: 'https://terms.example/',
    HelpLink: 'https://help.example/',
};

const stateWith = (config: Record<string, string>) => ({entities: {general: {config}}});

describe('3b.7.17 AC: footer copyright', () => {
    afterEach(() => {
        jest.useRealTimers();
        document.cookie = 'MMEMBED=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    });

    test('reads exactly "© {current year} Sticky Pigeon"', () => {
        renderWithContext(<Footer/>, stateWith({}));
        expect(screen.getByTestId('footer-copyright').textContent).toBe(`© ${new Date().getFullYear()} Sticky Pigeon`);
    });

    test('31 Dec 23:59:59 local shows that year', () => {
        jest.useFakeTimers({now: new Date(2026, 11, 31, 23, 59, 59)});
        renderWithContext(<Footer/>, stateWith({}));
        expect(screen.getByTestId('footer-copyright').textContent).toBe('© 2026 Sticky Pigeon');
    });

    test('1 Jan 00:00:00 local shows the new year', () => {
        jest.useFakeTimers({now: new Date(2027, 0, 1, 0, 0, 0)});
        renderWithContext(<Footer/>, stateWith({}));
        expect(screen.getByTestId('footer-copyright').textContent).toBe('© 2027 Sticky Pigeon');
    });

    test('rollover while mounted: a re-render after midnight picks up the new year', () => {
        jest.useFakeTimers({now: new Date(2026, 11, 31, 23, 59, 59)});
        const {rerender} = renderWithContext(<Footer/>, stateWith({}));
        expect(screen.getByTestId('footer-copyright')).toHaveTextContent('© 2026 Sticky Pigeon');

        act(() => {
            jest.setSystemTime(new Date(2027, 0, 1, 0, 0, 1));
        });
        rerender(<Footer/>);
        expect(screen.getByTestId('footer-copyright')).toHaveTextContent('© 2027 Sticky Pigeon');
    });

    test('far-future year (4 digits boundary) renders verbatim', () => {
        jest.useFakeTimers({now: new Date(9999, 11, 31, 12, 0, 0)});
        renderWithContext(<Footer/>, stateWith({}));
        expect(screen.getByTestId('footer-copyright').textContent).toBe('© 9999 Sticky Pigeon');
    });
});

describe('3b.7.17 edge: no Mattermost text in the rendered footer', () => {
    afterEach(() => {
        document.cookie = 'MMEMBED=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
    });

    test('with no links configured', () => {
        renderWithContext(<Footer/>, stateWith({}));
        const footer = screen.getByTestId('hfroute-footer');
        expect(footer).not.toHaveTextContent(/mattermost/i);
        expect(footer.textContent).not.toMatch(/Inc\./);
        expect(footer.querySelectorAll('a')).toHaveLength(0);
    });

    test('with every link configured', () => {
        renderWithContext(<Footer/>, stateWith(ALL_LINKS));
        const footer = screen.getByTestId('hfroute-footer');
        expect(footer).not.toHaveTextContent(/mattermost/i);
        expect(screen.getByText('About')).toBeInTheDocument();
        expect(screen.getByText('Privacy Policy')).toBeInTheDocument();
        expect(screen.getByText('Terms')).toBeInTheDocument();
        expect(screen.getByText('Help')).toBeInTheDocument();
        expect(footer.querySelectorAll('a')).toHaveLength(4);
    });

    test('empty-string links are treated as absent', () => {
        renderWithContext(<Footer/>, stateWith({AboutLink: '', PrivacyPolicyLink: '', TermsOfServiceLink: '', HelpLink: ''}));
        expect(screen.getByTestId('hfroute-footer').querySelectorAll('a')).toHaveLength(0);
        expect(screen.getByTestId('footer-copyright')).toBeInTheDocument();
    });

    test('MMEMBED=1 cookie still hides the whole footer', () => {
        document.cookie = 'MMEMBED=1';
        renderWithContext(<Footer/>, stateWith(ALL_LINKS));
        expect(screen.queryByTestId('hfroute-footer')).not.toBeInTheDocument();
        expect(screen.queryByText(/Sticky Pigeon/)).not.toBeInTheDocument();
    });

    test('footer.tsx source has no Mattermost copyright string', () => {
        const src = fs.readFileSync(path.join(__dirname, 'footer.tsx'), 'utf8');
        expect(src).not.toMatch(/Mattermost Inc/);
        expect(src).toMatch(/Sticky Pigeon/);
    });
});

describe('3b.7.17 AC: Ask-the-community help text', () => {
    const ID = 'admin.support.enableAskCommunityDesc';

    test('en.json text has no "Mattermost" and keeps a non-empty description', () => {
        expect(EN).toHaveProperty([ID]);
        expect(EN[ID].defaultMessage).not.toMatch(/mattermost/i);
        expect(EN[ID].defaultMessage).toMatch(/join the community to ask questions/);
        expect(typeof EN[ID].description).toBe('string');
        expect(EN[ID].description.trim().length).toBeGreaterThan(0);
    });

    test('admin_definition defaultMessage matches en.json and has no "Mattermost"', () => {
        const def = fs.readFileSync(path.join(SRC, 'components', 'admin_console', 'admin_definition.tsx'), 'utf8');
        const m = new RegExp(`id:\\s*'${ID.replace(/\./g, '\\.')}',\\s*defaultMessage:\\s*'((?:[^'\\\\]|\\\\.)*)'`).exec(def);
        expect(m).not.toBeNull();
        expect(m![1]).not.toMatch(/mattermost/i);
        expect(m![1]).toBe(EN[ID].defaultMessage);
    });
});

describe('3b.7.17 AC: about.copyright unchanged (AGPL §5(d))', () => {
    test('still exists, credits Mattermost, Inc. and keeps {currentYear}', () => {
        expect(EN).toHaveProperty(['about.copyright']);
        expect(EN['about.copyright'].defaultMessage).toBe('Copyright 2015 - {currentYear} Mattermost, Inc. All rights reserved');
        expect(EN['about.copyright'].description.trim().length).toBeGreaterThan(0);
    });

    test('the About dialogs still reference about.copyright', () => {
        for (const f of [
            'components/about_build_modal/about_build_modal.tsx',
            'components/about_build_modal/about_build_modal_cloud/about_build_modal_cloud.tsx',
        ]) {
            expect(fs.readFileSync(path.join(SRC, f), 'utf8')).toMatch(/id='about\.copyright'/);
        }
    });
});

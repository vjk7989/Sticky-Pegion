// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import React from 'react';

import * as UserAgent from '@mattermost/shared/utils/user_agent';

import BrowserStore from 'stores/browser_store';

import {fireEvent, renderWithContext, screen} from 'tests/react_testing_utils';
import {navigateTo} from 'utils/browser_utils';

import LinkingLandingPage from './linking_landing_page';

import ConnectedLinkingLandingPage from './index';

jest.mock('utils/browser_utils', () => ({
    ...jest.requireActual('utils/browser_utils'),
    navigateTo: jest.fn(),
}));

jest.mock('@mattermost/shared/utils/user_agent', () => ({
    ...jest.requireActual('@mattermost/shared/utils/user_agent'),
    isMobile: jest.fn(() => false),
    isIos: jest.fn(() => false),
    isAndroid: jest.fn(() => false),
}));

const siteUrl = 'http://localhost:8065';
const landingPath = '/landing#/team-name/channels/town-square';
const redirectUrl = `${siteUrl}/team-name/channels/town-square`;
const nativeUrl = 'mattermost://localhost:8065/team-name/channels/town-square';

type Platform = 'desktop' | 'ios' | 'android';

function setPlatform(platform: Platform) {
    jest.mocked(UserAgent.isMobile).mockReturnValue(platform !== 'desktop');
    jest.mocked(UserAgent.isIos).mockReturnValue(platform === 'ios');
    jest.mocked(UserAgent.isAndroid).mockReturnValue(platform === 'android');
}

// Collects every visible text node; hrefs/src attributes are not text and are excluded.
function visibleText(container: HTMLElement) {
    return container.textContent ?? '';
}

// jsdom does not implement navigation; stop anchor default actions so clicks stay in-page.
function preventNavigation(e: Event) {
    e.preventDefault();
}

describe('components/LinkingLandingPage rebrand (A2-c)', () => {
    const baseProps = {
        desktopAppLink: 'https://example.com/download/',
        iosAppLink: 'https://example.com/ios',
        androidAppLink: 'https://example.com/android',
        siteUrl,
        enableCustomBrand: false,
        enableDesktopLandingPage: true,
    };

    beforeEach(() => {
        window.history.replaceState(null, '', landingPath);
        setPlatform('desktop');
        document.addEventListener('click', preventNavigation);
    });

    afterEach(() => {
        document.removeEventListener('click', preventNavigation);
        window.history.replaceState(null, '', '/');
        localStorage.clear();
        jest.mocked(navigateTo).mockClear();
    });

    describe('AC1: get-app logo is the images/logo.png wordmark', () => {
        test('the component imports images/logo.png and no longer imports images/logo.svg', () => {
            // The jest moduleNameMapper maps every image to the same stub, so the import path is asserted from source.
            const source = fs.readFileSync(path.join(__dirname, 'linking_landing_page.tsx'), 'utf8');

            expect(source).toMatch(/import\s+\w+\s+from\s+'images\/logo\.png';/);
            expect(source).not.toMatch(/'images\/logo\.svg'/);
        });

        test('the logo.png asset exists on disk', () => {
            expect(fs.existsSync(path.join(__dirname, '..', '..', 'images', 'logo.png'))).toBe(true);
        });

        test('renders the default header logo img with the image stub when custom brand is off', () => {
            const {container} = renderWithContext(<LinkingLandingPage {...baseProps}/>);

            const logo = container.querySelector('img.get-app__logo');
            expect(logo).toBeInTheDocument();
            expect(logo).toHaveAttribute('src', 'test-file-stub');
        });

        test('keeps the default logo when custom brand is on but no brand image url is set', () => {
            const {container} = renderWithContext(
                <LinkingLandingPage
                    {...baseProps}
                    enableCustomBrand={true}
                    siteName='Acme'
                />,
            );

            expect(container.querySelector('img.get-app__logo')).toBeInTheDocument();
            expect(container.querySelector('.get-app__custom-site-name')).not.toBeInTheDocument();
        });

        test('replaces the default logo with the custom brand image and site name', () => {
            const {container} = renderWithContext(
                <LinkingLandingPage
                    {...baseProps}
                    enableCustomBrand={true}
                    brandImageUrl='/api/v4/brand/image'
                    siteName='Acme'
                />,
            );

            expect(container.querySelector('img.get-app__logo')).not.toBeInTheDocument();
            expect(container.querySelector('img.get-app__custom-logo')).toHaveAttribute('src', '/api/v4/brand/image');
            expect(container.querySelector('.get-app__custom-site-name')).toHaveTextContent('Acme');
        });
    });

    describe('AC2: site name fallback is "Sticky Pigeon"', () => {
        test.each([
            ['undefined', undefined],
            ['empty string', ''],
        ])('desktop landing page with SiteName %s shows Sticky Pigeon and never Mattermost', (_, siteName) => {
            const {container} = renderWithContext(
                <LinkingLandingPage
                    {...baseProps}
                    siteName={siteName}
                />,
            );

            expect(screen.getByText(/You can view\s+Sticky Pigeon in the desktop app or continue in your web browser\./)).toBeVisible();
            expect(screen.queryByText(/in the mobile app/)).not.toBeInTheDocument();
            expect(visibleText(container)).not.toMatch(/Mattermost/i);
        });

        test.each<Platform>(['ios', 'android'])('mobile landing page (%s) with SiteName unset shows the mobile sentence with Sticky Pigeon', (platform) => {
            setPlatform(platform);

            const {container} = renderWithContext(<LinkingLandingPage {...baseProps}/>);

            expect(screen.getByText(/You can view\s+Sticky Pigeon in the mobile app or continue in your web browser\./)).toBeVisible();
            expect(screen.queryByText(/in the desktop app/)).not.toBeInTheDocument();
            expect(screen.getByRole('link', {name: 'View in App'})).toBeVisible();
            expect(screen.getByText("Don't have the Mobile App?")).toBeInTheDocument();
            expect(visibleText(container)).not.toMatch(/Mattermost/i);
        });

        test('desktop landing page shows desktop-specific button and download text', () => {
            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            expect(screen.getByRole('link', {name: 'View in Desktop App'})).toBeVisible();
            expect(screen.getByText("Don't have the Desktop App?")).toBeInTheDocument();
            expect(screen.getByRole('link', {name: 'Download the app now.'})).toHaveAttribute('href', baseProps.desktopAppLink);
        });

        test.each([
            ['ios', 'https://example.com/ios'],
            ['android', 'https://example.com/android'],
        ] as Array<[Platform, string]>)('download link on %s points to the platform store link', (platform, link) => {
            setPlatform(platform);

            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            expect(screen.getByRole('link', {name: 'Download the app now.'})).toHaveAttribute('href', link);
        });

        test('with custom brand on, the sentence omits the product name entirely', () => {
            const {container} = renderWithContext(
                <LinkingLandingPage
                    {...baseProps}
                    enableCustomBrand={true}
                    siteName='Acme'
                />,
            );

            expect(screen.getByText(/You can view\s+in the desktop app/)).toBeVisible();
            expect(visibleText(container)).not.toMatch(/Sticky Pigeon|Mattermost/);
        });

        test('redirect page (app preference stored) with custom brand off says "Opening link in Sticky Pigeon..."', () => {
            BrowserStore.setLandingPreferenceToMattermostApp(siteUrl);

            const {container} = renderWithContext(<LinkingLandingPage {...baseProps}/>);

            expect(screen.getByText('Opening link in Sticky Pigeon...')).toBeVisible();
            expect(visibleText(container)).not.toMatch(/Mattermost/i);
        });

        test.each([
            ['undefined', undefined],
            ['empty string', ''],
        ])('redirect page with custom brand on and SiteName %s falls back to Sticky Pigeon', (_, siteName) => {
            BrowserStore.setLandingPreferenceToMattermostApp(siteUrl);

            const {container} = renderWithContext(
                <LinkingLandingPage
                    {...baseProps}
                    enableCustomBrand={true}
                    siteName={siteName}
                />,
            );

            expect(screen.getByText('Opening link in Sticky Pigeon...')).toBeVisible();
            expect(visibleText(container)).not.toMatch(/Mattermost/i);
        });

        test('redirect page with custom brand on uses the custom SiteName', () => {
            BrowserStore.setLandingPreferenceToMattermostApp(siteUrl);

            const {container} = renderWithContext(
                <LinkingLandingPage
                    {...baseProps}
                    enableCustomBrand={true}
                    siteName='Acme Chat'
                />,
            );

            expect(screen.getByText('Opening link in Acme Chat...')).toBeVisible();
            expect(visibleText(container)).not.toMatch(/Sticky Pigeon|Mattermost/);
        });

        test('redirect page on mobile shows the mobile download text and no Mattermost text', () => {
            setPlatform('android');
            BrowserStore.setLandingPreferenceToMattermostApp(siteUrl);

            const {container} = renderWithContext(<LinkingLandingPage {...baseProps}/>);

            expect(screen.getByText('Opening link in Sticky Pigeon...')).toBeVisible();

            // On the redirect page this text shares a div with other text nodes, so match on the container text.
            expect(visibleText(container)).toContain("Don't have the Mobile App?");
            expect(visibleText(container)).not.toMatch(/Mattermost/i);
        });

        test('connected page with SiteName unset in config shows Sticky Pigeon and no Mattermost text', () => {
            const {container} = renderWithContext(
                <ConnectedLinkingLandingPage/>,
                {
                    entities: {
                        general: {
                            config: {
                                SiteURL: siteUrl,
                                EnableDesktopLandingPage: 'true',
                                EnableCustomBrand: 'false',
                                AppDownloadLink: 'https://example.com/download/',
                            },
                        },
                    },
                },
            );

            expect(screen.getByText(/You can view\s+Sticky Pigeon in the desktop app/)).toBeVisible();
            expect(visibleText(container)).not.toMatch(/Mattermost/i);
        });

        test('connected page with a custom SiteName and custom brand shows the custom name on the redirect page', () => {
            BrowserStore.setLandingPreferenceToMattermostApp(siteUrl);

            renderWithContext(
                <ConnectedLinkingLandingPage/>,
                {
                    entities: {
                        general: {
                            config: {
                                SiteURL: siteUrl,
                                SiteName: 'Acme Chat',
                                EnableDesktopLandingPage: 'true',
                                EnableCustomBrand: 'true',
                            },
                        },
                    },
                },
            );

            expect(screen.getByText('Opening link in Acme Chat...')).toBeVisible();
        });
    });

    describe('AC3: deep-link behaviour unchanged', () => {
        test('desktop open-in-app link uses the mattermost:// scheme with the same path', () => {
            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            expect(screen.getByRole('link', {name: 'View in Desktop App'})).toHaveAttribute('href', nativeUrl);
        });

        test('mobile open-in-app link keeps href="#" (navigation done in the click handler)', () => {
            setPlatform('ios');

            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            expect(screen.getByRole('link', {name: 'View in App'})).toHaveAttribute('href', '#');
        });

        test('stored app preference navigates to the mattermost:// url', () => {
            BrowserStore.setLandingPreferenceToMattermostApp(siteUrl);

            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            expect(navigateTo).toHaveBeenCalledTimes(1);
            expect(navigateTo).toHaveBeenCalledWith(nativeUrl);
        });

        test('deep-link target keeps the mattermost:// scheme (not a rebranded scheme)', () => {
            BrowserStore.setLandingPreferenceToMattermostApp(siteUrl);

            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            // jsdom origin is http://localhost, so only the http branch is reachable here; the scheme prefix is the contract.
            const target = jest.mocked(navigateTo).mock.calls[0][0] as string;
            expect(target.startsWith('mattermost://')).toBe(true);
            expect(target).not.toMatch(/sticky/i);
        });

        test('clicking the desktop open-in-app link switches to the redirect page without storing a preference when unchecked', () => {
            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            fireEvent.click(screen.getByRole('link', {name: 'View in Desktop App'}));

            expect(screen.getByText('Opening link in Sticky Pigeon...')).toBeVisible();
            expect(BrowserStore.getLandingPreference(siteUrl)).toBeNull();
        });

        test('clicking the desktop open-in-app link with "Remember my preference" stores the app preference', () => {
            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            fireEvent.click(screen.getByRole('checkbox'));
            fireEvent.click(screen.getByRole('link', {name: 'View in Desktop App'}));

            expect(BrowserStore.getLandingPreference(siteUrl)).toBe('mattermostapp');
        });

        test('the redirect page browser fallback link points to the web url', () => {
            BrowserStore.setLandingPreferenceToMattermostApp(siteUrl);

            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            expect(screen.getByRole('link', {name: /open this link in your browser/})).toHaveAttribute('href', redirectUrl);
        });
    });

    describe('view in browser path', () => {
        test('View in Browser link points to the web url', () => {
            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            expect(screen.getByRole('link', {name: 'View in Browser'})).toHaveAttribute('href', redirectUrl);
        });

        test('clicking View in Browser with "Remember my preference" stores the browser preference', () => {
            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            fireEvent.click(screen.getByRole('checkbox'));
            fireEvent.click(screen.getByRole('link', {name: 'View in Browser'}));

            expect(BrowserStore.getLandingPreference(siteUrl)).toBe('browser');
        });

        test('clicking View in Browser without the checkbox stores no preference', () => {
            renderWithContext(<LinkingLandingPage {...baseProps}/>);

            fireEvent.click(screen.getByRole('link', {name: 'View in Browser'}));

            expect(BrowserStore.getLandingPreference(siteUrl)).toBeNull();
        });

        test('stored browser preference redirects to the web url and renders nothing', () => {
            BrowserStore.setLandingPreferenceToBrowser(siteUrl);

            const {container} = renderWithContext(<LinkingLandingPage {...baseProps}/>);

            expect(container).toBeEmptyDOMElement();
            expect(navigateTo).toHaveBeenCalledWith(redirectUrl);
        });
    });
});

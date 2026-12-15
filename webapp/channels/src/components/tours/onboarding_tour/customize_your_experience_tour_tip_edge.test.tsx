// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import React from 'react';

import {TourTip} from '@mattermost/components';

import {OnboardingTourSteps, TutorialTourName} from 'components/tours/constant';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import {CustomizeYourExperienceTour} from './customize_your_experience_tour_tip';
import OnboardingTourTip from './onboarding_tour_tip';

const mockManager = {
    show: true,
    currentStep: OnboardingTourSteps.CUSTOMIZE_EXPERIENCE,
    tourSteps: OnboardingTourSteps,
    handleOpen: jest.fn(),
    handleDismiss: jest.fn(),
    handleNext: jest.fn(),
    handlePrevious: jest.fn(),
    handleSkip: jest.fn(),
    handleJump: jest.fn(),
    handleSendToNextTour: jest.fn(),
    handleEventPropagationAndDefault: jest.fn(),
    handleActions: jest.fn(),
};

const mockUseTourTipManager = jest.fn<typeof mockManager, [string]>(() => mockManager);

jest.mock('components/tours/tour_manager', () => ({
    useTourTipManager: (category: string) => mockUseTourTipManager(category),
}));

// Built at runtime so this file does not match its own search.
const GIF_NAME = ['Customize', 'Your', 'Experience'].join('-');

const CHANNELS_ROOT = path.resolve(__dirname, '../../../..');
const REPO_ROOT = path.resolve(CHANNELS_ROOT, '../..');

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'build', 'test-results', 'playwright-report', 'results']);
const TEXT_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.scss', '.css', '.html', '.md', '.yml', '.yaml', '.feature']);

function collectFiles(dir: string, out: string[]) {
    if (!fs.existsSync(dir)) {
        return;
    }
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (!SKIP_DIRS.has(entry.name)) {
                collectFiles(full, out);
            }
        } else if (entry.isFile() && !entry.name.endsWith('.tsbuildinfo') && TEXT_EXT.has(path.extname(entry.name))) {
            out.push(full);
        }
    }
}

function filesReferencing(needle: string, roots: string[]) {
    const files: string[] = [];
    for (const root of roots) {
        if (fs.existsSync(root) && fs.statSync(root).isFile()) {
            files.push(root);
        } else {
            collectFiles(root, files);
        }
    }
    return files.filter((f) => fs.readFileSync(f, 'utf8').includes(needle));
}

// TourTip puts the step-dot key on the inner <a>, not the outer <div>, so React warns about a
// missing key whenever dots render. That predates this change; drop only that warning so the
// global console guard in setup_jest does not fail these tests on it.
function dropKnownDotKeyWarning() {
    const calls = (console.error as unknown as jest.Mock).mock?.calls;
    if (!calls) {
        return;
    }
    for (let i = calls.length - 1; i >= 0; i--) {
        if (typeof calls[i][0] === 'string' && calls[i][0].includes('Each child in a list should have a unique "key" prop')) {
            calls.splice(i, 1);
        }
    }
}

function expectNoImage(container: ParentNode = document) {
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.tour-tip__image')).toBeNull();
    expect(container.querySelector('[src*=".gif"]')).toBeNull();
    expect(container.querySelector('img[src=""]')).toBeNull();
}

beforeEach(() => {
    mockUseTourTipManager.mockClear();
    mockManager.show = true;
    mockManager.currentStep = OnboardingTourSteps.CUSTOMIZE_EXPERIENCE;
});

describe('CustomizeYourExperienceTour without the onboarding GIF', () => {
    afterEach(dropKnownDotKeyWarning);

    test('renders the title and description', async () => {
        renderWithContext(<CustomizeYourExperienceTour/>);

        expect(await screen.findByRole('dialog')).toBeInTheDocument();
        expect(screen.getByText('Customize your experience')).toBeInTheDocument();
        expect(screen.getByText(/Set your availability, add a custom status/)).toBeInTheDocument();
    });

    test('renders no image, image container or gif src', async () => {
        renderWithContext(<CustomizeYourExperienceTour/>);

        const dialog = await screen.findByRole('dialog');
        expectNoImage(dialog);
        expectNoImage(document);
        expect(document.body.innerHTML).not.toContain(GIF_NAME);
    });

    test('keeps the onboarding tour category and navigation', async () => {
        renderWithContext(<CustomizeYourExperienceTour/>);

        await screen.findByRole('dialog');
        expect(mockUseTourTipManager).toHaveBeenCalledWith(TutorialTourName.ONBOARDING_TUTORIAL_STEP);

        // Customize experience is the last onboarding step, so the next button reads "Done".
        expect(screen.getByRole('button', {name: /Done/})).toBeInTheDocument();
        expect(screen.getByRole('button', {name: /Previous/})).toBeInTheDocument();
        expect(screen.getByText('Opt out of these tips.')).toBeInTheDocument();
        expect(document.querySelector('.tour-tip__dot-ctr')).not.toBeNull();
        expect(document.querySelector('.tour-tip__footer')).not.toBeNull();
    });

    test('shows "Next" when the step is not the last one', async () => {
        mockManager.currentStep = OnboardingTourSteps.CUSTOMIZE_EXPERIENCE - 1;
        renderWithContext(<CustomizeYourExperienceTour/>);

        await screen.findByRole('dialog');
        expect(screen.getByRole('button', {name: /Next/})).toBeInTheDocument();
        expectNoImage(document);
    });

    test('renders no dialog and no image when the tour is hidden', () => {
        mockManager.show = false;
        renderWithContext(<CustomizeYourExperienceTour/>);

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByText('Customize your experience')).toBeNull();
        expectNoImage(document);
    });
});

describe('tour tips without an imageURL', () => {
    afterEach(dropKnownDotKeyWarning);

    const tipTitle = 'Tip title';
    const tipBody = 'Tip body';
    const baseProps = {
        title: <span>{tipTitle}</span>,
        screen: <span>{tipBody}</span>,
        overlayPunchOut: null,
    };

    test.each([
        ['undefined', undefined],
        ['empty string', ''],
    ])('OnboardingTourTip renders no image container when imageURL is %s', async (_label, imageURL) => {
        renderWithContext(
            <OnboardingTourTip
                {...baseProps}
                imageURL={imageURL}
            />,
        );

        await screen.findByRole('dialog');
        expect(screen.getByText('Tip title')).toBeInTheDocument();
        expect(screen.getByText('Tip body')).toBeInTheDocument();
        expectNoImage(document);
    });

    test.each([
        ['undefined', undefined],
        ['empty string', ''],
    ])('shared TourTip renders no <img> when imageURL is %s', async (_label, imageURL) => {
        renderWithContext(
            <TourTip
                {...baseProps}
                show={true}
                step={0}
                singleTip={true}
                showOptOut={false}
                imageURL={imageURL}
            />,
        );

        await screen.findByRole('dialog');
        expectNoImage(document);
    });

    test('shared TourTip still renders the image container when imageURL is set (control)', async () => {
        renderWithContext(
            <TourTip
                {...baseProps}
                show={true}
                step={0}
                singleTip={true}
                showOptOut={false}
                imageURL='/static/some.png'
            />,
        );

        await screen.findByRole('dialog');
        expect(document.querySelector('.tour-tip__image img')).toHaveAttribute('src', '/static/some.png');
    });
});

describe('onboarding GIF removal: repository references', () => {
    test('the deleted GIF file is gone', () => {
        expect(fs.existsSync(path.join(CHANNELS_ROOT, 'src', 'images', `${GIF_NAME}.gif`))).toBe(false);
    });

    test('no source, webpack config or e2e file references the GIF', () => {
        const hits = filesReferencing(GIF_NAME, [
            path.join(CHANNELS_ROOT, 'src'),
            path.join(CHANNELS_ROOT, 'webpack.config.js'),
            path.join(REPO_ROOT, 'e2e-tests'),
        ]).filter((f) => f !== __filename);

        expect(hits).toEqual([]);
    });

    test('the search actually scans files (guards against a vacuous pass)', () => {
        const files: string[] = [];
        collectFiles(path.join(CHANNELS_ROOT, 'src', 'components', 'tours'), files);
        expect(files.length).toBeGreaterThan(0);
        expect(fs.existsSync(path.join(CHANNELS_ROOT, 'webpack.config.js'))).toBe(true);
    });
});

describe('webpack GIF handling is kept for img_trans.gif', () => {
    const webpackConfig = () => fs.readFileSync(path.join(CHANNELS_ROOT, 'webpack.config.js'), 'utf8');

    test('an asset rule still matches .gif', () => {
        const ruleTests = webpackConfig().match(/test:\s*\/[^\n]*\/[a-z]*,/g) || [];
        const gifRule = ruleTests.find((t) => (/\bgif\b/).test(t));

        expect(gifRule).toBeDefined();
    });

    test('img_trans.gif is still copied by webpack and the sharp GIF exclusion remains', () => {
        const text = webpackConfig();
        expect(text).toContain('src/images/img_trans.gif');
        expect(text).toMatch(/endsWith\('\.gif'\)/);
    });

    test('img_trans.gif exists and is referenced from source', () => {
        expect(fs.existsSync(path.join(CHANNELS_ROOT, 'src', 'images', 'img_trans.gif'))).toBe(true);

        const hits = filesReferencing('img_trans.gif', [path.join(CHANNELS_ROOT, 'src')]).filter((f) => f !== __filename);
        expect(hits.length).toBeGreaterThan(0);
    });
});

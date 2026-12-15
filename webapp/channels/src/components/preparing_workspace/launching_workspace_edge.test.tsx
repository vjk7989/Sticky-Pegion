// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import React from 'react';

import {act, renderWithContext, screen} from 'tests/react_testing_utils';

import LaunchingWorkspace, {START_TRANSITIONING_OUT} from './launching_workspace';
import {Animations} from './steps';

// Built at runtime so this file never contains the name it searches for.
const DELETED_NAME = ['spinner', '48x48'].join('-');

const channelsRoot = path.resolve(__dirname, '../../..');
const repoRoot = path.resolve(channelsRoot, '../..');

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', '.parcel-cache', 'coverage']);

function walk(dir: string, out: string[]) {
    if (!fs.existsSync(dir)) {
        return;
    }
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        if (entry.isDirectory()) {
            if (!SKIP_DIRS.has(entry.name)) {
                walk(path.join(dir, entry.name), out);
            }
        } else if (entry.isFile()) {
            out.push(path.join(dir, entry.name));
        }
    }
}

function filesReferencing(roots: string[], needle: string): string[] {
    const files: string[] = [];
    for (const root of roots) {
        if (fs.existsSync(root) && fs.statSync(root).isFile()) {
            files.push(root);
        } else {
            walk(root, files);
        }
    }
    return files.filter((file) => {
        if (fs.statSync(file).size > 5 * 1024 * 1024) {
            return false;
        }
        return fs.readFileSync(file, 'latin1').includes(needle);
    }).map((file) => path.relative(repoRoot, file).split(path.sep).join('/'));
}

function ruleBody(scss: string, selector: string): string {
    const start = scss.indexOf(selector);
    expect(start).toBeGreaterThanOrEqual(0);
    const open = scss.indexOf('{', start);
    let depth = 0;
    for (let i = open; i < scss.length; i++) {
        if (scss[i] === '{') {
            depth++;
        } else if (scss[i] === '}') {
            depth--;
            if (depth === 0) {
                return scss.slice(open + 1, i);
            }
        }
    }
    throw new Error(`unclosed rule ${selector}`);
}

// Any width/height (incl. min/max) under the pigeon size would clip or squash it.
function sizeLimitsBelow(body: string, size: number): string[] {
    const found: string[] = [];
    const re = /(?:^|[\s;{])((?:min-|max-)?(?:width|height|inline-size|block-size))\s*:\s*([^;]+);/g;
    let m;
    while ((m = re.exec(body)) !== null) {
        const px = (/^(\d+(?:\.\d+)?)px$/).exec(m[2].trim());
        if (!px || parseFloat(px[1]) < size) {
            found.push(`${m[1]}: ${m[2].trim()}`);
        }
    }
    return found;
}

describe('LaunchingWorkspace loader (3b.1.7)', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    test('non-fullscreen: PigeonLoader at 48px is inside .LaunchingWorkspace__spinner, before the title', () => {
        const {container} = renderWithContext(
            <LaunchingWorkspace
                show={true}
                transitionDirection={Animations.Reasons.EnterFromBefore}
            />,
        );

        const statuses = screen.getAllByRole('status');
        expect(statuses).toHaveLength(1);
        expect(statuses[0]).toHaveAccessibleName('Loading Icon');

        const spinner = container.querySelector('.LaunchingWorkspace__spinner')!;
        expect(spinner).not.toBeNull();
        expect(spinner.children).toHaveLength(1);
        expect(spinner.firstElementChild).toBe(statuses[0]);

        const svg = statuses[0].querySelector('svg')!;
        expect(svg).toHaveAttribute('width', '48');
        expect(svg).toHaveAttribute('height', '48');

        const body = container.querySelector('.LaunchingWorkspace-body')!;
        expect(body).toHaveClass('LaunchingWorkspace-body--non-fullscreen');
        expect(body.firstElementChild).toBe(spinner);
        expect(body).toHaveTextContent('Launching your workspace now');
        expect(body).toHaveTextContent('It’ll be ready in a moment');
        expect(container.querySelector('img')).toBeNull();
    });

    test('non-fullscreen: show=false mounts nothing (mountOnEnter kept)', () => {
        const {container} = renderWithContext(
            <LaunchingWorkspace
                show={false}
                transitionDirection={Animations.Reasons.EnterFromBefore}
            />,
        );

        expect(container).toBeEmptyDOMElement();
        expect(screen.queryByRole('status')).toBeNull();
    });

    test('non-fullscreen: page-slide transition classes still apply', () => {
        jest.useFakeTimers();
        const {container, rerender} = renderWithContext(
            <LaunchingWorkspace
                show={false}
                transitionDirection={Animations.Reasons.EnterFromAfter}
            />,
        );

        rerender(
            <LaunchingWorkspace
                show={true}
                transitionDirection={Animations.Reasons.EnterFromAfter}
            />,
        );
        const body = container.querySelector('.LaunchingWorkspace-body')!;
        expect(body.className).toMatch(/LaunchingWorkspace--enter-from-after-enter/);

        act(() => {
            jest.advanceTimersByTime(Animations.PAGE_SLIDE);
        });
        expect(body).toHaveClass('LaunchingWorkspace--enter-from-after-enter-done');
        expect(body.querySelector('.LaunchingWorkspace__spinner [role="status"]')).not.toBeNull();
    });

    test('fullscreen: logo and 48px loader render, then the wrapper fades out and unmounts', () => {
        jest.useFakeTimers();
        const {container} = renderWithContext(
            <LaunchingWorkspace
                show={true}
                fullscreen={true}
                zIndex={1001}
                transitionDirection={Animations.Reasons.EnterFromBefore}
            />,
        );

        const wrapper = container.querySelector('.LaunchingWorkspaceFullscreenWrapper-body') as HTMLElement;
        expect(wrapper).not.toBeNull();
        expect(wrapper.style.zIndex).toBe('1001');
        expect(wrapper.querySelector('.LaunchingWorkspaceFullscreenWrapper__logo')).not.toBeNull();
        expect(container.querySelector('.LaunchingWorkspace-body')).not.toHaveClass('LaunchingWorkspace-body--non-fullscreen');
        const svg = wrapper.querySelector('.LaunchingWorkspace__spinner [role="status"] svg')!;
        expect(svg).toHaveAttribute('width', '48');

        act(() => {
            jest.advanceTimersByTime(START_TRANSITIONING_OUT);
        });
        expect(wrapper.className).toMatch(/LaunchingWorkspaceFullscreenWrapper-exit/);

        act(() => {
            jest.advanceTimersByTime(1000);
        });
        expect(container.querySelector('.LaunchingWorkspaceFullscreenWrapper-body')).toBeNull();
        expect(screen.queryByRole('status')).toBeNull();
    });
});

describe('spinner scss leaves room for the pigeon (3b.1.7)', () => {
    const launchingScss = fs.readFileSync(path.join(__dirname, 'launching_workspace.scss'), 'utf8');
    const siteUrlScss = fs.readFileSync(path.join(__dirname, 'site_url.scss'), 'utf8');

    test('.LaunchingWorkspace__spinner has no width/height under 48px', () => {
        const body = ruleBody(launchingScss, '&__spinner');
        expect(sizeLimitsBelow(body, 48)).toEqual([]);
        expect(body).not.toMatch(/(?:^|[\s;])width\s*:\s*32px/);
    });

    test('.SiteUrl__status-spinner has no width/height under 24px', () => {
        const body = ruleBody(siteUrlScss, '&__status-spinner');
        expect(sizeLimitsBelow(body, 24)).toEqual([]);
        expect(body).not.toMatch(/(?:^|[\s;])width\s*:\s*16px/);
    });

    test('spacing on the spinner containers is kept', () => {
        expect(ruleBody(launchingScss, '&__spinner')).toMatch(/margin-bottom:\s*16px/);
        expect(ruleBody(siteUrlScss, '&__status-spinner')).toMatch(/margin-right:\s*4px/);
    });

    test.each([
        ['launching_workspace.scss', launchingScss],
        ['site_url.scss', siteUrlScss],
    ])('%s has no overflow: hidden/clip on any rule', (_name, scss) => {
        expect(scss).not.toMatch(/overflow(?:-[xy])?\s*:\s*(?:hidden|clip)/);
    });

    test('the status row has no fixed height under the 24px pigeon', () => {
        const body = ruleBody(siteUrlScss, '&__status {');
        expect(sizeLimitsBelow(body, 24)).toEqual([]);
    });
});

describe('deleted apng is not referenced (3b.1.7)', () => {
    test('the image file is gone', () => {
        expect(fs.existsSync(path.join(channelsRoot, 'src/images', `${DELETED_NAME}-blue.apng`))).toBe(false);
    });

    test('no file under webapp/channels/src references it', () => {
        expect(filesReferencing([path.join(channelsRoot, 'src')], DELETED_NAME)).toEqual([]);
    });

    test('webpack.config.js does not reference it', () => {
        expect(filesReferencing([path.join(channelsRoot, 'webpack.config.js')], DELETED_NAME)).toEqual([]);
    });

    test('e2e-tests (Playwright/Cypress selectors, fixtures) do not reference it', () => {
        expect(filesReferencing([path.join(repoRoot, 'e2e-tests')], DELETED_NAME)).toEqual([]);
    });
});

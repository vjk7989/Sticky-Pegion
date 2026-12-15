// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import postcss from 'postcss';
import type {AtRule, Root, Rule} from 'postcss';

import {isDesktopApp} from '@mattermost/shared/utils/user_agent';

import {InitialLoadingScreenClass} from './initial_loading_screen_class';

jest.mock('utils/performance_telemetry', () => ({
    Measure: {SplashScreen: 'SplashScreen'},
    measureAndReport: jest.fn(),
}));

jest.mock('@mattermost/shared/utils/user_agent', () => ({
    isDesktopApp: jest.fn(() => false),
}));

const SHRINK = 'LoadingAnimation__pigeon-shrink';

const read = (file: string) => fs.readFileSync(path.join(__dirname, file), 'utf8');
const template = read('initial_loading_screen_template.html');
const css = read('initial_loading_screen.css');
const classSource = read('initial_loading_screen_class.ts');

function animationEvent(animationName: string, bubbles = false) {
    const event = new Event('animationend', {bubbles});
    Object.assign(event, {animationName});
    return event;
}

function fireOnAnimation(animationName: string) {
    document.getElementById('initialPageLoadingAnimation')!.dispatchEvent(animationEvent(animationName));
}

function consumeConsoleErrors() {
    const spy = console.error as unknown as jest.Mock;
    const calls = spy.mock.calls.slice();
    spy.mockClear();
    return calls;
}

describe('InitialLoadingScreenClass edge cases', () => {
    let removeSpy: jest.SpyInstance;

    function mount() {
        document.body.innerHTML = template;
        removeSpy = jest.spyOn(document.getElementById('initialPageLoadingScreen')!, 'remove');
        return new InitialLoadingScreenClass();
    }

    beforeEach(() => {
        jest.useFakeTimers();
        (isDesktopApp as jest.Mock).mockReturnValue(false);
    });

    afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
        document.body.innerHTML = '';
    });

    describe('start/stop sequences', () => {
        test('constructor starts the loader and schedules no timer', () => {
            mount();

            expect(document.getElementById('initialPageLoadingScreen')!.className).toBe('LoadingScreen');
            expect(document.getElementById('initialPageLoadingAnimation')!.className).toContain('LoadingAnimation--loading');
            expect(jest.getTimerCount()).toBe(0);
        });

        test('stop before minimum time: 999 ms keeps loading, 1000 ms adds loaded classes', () => {
            const loader = mount();
            const animation = document.getElementById('initialPageLoadingAnimation')!;
            const screen = document.getElementById('initialPageLoadingScreen')!;

            loader.stop('test');
            jest.advanceTimersByTime(999);
            expect(animation.className).not.toContain('LoadingAnimation--loaded');

            jest.advanceTimersByTime(1);
            expect(animation.className).toContain('LoadingAnimation--loaded');
            expect(screen.className).toBe('LoadingScreen LoadingScreen--loaded');
        });

        test('stop after the minimum time has passed exits on the next tick', () => {
            const loader = mount();
            jest.advanceTimersByTime(5000);

            loader.stop('test');
            jest.advanceTimersByTime(0);

            expect(document.getElementById('initialPageLoadingAnimation')!.className).toContain('LoadingAnimation--loaded');
        });

        test('stop twice destroys once and leaves no timer', () => {
            const loader = mount();

            loader.stop('a');
            loader.stop('b');
            jest.advanceTimersByTime(1000);
            fireOnAnimation(SHRINK);
            jest.advanceTimersByTime(5000);

            expect(removeSpy).toHaveBeenCalledTimes(1);
            expect(jest.getTimerCount()).toBe(0);
        });

        test('second stop after the exit started (orphaned watchdog) still destroys once with no timer left', () => {
            const loader = mount();

            loader.stop('a');
            jest.advanceTimersByTime(1500); // exit started at 1000, watchdog pending
            loader.stop('b');
            jest.advanceTimersByTime(0);
            fireOnAnimation(SHRINK);
            jest.advanceTimersByTime(5000);

            expect(removeSpy).toHaveBeenCalledTimes(1);
            expect(jest.getTimerCount()).toBe(0);
        });

        test('stop after destroy is a no-op and schedules nothing', () => {
            const loader = mount();
            loader.stop('a');
            jest.advanceTimersByTime(2000); // watchdog destroys

            expect(removeSpy).toHaveBeenCalledTimes(1);
            expect(jest.getTimerCount()).toBe(0);

            loader.stop('again');
            expect(jest.getTimerCount()).toBe(0);
            expect(removeSpy).toHaveBeenCalledTimes(1);
        });

        test('start after destroy logs an error, does not throw, and schedules nothing', () => {
            const loader = mount();
            loader.stop('a');
            jest.advanceTimersByTime(2000);
            consumeConsoleErrors();

            expect(() => loader.start()).not.toThrow();
            const errors = consumeConsoleErrors();

            expect(errors).toHaveLength(1);
            expect(String(errors[0][0])).toContain('No loading screen or animation element found');
            expect(jest.getTimerCount()).toBe(0);
            expect(document.getElementById('initialPageLoadingScreen')).toBeNull();
        });

        test('stop then start quickly: does not crash, the pending stop still runs and the loader is destroyed', () => {
            // Documents current behaviour: start() does not cancel a pending stop().
            const loader = mount();

            loader.stop('a');
            jest.advanceTimersByTime(10);
            loader.start();
            expect(document.getElementById('initialPageLoadingAnimation')!.className).toContain('LoadingAnimation--loading');

            jest.advanceTimersByTime(990);
            expect(document.getElementById('initialPageLoadingAnimation')!.className).toContain('LoadingAnimation--loaded');

            jest.advanceTimersByTime(1000);
            expect(removeSpy).toHaveBeenCalledTimes(1);
            expect(jest.getTimerCount()).toBe(0);
        });

        test('missing DOM: constructor logs an error, stop is a no-op, no timer', () => {
            document.body.innerHTML = '';
            const loader = new InitialLoadingScreenClass();
            const errors = consumeConsoleErrors();

            expect(errors).toHaveLength(1);
            expect(() => loader.stop('x')).not.toThrow();
            expect(jest.getTimerCount()).toBe(0);
        });

        test('desktop app: destroyed in the constructor, stop is a no-op, no timer', () => {
            (isDesktopApp as jest.Mock).mockReturnValue(true);
            document.body.innerHTML = template;
            const loader = new InitialLoadingScreenClass();

            expect(document.getElementById('initialPageLoadingScreen')).toBeNull();
            loader.stop('x');
            expect(jest.getTimerCount()).toBe(0);
        });

        test('destroy removes the initialLoadingScreenCSS link when present', () => {
            document.body.innerHTML = template + '<link id="initialLoadingScreenCSS" rel="stylesheet" href="x.css">';
            const loader = new InitialLoadingScreenClass();

            loader.stop('a');
            jest.advanceTimersByTime(2000);

            expect(document.getElementById('initialLoadingScreenCSS')).toBeNull();
            expect(document.getElementById('initialPageLoadingScreen')).toBeNull();
        });

        test('public API is start and stop only', () => {
            const proto = InitialLoadingScreenClass.prototype as unknown as Record<string, unknown>;

            expect(typeof proto.start).toBe('function');
            expect(typeof proto.stop).toBe('function');
            expect(InitialLoadingScreenClass.prototype.stop).toHaveLength(1);
            expect(InitialLoadingScreenClass.prototype.start).toHaveLength(0);
            expect(classSource).toMatch(/public start\(\)/);
            expect(classSource).toMatch(/public stop\(pageType: string\)/);
            expect(classSource.match(/^\s+public \w+\(/gm)).toHaveLength(2);
        });
    });

    describe('animationend handling', () => {
        test('shrink animationend fired before stop() does not destroy the loader', () => {
            const loader = mount();

            fireOnAnimation(SHRINK);
            jest.advanceTimersByTime(10000);

            expect(removeSpy).not.toHaveBeenCalled();
            expect(document.getElementById('initialPageLoadingScreen')).not.toBeNull();
            expect(jest.getTimerCount()).toBe(0);

            // It still exits normally later.
            loader.stop('a');
            jest.advanceTimersByTime(2000);
            expect(removeSpy).toHaveBeenCalledTimes(1);
        });

        test('shrink animationend after stop() but before the minimum time is ignored', () => {
            const loader = mount();

            loader.stop('a');
            jest.advanceTimersByTime(500);
            fireOnAnimation(SHRINK);
            jest.advanceTimersByTime(499);

            expect(removeSpy).not.toHaveBeenCalled();
            expect(document.getElementById('initialPageLoadingAnimation')!.className).not.toContain('--loaded');
        });

        test('shrink animationend sets the static class and destroys after 1000 ms (999 / 1000 boundary)', () => {
            const loader = mount();
            loader.stop('a');
            jest.advanceTimersByTime(1000);

            fireOnAnimation(SHRINK);
            expect(document.getElementById('initialPageLoadingAnimation')!.className).toBe('LoadingAnimation');

            jest.advanceTimersByTime(999);
            expect(removeSpy).not.toHaveBeenCalled();
            jest.advanceTimersByTime(1);
            expect(removeSpy).toHaveBeenCalledTimes(1);
            expect(jest.getTimerCount()).toBe(0);
        });

        test('repeated shrink animationend events schedule one destroy', () => {
            const loader = mount();
            loader.stop('a');
            jest.advanceTimersByTime(1000);

            fireOnAnimation(SHRINK);
            const element = document.getElementById('initialPageLoadingAnimation')!;
            element.dispatchEvent(animationEvent(SHRINK));
            element.dispatchEvent(animationEvent(SHRINK));

            expect(jest.getTimerCount()).toBe(1);
            jest.advanceTimersByTime(5000);
            expect(removeSpy).toHaveBeenCalledTimes(1);
        });

        test('animationend after destroy is ignored (listener removed)', () => {
            const loader = mount();
            loader.stop('a');
            jest.advanceTimersByTime(1000);
            const element = document.getElementById('initialPageLoadingAnimation')!;
            jest.advanceTimersByTime(1000); // watchdog destroys

            element.dispatchEvent(animationEvent(SHRINK));
            expect(jest.getTimerCount()).toBe(0);
            expect(removeSpy).toHaveBeenCalledTimes(1);
        });

        test('old compass animation names do not trigger the exit', () => {
            const loader = mount();
            loader.stop('a');
            jest.advanceTimersByTime(1000);

            fireOnAnimation('LoadingAnimation__compass-shrink');
            fireOnAnimation('LoadingAnimation__shrink');

            expect(document.getElementById('initialPageLoadingAnimation')!.className).toContain('--loaded');
            jest.advanceTimersByTime(999);
            expect(removeSpy).not.toHaveBeenCalled();
        });

        test('shrink event bubbling from a child is handled (no e.target check)', () => {
            const loader = mount();
            loader.stop('a');
            jest.advanceTimersByTime(1000);

            document.querySelector('.sp-pigeon__bird')!.dispatchEvent(animationEvent(SHRINK, true));

            expect(document.getElementById('initialPageLoadingAnimation')!.className).toBe('LoadingAnimation');
            jest.advanceTimersByTime(1000);
            expect(removeSpy).toHaveBeenCalledTimes(1);
        });

        test('non-bubbling shrink event on a child is not seen by the loader', () => {
            const loader = mount();
            loader.stop('a');
            jest.advanceTimersByTime(1000);

            document.querySelector('.sp-pigeon__bird')!.dispatchEvent(animationEvent(SHRINK, false));

            expect(document.getElementById('initialPageLoadingAnimation')!.className).toContain('--loaded');
        });

        test('child flap/bob animationend bubbling up is ignored', () => {
            const loader = mount();
            loader.stop('a');
            jest.advanceTimersByTime(1000);

            document.querySelector('.sp-pigeon__wing')!.dispatchEvent(animationEvent('LoadingAnimation__pigeon-flap', true));
            document.querySelector('.sp-pigeon__bird')!.dispatchEvent(animationEvent('LoadingAnimation__pigeon-bob', true));
            jest.advanceTimersByTime(999);

            expect(removeSpy).not.toHaveBeenCalled();
        });

        test('watchdog fires at exactly 1000 ms after the exit (999 / 1000 boundary)', () => {
            const loader = mount();
            loader.stop('a');
            jest.advanceTimersByTime(1000);

            jest.advanceTimersByTime(999);
            expect(removeSpy).not.toHaveBeenCalled();
            jest.advanceTimersByTime(1);
            expect(removeSpy).toHaveBeenCalledTimes(1);
            expect(jest.getTimerCount()).toBe(0);
        });

        test('animationend cancels the watchdog: no remove at the watchdog time', () => {
            const loader = mount();
            loader.stop('a');
            jest.advanceTimersByTime(1000);
            jest.advanceTimersByTime(500);
            fireOnAnimation(SHRINK); // destroy at +1000 from here, watchdog would have fired at +500

            jest.advanceTimersByTime(500);
            expect(removeSpy).not.toHaveBeenCalled();
            jest.advanceTimersByTime(500);
            expect(removeSpy).toHaveBeenCalledTimes(1);
        });
    });
});

describe('initial loading screen template DOM', () => {
    beforeEach(() => {
        document.body.innerHTML = template;
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    test('every id the class looks up resolves, except the optional CSS link', () => {
        const ids = Array.from(classSource.matchAll(/getElementById\('([^']+)'\)/g), (m) => m[1]);

        expect(ids).toEqual(expect.arrayContaining(['initialPageLoadingScreen', 'initialPageLoadingAnimation']));
        for (const id of ids.filter((i) => i !== 'initialLoadingScreenCSS')) {
            expect(document.getElementById(id)).not.toBeNull();
        }
    });

    test('screen, background and animation elements are nested as the CSS expects', () => {
        const screen = document.getElementById('initialPageLoadingScreen')!;

        expect(screen.classList.contains('LoadingScreen')).toBe(true);
        expect(screen.querySelector(':scope > .LoadingScreen__background')).not.toBeNull();
        expect(screen.querySelector(':scope > #initialPageLoadingAnimation.LoadingAnimation')).not.toBeNull();
    });

    test('each CSS class selector used by the stylesheet for the pigeon exists in the template', () => {
        for (const selector of ['.sp-pigeon', '.sp-pigeon__bird', '.sp-pigeon__wing--near', '.sp-pigeon__wing--far', '.sp-pigeon__accent']) {
            expect(document.querySelector(selector)).not.toBeNull();
        }
    });

    test('pigeon svg is 96px and uses currentColor', () => {
        const svg = document.querySelector('svg.sp-pigeon')!;

        expect(svg.getAttribute('width')).toBe('96');
        expect(svg.getAttribute('height')).toBe('96');
        expect(svg.getAttribute('fill')).toBe('currentColor');
    });

    test('accent path uses --sp-loader-accent with the light fallback', () => {
        expect(document.querySelector('.sp-pigeon__accent')!.getAttribute('fill')).toMatch(/var\(--sp-loader-accent,\s*#205DC2\)/i);
    });

    test('template is under 4 KB with no script and no inline event handlers', () => {
        expect(Buffer.byteLength(template, 'utf8')).toBeLessThan(4096);
        expect(template).not.toMatch(/<script/i);
        expect(template).not.toMatch(/\son[a-z]+\s*=/i);
        expect(document.querySelectorAll('script')).toHaveLength(0);
    });

    test('circle matches the PigeonLoader component', () => {
        const pigeonSource = read('../pigeon_loader/pigeon_loader.tsx');
        const circle = document.querySelector('circle')!;

        for (const attr of ['cx', 'cy', 'r']) {
            expect(pigeonSource).toMatch(new RegExp(`${attr}=['"{]+${circle.getAttribute(attr)!.replace('.', '\\.')}['"}]`));
        }
    });

    test('no product name or compass anywhere in the 3 files', () => {
        expect(template).not.toMatch(/mattermost|compass/i);
        expect(css).not.toMatch(/mattermost|compass/i);
        expect(classSource).not.toMatch(/compass/i);
    });
});

describe('initial loading screen CSS', () => {
    const root: Root = postcss.parse(css);

    const isReducedMotion = (node: AtRule) => node.name === 'media' && (/prefers-reduced-motion:\s*reduce/).test(node.params);
    const isDark = (node: AtRule) => node.name === 'media' && (/prefers-color-scheme:\s*dark/).test(node.params);

    function topLevelRules(container: Root | AtRule, selector: string): Rule[] {
        const found: Rule[] = [];
        container.each((node) => {
            if (node.type === 'rule' && node.selector === selector) {
                found.push(node);
            }
        });
        return found;
    }

    function decl(rules: Rule[], prop: string) {
        const values = rules.flatMap((rule) => rule.nodes.filter((n) => n.type === 'decl' && n.prop === prop).map((n) => (n as {value: string}).value));
        return values[values.length - 1];
    }

    function media(predicate: (n: AtRule) => boolean) {
        const blocks: AtRule[] = [];
        root.each((node) => {
            if (node.type === 'atrule' && predicate(node)) {
                blocks.push(node);
            }
        });
        expect(blocks).toHaveLength(1);
        return blocks[0];
    }

    function keyframeNames(container: Root | AtRule, deep = true) {
        const names: string[] = [];
        const visit = (node: AtRule) => {
            if (node.name === 'keyframes') {
                names.push(node.params);
            }
        };
        if (deep) {
            container.walkAtRules(visit);
        } else {
            container.each((node) => {
                if (node.type === 'atrule') {
                    visit(node);
                }
            });
        }
        return names;
    }

    function durationMs(value: string) {
        const match = value.match(/(\d*\.?\d+)(ms|s)\b/);
        expect(match).not.toBeNull();
        const n = parseFloat(match![1]);
        return match![2] === 's' ? n * 1000 : n;
    }

    test('every animation name has a matching @keyframes', () => {
        const keyframes = new Set(keyframeNames(root));
        const used: string[] = [];

        root.walkDecls(/^animation(-name)?$/, (d) => {
            const name = d.prop === 'animation-name' ? d.value : d.value.split(/\s+/).find((t) => (/^[A-Za-z_-][\w-]*$/).test(t) && !['ease-in', 'ease-out', 'ease-in-out', 'linear', 'forwards', 'backwards', 'both', 'infinite', 'alternate'].includes(t));
            if (name && name !== 'none') {
                used.push(name);
            }
        });

        expect(used.length).toBeGreaterThan(0);
        expect(used).toContain(SHRINK);
        for (const name of used) {
            expect(keyframes.has(name)).toBe(true);
        }
    });

    test('shrink keyframes exist at top level and inside the reduced-motion block', () => {
        expect(keyframeNames(root, false)).toContain(SHRINK);
        expect(keyframeNames(media(isReducedMotion))).toContain(SHRINK);
    });

    test('reduced-motion shrink is a fade only (no transform) and the bird/wing animation is none', () => {
        const block = media(isReducedMotion);
        let hasTransform = false;
        let hasOpacity = false;
        block.walkAtRules('keyframes', (kf) => {
            kf.walkDecls('transform', () => {
                hasTransform = true;
            });
            kf.walkDecls('opacity', () => {
                hasOpacity = true;
            });
        });

        expect(hasTransform).toBe(false);
        expect(hasOpacity).toBe(true);

        const motionRules: Rule[] = [];
        block.walkRules((rule) => {
            if (rule.selectors.includes('.LoadingAnimation .sp-pigeon__bird') && rule.selectors.includes('.LoadingAnimation .sp-pigeon__wing')) {
                motionRules.push(rule);
            }
        });
        expect(motionRules).toHaveLength(1);
        expect(decl(motionRules, 'animation')).toBe('none');
    });

    test('reduced-motion exit is <= 200 ms and the normal exit is about 300 ms, both using the shrink name', () => {
        const normal = decl(topLevelRules(root, '.LoadingAnimation--loaded'), 'animation')!;
        const reduced = decl(topLevelRules(media(isReducedMotion), '.LoadingAnimation--loaded'), 'animation')!;

        expect(normal).toContain(SHRINK);
        expect(reduced).toContain(SHRINK);
        expect(durationMs(reduced)).toBeGreaterThan(0);
        expect(durationMs(reduced)).toBeLessThanOrEqual(200);
        expect(durationMs(normal)).toBeGreaterThanOrEqual(250);
        expect(durationMs(normal)).toBeLessThanOrEqual(350);
    });

    test('light scheme: background #F1F1F4, 0.8 alpha text, accent #205DC2', () => {
        expect(decl(topLevelRules(root, '.LoadingScreen'), '--background-color')).toMatch(/^#F1F1F4$/i);
        expect(decl(topLevelRules(root, '.LoadingScreen__background'), 'background')).toBe('var(--background-color)');
        expect(decl(topLevelRules(root, '.LoadingAnimation'), '--colour')).toMatch(/^rgba\(0,\s*0,\s*0,\s*0?\.8\)$/);
        expect(decl(topLevelRules(root, '.LoadingAnimation'), 'color')).toBe('var(--colour)');
        expect(decl(topLevelRules(root, '.LoadingAnimation'), '--sp-loader-accent')).toMatch(/^#205DC2$/i);
    });

    test('dark scheme: background #161719, 0.8 alpha text, accent #5190EC', () => {
        const dark = media(isDark);

        expect(decl(topLevelRules(dark, '.LoadingScreen'), '--background-color')).toMatch(/^#161719$/i);
        expect(decl(topLevelRules(dark, '.LoadingAnimation'), '--colour')).toMatch(/^rgba\(255,\s*255,\s*255,\s*0?\.8\)$/);
        expect(decl(topLevelRules(dark, '.LoadingAnimation'), '--sp-loader-accent')).toMatch(/^#5190EC$/i);
    });

    test('keyframe names do not collide with the PigeonLoader component', () => {
        const names = keyframeNames(root);
        const componentScss = read('../pigeon_loader/pigeon_loader.scss');
        const componentNames = Array.from(componentScss.matchAll(/@keyframes\s+([\w-]+)/g), (m) => m[1]);

        expect(componentNames).toEqual(expect.arrayContaining(['sp-pigeon-flap', 'sp-pigeon-bob']));
        for (const name of names) {
            expect(componentNames).not.toContain(name);
        }
    });

    test('state classes the class sets have CSS rules', () => {
        expect(topLevelRules(root, '.LoadingScreen--loaded')).toHaveLength(1);
        expect(topLevelRules(root, '.LoadingAnimation--loaded')).toHaveLength(1);
        expect(classSource).toContain('LoadingScreen LoadingScreen--loaded');
        expect(classSource).toContain('LoadingAnimation--loaded');
    });
});

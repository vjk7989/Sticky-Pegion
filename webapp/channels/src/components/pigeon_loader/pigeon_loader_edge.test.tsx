// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Declaration, Rule} from 'postcss';
import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import PigeonLoader from './pigeon_loader';

import PigeonLoaderFromIndex from './index';

// The global react-intl mock pins useIntl to English; use the real provider so the locale test is meaningful.
jest.unmock('react-intl');

// Edge cases for the PigeonLoader (3b.1.4, ADR-047). The design source is pigeon.svg, copied as is into
// __fixtures__ so this test does not depend on the scratchpad.

const channelsRoot = path.resolve(__dirname, '../../..');
const designSvg = fs.readFileSync(path.join(__dirname, '__fixtures__', 'pigeon.svg'), 'utf8');
const scssPath = path.join(__dirname, 'pigeon_loader.scss');
const scssSource = fs.readFileSync(scssPath, 'utf8');
const tsxSource = fs.readFileSync(path.join(__dirname, 'pigeon_loader.tsx'), 'utf8');
const indexSource = fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8');

function parseDesign(): SVGSVGElement {
    const doc = new DOMParser().parseFromString(designSvg, 'image/svg+xml');
    return doc.documentElement as unknown as SVGSVGElement;
}

function classesOf(root: Element): Set<string> {
    const out = new Set<string>();
    root.querySelectorAll('[class]').forEach((el) => {
        (el.getAttribute('class') || '').split(/\s+/).filter(Boolean).forEach((c) => out.add(c));
    });
    (root.getAttribute('class') || '').split(/\s+/).filter(Boolean).forEach((c) => out.add(c));
    return out;
}

function loadSass() {
    // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
    const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
    const entry = candidates.find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error('sass.node.js not found');
    }
    return require(entry);
}

function compileScss(): string {
    const sass = loadSass();
    return sass.compileString(scssSource, {
        url: new URL(`file:///${scssPath.replace(/\\/g, '/')}`),
        logger: sass.Logger.silent,
    }).css;
}

function renderSvg(props: React.ComponentProps<typeof PigeonLoader> = {}) {
    const utils = renderWithContext(<PigeonLoader {...props}/>);
    return {...utils, svg: utils.container.querySelector('svg')!};
}

describe('components/pigeon_loader edge cases', () => {
    describe('drift against pigeon.svg', () => {
        const design = parseDesign();

        // 1,167 bytes per the spec; 1,168 since 3b.4.30 swapped the accent fallback --button-bg for --sp-primary (+1 char).
        test('the fixture is the design file (1,168 bytes after the 3b.4.30 accent token)', () => {
            expect(Buffer.byteLength(designSvg, 'utf8')).toBe(1168);
            expect(design.tagName.toLowerCase()).toBe('svg');
        });

        test('every design path d is rendered, in the same order, and no extra path is added', () => {
            const {svg} = renderSvg();
            const designDs = Array.from(design.querySelectorAll('path')).map((p) => p.getAttribute('d'));
            const renderedDs = Array.from(svg.querySelectorAll('path')).map((p) => p.getAttribute('d'));

            expect(designDs.length).toBeGreaterThan(0);
            expect(renderedDs).toEqual(designDs);
        });

        test('every sp-pigeon class in the design is rendered and none is invented', () => {
            const {svg} = renderSvg();
            const designClasses = [...classesOf(design)].filter((c) => c.startsWith('sp-pigeon')).sort();
            const renderedClasses = [...classesOf(svg)].filter((c) => c.startsWith('sp-pigeon')).sort();

            expect(designClasses).toEqual(expect.arrayContaining(['sp-pigeon', 'sp-pigeon__bird', 'sp-pigeon__accent']));
            expect(renderedClasses).toEqual(designClasses);
        });

        test('viewBox, root fill and element structure match', () => {
            const {svg} = renderSvg();

            expect(svg.getAttribute('viewBox')).toBe(design.getAttribute('viewBox'));
            expect(svg.getAttribute('viewBox')).toBe('0 0 48 48');
            expect(svg.getAttribute('fill')).toBe('currentColor');

            const shape = (root: Element) => Array.from(root.querySelectorAll('*')).map((el) => `${el.tagName.toLowerCase()}.${el.getAttribute('class') || ''}`);
            expect(shape(svg)).toEqual(shape(design));
        });

        test.each([
            ['sp-pigeon__wing--near', '24px 25px'],
            ['sp-pigeon__wing--far', '26px 24px'],
        ])('%s keeps the design transform-origin %s', (cls, origin) => {
            const {svg} = renderSvg();
            const designWing = design.querySelector(`.${cls}`)!;
            const renderedWing = svg.querySelector(`.${cls}`) as SVGGElement;

            expect(designWing.getAttribute('style')).toBe(`transform-origin:${origin}`);
            expect(renderedWing.style.transformOrigin).toBe(origin);

            // The SCSS repeats the pivot.
            expect(scssSource).toMatch(new RegExp(`\\.${cls}\\s*\\{[^}]*transform-origin:\\s*${origin}`));
        });

        test('far-wing opacity, body fill-opacity, pupil circle and accent fill match', () => {
            const {svg} = renderSvg();

            expect(svg.querySelector('.sp-pigeon__wing--far')!.getAttribute('opacity')).toBe(design.querySelector('.sp-pigeon__wing--far')!.getAttribute('opacity'));
            expect(svg.querySelector('.sp-pigeon__wing--near')!.hasAttribute('opacity')).toBe(false);

            const designBody = design.querySelector('.sp-pigeon__body path')!;
            const renderedBody = svg.querySelector('.sp-pigeon__body path')!;
            expect(renderedBody.getAttribute('fill-opacity')).toBe(designBody.getAttribute('fill-opacity'));
            expect(renderedBody.getAttribute('fill-opacity')).toBe('.75');

            const designCircle = design.querySelector('circle')!;
            const renderedCircle = svg.querySelector('circle')!;
            ['cx', 'cy', 'r'].forEach((a) => expect(renderedCircle.getAttribute(a)).toBe(designCircle.getAttribute(a)));

            const accent = svg.querySelector('.sp-pigeon__accent')!;
            expect(accent.getAttribute('fill')).toBe(design.querySelector('.sp-pigeon__accent')!.getAttribute('fill'));
            expect(accent.getAttribute('fill')).toBe('var(--sp-loader-accent, var(--sp-primary, #205DC2))');
            expect(accent.getAttribute('fill')).not.toMatch(/--button-bg/);
        });

        test('the SVG has no role and no title (ARIA lives on the wrapper)', () => {
            const {svg} = renderSvg();

            expect(svg.hasAttribute('role')).toBe(false);
            expect(svg.querySelector('title')).toBeNull();
        });
    });

    describe('size', () => {
        test('undefined size falls back to 48', () => {
            const {svg} = renderSvg({size: undefined});

            expect(svg).toHaveAttribute('width', '48');
            expect(svg).toHaveAttribute('height', '48');
        });

        test.each([
            [0, '0'],
            [1, '1'],
            [1.5, '1.5'],
            [47.25, '47.25'],
            [100000, '100000'],
        ])('size %p renders without crashing and width equals height equals %s', (size, expected) => {
            const {svg} = renderSvg({size});

            expect(svg).toHaveAttribute('width', expected);
            expect(svg).toHaveAttribute('height', expected);
            expect(svg.getAttribute('viewBox')).toBe('0 0 48 48');
        });

        test('a negative size does not crash and width still equals height', () => {
            // Behaviour for negative values is reported, not asserted: only no crash and a square box.
            const {svg} = renderSvg({size: -10});

            expect(svg.getAttribute('width')).toBe(svg.getAttribute('height'));
        });
    });

    describe('className', () => {
        test('is merged with the base class, not replacing it', () => {
            renderWithContext(<PigeonLoader className='foo bar'/>);
            const wrapper = screen.getByRole('status');

            expect(wrapper).toHaveClass('PigeonLoader');
            expect(wrapper).toHaveClass('foo');
            expect(wrapper).toHaveClass('bar');
        });

        test('empty or missing className leaves only the base class', () => {
            const {rerender} = renderWithContext(<PigeonLoader className=''/>);
            expect(screen.getByRole('status').getAttribute('class')).toBe('PigeonLoader');

            rerender(<PigeonLoader/>);
            expect(screen.getByRole('status').getAttribute('class')).toBe('PigeonLoader');
        });

        test('className does not reach the svg', () => {
            const {svg} = renderSvg({className: 'foo'});

            expect(svg.getAttribute('class')).toBe('sp-pigeon');
        });
    });

    describe('several loaders on one page', () => {
        test('no id, clipPath, gradient, mask or defs that could collide', () => {
            const {container} = renderWithContext(
                <>
                    <PigeonLoader/>
                    <PigeonLoader size={24}/>
                    <PigeonLoader size={96}/>
                </>,
            );

            expect(container.querySelectorAll('svg')).toHaveLength(3);

            const ids = Array.from(container.querySelectorAll('[id]')).map((el) => el.id);
            expect(new Set(ids).size).toBe(ids.length);
            expect(ids).toEqual([]);

            expect(container.querySelectorAll('defs, clipPath, linearGradient, radialGradient, mask, filter, pattern, use')).toHaveLength(0);
            expect(container.innerHTML).not.toMatch(/url\(#/);
        });

        test('exactly one status per instance', () => {
            renderWithContext(
                <>
                    <PigeonLoader/>
                    <PigeonLoader/>
                </>,
            );

            expect(screen.getAllByRole('status')).toHaveLength(2);
            screen.getAllByRole('status').forEach((status) => {
                expect(status.querySelectorAll('[role]')).toHaveLength(0);
            });
        });
    });

    describe('accessibility', () => {
        test('the label comes from generic_icons.loading and follows the locale', () => {
            renderWithContext(<PigeonLoader/>, {}, {locale: 'de', intlMessages: {'generic_icons.loading': 'Laden-Symbol'}});

            expect(screen.getByRole('status', {name: 'Laden-Symbol'})).toBeInTheDocument();
            expect(screen.queryByRole('status', {name: 'Loading Icon'})).toBeNull();
        });

        test('the English label is the en.json default', () => {
            const en = JSON.parse(fs.readFileSync(path.join(channelsRoot, 'src', 'i18n', 'en.json'), 'utf8'));
            renderWithContext(<PigeonLoader/>);

            expect(screen.getByRole('status')).toHaveAttribute('aria-label', en['generic_icons.loading'].defaultMessage ?? en['generic_icons.loading']);
        });

        test('the svg is hidden from assistive tech and not focusable', () => {
            const {svg, container} = renderSvg();

            expect(svg).toHaveAttribute('aria-hidden', 'true');
            expect(svg.hasAttribute('tabindex')).toBe(false);
            expect(container.querySelectorAll('[tabindex], a, button, input')).toHaveLength(0);
            expect(screen.getByRole('status').hasAttribute('tabindex')).toBe(false);
        });
    });

    describe('colour', () => {
        test('shapes inherit currentColor; only the accent sets a fill', () => {
            const {svg} = renderSvg();
            const filled = Array.from(svg.querySelectorAll('[fill]'));

            expect(filled).toEqual([svg.querySelector('.sp-pigeon__accent')]);
            expect(svg.getAttribute('fill')).toBe('currentColor');
        });

        test('the default colour is var(--sp-text-content) on the wrapper', () => {
            const css = compileScss();
            const root = postcss.parse(css);
            let colour: string | undefined;
            root.walkRules('.PigeonLoader', (rule: Rule) => {
                rule.walkDecls('color', (d: Declaration) => {
                    colour = d.value;
                });
            });

            expect(colour).toBe('var(--sp-text-content)');
        });
    });

    describe('scss', () => {
        const css = compileScss();
        const root = postcss.parse(css);

        const keyframes = new Map<string, AtRule>();
        root.walkAtRules('keyframes', (at: AtRule) => {
            keyframes.set(at.params, at);
        });

        const isInReducedMotion = (node: Rule) => {
            let parent = node.parent;
            while (parent) {
                if (parent.type === 'atrule' && (parent as AtRule).name === 'media' && (/prefers-reduced-motion:\s*reduce/).test((parent as AtRule).params)) {
                    return true;
                }
                parent = parent.parent as typeof parent;
            }
            return false;
        };

        test('compiles with sass and has flap and bob keyframes', () => {
            expect(css.length).toBeGreaterThan(0);
            expect([...keyframes.keys()].sort()).toEqual(['sp-pigeon-bob', 'sp-pigeon-flap']);
        });

        test('every animation-name used has a matching @keyframes', () => {
            const used: string[] = [];
            root.walkDecls(/^animation(-name)?$/, (d: Declaration) => {
                if (d.prop === 'animation-name') {
                    used.push(...d.value.split(',').map((v) => v.trim()));
                } else if (d.value.trim() !== 'none') {
                    used.push(...d.value.split(/[\s,]+/).filter((t) => t.startsWith('sp-')));
                }
            });

            expect(used.length).toBeGreaterThan(0);
            used.forEach((name) => expect(keyframes.has(name)).toBe(true));
        });

        test('keyframes animate only transform or opacity', () => {
            keyframes.forEach((at) => {
                at.walkDecls((d: Declaration) => {
                    expect(['transform', 'opacity']).toContain(d.prop);
                });
            });
        });

        test('0.3s ease-in-out alternate infinite timing and the far-wing delay', () => {
            const decls: Record<string, string> = {};
            root.walkRules((rule: Rule) => {
                if (isInReducedMotion(rule)) {
                    return;
                }
                rule.walkDecls((d: Declaration) => {
                    decls[`${rule.selector.replace(/\s+/g, ' ')}|${d.prop}`] = d.value;
                });
            });
            const shared = '.sp-pigeon__bird, .sp-pigeon__wing';

            expect(decls[`${shared}|animation-duration`]).toBe('0.3s');
            expect(decls[`${shared}|animation-direction`]).toBe('alternate');
            expect(decls[`${shared}|animation-iteration-count`]).toBe('infinite');
            expect(decls[`${shared}|animation-timing-function`]).toBe('ease-in-out');
            expect(decls[`${shared}|transform-box`]).toBe('view-box');
            expect(decls['.sp-pigeon__wing--far|animation-delay']).toBe('-0.06s');
            expect(decls['.sp-pigeon__wing--near|animation-delay']).toBeUndefined();
        });

        test('reduced motion sets animation: none on every animated selector and folds the wing', () => {
            const animated = new Set<string>();
            const stopped = new Set<string>();
            const reducedDecls: Record<string, string> = {};

            root.walkRules((rule: Rule) => {
                const selectors = rule.selectors.map((s) => s.trim());
                rule.walkDecls((d: Declaration) => {
                    if (isInReducedMotion(rule)) {
                        selectors.forEach((s) => {
                            reducedDecls[`${s}|${d.prop}`] = d.value;
                        });
                        if ((d.prop === 'animation' || d.prop === 'animation-name') && d.value.trim() === 'none') {
                            selectors.forEach((s) => stopped.add(s));
                        }
                    } else if (d.prop === 'animation-name' || (d.prop === 'animation' && d.value.trim() !== 'none')) {
                        selectors.forEach((s) => animated.add(s));
                    }
                });
            });

            expect(animated.size).toBeGreaterThan(0);
            animated.forEach((s) => {
                // A selector is stopped if it, or a class it carries, is stopped.
                const covered = stopped.has(s) || [...stopped].some((st) => s.includes(st));
                expect(covered).toBe(true);
            });
            expect(stopped).toEqual(new Set(['.sp-pigeon__bird', '.sp-pigeon__wing']));
            expect(reducedDecls['.sp-pigeon__wing--near|transform']).toBe('rotate(-64deg) scale(0.78)');
            expect(reducedDecls['.sp-pigeon__wing--far|opacity']).toBe('0');
        });
    });

    describe('exports and branding', () => {
        test('index default export is the component', () => {
            expect(PigeonLoaderFromIndex).toBe(PigeonLoader);

            renderWithContext(<PigeonLoaderFromIndex/>);
            expect(screen.getByRole('status')).toBeInTheDocument();
        });

        test('no "Mattermost" text in the rendered output or source, outside the licence header', () => {
            const {container} = renderSvg();
            expect(container.innerHTML).not.toMatch(/mattermost/i);

            const stripHeader = (s: string) => s.replace(/^\/\/ Copyright \(c\) 2015-present Mattermost, Inc\. All Rights Reserved\.\r?\n/, '');
            [tsxSource, indexSource, scssSource].forEach((src) => {
                expect(stripHeader(src)).not.toMatch(/mattermost/i);
            });
        });
    });
});

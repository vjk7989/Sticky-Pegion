// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';

// These tests compile sass/base/_structure.scss and check the Huly panel rules, which apply only while the
// product rail is shown (#root:has(.ProductRail)), and that every other rule is as it was in the root commit.

const channelsRoot = path.resolve(__dirname, '../../..');
const sassDir = path.join(channelsRoot, 'src', 'sass');
const structurePath = path.join(sassDir, 'base', '_structure.scss');

// The repo's first commit: the no-rail rules must match this version, not HEAD.

function loadSass() {
    // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
    const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
    const entry = candidates.find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error('sass.node.js not found');
    }
    return require(entry);
}

function compile(source: string): string {
    const sass = loadSass();
    return sass.compileString(source, {
        loadPaths: [sassDir],
        url: new URL(`file:///${structurePath.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
}

const currentCss = compile(fs.readFileSync(structurePath, 'utf8'));
const rootCommitCss = compile(fs.readFileSync(path.join(__dirname, '__fixtures__', 'structure_root.scss.txt'), 'utf8'));

type FlatRule = {media: string; selector: string; decls: Record<string, string>};

// Every rule with the media queries around it, its selector and its declarations.
function flatten(css: string): FlatRule[] {
    const out: FlatRule[] = [];
    const walk = (container: Container, media: string) => {
        container.each((node) => {
            if (node.type === 'rule') {
                const rule = node as Rule;
                const decls: Record<string, string> = {};
                rule.each((child) => {
                    if (child.type === 'decl') {
                        decls[child.prop] = child.value;
                    }
                });
                out.push({media, selector: rule.selector.replace(/\s+/g, ' '), decls});
            } else if (node.type === 'atrule' && (node as AtRule).name === 'media') {
                walk(node as AtRule, `${media}@${(node as AtRule).params}`);
            }
        });
    };
    walk(postcss.parse(css), '');
    return out;
}

const current = flatten(currentCss);
const railOnly = (rule: FlatRule) => rule.selector.includes('.ProductRail');

// The declarations the rail rules give a selector: every rule that names the rail, ends in `target`
// and sits in the desktop media query, merged in source order.
function railDecls(target: string, extra?: string): Record<string, string> {
    const merged: Record<string, string> = {};
    for (const rule of current) {
        const matches = rule.media.includes('(min-width: 769px)') &&
            rule.selector.split(',').some((sel) => railOnly({...rule, selector: sel}) && sel.trim().endsWith(target) && (!extra || sel.includes(extra)));
        if (matches) {
            Object.assign(merged, rule.decls);
        }
    }
    return merged;
}

describe('structure: Huly panels with the product rail', () => {
    test.each(['#SidebarContainer', '#channel_view', '.product-wrapper', '#sidebar-right'])('%s is an 8px-radius card with a 1px border', (target) => {
        const decls = railDecls(target);

        expect(decls['border-radius']).toBe('var(--sp-radius-8)');
        expect(decls.border).toBe('1px solid var(--sp-divider)');
    });

    test.each(['#channel_view', '#sidebar-right'])('%s clips its content', (target) => {
        expect(railDecls(target).overflow).toBe('hidden');
    });

    test.each(['#SidebarContainer', '.product-wrapper'])('%s keeps its upstream overflow (no overflow change)', (target) => {
        expect(railDecls(target).overflow).toBeUndefined();
    });

    test('--sp-radius-8 is 8px and --sp-space-4 is 4px', () => {
        const tokens = fs.readFileSync(path.join(sassDir, 'base', '_sp_tokens.scss'), 'utf8');

        expect(tokens).toMatch(/--sp-radius-8:\s*8px;/);
        expect(tokens).toMatch(/--sp-space-4:\s*4px;/);
    });

    test('the main wrapper no longer draws a panel, and keeps an 8px inset', () => {
        const decls = railDecls('.main-wrapper');

        expect(decls['background-color']).toBe('transparent');
        expect(decls.border).toBe('none');
        expect(decls['border-radius']).toBe('0');
        expect(decls.margin).toBe('0 8px 8px 0');
    });

    test('the sidebar is --sp-space-4 from the center, and the right-hand side --sp-space-4 from it while open', () => {
        expect(railDecls('#SidebarContainer')['margin-right']).toBe('var(--sp-space-4)');
        expect(railDecls('.sidebar--right--width-holder', '.rhs-open')['margin-left']).toBe('var(--sp-space-4)');
    });

    test('the center and right-hand panels use the panel surface, the sidebar the nav surface', () => {
        expect(railDecls('#channel_view')['background-color']).toBe('var(--sp-panel-bg)');
        expect(railDecls('.product-wrapper')['background-color']).toBe('var(--sp-panel-bg)');
        expect(railDecls('#sidebar-right')['background-color']).toBe('var(--sp-panel-bg)');
        expect(railDecls('#SidebarContainer')['background-color']).toBe('var(--sp-nav-bg)');
    });

    test('sidebar rows are 28px high with 13px text', () => {
        const decls = railDecls('.SidebarChannel .SidebarLink');

        expect(decls.height).toBe('28px');
        expect(decls['font-size']).toBe('13px');
    });

    test('section headers are 28px high with 11px text', () => {
        expect(railDecls('.SidebarChannelGroup .SidebarChannelGroupHeader')).toMatchObject({height: '28px', 'font-size': '11px'});
        expect(railDecls('.SidebarChannelGroupHeader_groupButton')).toMatchObject({height: '28px', 'font-size': '11px'});
    });

    test('the panel rules are for desktop only, so mobile keeps its single panel', () => {
        // 3b.4.5: the one rule outside the media query is the rail #root backdrop, which has no card props.
        const panelProps = ['border', 'border-radius', 'background-color', 'height', 'font-size'];
        const panelRules = current.filter((rule) => rule.selector.includes(':has(> .ProductRail)') && panelProps.some((prop) => prop in rule.decls));
        const backdrop = panelRules.filter((rule) => rule.media === '');

        expect(backdrop).toEqual([{media: '', selector: '#root:has(> .ProductRail):not(.console__root), body.app__body #root:has(> .ProductRail):not(.console__root)', decls: {'background-color': 'var(--sp-app-bg)'}}]);
        expect(panelRules.length).toBeGreaterThan(1);
        for (const rule of panelRules.filter((r) => r !== backdrop[0])) {
            expect(rule.media).toContain('(min-width: 769px)');
        }
    });

    test('every rule that does not name the rail is as it was in the root commit, except the #channel_view card', () => {
        // 3b.4.5 (plan §8.8) restyles `#channel_view.channel-view` for every layout: radius 8 and the panel surface.
        const card = '#channel_view.channel-view';
        const withoutRail = (rules: FlatRule[]) => rules.filter((rule) => !railOnly(rule)).map((rule) => JSON.stringify(rule));

        // 3b.7.4: the bare `body` backdrop follows the theme (--sp-app-bg) so the reset page is not light-only.
        const expected = flatten(rootCommitCss).map((rule) => {
            if (rule.selector === card && rule.media === '') {
                return {...rule, decls: {...rule.decls, 'border-radius': 'var(--sp-radius-8)', background: 'var(--sp-panel-bg)'}};
            }

            // 3b.7.4 fix round 1: bare body text is --sp-text-caption and `.sticky` (header_footer_template, mfa) no
            // longer paints white over the backdrop.
            if (rule.selector === 'body' && rule.media === '') {
                return {...rule, decls: {...rule.decls, background: 'var(--sp-app-bg)', color: 'var(--sp-text-caption)'}};
            }
            return rule.selector === '.sticky' && rule.media === '' ? {...rule, decls: {...rule.decls, background: 'var(--sp-app-bg)'}} : rule;
        });

        expect(expected.some((rule) => rule.selector === card)).toBe(true);
        expect(withoutRail(current)).toEqual(withoutRail(expected));
    });

    test('the admin console grid is unchanged', () => {
        // The panel rules name console__root only to exclude it.
        const consoleRules = (rules: FlatRule[]) => rules.filter((rule) => rule.selector.includes('console__root') && !rule.selector.includes(':not(.console__root)')).map((rule) => JSON.stringify(rule));

        expect(consoleRules(current)).toEqual(consoleRules(flatten(rootCommitCss)));
    });
});

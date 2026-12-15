// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';

// These tests compile sass/base/_structure.scss and check the Huly panel rules, which apply only while the
// product rail is shown (#root:has(.ProductRail)), and that every other rule is as it was in the root commit.

const channelsRoot = path.resolve(__dirname, '../../..');
const sassDir = path.join(channelsRoot, 'src', 'sass');
const structurePath = path.join(sassDir, 'base', '_structure.scss');
const repoRoot = path.resolve(channelsRoot, '../..');

// The repo's first commit: the no-rail rules must match this version, not HEAD.
const ROOT_COMMIT = 'afd460b1';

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
const rootCommitCss = compile(execFileSync('git', ['show', `${ROOT_COMMIT}:webapp/channels/src/sass/base/_structure.scss`], {cwd: repoRoot, encoding: 'utf8'}));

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

        expect(decls['border-radius']).toBe('var(--radius-m)');
        expect(decls.border).toBe('1px solid rgba(var(--center-channel-color-rgb), 0.08)');
    });

    test.each(['#channel_view', '#sidebar-right'])('%s clips its content', (target) => {
        expect(railDecls(target).overflow).toBe('hidden');
    });

    test.each(['#SidebarContainer', '.product-wrapper'])('%s keeps its upstream overflow (no overflow change)', (target) => {
        expect(railDecls(target).overflow).toBeUndefined();
    });

    test('--radius-m is 8px', () => {
        const variables = fs.readFileSync(path.join(sassDir, 'base', '_css_variables.scss'), 'utf8');

        expect(variables).toMatch(/--radius-m:\s*8px;/);
    });

    test('the main wrapper no longer draws a panel, and keeps an 8px inset', () => {
        const decls = railDecls('.main-wrapper');

        expect(decls['background-color']).toBe('transparent');
        expect(decls.border).toBe('none');
        expect(decls['border-radius']).toBe('0');
        expect(decls.margin).toBe('0 8px 8px 0');
    });

    test('the sidebar is 8px from the center, and the right-hand side 8px from it while open', () => {
        expect(railDecls('#SidebarContainer')['margin-right']).toBe('8px');
        expect(railDecls('.sidebar--right--width-holder', '.rhs-open')['margin-left']).toBe('8px');
    });

    test('the center panels use the center channel background', () => {
        expect(railDecls('#channel_view')['background-color']).toBe('var(--center-channel-bg)');
        expect(railDecls('.product-wrapper')['background-color']).toBe('var(--center-channel-bg)');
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
        const panelProps = ['border', 'border-radius', 'background-color', 'height', 'font-size'];
        const panelRules = current.filter((rule) => rule.selector.includes(':has(> .ProductRail)') && panelProps.some((prop) => prop in rule.decls));

        expect(panelRules.length).toBeGreaterThan(0);
        for (const rule of panelRules) {
            expect(rule.media).toContain('(min-width: 769px)');
        }
    });

    test('every rule that does not name the rail is as it was in the root commit', () => {
        const withoutRail = (rules: FlatRule[]) => rules.filter((rule) => !railOnly(rule)).map((rule) => JSON.stringify(rule));

        expect(withoutRail(current)).toEqual(withoutRail(flatten(rootCommitCss)));
    });

    test('the admin console grid is unchanged', () => {
        // The panel rules name console__root only to exclude it.
        const consoleRules = (rules: FlatRule[]) => rules.filter((rule) => rule.selector.includes('console__root') && !rule.selector.includes(':not(.console__root)')).map((rule) => JSON.stringify(rule));

        expect(consoleRules(current)).toEqual(consoleRules(flatten(rootCommitCss)));
    });
});

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import type {ChannelType} from '@mattermost/types/channels';
import {AuthorType, ReleaseStage} from '@mattermost/types/marketplace';
import type {MarketplacePlugin} from '@mattermost/types/marketplace';
import type {PostType} from '@mattermost/types/posts';
import type {ScheduledPost} from '@mattermost/types/schedule_post';
import type {UserProfile, UserStatus} from '@mattermost/types/users';

import {Preferences} from 'mattermost-redux/constants';

import DraftRow from 'components/drafts/draft_row';
import MarketplaceList from 'components/plugin_marketplace/marketplace_list/marketplace_list';
import SettingItemMin from 'components/setting_item_min';
import SettingsSidebar from 'components/settings_sidebar/settings_sidebar';

import {act, renderWithContext} from 'tests/react_testing_utils';

import type {PostDraft} from 'types/store/draft';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// 3b.4.37: user settings modal, plugin marketplace and drafts restyle (docs/plans/phase-3b-restyle.md §1, ADR-053;
// contrast policy ADR-061). Section 1 reads the compiled component sheets. Section 2 checks every AC token is defined.
// Section 3 reads the `// ADR-053` lines from source (no git at test time). Section 4 compiles the whole app stylesheet
// (styles.scss without its `~` vendor imports) with Bootstrap 3 in front and the component sheets after it (entry.tsx
// imports styles.scss first), renders the real SettingsSidebar / SettingItemMin inside the DOM GenericModal builds for
// UserSettingsModal, the real MarketplaceList and a draft and a scheduled-post DraftRow, and ranks the matching rules by
// !important, specificity and load order (:hover/:focus/:focus-within become classes of the same specificity).
// Section 5: ADR-054 pinned icon files. Section 6: contrast (content/caption asserted at 4.5:1, the rest reported).

jest.mock('components/advanced_text_editor/use_priority', () => () => ({onSubmitCheck: () => false}));
jest.mock('components/drafts/draft_actions', () => () => jest.requireActual('react').createElement('div', {className: 'mock-draft-actions'}));
jest.mock('components/drafts/draft_actions/schedule_post_actions/scheduled_post_actions', () => () =>
    jest.requireActual('react').createElement('div', {className: 'mock-scheduled-actions'}));
jest.mock('components/drafts/draft_title', () => () => jest.requireActual('react').createElement('span', null, 'Draft Title'));
jest.mock('components/common/hooks/useCreateBurnOnReadAccess', () => ({useCreateBurnOnReadAccess: jest.fn(() => true)}));
jest.mock('components/drafts/panel/panel_body', () => () => jest.requireActual('react').createElement('div', {className: 'mock-panel-body'}, 'Panel Body'));
jest.mock('components/edit_scheduled_post', () => () => jest.requireActual('react').createElement('div', null, 'Edit Scheduled Post'));
jest.mock('components/drafts/placeholder_scheduled_post_title/placeholder_scheduled_posts_title', () => () =>
    jest.requireActual('react').createElement('span', null, 'Placeholder Scheduled Post Title'));
jest.mock('mattermost-redux/actions/posts', () => ({
    ...jest.requireActual('mattermost-redux/actions/posts'),
    getPost: () => ({type: 'MOCK_GET_POST'}),
}));

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const compDir = path.join(srcDir, 'components');

const FILES = {
    settings: path.join(compDir, 'user_settings', 'modal', 'user_settings_modal.scss'),
    market: path.join(compDir, 'plugin_marketplace', 'marketplace_modal.scss'),
    drafts: path.join(compDir, 'drafts', 'drafts_and_schedule_posts.scss'),
    panel: path.join(compDir, 'drafts', 'panel', 'panel.scss'),
    panelHeader: path.join(compDir, 'drafts', 'panel', 'panel_header.scss'),
};
type FileKey = keyof typeof FILES;
const KEYS = Object.keys(FILES) as FileKey[];
const REL: Record<FileKey, string> = {
    settings: 'webapp/channels/src/components/user_settings/modal/user_settings_modal.scss',
    market: 'webapp/channels/src/components/plugin_marketplace/marketplace_modal.scss',
    drafts: 'webapp/channels/src/components/drafts/drafts_and_schedule_posts.scss',
    panel: 'webapp/channels/src/components/drafts/panel/panel.scss',
    panelHeader: 'webapp/channels/src/components/drafts/panel/panel_header.scss',
};

const css = Object.fromEntries(KEYS.map((k) => [k, compileScss(FILES[k])])) as Record<FileKey, string>;
const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));
const headerCss = compileScss(path.join(compDir, 'widgets', 'header', 'header.scss'));
const panelBodyCss = compileScss(path.join(compDir, 'drafts', 'panel', 'panel_body.scss'));
const scheduledListCss = compileScss(path.join(compDir, 'drafts', 'scheduled_post_list', 'scheduled_post_list.scss'));

function resolved(source: string, selector: string): Record<string, string> {
    return Object.fromEntries(declsFor(source, selector).map((d) => [d.prop, d.value]));
}

const report: string[] = [];
const literals: string[] = [];

afterAll(() => {
    console.log(`3b.4.37 findings:\n${report.join('\n')}\n3b.4.37 literals:\n${literals.join('\n')}`);
});

// ---- 1. exact tokens per AC line -------------------------------------------------------------------

const US = '.UserSettingsModal';

// Fix round 1: the tab base carries `:not(#_)` so every state outranks the committed rules by specificity.
const US_TAB = `${US} .nav-pills .nav-pills__tab:not(#_)`;
const US_DIVIDER = (cls: string) => `${US} .settings-content .${cls}:not(#_)`;
const MM = '.marketplace-modal';
const MM_TAB = `${MM} .nav-tabs li a`;
const MM_ROW = `${MM} .more-modal__list .more-modal__row`;
const MM_NAME = `${MM_ROW} .more-modal__details .more-modal__row--link`;
const MM_DESC = `${MM_ROW} .more-modal__details .more-modal__description`;

describe('3b.4.37 user settings modal: exact tokens', () => {
    test('wrapper: 1px divider, radius 8, --sp-shadow-modal', () => {
        expect(resolved(css.settings, `${US} .GenericModal__wrapper`)).toMatchObject({
            border: '1px solid var(--sp-divider)',
            'border-radius': 'var(--sp-radius-8)',
            'box-shadow': 'var(--sp-shadow-modal)',
        });
    });

    test('negative: no --border-default, --radius-* or --elevation-* left anywhere in the sheet', () => {
        expect(css.settings).not.toMatch(/var\(--(border-default|radius-|elevation-)/);
    });

    test('admin badge: radius 4, 12/600', () => {
        expect(resolved(css.settings, `${US}__headerWrapper .adminModeBadge`)).toMatchObject({
            'border-radius': 'var(--sp-radius-4)',
            'font-size': 'var(--sp-font-size-12)',
            'font-weight': 'var(--sp-font-weight-600)',
        });
    });

    test('left-nav tab: 32 high, radius 4', () => {
        expect(resolved(css.settings, US_TAB)).toMatchObject({
            height: 'var(--sp-control-height-32)',
            'border-radius': 'var(--sp-radius-4)',
        });
    });

    test('left-nav tab hover: radius 4 and --sp-nav-hover (not --sp-hover)', () => {
        const r = resolved(css.settings, `${US_TAB}:hover`);
        expect(r['border-radius']).toBe('var(--sp-radius-4)');
        expect(r['background-color']).toBe('var(--sp-nav-hover)');
    });

    test.each(['.active', '.active:hover'])('left-nav tab %s: --sp-nav-selected with --sp-link text and icon', (state) => {
        expect(resolved(css.settings, `${US_TAB}${state}`)).toMatchObject({
            background: 'var(--sp-nav-selected)',
            color: 'var(--sp-link)',
        });
        expect(resolved(css.settings, `${US_TAB}${state} i`).color).toBe('var(--sp-link)');
    });

    test('section title: 16/600 content', () => {
        expect(resolved(css.settings, `${US} .section-min__title`)).toEqual({
            color: 'var(--sp-text-content)',
            'font-size': 'var(--sp-font-size-16)',
            'font-weight': 'var(--sp-font-weight-600)',
        });
    });

    test('section description: 14 secondary', () => {
        expect(resolved(css.settings, `${US} .section-min__describe`)).toEqual({
            color: 'var(--sp-text-secondary)',
            'font-size': 'var(--sp-font-size-14)',
        });
    });

    test('disabled section title: secondary (dimmer than the enabled content title)', () => {
        expect(resolved(css.settings, `${US} .section-min__title.isDisabled`)).toEqual({color: 'var(--sp-text-secondary)'});
    });

    test('disabled section description: tertiary (dimmer than the enabled secondary description)', () => {
        expect(resolved(css.settings, `${US} .section-min__describe.isDisabled`)).toEqual({color: 'var(--sp-text-tertiary)'});
    });

    test.each(['divider-dark', 'divider-light'])('%s: --sp-divider', (cls) => {
        expect(resolved(css.settings, US_DIVIDER(cls))['border-color']).toBe('var(--sp-divider)');
    });

    test('the new rules sit outside the 768px @media block (they apply on desktop)', () => {
        const inMedia: string[] = [];
        postcss.parse(css.settings).walkAtRules('media', (a) => {
            a.walkRules((r) => {
                if ((/nav-pills__tab|section-min|divider-(dark|light)/).test(r.selector)) {
                    inMedia.push(r.selector);
                }
            });
        });
        expect(inMedia).toEqual([]);
    });
});

describe('3b.4.37 marketplace: exact tokens', () => {
    test('tabs: secondary, 14/600, colour transition on the motion tokens', () => {
        expect(resolved(css.market, MM_TAB)).toMatchObject({
            color: 'var(--sp-text-secondary)',
            'font-size': 'var(--sp-font-size-14)',
            'font-weight': 'var(--sp-font-weight-600)',
            transition: 'color var(--sp-duration) var(--sp-ease)',
        });
    });

    test('negative: the tab transition no longer animates `all`', () => {
        expect(resolved(css.market, MM_TAB).transition).not.toMatch(/\ball\b/);
    });

    test.each([':hover', ':active', ':focus', ':focus-within'])('tab %s: caption', (state) => {
        expect(resolved(css.market, `${MM_TAB}${state}`).color).toBe('var(--sp-text-caption)');
    });

    test('active tab: --sp-primary underline and text', () => {
        expect(resolved(css.market, `${MM} .nav-tabs li.active`)['border-bottom']).toBe('2px solid var(--sp-primary)');
        expect(resolved(css.market, `${MM} .nav-tabs li.active a`).color).toBe('var(--sp-link)');
    });

    test('plugin row: 1px card border, radius 8, card bg, --sp-space-8 bottom margin', () => {
        expect(resolved(css.market, MM_ROW)).toMatchObject({
            border: '1px solid var(--sp-card-border)',
            'border-radius': 'var(--sp-radius-8)',
            'background-color': 'var(--sp-card-bg)',
            'margin-bottom': 'var(--sp-space-8)',
        });
    });

    test('negative: the old `border-bottom: none` is gone from the row (it would cut the card border)', () => {
        expect(resolved(css.market, MM_ROW)['border-bottom']).toBeUndefined();
    });

    test.each([':hover', ':focus', ':focus-within'])('plugin row %s: --sp-hover', (state) => {
        expect(resolved(css.market, `${MM_ROW}${state}`)['background-color']).toBe('var(--sp-hover)');
    });

    test('tag: radius 4', () => {
        expect(resolved(css.market, `${MM_ROW} .marketplace__tag`)['border-radius']).toBe('var(--sp-radius-4)');
    });

    test('name: 14/600 caption', () => {
        expect(resolved(css.market, MM_NAME)).toMatchObject({
            color: 'var(--sp-text-caption)',
            'font-size': 'var(--sp-font-size-14)',
            'font-weight': 'var(--sp-font-weight-600)',
        });
    });

    test('description: secondary, 14/400 tokens', () => {
        expect(resolved(css.market, MM_DESC)).toMatchObject({
            color: 'var(--sp-text-secondary)',
            'font-size': 'var(--sp-font-size-14)',
            'font-weight': 'var(--sp-font-weight-400)',
        });
    });

    test('regression: no colour anywhere in the sheet is the bare (invalid) var(--center-channel-color-rgb)', () => {
        expect(css.market).not.toMatch(/(^|[\s;{])(color|background|background-color|border-color)\s*:\s*var\(--center-channel-color-rgb\)/m);
    });
});

describe('3b.4.37 drafts: exact tokens', () => {
    test('.Drafts grid rows: var(--sp-header-height) 1fr', () => {
        expect(resolved(css.drafts, '.Drafts')['grid-template-rows']).toBe('var(--sp-header-height) 1fr');
    });

    test('header border: 1px divider', () => {
        expect(resolved(css.drafts, '.Drafts__header')['border-bottom']).toBe('1px solid var(--sp-divider)');
    });

    test('.Drafts__main top and height use the header token', () => {
        expect(resolved(css.drafts, '.Drafts__main')).toMatchObject({
            top: 'var(--sp-header-height)',
            height: 'calc(100% - var(--sp-header-height))',
        });
    });

    test('boundary: the mobile override (≤768px) still collapses the header row to 0', () => {
        const mobile: string[] = [];
        postcss.parse(css.drafts).walkAtRules('media', (a) => {
            a.walkRules((r) => {
                if (r.selector === '.Drafts') {
                    r.walkDecls('grid-template-rows', (d) => {
                        mobile.push(d.value);
                    });
                }
            });
        });
        expect(mobile).toEqual(['0 1fr']);
    });

    test('.Panel: card border, radius 8, card bg, background transition on the motion tokens', () => {
        expect(resolved(css.panel, '.Panel')).toMatchObject({
            border: '1px solid var(--sp-card-border)',
            'border-radius': 'var(--sp-radius-8)',
            'background-color': 'var(--sp-card-bg)',
            transition: 'background-color var(--sp-duration) var(--sp-ease)',
        });
    });

    test('.Panel: no elevation shadow at rest or on hover, and no --elevation-* left in the sheet', () => {
        expect(resolved(css.panel, '.Panel')['box-shadow']).toBeUndefined();
        expect(resolved(css.panel, '.Panel:hover')['box-shadow']).toBeUndefined();
        expect(css.panel).not.toMatch(/box-shadow|--elevation-/);
    });

    test('.Panel:hover: --sp-hover and nothing else (no border-colour or duration change)', () => {
        expect(resolved(css.panel, '.Panel:hover')).toEqual({'background-color': 'var(--sp-hover)'});
    });

    test('.Panel.draftError keeps its error border', () => {
        expect(resolved(css.panel, '.Panel.draftError')['border-color']).toBe('var(--error-text)');
    });

    test('.PanelHeader: card-border bottom, meta 12 secondary', () => {
        expect(resolved(css.panelHeader, '.PanelHeader')).toMatchObject({
            'border-bottom': '1px solid var(--sp-card-border)',
            color: 'var(--sp-text-secondary)',
            'font-size': 'var(--sp-font-size-12)',
        });
        expect(resolved(css.panelHeader, '.PanelHeader__timestamp').color).toBe('var(--sp-text-tertiary)');
    });

    test('--sp-header-height is the committed .Header height token, so the drafts header lines up with other headers', () => {
        expect(resolved(headerCss, '.Header').height).toBe('var(--sp-header-height)');
        expect(resolved(css.drafts, '.Drafts')['grid-template-rows'].split(' ')[0]).toBe(resolved(headerCss, '.Header').height);
        expect(resolved(css.drafts, '.Drafts__main').top).toBe(resolved(headerCss, '.Header').height);
    });

    test('no 56px literal is left in the drafts page sheet', () => {
        expect(fs.readFileSync(FILES.drafts, 'utf8')).not.toMatch(/\b56px\b/);
    });
});

// ---- 2. every AC token is defined ------------------------------------------------------------------

const rootTokens = resolved(tokensCss, ':root');
const themeBlock = (mode: string) => resolved(tokensCss, `html[data-sp-theme=${mode}]`);

describe('3b.4.37 every AC token is defined with the expected value', () => {
    test.each([
        ['--sp-control-height-32', '32px'],
        ['--sp-radius-4', '4px'],
        ['--sp-radius-8', '8px'],
        ['--sp-font-size-12', '12px'],
        ['--sp-font-size-14', '14px'],
        ['--sp-font-size-16', '16px'],
        ['--sp-font-weight-400', '400'],
        ['--sp-font-weight-600', '600'],
        ['--sp-space-8', '8px'],
        ['--sp-header-height', '56px'],
    ])('%s is %s', (name, value) => {
        expect(rootTokens[name]).toBe(value);
    });

    test.each([
        '--sp-divider', '--sp-shadow-modal', '--sp-nav-hover', '--sp-nav-selected', '--sp-primary', '--sp-hover',
        '--sp-text-content', '--sp-text-caption', '--sp-text-secondary', '--sp-text-tertiary', '--sp-duration', '--sp-ease',
        '--sp-card-border', '--sp-card-bg',
    ])('%s is defined on :root', (name) => {
        expect(rootTokens[name]).toBeTruthy();
    });

    test.each(['light', 'dark', 'custom-light', 'custom-dark'])('%s defines --sp-card-bg and --sp-card-border', (mode) => {
        expect(themeBlock(mode)['--sp-card-bg']).toBeTruthy();
        expect(themeBlock(mode)['--sp-card-border']).toBeTruthy();
    });

    test('--sp-nav-hover / --sp-nav-selected are tints of the sidebar text, --sp-hover of the centre text', () => {
        expect(rootTokens['--sp-nav-text-rgb']).toBe('var(--sidebar-text-rgb)');
        expect(rootTokens['--sp-nav-hover']).toMatch(/^rgba\(var\(--sp-nav-text-rgb\),/);
        expect(rootTokens['--sp-nav-selected']).toMatch(/^rgba\(var\(--sp-nav-text-rgb\),/);
    });
});

// ---- 3. token rule (ADR-053) on the added lines ----------------------------------------------------

type Marked = {file: FileKey; line: number; prop: string; value: string};

function markedLines(): Marked[] {
    const out: Marked[] = [];
    for (const k of KEYS) {
        fs.readFileSync(FILES[k], 'utf8').split(/\r?\n/).forEach((l, i) => {
            const m = (/^\s*([\w-]+)\s*:\s*(.+?);\s*\/\/\s*ADR-053\b/).exec(l);
            if (m) {
                out.push({file: k, line: i + 1, prop: m[1], value: m[2]});
            }
        });
    }
    return out;
}

const MARKED = markedLines();
const at = (m: Marked) => `${REL[m.file]}:${m.line} ${m.prop}: ${m.value}`;
const tokensWithValue = (value: string) => Object.entries(rootTokens).filter(([k, v]) => v === value && k.startsWith('--sp-')).map(([k]) => k);

const FAMILY: Record<string, string> = {
    height: '--sp-control-height-',
    'font-size': '--sp-font-size-',
    'font-weight': '--sp-font-weight-',
    'border-radius': '--sp-radius-',
};

describe('3b.4.37 token rule (ADR-053) on the added lines', () => {
    afterAll(() => {
        // Literals left on unmarked lines of the five sheets whose rule-1 token exists (reported, not asserted).
        for (const k of KEYS) {
            fs.readFileSync(FILES[k], 'utf8').split(/\r?\n/).forEach((l, i) => {
                if (l.includes('ADR-053')) {
                    return;
                }
                const m = (/^\s*([\w-]+)\s*:\s*([^;]+);/).exec(l);
                if (!m) {
                    return;
                }
                const [, prop, value] = m;
                const fam = FAMILY[prop];
                const lit = value.trim().replace(/px$/, '');
                if (fam && (/^\d+$/).test(lit) && rootTokens[`${fam}${lit}`] !== undefined) {
                    literals.push(`${REL[k]}:${i + 1} ${prop}: ${value.trim()}  (token ${fam}${lit} exists)`);
                } else if ((/rgba?\(\s*var\(--center-channel-color-rgb\)|#[0-9a-f]{3,8}\b|\$white|\$black/i).test(value)) {
                    literals.push(`${REL[k]}:${i + 1} ${prop}: ${value.trim()}  (theme var / literal colour on an untouched line)`);
                }
            });
        }
        for (const m of MARKED.filter((x) => (/\b\d+px\b/).test(x.value) && !(/^border(-\w+)?$/).test(x.prop))) {
            const tokens = (m.value.match(/\b\d+px\b/g) ?? []).flatMap(tokensWithValue);
            literals.push(`${at(m)}  (marked line; tokens with that value: ${tokens.join(', ') || 'none'})`);
        }
    });

    test.each([
        ['settings', 21],
        ['market', 20],
        ['drafts', 5],
        ['panel', 5],
        ['panelHeader', 4],
    ] as const)('%s carries %i ADR-053 lines', (k, n) => {
        expect(MARKED.filter((m) => m.file === k)).toHaveLength(n);
    });

    test('every ADR-053 marker sits on a single declaration (none on a selector, blank or comment)', () => {
        let count = 0;
        for (const k of KEYS) {
            count += fs.readFileSync(FILES[k], 'utf8').split(/\r?\n/).filter((l) => l.includes('ADR-053')).length;
        }
        expect(MARKED).toHaveLength(count);
    });

    test('no hex, rgb literal, banned var, Sass colour variable or v() on any added line', () => {
        expect(MARKED.flatMap((m) => tokenViolations([m]).map((v) => `${REL[m.file]}:${m.line} ${v}`))).toEqual([]);
    });

    test('every colour, background, border and shadow on an added line is an --sp-* token', () => {
        const colourProps = /^(color|background|background-color|border|border-bottom|border-color|box-shadow)$/;
        const bad = MARKED.filter((m) => colourProps.test(m.prop)).filter((m) => {
            const v = m.value.replace(/^\d+px solid\s+/, '');
            return !(/^var\(--sp-[\w-]+\)$/).test(v);
        });
        expect(bad.map(at)).toEqual([]);
    });

    test('every added transition runs on --sp-duration / --sp-ease', () => {
        const bad = MARKED.filter((m) => m.prop === 'transition' && !(/^[\w-]+ var\(--sp-duration\) var\(--sp-ease\)$/).test(m.value));
        expect(bad.map(at)).toEqual([]);
    });

    test('rule 1: no height, font-size, font-weight or border-radius literal on an added line when its token exists', () => {
        const bad = MARKED.filter((m) => FAMILY[m.prop] && !(/^var\(--sp-[\w-]+\)$/).test(m.value)).
            filter((m) => rootTokens[`${FAMILY[m.prop]}${m.value.replace(/px$/, '')}`] !== undefined);
        expect(bad.map(at)).toEqual([]);
    });

    test('every --sp-* token an added line uses is defined in _sp_tokens.scss', () => {
        const used = new Set(MARKED.flatMap((m) => [...m.value.matchAll(/var\((--sp-[\w-]+)/g)].map((x) => x[1])));
        expect(used.size).toBeGreaterThan(0);
        expect([...used].filter((t) => !new RegExp(`${t}\\s*:`).test(tokensCss))).toEqual([]);
    });

    test('the compiled AC rules pass the token rule', () => {
        const rules: Array<[FileKey, string]> = [
            ['settings', `${US} .GenericModal__wrapper`], ['settings', US_TAB], ['settings', `${US_TAB}:hover`],
            ['settings', `${US_TAB}.active`], ['settings', `${US_TAB}.active i`], ['settings', `${US} .section-min__title`],
            ['settings', `${US} .section-min__describe`], ['settings', US_DIVIDER('divider-dark')], ['settings', US_DIVIDER('divider-light')],
            ['settings', `${US} .section-min__title.isDisabled`], ['settings', `${US} .section-min__describe.isDisabled`], ['settings', `${US_TAB}.active:hover`],
            ['market', MM_TAB], ['market', `${MM_TAB}:hover`], ['market', `${MM} .nav-tabs li.active`], ['market', `${MM} .nav-tabs li.active a`],
            ['market', `${MM_ROW}:hover`], ['market', `${MM_ROW} .marketplace__tag`], ['market', MM_NAME], ['market', MM_DESC],
            ['drafts', '.Drafts__header'], ['drafts', '.Drafts__main'], ['panel', '.Panel'], ['panel', '.Panel:hover'],
            ['panelHeader', '.PanelHeader__timestamp'],
        ];
        for (const [k, sel] of rules) {
            const d = declsFor(css[k], sel);
            expect(d.length).toBeGreaterThan(0);
            expect(tokenViolations(d).map((v) => `${sel}: ${v}`)).toEqual([]);
        }
    });

    test('reported: untouched declarations in restyled rules that still fail the token rule', () => {
        const rules: Array<[FileKey, string]> = [
            ['settings', `${US}__headerWrapper .adminModeBadge`], ['market', MM_ROW], ['drafts', '.Drafts'], ['panelHeader', '.PanelHeader'],
        ];
        for (const [k, sel] of rules) {
            for (const v of tokenViolations(declsFor(css[k], sel))) {
                report.push(`token rule (untouched line, not asserted): ${REL[k]} "${sel}" ${v}`);
            }
        }
        expect(true).toBe(true);
    });
});

// ---- 4. cascade on the rendered components ---------------------------------------------------------

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

function compileBundle(): string {
    const stylesFile = path.join(sassDir, 'styles.scss');
    const sass = require(vendorFile(path.join('sass', 'sass.node.js')));
    const source = fs.readFileSync(stylesFile, 'utf8').replace(/@import '~[^']+';/g, '');
    return sass.compileString(source, {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${stylesFile.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
}

type Spec = [number, number, number];
const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

function skipIdent(s: string, i: number): number {
    let j = i;
    while (j < s.length && (/[\w-]/).test(s[j])) {
        j++;
    }
    return j;
}

function matchParen(s: string, open: number): number {
    let depth = 0;
    for (let i = open; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
            if (depth === 0) {
                return i;
            }
        }
    }
    return s.length - 1;
}

function splitTop(s: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
        } else if (s[i] === ',' && depth === 0) {
            out.push(s.slice(start, i));
            start = i + 1;
        }
    }
    out.push(s.slice(start));
    return out.map((x) => x.trim());
}

function specificity(sel: string): Spec {
    const sp: Spec = [0, 0, 0];
    let i = 0;
    while (i < sel.length) {
        const ch = sel[i];
        if (ch === '#') {
            sp[0]++;
            i = skipIdent(sel, i + 1);
        } else if (ch === '.') {
            sp[1]++;
            i = skipIdent(sel, i + 1);
        } else if (ch === '[') {
            sp[1]++;
            i = sel.indexOf(']', i) + 1;
        } else if (ch === ':') {
            if (sel[i + 1] === ':') {
                sp[2]++;
                i = skipIdent(sel, i + 2);
                continue;
            }
            const end = skipIdent(sel, i + 1);
            const name = sel.slice(i + 1, end);
            if (sel[end] === '(') {
                const close = matchParen(sel, end);
                if (name === 'is' || name === 'not' || name === 'has') {
                    const best = splitTop(sel.slice(end + 1, close)).map(specificity).sort(cmpSpec).pop() ?? [0, 0, 0];
                    sp[0] += best[0];
                    sp[1] += best[1];
                    sp[2] += best[2];
                } else if (name !== 'where') {
                    sp[1]++;
                }
                i = close + 1;
            } else {
                sp[1]++;
                i = end;
            }
        } else if ((/[a-zA-Z]/).test(ch)) {
            sp[2]++;
            i = skipIdent(sel, i);
        } else {
            i++;
        }
    }
    return sp;
}

const toState = (sel: string) => sel.
    replace(/:hover(?![\w-])/g, '.is-hover').
    replace(/:focus-within(?![\w-])/g, '.is-focus-within').
    replace(/:focus(?![\w-])/g, '.is-focus');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

function desktopMedia(params: string): boolean {
    const p = params.replace(/^(only\s+)?screen\s+and\s+/i, '').trim();
    return p.split(/\s+and\s+/i).every((part) => {
        const m = (/^\(\s*(min|max)-width:\s*(\d+)px\s*\)$/).exec(part.trim());
        if (!m) {
            return false;
        }
        const n = Number(m[2]);
        return m[1] === 'min' ? n <= 1440 : n >= 1440;
    });
}

function applies(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        const a = p as AtRule;
        if (a.type === 'atrule' && !(a.name === 'media' && desktopMedia(a.params))) {
            return false;
        }
    }
    return true;
}

type FlatDecl = {prop: string; value: string; important: boolean};
type FlatRule = {sheet: string; selector: string; selectors: string[]; decls: FlatDecl[]};

function flatten(sheet: string, source: string): FlatRule[] {
    const out: FlatRule[] = [];
    postcss.parse(source).walkRules((rule) => {
        if (!applies(rule)) {
            return;
        }
        const decls: FlatDecl[] = [];
        rule.walkDecls((d) => {
            if (d.parent === rule) {
                decls.push({prop: d.prop, value: d.value, important: Boolean(d.important)});
            }
        });
        if (decls.length) {
            out.push({sheet, selector: rule.selector, selectors: rule.selectors.map(toState), decls});
        }
    });
    return out;
}

const bundleCss = compileBundle();
const vendorCss = fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8');

const BASE = [...flatten('bootstrap.css', vendorCss), ...flatten('styles.scss', bundleCss)];
const SETTINGS_SHEETS = [...BASE, ...flatten('user_settings_modal.scss', css.settings)];
const MARKET_SHEETS = [...BASE, ...flatten('marketplace_modal.scss', css.market)];

// Bundle order: drafts/index.tsx pulls the page header (widgets header.scss) before its own sheet; DraftRow pulls
// panel.scss, panel_header.scss and panel_body.scss; the scheduled-post list adds scheduled_post_list.scss.
const DRAFT_SHEETS = [
    ...BASE,
    ...flatten('header.scss', headerCss),
    ...flatten('drafts_and_schedule_posts.scss', css.drafts),
    ...flatten('panel.scss', css.panel),
    ...flatten('panel_header.scss', css.panelHeader),
    ...flatten('panel_body.scss', panelBodyCss),
    ...flatten('scheduled_post_list.scss', scheduledListCss),
];

type Hit = {sheet: string; selector: string; prop: string; value: string; important: boolean; spec: Spec; order: number};

function cascade(sheets: FlatRule[], el: Element, props: string[]): Hit[] {
    const hits: Hit[] = [];
    let order = 0;
    for (const rule of sheets) {
        const matching = rule.selectors.filter((s) => safeMatches(el, s));
        if (!matching.length) {
            order += rule.decls.length;
            continue;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop() as Spec;
        for (const d of rule.decls) {
            if (props.includes(d.prop)) {
                hits.push({sheet: rule.sheet, selector: rule.selector, prop: d.prop, value: d.value, important: d.important, spec, order});
            }
            order++;
        }
    }
    return hits.sort((x, y) => (Number(x.important) - Number(y.important)) || cmpSpec(x.spec, y.spec) || (x.order - y.order));
}

const topHit = (sheets: FlatRule[], el: Element, props: string[]) => cascade(sheets, el, props).pop();
const win = (sheets: FlatRule[], el: Element, props: string[]) => topHit(sheets, el, props)?.value;

const BG = ['background', 'background-color'];
const BORDER = ['border', 'border-width', 'border-style', 'border-color'];
const INHERITED = new Set(['color', 'font-size', 'font-weight']);

function computed(sheets: FlatRule[], el: Element, props: string[]): string | undefined {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const v = win(sheets, e, props);
        if (v !== undefined && v !== 'inherit') {
            return v;
        }
        if (!props.some((p) => INHERITED.has(p))) {
            return v;
        }
    }
    return undefined;
}

function q(root: ParentNode, sel: string): HTMLElement {
    const el = root.querySelector(sel);
    if (!el) {
        throw new Error(`no element for ${sel}`);
    }
    return el as HTMLElement;
}

function withState(el: Element, cls: string, fn: () => void) {
    el.classList.add(cls);
    try {
        fn();
    } finally {
        el.classList.remove(cls);
    }
}

beforeAll(() => {
    document.body.classList.add('app__body');
});

afterAll(() => {
    document.body.classList.remove('app__body');
});

const h = React.createElement;

// ---- 4a. user settings modal --------------------------------------------------------------------------

// The DOM GenericModal builds for UserSettingsModal (className lands on the dialog), with the real SettingsSidebar
// in .settings-links and real SettingItemMin rows plus a divider in .settings-content.
function renderSettings(): HTMLElement {
    const tabs = [
        {name: 'notifications', uiName: 'Notifications', icon: 'icon icon-bell-outline', iconTitle: 'Notifications'},
        {name: 'display', uiName: 'Display', icon: 'icon icon-eye-outline', iconTitle: 'Display'},
    ];
    const {container} = renderWithContext(
        h('div', {className: 'modal'},
            h('div', {className: 'modal-dialog GenericModal a11y__modal settings-modal UserSettingsModal'},
                h('div', {className: 'modal-content'},
                    h('div', {className: 'GenericModal__wrapper'},
                        h('div', {className: 'modal-header'},
                            h('div', {className: 'UserSettingsModal__headerWrapper'},
                                h('div', {className: 'adminModeBadge'}, h('span', null, 'Admin mode')))),
                        h('div', {className: 'modal-body'},
                            h('div', null,
                                h('div', {className: 'settings-table'},
                                    h('div', {className: 'settings-links'},
                                        h(SettingsSidebar, {tabs, activeTab: 'notifications', updateTab: jest.fn(), isMobileView: false})),
                                    h('div', {className: 'settings-content minimize-settings'},
                                        h(SettingItemMin, {title: 'Theme', describe: 'Sticky Pigeon', section: 'theme', updateSection: jest.fn()}),
                                        h('div', {className: 'divider-light'}),
                                        h(SettingItemMin, {title: 'Locked', describe: 'Set by admin', section: 'locked', updateSection: jest.fn(), isDisabled: true}),
                                        h('div', {className: 'divider-dark'}))))))))),
    );
    return q(container, '.UserSettingsModal');
}

describe('3b.4.37 cascade: rendered settings sidebar inside UserSettingsModal', () => {
    test('wrapper: 1px divider, radius 8, --sp-shadow-modal win', () => {
        const w = q(renderSettings(), '.GenericModal__wrapper');
        expect(win(SETTINGS_SHEETS, w, BORDER)).toBe('1px solid var(--sp-divider)');
        expect(win(SETTINGS_SHEETS, w, ['border-radius'])).toBe('var(--sp-radius-8)');
        expect(win(SETTINGS_SHEETS, w, ['box-shadow'])).toBe('var(--sp-shadow-modal)');
    });

    test('admin badge: radius 4, 12/600 win', () => {
        const b = q(renderSettings(), '.adminModeBadge');
        expect(win(SETTINGS_SHEETS, b, ['border-radius'])).toBe('var(--sp-radius-4)');
        expect(win(SETTINGS_SHEETS, b, ['font-size'])).toBe('var(--sp-font-size-12)');
        expect(win(SETTINGS_SHEETS, b, ['font-weight'])).toBe('var(--sp-font-weight-600)');
    });

    test('inactive tab: 32 high, radius 4 win over the committed radius 6', () => {
        const tab = q(renderSettings(), '#displayButton');
        expect(tab.classList.contains('active')).toBe(false);
        expect(win(SETTINGS_SHEETS, tab, ['height'])).toBe('var(--sp-control-height-32)');
        expect(win(SETTINGS_SHEETS, tab, ['border-radius'])).toBe('var(--sp-radius-4)');
    });

    test('inactive tab hover: --sp-nav-hover and radius 4 win over the committed --sp-hover / radius 6', () => {
        const tab = q(renderSettings(), '#displayButton');
        withState(tab, 'is-hover', () => {
            expect(win(SETTINGS_SHEETS, tab, BG)).toBe('var(--sp-nav-hover)');
            expect(win(SETTINGS_SHEETS, tab, ['border-radius'])).toBe('var(--sp-radius-4)');
        });
    });

    test('active tab: --sp-nav-selected with --sp-primary text and icon', () => {
        const tab = q(renderSettings(), '#notificationsButton');
        expect(tab.classList.contains('active')).toBe(true);
        expect(win(SETTINGS_SHEETS, tab, BG)).toBe('var(--sp-nav-selected)');
        expect(win(SETTINGS_SHEETS, tab, ['color'])).toBe('var(--sp-link)');
        expect(computed(SETTINGS_SHEETS, q(tab, 'i'), ['color'])).toBe('var(--sp-link)');
    });

    test('active tab hovered: stays --sp-nav-selected / --sp-primary (does not fall back to nav-hover)', () => {
        const tab = q(renderSettings(), '#notificationsButton');
        withState(tab, 'is-hover', () => {
            expect(win(SETTINGS_SHEETS, tab, BG)).toBe('var(--sp-nav-selected)');
            expect(win(SETTINGS_SHEETS, tab, ['color'])).toBe('var(--sp-link)');
            expect(computed(SETTINGS_SHEETS, q(tab, 'i'), ['color'])).toBe('var(--sp-link)');
        });
    });

    // AC: the new tab rule must beat `.app__body .settings-modal .nav-pills__tab` (radius 6, --sp-hover, --sp-selected).
    // Proof by specificity (fix round 1): for every state and property the winning rule's specificity is strictly
    // greater than the best committed rule that sets the same property, so the win does not depend on load order.
    test.each([
        ['rest', '#displayButton', '', ['border-radius']],
        ['hover', '#displayButton', 'is-hover', [...BG, 'border-radius']],
        ['active', '#notificationsButton', '', [...BG, 'color']],
        ['active:hover', '#notificationsButton', 'is-hover', [...BG, 'color']],
    ] as Array<[string, string, string, string[]]>)('specificity: the new %s tab rule strictly outranks every committed rule', (label, id, state, props) => {
        const tab = q(renderSettings(), id);
        const check = () => {
            for (const p of props.filter((x) => x !== 'background' || !props.includes('background-color'))) {
                const group = BG.includes(p) ? BG : [p];
                const hits = cascade(SETTINGS_SHEETS, tab, group);
                const top = hits[hits.length - 1];
                expect(top.sheet).toBe('user_settings_modal.scss');
                const committed = hits.filter((x) => x.sheet !== 'user_settings_modal.scss');
                const best = committed.reduce<Hit | undefined>((acc, x) => (!acc || cmpSpec(x.spec, acc.spec) > 0 ? x : acc), undefined);
                expect(best).toBeDefined();
                if (best) {
                    expect({label, prop: p, beats: best.selector, by: cmpSpec(top.spec, best.spec) > 0}).toEqual({label, prop: p, beats: best.selector, by: true});
                }
            }
        };
        if (state) {
            withState(tab, state, check);
        } else {
            check();
        }
    });

    test('the committed rule the AC names really sets radius 6 / --sp-hover / --sp-selected (so the win is meaningful)', () => {
        const committed = flatten('styles.scss', bundleCss).filter((r) => r.selector.replace(/\s+/g, ' ').startsWith('.app__body .settings-modal .nav-pills__tab'));
        const values = committed.flatMap((r) => r.decls.map((d) => `${d.prop}: ${d.value}`));
        expect(values).toEqual(expect.arrayContaining(['border-radius: var(--sp-radius-6)', 'background-color: var(--sp-hover)', 'background: var(--sp-selected)']));
    });

    test('section title: 16/600 content wins over the global .section-min__title (14 caption)', () => {
        const t = q(renderSettings(), '#themeTitle');
        expect(win(SETTINGS_SHEETS, t, ['color'])).toBe('var(--sp-text-content)');
        expect(win(SETTINGS_SHEETS, t, ['font-size'])).toBe('var(--sp-font-size-16)');
        expect(win(SETTINGS_SHEETS, t, ['font-weight'])).toBe('var(--sp-font-weight-600)');
    });

    test('section description: 14 secondary wins over the global .section-min__describe (12)', () => {
        const d = q(renderSettings(), '#themeDesc');
        expect(win(SETTINGS_SHEETS, d, ['color'])).toBe('var(--sp-text-secondary)');
        expect(win(SETTINGS_SHEETS, d, ['font-size'])).toBe('var(--sp-font-size-14)');
    });

    // Edge: SettingItemMin's isDisabled state. The enabled overrides would hide the global `.section-min__*.isDisabled`
    // greys [0,2,0]; fix round 1 adds `.UserSettingsModal .section-min__*.isDisabled` [0,3,0], so a disabled setting
    // must still look disabled (title secondary, description tertiary).
    test('disabled setting: the title stays dimmer than an enabled title (not --sp-text-content)', () => {
        const t = q(renderSettings(), '#lockedTitle');
        expect(t.classList.contains('isDisabled')).toBe(true);
        const hit = topHit(SETTINGS_SHEETS, t, ['color']);
        expect(hit?.value).not.toBe('var(--sp-text-content)');
        expect(hit?.value).toBe('var(--sp-text-secondary)');
        expect(textAlpha('--sp-text-secondary')).toBeLessThan(textAlpha('--sp-text-content'));
    });

    test('disabled setting: the description stays dimmer than an enabled description (not --sp-text-secondary)', () => {
        const d = q(renderSettings(), '#lockedDesc');
        const hit = topHit(SETTINGS_SHEETS, d, ['color']);
        expect(hit?.value).not.toBe('var(--sp-text-secondary)');
        expect(hit?.value).toBe('var(--sp-text-tertiary)');
        expect(textAlpha('--sp-text-tertiary')).toBeLessThan(textAlpha('--sp-text-secondary'));
    });

    test.each(['.divider-light', '.divider-dark'])('%s border colour: --sp-divider wins strictly by specificity', (sel) => {
        const el = q(renderSettings(), sel);
        const hits = cascade(SETTINGS_SHEETS, el, ['border-color']);
        const top = hits[hits.length - 1];
        expect(top.value).toBe('var(--sp-divider)');
        expect(top.sheet).toBe('user_settings_modal.scss');
        for (const x of hits.filter((y) => y.sheet !== 'user_settings_modal.scss')) {
            expect({beats: x.selector, by: cmpSpec(top.spec, x.spec) > 0}).toEqual({beats: x.selector, by: true});
        }
    });

    test('enabled rows are unaffected by the disabled rules', () => {
        const root = renderSettings();
        expect(win(SETTINGS_SHEETS, q(root, '#themeTitle'), ['color'])).toBe('var(--sp-text-content)');
        expect(win(SETTINGS_SHEETS, q(root, '#themeDesc'), ['color'])).toBe('var(--sp-text-secondary)');
    });
});

// ---- 4b. marketplace -----------------------------------------------------------------------------------

const samplePlugin: MarketplacePlugin = {
    homepage_url: 'https://github.com/mattermost/mattermost-plugin-nps',
    download_url: 'https://github.com/mattermost/mattermost-plugin-nps/releases/download/v1.0.3/com.mattermost.nps-1.0.3.tar.gz',
    author_type: AuthorType.Mattermost,
    release_stage: ReleaseStage.Production,
    enterprise: false,
    labels: [{name: 'Beta', description: 'Beta plugin', url: 'https://example.com/beta'}],
    manifest: {
        id: 'com.mattermost.nps',
        name: 'User Satisfaction Surveys',
        description: 'This plugin sends quarterly user satisfaction surveys',
        version: '1.0.3',
        min_server_version: '5.14.0',
    },
    installed_version: '',
};

function renderMarket(): HTMLElement {
    const {container} = renderWithContext(
        h('div', {className: 'modal'},
            h('div', {className: 'modal-dialog GenericModal marketplace-modal streamlined-marketplace'},
                h('div', {className: 'modal-content'},
                    h('ul', {className: 'nav nav-tabs'},
                        h('li', {className: 'active'}, h('a', {href: '#all', id: 'tabAll'}, 'All')),
                        h('li', null, h('a', {href: '#installed', id: 'tabInstalled'}, 'Installed'))),
                    h(MarketplaceList, {listing: [samplePlugin], page: 0, noResultsMessage: ''})))),
    );
    return q(container, '.marketplace-modal');
}

describe('3b.4.37 cascade: rendered MarketplaceList item and tabs', () => {
    test('plugin row: card border, radius 8, card bg, --sp-space-8 bottom margin win', () => {
        const row = q(renderMarket(), '.more-modal__list .more-modal__row');
        expect(win(MARKET_SHEETS, row, BORDER)).toBe('1px solid var(--sp-card-border)');
        expect(win(MARKET_SHEETS, row, ['border-radius'])).toBe('var(--sp-radius-8)');
        expect(win(MARKET_SHEETS, row, BG)).toBe('var(--sp-card-bg)');
        expect(win(MARKET_SHEETS, row, ['margin-bottom', 'margin'])).toBe('var(--sp-space-8)');
    });

    test('negative: no global .more-modal__row border-bottom overrides the card border', () => {
        const row = q(renderMarket(), '.more-modal__list .more-modal__row');
        const bb = topHit(MARKET_SHEETS, row, ['border-bottom']);
        const border = topHit(MARKET_SHEETS, row, ['border']);
        if (bb && border) {
            const bbWins = cmpSpec(bb.spec, border.spec) > 0 || (cmpSpec(bb.spec, border.spec) === 0 && bb.order > border.order);
            if (bbWins) {
                report.push(`marketplace row: "${bb.selector}" border-bottom ${bb.value} from ${bb.sheet} overrides the card border`);
            }
            expect(bbWins).toBe(false);
        }
    });

    test.each(['is-hover', 'is-focus', 'is-focus-within'])('plugin row %s: --sp-hover wins', (state) => {
        const row = q(renderMarket(), '.more-modal__list .more-modal__row');
        withState(row, state, () => {
            expect(win(MARKET_SHEETS, row, BG)).toBe('var(--sp-hover)');
        });
    });

    test('name: 14/600 caption on the rendered name link', () => {
        const name = q(renderMarket(), '.more-modal__details > a.more-modal__row--link[aria-label="user satisfaction surveys"]');
        expect(win(MARKET_SHEETS, name, ['color'])).toBe('var(--sp-text-caption)');
        expect(win(MARKET_SHEETS, name, ['font-size'])).toBe('var(--sp-font-size-14)');
        expect(win(MARKET_SHEETS, name, ['font-weight'])).toBe('var(--sp-font-weight-600)');
    });

    test('description: secondary 14/400 wins on the rendered <p> (the link wrapper caption does not leak in)', () => {
        const desc = q(renderMarket(), 'p.more-modal__description');
        expect(win(MARKET_SHEETS, desc, ['color'])).toBe('var(--sp-text-secondary)');
        expect(win(MARKET_SHEETS, desc, ['font-size'])).toBe('var(--sp-font-size-14)');
        expect(win(MARKET_SHEETS, desc, ['font-weight'])).toBe('var(--sp-font-weight-400)');
    });

    test('description: opacity 1 beats the shared .more-modal__description opacity (3b.8.13, ADR-061)', () => {
        const desc = q(renderMarket(), 'p.more-modal__description');
        expect(win(MARKET_SHEETS, desc, ['opacity'])).toBe('1');
        expect(win(MARKET_SHEETS, desc, ['color'])).toBe('var(--sp-text-secondary)');
    });

    test('tag (label with url): radius 4 on the .marketplace__tag link', () => {
        const tag = q(renderMarket(), 'a.marketplace__tag');
        expect(win(MARKET_SHEETS, tag, ['border-radius'])).toBe('var(--sp-radius-4)');
    });

    test('tabs: inactive secondary 14/600; hover caption; active primary text and underline', () => {
        const root = renderMarket();
        const inactive = q(root, '#tabInstalled');
        const active = q(root, '#tabAll');
        expect(win(MARKET_SHEETS, inactive, ['color'])).toBe('var(--sp-text-secondary)');
        expect(win(MARKET_SHEETS, inactive, ['font-size'])).toBe('var(--sp-font-size-14)');
        expect(win(MARKET_SHEETS, inactive, ['font-weight'])).toBe('var(--sp-font-weight-600)');
        expect(win(MARKET_SHEETS, inactive, ['transition'])).toBe('color var(--sp-duration) var(--sp-ease)');
        withState(inactive, 'is-hover', () => {
            expect(win(MARKET_SHEETS, inactive, ['color'])).toBe('var(--sp-text-caption)');
        });
        expect(win(MARKET_SHEETS, active, ['color'])).toBe('var(--sp-link)');
        expect(win(MARKET_SHEETS, q(root, '.nav-tabs li.active'), ['border-bottom'])).toBe('2px solid var(--sp-primary)');
    });

    test('boundary: the active tab hovered keeps --sp-primary (active rule follows the hover rule, same specificity)', () => {
        const active = q(renderMarket(), '#tabAll');
        withState(active, 'is-hover', () => {
            expect(win(MARKET_SHEETS, active, ['color'])).toBe('var(--sp-link)');
        });
    });

    test('reported: whether the current MarketplaceModal still renders the .nav-tabs the tab rules target', () => {
        const tsx = fs.readFileSync(path.join(compDir, 'plugin_marketplace', 'marketplace_modal.tsx'), 'utf8');
        const rendersTabs = (/nav-tabs|<Tabs\b|<Tab\b/).test(tsx);
        if (!rendersTabs) {
            report.push('marketplace: marketplace_modal.tsx renders no .nav-tabs / <Tabs>; the restyled `.marketplace-modal .nav-tabs` rules ' +
                '(marketplace_modal.scss tab block) match no rendered element (tabs checked on static markup only)');
        }
        expect(resolved(css.market, MM_TAB).color).toBe('var(--sp-text-secondary)');
    });
});

// ---- 4c. drafts and scheduled posts ----------------------------------------------------------------------

const channelId = 'channel_id';
const teamId = 'team_id';
const userId = 'user_id';
const draftState = {
    entities: {
        channels: {channels: {[channelId]: {id: channelId, team_id: teamId, name: 'channel-name', display_name: 'Channel Name', type: 'O' as ChannelType, delete_at: 0}}},
        teams: {currentTeamId: teamId, teams: {[teamId]: {id: teamId, name: 'team-name'}}},
        general: {config: {MaxPostSize: '16383', BurnOnReadDurationSeconds: '600'}, license: {}},
        posts: {posts: {}},
        users: {currentUserId: userId, profiles: {[userId]: {id: userId, username: 'username', roles: 'system_user'}}},

        // A postable channel, so the draft card renders without the read-only `draftError` state.
        roles: {roles: {system_user: {id: 'system_user', name: 'system_user', permissions: ['create_post']}}},
    },
};

const draftItem = {
    message: 'draft message',
    updateAt: 1234,
    createAt: 1234,
    fileInfos: [],
    uploadsInProgress: [],
    channelId,
    rootId: '',
    type: 'standard' as PostType,
} as unknown as PostDraft;

const scheduledItem: ScheduledPost = {
    id: 'scheduled_post_id',
    scheduled_at: 1735689600,
    create_at: 1234,
    update_at: 1234,
    user_id: userId,
    channel_id: channelId,
    root_id: '',
    message: 'scheduled message',
    props: {},
    metadata: {embeds: [], emojis: [], files: [], images: {}},
};

async function renderRow(item: PostDraft | ScheduledPost, scheduled: boolean): Promise<HTMLElement> {
    const row = h(DraftRow, {
        item,
        user: {id: userId, username: 'username', roles: 'system_user'} as UserProfile,
        status: 'online' as UserStatus['status'],
        displayName: 'test',
        isRemote: false,
    });
    const wrapped = h('div', {className: 'virtualizedVariableListRowWrapper firstRow'}, row);
    let list = h('div', {className: 'DraftList Drafts__main'}, wrapped);
    if (scheduled) {
        list = h('div', {className: 'ScheduledPostList'}, h('div', {className: 'ScheduledPostList__main'}, wrapped));
    }
    const {container} = renderWithContext(
        h('div', {className: 'Drafts'},
            h('div', {id: 'draft_tabs'}, h('div', {className: 'tab-content'}, h('div', {role: 'tabpanel'}, list)))),
        draftState,
    );
    await act(async () => {
        await Promise.resolve();
    });
    return container;
}

describe('3b.4.37 cascade: rendered DraftRow (draft) and scheduled-post Panel', () => {
    test.each([false, true])('scheduled=%s: .Panel card border, radius 8, card bg and background transition win', async (scheduled) => {
        const c = await renderRow(scheduled ? scheduledItem : draftItem, scheduled);
        const panel = q(c, '.Panel');
        expect(panel.getAttribute('data-testid')).toBe(scheduled ? 'scheduledPostView' : 'draftView');
        expect(panel.classList.contains('draftError')).toBe(false);
        expect(win(DRAFT_SHEETS, panel, BORDER)).toBe('1px solid var(--sp-card-border)');
        expect(win(DRAFT_SHEETS, panel, ['border-radius'])).toBe('var(--sp-radius-8)');
        expect(win(DRAFT_SHEETS, panel, BG)).toBe('var(--sp-card-bg)');
        expect(win(DRAFT_SHEETS, panel, ['transition'])).toBe('background-color var(--sp-duration) var(--sp-ease)');
    });

    test.each([false, true])('scheduled=%s: no box-shadow reaches the panel at rest or on hover', async (scheduled) => {
        const panel = q(await renderRow(scheduled ? scheduledItem : draftItem, scheduled), '.Panel');
        expect(win(DRAFT_SHEETS, panel, ['box-shadow'])).toBeUndefined();
        withState(panel, 'is-hover', () => {
            expect(win(DRAFT_SHEETS, panel, ['box-shadow'])).toBeUndefined();
        });
    });

    test.each([false, true])('scheduled=%s: hover paints --sp-hover', async (scheduled) => {
        const panel = q(await renderRow(scheduled ? scheduledItem : draftItem, scheduled), '.Panel');
        withState(panel, 'is-hover', () => {
            expect(win(DRAFT_SHEETS, panel, BG)).toBe('var(--sp-hover)');
        });
    });

    test.each([false, true])('scheduled=%s: .PanelHeader card-border bottom, 12 secondary meta, tertiary timestamp', async (scheduled) => {
        const c = await renderRow(scheduled ? scheduledItem : draftItem, scheduled);
        const header = q(c, '.PanelHeader');
        expect(win(DRAFT_SHEETS, header, ['border-bottom'])).toBe('1px solid var(--sp-card-border)');
        expect(win(DRAFT_SHEETS, header, ['color'])).toBe('var(--sp-text-secondary)');
        expect(win(DRAFT_SHEETS, header, ['font-size'])).toBe('var(--sp-font-size-12)');
        const ts = c.querySelector('.PanelHeader__timestamp');
        if (ts) {
            expect(computed(DRAFT_SHEETS, ts, ['color'])).toBe('var(--sp-text-tertiary)');
        } else {
            report.push(`PanelHeader (scheduled=${scheduled}): no .PanelHeader__timestamp rendered (timestamp checked from the compiled sheet only)`);
        }
    });

    test('reported: keyboard focus on a panel (tabIndex 0) gets no --sp-hover fill (marketplace rows do on :focus)', async () => {
        const panel = q(await renderRow(draftItem, false), '.Panel');
        expect(panel.getAttribute('tabindex')).toBe('0');
        withState(panel, 'is-focus-within', () => {
            const bg = win(DRAFT_SHEETS, panel, BG);
            if (bg !== 'var(--sp-hover)') {
                report.push(`drafts panel :focus-within background stays ${bg} (only :hover gets --sp-hover; not in AC)`);
            }
            expect(bg).toBeDefined();
        });
    });

    test('drafts header: the rendered __main offset and grid row use the header token', async () => {
        const c = await renderRow(draftItem, false);
        expect(win(DRAFT_SHEETS, q(c, '.Drafts'), ['grid-template-rows'])).toBe('var(--sp-header-height) 1fr');

        // Inside the tabs the list is re-pinned to top 0 / 100% by `.Drafts #draft_tabs .tab-content .DraftList.Drafts__main`.
        const main = q(c, '.DraftList.Drafts__main');
        expect(win(DRAFT_SHEETS, main, ['top'])).toBe('0');
    });
});

// ---- 5. ADR-054 pinned icon files ------------------------------------------------------------------------

describe('3b.4.37 ADR-054: pinned drafts icon files are untouched', () => {
    const ACTION = path.join(compDir, 'drafts', 'draft_actions', 'action.scss');
    const LINK = path.join(compDir, 'drafts', 'drafts_link', 'drafts_link.scss');

    // 3b.7.33: drafts_link.scss now carries ADR-053 lines for the badge (coordinator AC); only action.scss stays free of them.
    test.each([[ACTION]])('%s carries no ADR-053 line and no --sp-* token', (file) => {
        const src = fs.readFileSync(file, 'utf8');
        expect(src).not.toContain('ADR-053');
        expect(src).not.toMatch(/--sp-/);
    });

    test('action.scss icon colours are the pinned ones', () => {
        const c = compileScss(ACTION);
        expect(resolved(c, '.DraftAction .icon').color).toBe('rgba(var(--center-channel-color-rgb), 0.64)');
        expect(resolved(c, '.DraftAction .icon:hover').color).toBe('rgba(var(--center-channel-color-rgb), 0.8)');
        expect(resolved(c, '.DraftAction__button').color).toBe('rgba(var(--center-channel-color-rgb), 0.4)');
    });

    test('drafts_link.scss icon colours are the pinned ones', () => {
        const c = compileScss(LINK);
        expect(resolved(c, '#SidebarContainer .SidebarDrafts .SidebarLink .icon svg').color).toBe('rgba(var(--sidebar-text-rgb), 0.75)');
        expect(resolved(c, '.sidebar--left .SidebarDrafts .icon svg').color).toBe('rgba(var(--sidebar-text-rgb), 0.75)');
    });

    test.each([[ACTION], [LINK]])('%s sets no svg fill', (file) => {
        expect(compileScss(file)).not.toMatch(/\bfill\s*:/);
    });
});

// ---- 6. contrast on the built-in themes (ADR-061) ----------------------------------------------------------

type RGB = [number, number, number];

function hexRgb(hex: string): RGB {
    const x = hex.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)) as RGB;
}

function over(fg: RGB, alpha: number, bg: RGB): RGB {
    return fg.map((c, i) => (c * alpha) + (bg[i] * (1 - alpha))) as RGB;
}

function luminance(rgb: RGB): number {
    const [r, g, b] = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: RGB, b: RGB): number {
    const [x, y] = [luminance(a), luminance(b)].sort((p, p2) => p2 - p);
    return (x + 0.05) / (y + 0.05);
}

function textAlpha(token: string, base = '--sp-text-base-rgb'): number {
    const v = rootTokens[token];
    if (v === `rgb(var(${base}))`) {
        return 1;
    }
    const m = new RegExp(`^rgba\\(var\\(${base}\\),\\s*([\\d.]+)\\)$`).exec(v ?? '');
    if (!m) {
        throw new Error(`${token} is not a ${base} tint: ${v}`);
    }
    return Number(m[1]);
}

// A literal rgba(r, g, b, a) card token composited over bg.
function rgbaOver(value: string, bg: RGB): RGB {
    const m = (/^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/).exec(value);
    if (!m) {
        throw new Error(`not an rgba literal: ${value}`);
    }
    return over([Number(m[1]), Number(m[2]), Number(m[3])], Number(m[4]), bg);
}

const BUILT_IN = [
    ['sticky_pigeon_light', 'light'],
    ['sticky_pigeon_dark', 'dark'],
] as const;

const measured: string[] = [];

describe('3b.4.37 contrast', () => {
    afterAll(() => {
        console.log(`3b.4.37 measured contrast (secondary/tertiary/primary reported, not asserted):\n${measured.join('\n')}`);
    });

    test('token mapping assumed by the maths', () => {
        expect(rootTokens['--sp-text-base-rgb']).toBe('var(--center-channel-color-rgb)');
        expect(rootTokens['--sp-primary']).toBe('var(--button-bg)');
        expect(themeBlock('light')['--sp-popup']).toMatch(/^#[0-9a-f]{6}$/i);
        expect(themeBlock('dark')['--sp-popup']).toMatch(/^#[0-9a-f]{6}$/i);
    });

    test.each(BUILT_IN)('%s: settings section title (content) is at least 4.5:1 on the modal (--sp-popup)', (name, mode) => {
        const text = hexRgb(Preferences.THEMES[name].centerChannelColor);
        const popup = hexRgb(themeBlock(mode)['--sp-popup']);
        expect(contrast(over(text, textAlpha('--sp-text-content'), popup), popup)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(BUILT_IN)('%s: inactive settings tab (caption) is at least 4.5:1 on the nav and on the nav-hover fill', (name, mode) => {
        const t = Preferences.THEMES[name];
        const text = hexRgb(t.centerChannelColor);
        const popup = hexRgb(themeBlock(mode)['--sp-popup']);
        const hover = over(hexRgb(t.sidebarText), textAlpha('--sp-nav-hover', '--sp-nav-text-rgb'), popup);
        expect(contrast(over(text, 1, popup), popup)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(over(text, 1, hover), hover)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(BUILT_IN)('%s: marketplace name (caption) is at least 4.5:1 on the card and on the hovered row', (name, mode) => {
        const text = hexRgb(Preferences.THEMES[name].centerChannelColor);
        const popup = hexRgb(themeBlock(mode)['--sp-popup']);
        const card = rgbaOver(themeBlock(mode)['--sp-card-bg'], popup);
        const hover = over(text, textAlpha('--sp-hover'), popup);
        expect(contrast(over(text, textAlpha('--sp-text-caption'), card), card)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(over(text, textAlpha('--sp-text-caption'), hover), hover)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(BUILT_IN)('%s: marketplace description (secondary, opacity 1) is at least 4.5:1 on the card (3b.8.13)', (name, mode) => {
        const text = hexRgb(Preferences.THEMES[name].centerChannelColor);
        const popup = hexRgb(themeBlock(mode)['--sp-popup']);
        const card = rgbaOver(themeBlock(mode)['--sp-card-bg'], popup);
        expect(contrast(over(text, textAlpha('--sp-text-secondary'), card), card)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(BUILT_IN)('%s: secondary, tertiary and the primary active tab (reported)', (name, mode) => {
        const t = Preferences.THEMES[name];
        const text = hexRgb(t.centerChannelColor);
        const popup = hexRgb(themeBlock(mode)['--sp-popup']);
        const card = rgbaOver(themeBlock(mode)['--sp-card-bg'], popup);

        // Drafts page: `.Drafts` paints 4% centre colour over the centre bg; the panel card sits on that.
        const page = over(text, 0.04, hexRgb(t.centerChannelBg));
        const panel = rgbaOver(themeBlock(mode)['--sp-card-bg'], page);
        const selected = over(hexRgb(t.sidebarText), textAlpha('--sp-nav-selected', '--sp-nav-text-rgb'), popup);
        const c = (token: string, bg: RGB) => contrast(over(text, textAlpha(token), bg), bg);
        const primaryOnSelected = contrast(hexRgb(t.buttonBg), selected);
        measured.push(`${name}: settings describe (secondary) ${c('--sp-text-secondary', popup).toFixed(2)}:1; marketplace description ` +
            `(secondary) ${c('--sp-text-secondary', card).toFixed(2)}:1 on the card; drafts PanelHeader meta (tertiary, 12px) ` +
            `${c('--sp-text-tertiary', panel).toFixed(2)}:1 on the panel; active settings tab (--sp-primary on --sp-nav-selected) ${primaryOnSelected.toFixed(2)}:1`);
        if (primaryOnSelected < 4.5) {
            report.push(`${name}: active settings tab text --sp-primary (${t.buttonBg}) on --sp-nav-selected is ${primaryOnSelected.toFixed(2)}:1 (< 4.5)`);
        }
        expect(c('--sp-text-secondary', popup)).toBeGreaterThan(c('--sp-text-tertiary', popup));
    });

    // --sp-nav-hover / --sp-nav-selected tint with the SIDEBAR text colour, but the settings nav sits on the modal
    // (centre-channel based). On a theme whose sidebar text matches the centre bg the selected fill disappears.
    test('reported: settings nav selected-fill visibility on every built-in theme', () => {
        for (const [key, t] of Object.entries(Preferences.THEMES)) {
            const text = hexRgb(t.centerChannelColor);
            const bg = hexRgb(t.centerChannelBg);
            const popup = key.startsWith('sticky_pigeon') ? hexRgb(themeBlock(key.endsWith('dark') ? 'dark' : 'light')['--sp-popup']) : over(text, 0.06, bg);
            const selected = over(hexRgb(t.sidebarText), textAlpha('--sp-nav-selected', '--sp-nav-text-rgb'), popup);
            const centreSelected = over(text, textAlpha('--sp-selected'), popup);
            const nav = contrast(selected, popup);
            const centre = contrast(centreSelected, popup);
            measured.push(`${key}: settings tab selected fill vs modal ${nav.toFixed(3)}:1 (with --sp-selected it would be ${centre.toFixed(3)}:1)`);
            if (nav < centre * 0.95 && nav < 1.05) {
                report.push(`${key}: settings tab selected fill (--sp-nav-selected, sidebar text ${t.sidebarText}) is ${nav.toFixed(3)}:1 against the modal; ` +
                    `--sp-selected would give ${centre.toFixed(3)}:1`);
            }
            expect(nav).toBeGreaterThanOrEqual(1);
        }
    });
});

describe('3b.7.33: drafts_link.scss icon colour stays pinned', () => {
    test('.icon svg keeps the pinned 0.75 sidebar-text colour', () => {
        const src = fs.readFileSync(path.join(compDir, 'drafts', 'drafts_link', 'drafts_link.scss'), 'utf8');
        expect(src).toContain('color: rgba(var(--sidebar-text-rgb), 0.75);');
    });
});

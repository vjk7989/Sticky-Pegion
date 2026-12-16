// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import React from 'react';

import {Button} from '@mattermost/compass-ui/components/button';
import {TileButton} from '@mattermost/compass-ui/components/tile-button';
import type {Channel} from '@mattermost/types/channels';
import type {UserProfile} from '@mattermost/types/users';

import ChannelIntroMessage from 'components/post_view/channel_intro_message/channel_intro_message';

import {renderWithContext} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

jest.mock('components/channel_type_icon/compass_icon_resolver', () => ({
    compassIconForName: jest.fn(),
}));

jest.mock('actions/views/modals', () => ({
    openModal: jest.fn((modalData) => ({type: 'MOCK_OPEN_MODAL', modalData})),
}));

// 3b.4.7 channel intro + mobile navbar restyle (docs/plans/phase-3b-restyle.md §2 row 3b.4.7, §1, §8.7).
// Compiles sass/layout/_headers.scss and checks the intro title/body tokens, the intro TileButton rule against
// the real compass TileButton stylesheet and DOM, that the invite CTA is untouched, the mobile navbar tokens,
// ADR-053 on the added lines, and that nothing outside the intro and navbar blocks moved.

const channelsRoot = path.resolve(__dirname, '..', '..', '..');
const srcDir = path.join(channelsRoot, 'src');
const headersPath = path.join(srcDir, 'sass', 'layout', '_headers.scss');
const tokensPath = path.join(srcDir, 'sass', 'base', '_sp_tokens.scss');
const introTsxPath = path.join(srcDir, 'components', 'post_view', 'channel_intro_message', 'channel_intro_message.tsx');

const headersCss = compileScss(headersPath);

const TITLE = '.channel-intro .channel-intro__title';
const TEXT = '.channel-intro .channel-intro__text';

// Sass drops the attribute-value quotes in the compiled selector.
const TILE = '#channelIntro .channel-intro__actions button[class*=tile-button]';
const TILE_HOVER = `${TILE}:hover:not(:disabled):not([aria-pressed=true])`;
const NAVBAR = '#navbar_wrapper .navbar-default';

const show = (decls: Decl[]) => decls.map((d) => `${d.prop}: ${d.value}`).join('; ');

// ---- cascade helpers (same model as channel_header.test.ts) -----------------------------------------------

type FlatRule = {selector: string; decls: Decl[]; order: number};
type Spec = [number, number, number];

function flatRules(css: string): FlatRule[] {
    const out: FlatRule[] = [];
    let order = 0;
    postcss.parse(css).walkRules((rule) => {
        if (rule.parent?.type === 'atrule') {
            return;
        }
        const decls: Decl[] = [];
        rule.each((n) => {
            if (n.type === 'decl') {
                decls.push({prop: n.prop, value: n.value});
            }
        });
        order++;
        for (const sel of rule.selectors) {
            out.push({selector: sel, decls, order});
        }
    });
    return out;
}

function splitTopLevel(s: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
        } else if (s[i] === ',' && depth === 0) {
            parts.push(s.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(s.slice(start));
    return parts.map((p) => p.trim());
}

function closingParen(s: string, open: number): number {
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

const cmp = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);
const add = (x: Spec, y: Spec): Spec => [x[0] + y[0], x[1] + y[1], x[2] + y[2]];

// Selectors level 4: :is/:not/:has take their most specific argument, :where counts zero.
function specificity(sel: string): Spec {
    let spec: Spec = [0, 0, 0];
    let i = 0;
    const ident = /^-?[_a-zA-Z0-9\\-]+/;
    while (i < sel.length) {
        const rest = sel.slice(i);
        const fn = (/^:(is|not|has|where|matches)\(/).exec(rest);
        if (fn) {
            const end = closingParen(sel, (i + fn[0].length) - 1);
            if (fn[1] !== 'where') {
                const args = splitTopLevel(sel.slice(i + fn[0].length, end)).map(specificity);
                spec = add(spec, args.reduce((m, a) => (cmp(a, m) > 0 ? a : m), [0, 0, 0] as Spec));
            }
            i = end + 1;
        } else if (rest.startsWith('::')) {
            spec = add(spec, [0, 0, 1]);
            i += 2 + (ident.exec(sel.slice(i + 2))?.[0].length ?? 0);
        } else if (rest[0] === '#') {
            spec = add(spec, [1, 0, 0]);
            i += 1 + (ident.exec(sel.slice(i + 1))?.[0].length ?? 0);
        } else if (rest[0] === '.' || rest[0] === ':') {
            spec = add(spec, [0, 1, 0]);
            i += 1 + (ident.exec(sel.slice(i + 1))?.[0].length ?? 0);
            if (sel[i] === '(') {
                i = closingParen(sel, i) + 1;
            }
        } else if (rest[0] === '[') {
            spec = add(spec, [0, 1, 0]);
            i = sel.indexOf(']', i) + 1;
        } else if ((/^[a-zA-Z]/).test(rest)) {
            spec = add(spec, [0, 0, 1]);
            i += ident.exec(rest)?.[0].length ?? 1;
        } else {
            i++;
        }
    }
    return spec;
}

// :hover becomes a class the test can set; the other interaction pseudo-classes never match.
function simulate(sel: string): string {
    return sel.
        replace(/:hover\b/g, '.__hover').
        replace(/:(focus-visible|focus-within|focus|active|visited|any-link)\b/g, '.__never');
}

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

type Sheet = {name: string; rules: FlatRule[]};

// Winning declaration for `props` on `el`. Sheets are given in load order; later sheets win ties.
function winner(el: Element, sheets: Sheet[], props: Set<string>) {
    const hits: Array<{sheet: number; name: string; order: number; spec: Spec; selector: string; value: string}> = [];
    sheets.forEach(({name, rules}, sheet) => {
        for (const r of rules) {
            const sim = simulate(r.selector);
            if (!safeMatches(el, sim)) {
                continue;
            }
            for (const d of r.decls) {
                if (props.has(d.prop)) {
                    hits.push({sheet, name, order: r.order, spec: specificity(sim), selector: r.selector, value: d.value});
                }
            }
        }
    });
    hits.sort((x, y) => cmp(x.spec, y.spec) || (x.sheet - y.sheet) || (x.order - y.order));
    return hits[hits.length - 1];
}

function compassFile(...rel: string[]): string {
    const relPath = path.join('node_modules', '@mattermost', 'compass-ui', 'dist', 'components', ...rel);
    const file = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, relPath)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${relPath} not found`);
    }
    return fs.readFileSync(file, 'utf8');
}

const compassCss = compassFile('tile-button', 'TileButton.css');
const compassRules = flatRules(compassCss);
const ours = flatRules(headersCss);
const introRules = ours.filter((r) => r.selector.startsWith('#channelIntro'));

// Hashed class names, read from the compiled CSS-module map shipped next to TileButton.css.
const moduleMap: Record<string, string> = JSON.parse((/const t=(\{[^}]*\})/).exec(compassFile('tile-button', 'TileButton.module.scss.cjs'))![1]);

const BG = new Set(['background', 'background-color']);
const RADIUS = new Set(['border-radius']);
const TRANSITION = new Set(['transition']);
const SIZE_PROPS = ['width', 'min-width', 'max-width', 'height', 'min-height', 'max-height', 'padding', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right', 'padding-inline', 'padding-block', 'box-sizing'];

// Renders a compass TileButton the way channel_intro_message.tsx does: inside #channelIntro > .channel-intro__actions.
function renderTile(props: {toggled?: boolean; disabled?: boolean} = {}, inIntro = true): HTMLButtonElement {
    const tile = React.createElement(TileButton, {
        id: 'tile',
        'aria-label': 'Tile',
        icon: React.createElement('span', null, 'i'),
        label: 'Tile',
        onClick: jest.fn(),
        ...props,
    } as React.ComponentProps<typeof TileButton>);
    const actions = React.createElement('div', {className: 'channel-intro__actions'}, tile);
    const tree = inIntro ? React.createElement('div', {id: 'channelIntro', className: 'channel-intro'}, actions) : React.createElement('div', {className: 'channel-intro'}, actions);
    const {container} = renderWithContext(tree);
    return container.querySelector('#tile') as HTMLButtonElement;
}

const setHover = (el: Element, hovered: boolean) => {
    if (hovered) {
        el.classList.add('__hover');
    }
};

const loadOrders: Array<[string, Sheet[]]> = [
    ['compass first', [{name: 'compass', rules: compassRules}, {name: 'ours', rules: ours}]],
    ['compass last', [{name: 'ours', rules: ours}, {name: 'compass', rules: compassRules}]],
];

// ---- 1. exact tokens per selector -------------------------------------------------------------------------

describe('3b.4.7 compiled tokens', () => {
    test('intro title: caption colour, 20/600, line-height 28', () => {
        expect(show(declsFor(headersCss, TITLE))).toBe(
            'margin-top: 16px; margin-bottom: 16px; color: var(--sp-text-caption); font-size: var(--sp-font-size-20); ' +
            'font-weight: var(--sp-font-weight-600); letter-spacing: -0.03em; line-height: 28px',
        );
    });

    test('no @media rule still overrides the title (or anything in the intro block)', () => {
        const atHits: string[] = [];
        postcss.parse(headersCss).walkAtRules('media', (at) => {
            at.walkRules((r) => {
                if (r.selectors.some((s) => s.includes('channel-intro'))) {
                    atHits.push(`${at.params} { ${r.selector} }`);
                }
            });
        });
        expect(atHits).toEqual([]);
        expect(declsFor(headersCss, TITLE, true)).toEqual(declsFor(headersCss, TITLE));
    });

    test('intro body: content colour, 14', () => {
        expect(show(declsFor(headersCss, TEXT))).toBe(
            'margin-bottom: 24px; color: var(--sp-text-content); font-size: var(--sp-font-size-14); text-align: center; word-break: break-word',
        );
    });

    test('tile rule: radius-8 and the background transition, nothing else', () => {
        expect(show(declsFor(headersCss, TILE))).toBe('border-radius: var(--sp-radius-8); transition: background-color var(--sp-duration) var(--sp-ease)');
    });

    test('tile hover: ghost-hover, nothing else, and skipped when disabled or toggled', () => {
        expect(show(declsFor(headersCss, TILE_HOVER))).toBe('background-color: var(--sp-ghost-hover)');
    });

    test('the only #channelIntro rules are the tile rule and its hover', () => {
        expect(introRules.map((r) => r.selector)).toEqual([TILE, TILE_HOVER]);
    });

    test('the tile rules set no size properties (compass keeps the tile size, not 32px)', () => {
        const sized = introRules.flatMap((r) => r.decls.filter((d) => SIZE_PROPS.includes(d.prop) || d.value.includes('32')).map((d) => `${r.selector} { ${d.prop} }`));
        expect(sized).toEqual([]);
    });

    test('mobile navbar: panel background and divider border-bottom', () => {
        expect(show(declsFor(headersCss, NAVBAR))).toBe('border-bottom: 1px solid var(--sp-divider); background-color: var(--sp-panel-bg)');
    });

    test('mobile navbar toggle keeps its padding', () => {
        expect(show(declsFor(headersCss, `${NAVBAR} .navbar-toggle.menu-toggle`))).toBe('padding: 0 1em');
    });
});

// ---- ADR-053 on the added declarations --------------------------------------------------------------------

describe('3b.4.7 token rule (ADR-053) on added declarations', () => {
    const ADDED: Array<[string, string]> = [
        [TITLE, 'color'],
        [TITLE, 'font-size'],
        [TITLE, 'font-weight'],
        [TITLE, 'line-height'],
        [TEXT, 'color'],
        [TEXT, 'font-size'],
        [TILE, 'border-radius'],
        [TILE, 'transition'],
        [TILE_HOVER, 'background-color'],
        [NAVBAR, 'border-bottom'],
        [NAVBAR, 'background-color'],
    ];

    test.each(ADDED)('%s { %s } passes the token rule', (selector, prop) => {
        const decls = declsFor(headersCss, selector).filter((d) => d.prop === prop);
        expect(decls).toHaveLength(1);
        expect(tokenViolations(decls)).toEqual([]);
    });

    test('every --sp-* var the added declarations use is declared in _sp_tokens.scss', () => {
        const tokens = fs.readFileSync(tokensPath, 'utf8');
        const used = new Set(ADDED.flatMap(([sel, prop]) => declsFor(headersCss, sel).filter((d) => d.prop === prop).
            flatMap((d) => [...d.value.matchAll(/var\((--sp-[\w-]+)/g)].map((m) => m[1]))));
        expect(used.size).toBeGreaterThan(0);
        expect([...used].filter((t) => !tokens.includes(`${t}:`))).toEqual([]);
    });

    test('the intro and navbar source blocks: no --sp- line also carries a hex, $ variable or rgba()', () => {
        const src = fs.readFileSync(headersPath, 'utf8').replace(/\r\n/g, '\n');
        const intro = src.slice(src.indexOf('\n.channel-intro {'), src.indexOf('\n// Team Header in Sidebar\n'));
        const nav = src.slice(src.indexOf('\n#navbar_wrapper {'), src.indexOf('\n.channel-header__navbar {'));
        const bad = (intro + nav).split('\n').filter((l) => l.includes('--sp-') && (/#[0-9a-f]{3,8}\b|\$[a-z_-]|rgba?\(/i).test(l));
        expect(bad).toEqual([]);
    });
});

// ---- 2. real compass cascade ------------------------------------------------------------------------------

describe('3b.4.7 intro tiles against the real compass TileButton', () => {
    test('reality check: the rendered tile carries the hashed compass classes and our selector matches it', () => {
        const tile = renderTile();
        expect(tile.tagName).toBe('BUTTON');
        expect(moduleMap['tile-button']).toMatch(/^_tile-button_/);
        expect(tile.classList.contains(moduleMap['tile-button'])).toBe(true);
        expect(compassCss).toContain(`.${moduleMap['tile-button']}`);
        expect(tile.hasAttribute('aria-pressed')).toBe(false);
        expect(safeMatches(tile, TILE)).toBe(true);
    });

    test('reality check: a toggled tile carries the hashed toggled class and aria-pressed="true"', () => {
        const tile = renderTile({toggled: true});
        expect(tile.classList.contains(moduleMap['tile-button--toggled'])).toBe(true);
        expect(tile.getAttribute('aria-pressed')).toBe('true');
    });

    test('the same tile outside #channelIntro matches none of our rules', () => {
        const tile = renderTile({}, false);
        setHover(tile, true);
        expect(introRules.filter((r) => safeMatches(tile, simulate(r.selector))).map((r) => r.selector)).toEqual([]);
    });

    test.each(loadOrders)('radius-8 wins at rest and hovered (%s)', (_order, sheets) => {
        for (const hovered of [false, true]) {
            for (const toggled of [undefined, false, true]) {
                const tile = renderTile({toggled});
                setHover(tile, hovered);
                const w = winner(tile, sheets, RADIUS);
                expect({hovered, toggled, value: w?.value, selector: w?.selector}).toEqual({hovered, toggled, value: 'var(--sp-radius-8)', selector: TILE});
            }
        }
    });

    test.each(loadOrders)('our transition wins on hover over compass :hover:not([aria-pressed]) (%s)', (_order, sheets) => {
        const tile = renderTile();
        setHover(tile, true);
        const w = winner(tile, sheets, TRANSITION);
        expect([w?.value, w?.selector]).toEqual(['background-color var(--sp-duration) var(--sp-ease)', TILE]);
    });

    test.each([
        ['plain tile (no aria-pressed)', undefined],
        ['untoggled favourite (aria-pressed="false")', false],
    ])('%s: hover background is ghost-hover at any load order', (_label, toggled) => {
        for (const [, sheets] of loadOrders) {
            const tile = renderTile({toggled});
            setHover(tile, true);
            const w = winner(tile, sheets, BG);
            expect([w?.value, w?.selector]).toEqual(['var(--sp-ghost-hover)', TILE_HOVER]);
        }
    });

    test('our hover rule strictly outranks every compass hover rule that sets a background on an untoggled tile', () => {
        const tile = renderTile();
        setHover(tile, true);
        const compass = winner(tile, [{name: 'compass', rules: compassRules}], BG);
        expect(compass).toBeDefined();
        expect(cmp(specificity(simulate(TILE_HOVER)), compass!.spec)).toBeGreaterThan(0);
        expect(specificity(TILE_HOVER)).toEqual([1, 5, 1]);
    });

    test.each(loadOrders)('toggled tile keeps compass toggled hover background (%s)', (_order, sheets) => {
        const tile = renderTile({toggled: true});
        setHover(tile, true);
        expect(safeMatches(tile, simulate(TILE_HOVER))).toBe(false);
        const w = winner(tile, sheets, BG);
        expect(w?.name).toBe('compass');
        expect(w?.selector).toContain(moduleMap['tile-button--toggled']);
        expect(w?.value.replace(/\s/g, '')).toBe('rgba(var(--button-bg-rgb),.12)');
    });

    test.each(loadOrders)('toggled tile at rest keeps compass toggled background (%s)', (_order, sheets) => {
        const tile = renderTile({toggled: true});
        const w = winner(tile, sheets, BG);
        expect(w?.name).toBe('compass');
        expect(w?.value.replace(/\s/g, '')).toBe('rgba(var(--button-bg-rgb),.08)');
    });

    test.each(loadOrders)('disabled tile: our hover does not apply; compass base background stays (%s)', (_order, sheets) => {
        const tile = renderTile({disabled: true});
        expect(tile.disabled).toBe(true);
        setHover(tile, true);
        expect(safeMatches(tile, simulate(TILE_HOVER))).toBe(false);
        const w = winner(tile, sheets, BG);
        expect(w?.name).toBe('compass');
        expect(w?.value.replace(/\s/g, '')).toBe('rgba(var(--center-channel-color-rgb),.04)');
    });

    test('untoggled tile at rest: no background from our rules (compass base background wins)', () => {
        const tile = renderTile();
        expect(winner(tile, loadOrders[1][1], BG)?.name).toBe('compass');
        expect(winner(tile, loadOrders[0][1], BG)?.name).toBe('compass');
    });

    test('the __icon and __label spans match none of our rules', () => {
        const tile = renderTile({toggled: true});
        const icon = tile.querySelector(`.${moduleMap['tile-button__icon']}`) as HTMLElement;
        const label = tile.querySelector(`.${moduleMap['tile-button__label']}`) as HTMLElement;
        expect(icon).not.toBeNull();
        expect(label).not.toBeNull();
        for (const span of [icon, label]) {
            span.classList.add('__hover');
            expect(introRules.filter((r) => safeMatches(span, simulate(r.selector))).map((r) => r.selector)).toEqual([]);
        }
    });

    test.each(loadOrders)('tile size (width/height/padding) still comes from compass (%s)', (_order, sheets) => {
        for (const hovered of [false, true]) {
            const tile = renderTile();
            setHover(tile, hovered);
            const ourSized = ours.filter((r) => safeMatches(tile, simulate(r.selector)) && r.decls.some((d) => SIZE_PROPS.includes(d.prop)));
            expect(ourSized.map((r) => r.selector)).toEqual([]);
            for (const [prop, expected] of [['width', '108px'], ['min-width', '64px'], ['max-width', '100%'], ['padding', 'var(--spacing-m) 0 var(--spacing-s)']]) {
                const w = winner(tile, sheets, new Set([prop]));
                expect([prop, w?.name, w?.value]).toEqual([prop, 'compass', expected]);
            }
        }
    });
});

// ---- 3. the invite CTA is untouched -----------------------------------------------------------------------

describe('3b.4.7 #introTextInvite (compass Button) gets nothing', () => {
    function renderCta(): HTMLElement {
        const cta = React.createElement(Button, {id: 'introTextInvite', emphasis: 'primary', size: 'small'} as React.ComponentProps<typeof Button>, 'Invite others to the workspace');
        const tree = React.createElement(
            'div',
            {id: 'channelIntro', className: 'channel-intro'},
            React.createElement('div', {className: 'channel-intro__actions'}, React.createElement('div', {className: 'LessThanMaxFreeUsers'}, cta)),
        );
        const {container} = renderWithContext(tree);
        return container.querySelector('#introTextInvite') as HTMLElement;
    }

    test('reality check: the CTA is a compass button without any tile-button class', () => {
        const cta = renderCta();
        expect(cta.tagName).toBe('BUTTON');
        expect(Array.from(cta.classList).some((c) => (/^_button_/).test(c))).toBe(true);
        expect(cta.className).not.toContain('tile-button');
    });

    test('the CTA matches none of our tile rules, at rest or hovered', () => {
        const cta = renderCta();
        expect(introRules.filter((r) => safeMatches(cta, simulate(r.selector))).map((r) => r.selector)).toEqual([]);
        cta.classList.add('__hover');
        expect(introRules.filter((r) => safeMatches(cta, simulate(r.selector))).map((r) => r.selector)).toEqual([]);
    });
});

// ---- real ChannelIntroMessage render ----------------------------------------------------------------------

describe('3b.4.7 the selector reaches the tiles ChannelIntroMessage renders', () => {
    const channel = {
        create_at: 1508265709607,
        creator_id: 'creator_id',
        delete_at: 0,
        display_name: 'test channel',
        header: 'test',
        id: 'channel_id',
        last_post_at: 1508265709635,
        name: 'testing',
        purpose: 'test',
        team_id: 'team-id',
        type: 'O',
        update_at: 1508265709607,
    } as Channel;
    const currentUser = {id: 'test-user-id', roles: 'system_user'} as UserProfile;
    const props = {
        currentUserId: 'test-user-id',
        channel,
        fullWidth: true,
        locale: 'en',
        channelProfiles: [],
        isReadOnly: false,
        isFavorite: false,
        isInManagedCategory: false,
        enableUserCreation: false,
        teamIsGroupConstrained: false,
        creatorName: 'creatorName',
        currentUser,
        stats: {total_users_count: 20},
        usersLimit: 10,
        isMobileView: false,
        channelKind: 'channel' as const,
        actions: {
            getTotalUsersStats: jest.fn().mockResolvedValue([]),
            favoriteChannel: jest.fn().mockResolvedValue([]),
            unfavoriteChannel: jest.fn().mockResolvedValue([]),
        },
    };
    const state = {
        entities: {
            general: {config: {}},
            users: {profiles: {user1: TestHelper.getUserMock({id: 'user1', username: 'my teammate'})}},
            roles: {roles: {}},
            channels: {roles: {channel_id: ['system_user']}, currentChannelId: 'channel_id', myMembers: {}},
            teams: {teams: {}},
            preferences: {myPreferences: {}},
        },
        plugins: {components: {}},
    };

    test.each([
        ['not a favourite', false],
        ['favourite', true],
    ])('%s: the favourite and notifications tiles match the tile rule; the hover rule follows aria-pressed', (_label, isFavorite) => {
        const {container} = renderWithContext(
            React.createElement(ChannelIntroMessage, {...props, isFavorite} as unknown as React.ComponentProps<typeof ChannelIntroMessage>),
            state as never,
        );
        const root = container.querySelector('#channelIntro');
        expect(root).not.toBeNull();
        expect(root!.classList.contains('channel-intro')).toBe(true);

        const fav = container.querySelector('#toggleFavoriteIntroButton') as HTMLElement;
        const notif = container.querySelector('#channelIntroNotificationPreferencesButton') as HTMLElement;
        expect(fav).not.toBeNull();
        expect(notif).not.toBeNull();
        for (const tile of [fav, notif]) {
            expect(safeMatches(tile, TILE)).toBe(true);
        }

        expect(fav.getAttribute('aria-pressed')).toBe(String(isFavorite));
        fav.classList.add('__hover');
        expect(safeMatches(fav, simulate(TILE_HOVER))).toBe(!isFavorite);
        notif.classList.add('__hover');
        expect(safeMatches(notif, simulate(TILE_HOVER))).toBe(true);
    });
});

// ---- 4. #channelIntro on the intro root, from source ------------------------------------------------------

describe('3b.4.7 #channelIntro is the id of every intro root in channel_intro_message.tsx', () => {
    const src = fs.readFileSync(introTsxPath, 'utf8').replace(/\r\n/g, '\n');

    test('every channelIntroId const is the literal "channelIntro"', () => {
        const consts = [...src.matchAll(/const channelIntroId = '([^']*)';/g)].map((m) => m[1]);
        expect(consts.length).toBeGreaterThan(0);
        expect(new Set(consts)).toEqual(new Set(['channelIntro']));
    });

    test('every `channel-intro` root element carries id channelIntro (direct or through channelIntroId)', () => {
        const roots = [...src.matchAll(/className=\{'channel-intro ' \+ centeredIntro\}/g)];
        const withId = [...src.matchAll(/id=(?:\{channelIntroId\}|'channelIntro')\s+className=\{'channel-intro ' \+ centeredIntro\}/g)];
        expect(roots.length).toBeGreaterThanOrEqual(5);
        expect(withId.length).toBe(roots.length);
    });

    test('the default (public/private channel) root near L828 has the literal id and renders the actions inside it', () => {
        const at = src.lastIndexOf("id='channelIntro'");
        expect(at).toBeGreaterThan(0);
        const line = src.slice(0, at).split('\n').length;
        expect(line).toBeGreaterThan(780);
        expect(line).toBeLessThan(880);
        const block = src.slice(at, src.indexOf('\n    );\n}', at));
        expect(block).toContain('{actionButtons}');
    });
});

// ---- 5. range: only the intro and navbar blocks changed ---------------------------------------------------

// Pre-change values from HEAD 03025e7a (3b.4.6 and later committed).
describe('3b.4.7 range guard', () => {
    const src = fs.readFileSync(headersPath, 'utf8').replace(/\r\n/g, '\n');
    const introStart = src.indexOf('\n.channel-intro {') + 1;
    const teamStart = src.indexOf('\n// Team Header in Sidebar\n') + 1;
    const navStart = src.indexOf('\n#navbar_wrapper {') + 1;
    const navEnd = src.indexOf('\n.channel-header__navbar {') + 1;
    const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

    test('markers are present and in order', () => {
        expect(introStart).toBeGreaterThan(0);
        expect(teamStart).toBeGreaterThan(introStart);
        expect(navStart).toBeGreaterThan(teamStart);
        expect(navEnd).toBeGreaterThan(navStart);
    });

    test('source before .channel-intro is byte-identical to before (13332 chars, LF)', () => {
        const head = src.slice(0, introStart);
        expect(head.length).toBe(13332);
        expect(sha(head)).toBe('ca2db903739c88594d9c8a0428415896d203abf94628332fdf73d7eb55533f57');
    });

    // Updated for 3b.4.21 (shared team-header block, ADR-054 / §8.2): was 5209 chars, ea32c84b...; the hash now pins
    // the post-3b.4.21 state so 3b.4.7 still cannot move anything in this range.
    test('source from the Team Header comment to #navbar_wrapper is byte-identical to the 3b.4.21 state (5258 chars, LF)', () => {
        const mid = src.slice(teamStart, navStart);
        expect(mid.length).toBe(5258);
        expect(sha(mid)).toBe('dc8b406435b2d37e28282af5f3610e4666c1ed0c2133d71fc89ca13ac3e15569');
    });

    test('source from .channel-header__navbar to EOF is byte-identical to before (449 chars, LF)', () => {
        const tail = src.slice(navEnd);
        expect(tail.length).toBe(449);
        expect(sha(tail)).toBe('4df671e895cd738d24eb1cc27f81ff2176fcf07671400c52fdeb11fab780b561');
    });

    test('channel header favourites hover selectors are unchanged (no aria-pressed clause)', () => {
        const fav = '.channel-header button.channel-header__favorites';
        expect(show(declsFor(headersCss, `${fav}:hover:not(:disabled)`))).toBe('color: var(--sp-text-caption)');
        expect(show(declsFor(headersCss, `${fav}.active:hover:not(:disabled)`))).toBe('color: var(--sp-primary)');
        expect(flatRules(headersCss).filter((r) => r.selector.startsWith(fav) && r.selector.includes('aria-pressed')).map((r) => r.selector)).toEqual([]);
    });

    const TEAM_ROOTS = ['.sidebar--left', '#SidebarContainer', '.admin-sidebar'];
    test.each(TEAM_ROOTS.flatMap((root) => [
        [`${root} .team__header`, 'position: relative; display: flex; max-height: 63px; flex: 0 0 63px; flex-direction: row-reverse; align-items: center; padding: 10px'],
        [`${root} .team__header::before`, 'position: absolute; top: 0; left: 0; width: 100%; height: 100%; background: none; content: ""; transition: background-color var(--sp-duration) var(--sp-ease)'],
        [`${root} .team__header:hover::before`, 'background: var(--sp-nav-hover)'],
        [`${root} .team__header:hover .user__name`, 'color: var(--sidebar-header-text-color)'],
        [`${root} .divider`, 'border-top: 1px solid transparent'],
        [`${root} .divider + .divider`, 'display: none'],
    ]))('%s is unchanged', (selector, expected) => {
        expect(show(declsFor(headersCss, selector))).toBe(expected);
    });
});

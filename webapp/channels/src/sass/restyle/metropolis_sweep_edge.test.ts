// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';
import React from 'react';

import type {Channel} from '@mattermost/types/channels';
import type {UserProfile} from '@mattermost/types/users';
import type {DeepPartial} from '@mattermost/types/utilities';

import TextStyleDropdown from 'components/advanced_text_editor/formatting_bar/text_style_dropdown';
import AboutAreaChannel from 'components/channel_info_rhs/about_area_channel';
import AboutAreaDM from 'components/channel_info_rhs/about_area_dm';
import AboutAreaGM from 'components/channel_info_rhs/about_area_gm';
import SearchBoxInput from 'components/new_search/search_box_input';

import {renderWithContext, screen, userEvent} from 'tests/react_testing_utils';
import Constants from 'utils/constants';

import type {GlobalState} from 'types/store';

import {compileScss} from './sp_scss_test_utils';

// 3b.7.28 edge cases (ADR-071): the old heading font is replaced by var(--sp-font-sans) (IBM Plex Sans first).
// Covers the applied cascade in light and dark, every compiled sheet, the same-line rule against a fixture taken
// from the diff hunks, font loading (typography, webpack copy list, the unsupported-desktop server template), the
// styled-components in the TSX files, the guard's scanner, and that no mono font became sans.
// Nothing here reads git: CI uses a shallow clone.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const fontsDir = path.join(srcDir, 'fonts');
const compDir = path.join(srcDir, 'components');
const repoRoot = path.resolve(channelsRoot, '../..');

const OLD = /metropolis/i;
const SANS = 'var(--sp-font-sans)';
const SANS_LINE = /^\s*font-family: var\(--sp-font-sans\); \/\/ ADR-053$/;

function read(file: string): string {
    return fs.readFileSync(file, 'utf8');
}

function walk(dir: string): string[] {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => {
        const full = path.join(dir, e.name);
        return e.isDirectory() ? walk(full) : [full];
    });
}

function nodeModule(...parts: string[]): string {
    const found = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', ...parts)).find((p) => fs.existsSync(p));
    if (!found) {
        throw new Error(`${parts.join('/')} not found in node_modules`);
    }
    return found;
}

// Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
const sass = require(nodeModule('sass', 'sass.node.js'));

function compileStyles(): string {
    const stylesPath = path.join(sassDir, 'styles.scss');
    return sass.compileString(read(stylesPath).replace(/@import '~[^']+';/g, ''), {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${stylesPath.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
}

const stylesCss = compileStyles();

// ---- cascade (font-family and the --sp-font-* custom properties only) -----------------------------------

type Spec = [number, number, number];
const cmpSpec = (a: Spec, b: Spec) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);

function splitTop(s: string, sep: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
        } else if (s[i] === sep && depth === 0) {
            out.push(s.slice(start, i));
            start = i + 1;
        }
    }
    out.push(s.slice(start));
    return out.map((x) => x.trim()).filter(Boolean);
}

function closeParen(s: string, open: number): number {
    let depth = 0;
    for (let i = open; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')' && --depth === 0) {
            return i;
        }
    }
    return s.length - 1;
}

function specificity(sel: string): Spec {
    const sp: Spec = [0, 0, 0];
    const ident = /^-?[_a-zA-Z\\][-_a-zA-Z0-9\\]*/;
    let i = 0;
    while (i < sel.length) {
        const ch = sel[i];
        const rest = (from: number) => (ident.exec(sel.slice(from))?.[0].length ?? 0);
        if (ch === '#') {
            sp[0]++;
            i += 1 + rest(i + 1);
        } else if (ch === '.') {
            sp[1]++;
            i += 1 + rest(i + 1);
        } else if (ch === '[') {
            sp[1]++;
            i = sel.indexOf(']', i) + 1;
        } else if (ch === ':' && sel[i + 1] === ':') {
            sp[2]++;
            i += 2 + rest(i + 2);
        } else if (ch === ':') {
            const name = ident.exec(sel.slice(i + 1))?.[0] ?? '';
            const end = i + 1 + name.length;
            if (sel[end] === '(') {
                const close = closeParen(sel, end);
                if (['is', 'not', 'has'].includes(name)) {
                    const best = splitTop(sel.slice(end + 1, close), ',').map(specificity).sort(cmpSpec).pop() ?? [0, 0, 0];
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
        } else if ((/[a-zA-Z*]/).test(ch)) {
            if (ch !== '*') {
                sp[2]++;
            }
            i += Math.max(1, rest(i));
        } else {
            i++;
        }
    }
    return sp;
}

function mediaMatches(params: string, width: number): boolean {
    return params.split(',').some((query) => {
        const q = query.trim().toLowerCase();
        if ((/\bprint\b|\bnot\b/).test(q)) {
            return false;
        }
        return (q.match(/\([^)]*\)/g) || []).every((f) => {
            const m = (/^\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)$/).exec(f);
            if (!m) {
                return false;
            }
            return m[1] === 'min' ? width >= Number(m[2]) : width <= Number(m[2]);
        });
    });
}

// `font: <...> <size>[/<lh>] <family>` -> font-family; `font: inherit` inherits.
function fontFamilyOf(prop: string, value: string): string | undefined {
    if (prop === 'font-family' || prop.startsWith('--sp-font-')) {
        return value;
    }
    if (prop === 'font') {
        if ((/^(inherit|unset|initial)$/i).test(value)) {
            return 'inherit';
        }
        const m = (/(?:^|\s)[\d.]+(?:px|em|rem|%|pt)(?:\/\S+)?\s+(.+)$/).exec(value);
        return m ? m[1] : undefined;
    }
    return undefined;
}

type Entry = {selectors: Array<{text: string; spec: Spec}>; media: string[]; decls: Array<{prop: string; value: string; important: boolean; order: number}>};

function parseSheet(css: string): Entry[] {
    const out: Entry[] = [];
    let order = 0;
    postcss.parse(css).walkRules((rule: Rule) => {
        const media: string[] = [];
        for (let n = rule.parent as Container | undefined; n && n.type !== 'root'; n = n.parent as Container | undefined) {
            if (n.type === 'atrule') {
                const at = n as AtRule;
                if (at.name.endsWith('keyframes') || at.name === 'supports') {
                    return;
                }
                if (at.name === 'media') {
                    media.push(at.params);
                }
            }
        }
        const decls: Entry['decls'] = [];
        rule.each((d) => {
            if (d.type !== 'decl') {
                return;
            }
            const prop = d.prop.startsWith('--') ? d.prop : d.prop.toLowerCase();
            const value = fontFamilyOf(prop, d.value.replace(/\s+/g, ' ').trim());
            if (value !== undefined) {
                decls.push({prop: prop === 'font' ? 'font-family' : prop, value, important: Boolean(d.important), order: ++order});
            }
        });
        if (decls.length) {
            out.push({selectors: rule.selectors.map((s) => s.replace(/\s+/g, ' ').trim()).map((text) => ({text, spec: specificity(text)})), media, decls});
        }
    });
    return out;
}

type Winner = {value: string; selector: string};

const bundle = parseSheet([
    read(nodeModule('bootstrap', 'dist', 'css', 'bootstrap.css')),
    stylesCss,
    compileScss(path.join(compDir, 'login', 'login.scss')),
    compileScss(path.join(compDir, 'widgets', 'modals', 'components', 'modal_header.scss')),
    compileScss(path.join(compDir, 'widgets', 'modals', 'components', 'modal_section.scss')),
].join('\n'));

function applied(el: Element, width = 1440): Record<string, Winner> {
    const won: Record<string, Winner & {order: number; important: boolean; spec: Spec}> = {};
    for (const entry of bundle) {
        if (!entry.media.every((m) => mediaMatches(m, width))) {
            continue;
        }
        let best: {text: string; spec: Spec} | undefined;
        for (const sel of entry.selectors) {
            let ok = false;
            try {
                ok = el.matches(sel.text);
            } catch {
                ok = false;
            }
            if (ok && (!best || cmpSpec(sel.spec, best.spec) > 0)) {
                best = sel;
            }
        }
        if (!best) {
            continue;
        }
        for (const d of entry.decls) {
            const cur = won[d.prop];
            const beats = !cur || (d.important && !cur.important) ||
                (d.important === cur.important && (cmpSpec(best.spec, cur.spec) > 0 || (cmpSpec(best.spec, cur.spec) === 0 && d.order >= cur.order)));
            if (beats) {
                won[d.prop] = {value: d.value, selector: best.text, spec: best.spec, order: d.order, important: d.important};
            }
        }
    }
    return won;
}

// Inherited property: nearest ancestor-or-self with a winning value that is not inherit/unset.
function inherited(el: Element, prop: string): Winner | undefined {
    for (let n: Element | null = el; n; n = n.parentElement) {
        const w = applied(n)[prop];
        if (w && !['inherit', 'unset'].includes(w.value.toLowerCase())) {
            return w;
        }
    }
    return undefined;
}

function firstFamily(stack: string): string {
    return splitTop(stack, ',')[0].replace(/^["']|["']$/g, '');
}

// The applied font-family of el, with var(--sp-font-*) expanded through the custom-property cascade.
function resolvedFont(el: Element): {declared: string; selector: string; first: string} {
    const w = inherited(el, 'font-family');
    if (!w) {
        throw new Error(`no font-family reaches <${el.tagName.toLowerCase()} class="${el.className}">`);
    }
    const m = (/^var\((--sp-font-[\w-]+)\)$/).exec(w.value);
    const stack = m ? inherited(el, m[1])?.value ?? '' : w.value;
    return {declared: w.value, selector: w.selector, first: firstFamily(stack)};
}

function mount(html: string, bodyClass: string, theme: 'light' | 'dark'): void {
    document.documentElement.setAttribute('data-sp-theme', theme);
    document.body.className = bodyClass;
    document.body.innerHTML = html;
}

function q(selector: string): Element {
    const el = document.querySelector(selector);
    if (!el) {
        throw new Error(`fixture has no ${selector}`);
    }
    return el;
}

const CASCADE: Array<[string, string, string, string]> = [

    // [name, body class, markup, target selector]
    ['h1 (app)', 'app__body', '<h1 id="t">x</h1>', '#t'],
    ['h2 (app)', 'app__body', '<h2 id="t">x</h2>', '#t'],
    ['h3 (app)', 'app__body', '<h3 id="t">x</h3>', '#t'],
    ['h1 (bare route body)', '', '<h1 id="t">x</h1>', '#t'],
    ['h3 (bare route body)', '', '<h3 id="t">x</h3>', '#t'],
    ['channel intro header', 'app__body', '<div id="channelIntro" class="channel-intro"><h2 class="channel-intro__title">x</h2></div>', '.channel-intro__title'],
    ['login title', '', '<div class="login-body"><div class="login-body-content"><div class="login-body-message"><h1 class="login-body-message-title">x</h1></div></div></div>', '.login-body-message-title'],
    ['login card title', '', '<div class="login-body"><div class="login-body-content"><div class="login-body-card"><div class="login-body-card-content"><p class="login-body-card-title">x</p></div></div></div></div>', '.login-body-card-title'],
    ['modal title (mm-modal-header)', 'app__body', '<div class="modal"><div class="mm-modal-header"><h2 class="mm-modal-header__title"><span>x</span></h2></div></div>', '.mm-modal-header__title span'],
    ['modal title (settings modal)', 'app__body', '<div class="modal"><div class="settings-modal"><div class="modal-header"><span class="modal-header__title">x</span></div></div></div>', '.modal-header__title'],
    ['modal section title', 'app__body', '<div class="modal"><section class="mm-modal-generic-section"><div class="modalSectionHeader"><h4 class="modalSectionTitle">x</h4></div></section></div>', '.modalSectionTitle'],
    ['rhs title (about-area panel header)', 'app__body', '<div class="sidebar--right"><div class="sidebar--right__header"><span class="sidebar--right__title">x</span></div></div>', '.sidebar--right__title'],
];

describe('3b.7.28 edge: applied font-family in both themes', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        document.body.className = '';
        document.documentElement.removeAttribute('data-sp-theme');
    });

    describe.each(['light', 'dark'] as const)('%s theme', (theme) => {
        test.each(CASCADE)('%s resolves to var(--sp-font-sans) -> IBM Plex Sans', (_name, bodyClass, html, target) => {
            mount(html, bodyClass, theme);
            const font = resolvedFont(q(target));
            expect(font.declared).toBe(SANS);
            expect(font.first).toBe('IBM Plex Sans');
        });

        test('--sp-font-sans on <html> is IBM Plex Sans first and never names the old font', () => {
            mount('', 'app__body', theme);
            const w = inherited(document.documentElement, '--sp-font-sans');
            expect(w).toBeDefined();
            expect(firstFamily(w!.value)).toBe('IBM Plex Sans');
            expect(w!.value).not.toMatch(OLD);
        });

        test('--sp-font-mono on <html> stays IBM Plex Mono (mono untouched)', () => {
            mount('', 'app__body', theme);
            expect(firstFamily(inherited(document.documentElement, '--sp-font-mono')!.value)).toBe('IBM Plex Mono');
        });
    });

    test('no theme block overrides --sp-font-sans: one definition in the compiled app sheet, at :root', () => {
        const defs: string[] = [];
        postcss.parse(stylesCss).walkDecls('--sp-font-sans', (d) => {
            defs.push((d.parent as Rule).selector);
        });
        expect(defs).toEqual([':root']);
    });

    test('a mobile width (375px) does not reintroduce another font on h2 or the channel intro header', () => {
        mount('<div id="channelIntro" class="channel-intro"><h2 class="channel-intro__title">x</h2></div>', 'app__body', 'dark');
        const w = (() => {
            for (let n: Element | null = q('.channel-intro__title'); n; n = n.parentElement) {
                const v = applied(n, 375)['font-family'];
                if (v && v.value !== 'inherit') {
                    return v;
                }
            }
            return undefined;
        })();
        expect(w?.value).toBe(SANS);
    });
});

// ---- every compiled sheet --------------------------------------------------------------------------------

describe('3b.7.28 edge: no compiled CSS names the old font', () => {
    test('styles.scss compiles without it, in any rule, url() or @font-face src', () => {
        expect(stylesCss).not.toMatch(OLD);
        const faces: string[] = [];
        postcss.parse(stylesCss).walkAtRules('font-face', (at) => {
            faces.push(at.toString());
        });
        expect(faces.length).toBeGreaterThan(0);
        expect(faces.filter((f) => OLD.test(f))).toEqual([]);
        expect((stylesCss.match(/url\([^)]*\)/g) || []).filter((u) => OLD.test(u))).toEqual([]);
    });

    test('every non-partial scss under src compiles without it', () => {
        const sheets = walk(srcDir).filter((f) => f.endsWith('.scss') && !path.basename(f).startsWith('_') && path.basename(f) !== 'styles.scss');
        expect(sheets.length).toBeGreaterThan(300);
        const offenders = sheets.filter((f) => OLD.test(compileScss(f))).map((f) => path.relative(srcDir, f));
        expect(offenders).toEqual([]);
    });

    test('every compiled font-family that was swept is exactly var(--sp-font-sans), never with a fallback tail', () => {
        const values = new Set<string>();
        postcss.parse(stylesCss).walkDecls('font-family', (d) => {
            if (d.value.includes('--sp-font-sans')) {
                values.add(d.value);
            }
        });
        expect([...values]).toEqual([SANS]);
    });
});

// ---- same-line rule --------------------------------------------------------------------------------------

// From the 3b.7.28 diff hunks (git diff -U0 HEAD), every SCSS file except _typography.scss:
// [file under src, changed line (same in old and new), F = font-family line / C = comment line, old line count].
// Every hunk was `@@ -N +N @@`, so line numbers did not move.
const SAME_LINE: Array<[string, number, 'F' | 'C', number]> = [
    ['components/admin_console/global_attributes/attribute_details/attribute_details.scss', 5, 'C', 240],
    ['components/admin_console/global_attributes/classification_attribute/classification_attribute.scss', 76, 'C', 262],
    ['components/admin_console/global_attributes/global_attributes.scss', 94, 'C', 108],
    ['components/admin_console/health_dashboard/health_dashboard.scss', 243, 'F', 633],
    ['components/admin_console/ip_filtering/add_edit_ip_filter_modal.scss', 57, 'F', 155],
    ['components/admin_console/ip_filtering/delete_confirmation.scss', 56, 'F', 91],
    ['components/admin_console/ip_filtering/edit_section/edit_sections.scss', 140, 'F', 231],
    ['components/admin_console/ip_filtering/save_confirmation_modal.scss', 56, 'F', 147],
    ['components/admin_console/ldap_wizard/ldap_wizard.scss', 84, 'F', 185],
    ['components/admin_console/ldap_wizard/ldap_wizard.scss', 91, 'F', 185],
    ['components/admin_console/license_settings/enterprise_edition/enterprise_edition.scss', 13, 'F', 203],
    ['components/admin_console/license_settings/enterprise_edition/enterprise_edition.scss', 72, 'F', 203],
    ['components/admin_console/license_settings/enterprise_edition/enterprise_edition.scss', 117, 'F', 203],
    ['components/admin_console/license_settings/enterprise_edition/enterprise_edition.scss', 194, 'F', 203],
    ['components/admin_console/license_settings/modals/confirm_license_removal_modal.scss', 24, 'F', 63],
    ['components/admin_console/license_settings/modals/ee_license_modal.scss', 15, 'F', 42],
    ['components/admin_console/license_settings/modals/upload_license_modal.scss', 43, 'F', 115],
    ['components/admin_console/license_settings/starter_edition/starter_edition.scss', 16, 'F', 126],
    ['components/admin_console/license_settings/starter_edition/starter_edition.scss', 85, 'F', 126],
    ['components/admin_console/license_settings/starter_edition/starter_edition.scss', 108, 'F', 126],
    ['components/admin_console/license_settings/team_edition/team_edition.scss', 13, 'F', 66],
    ['components/admin_console/license_settings/team_edition/team_edition.scss', 57, 'F', 66],
    ['components/boards_empty_state/boards_empty_state.scss', 31, 'F', 43],
    ['components/channel_attributes/channel_attributes_form.scss', 12, 'F', 94],
    ['components/channel_settings_modal/channel_settings_access_rules_tab.scss', 50, 'F', 137],
    ['components/channel_settings_modal/channel_settings_modal.scss', 10, 'F', 296],
    ['components/channel_settings_modal/channel_settings_permissions_policy_tab.scss', 43, 'F', 424],
    ['components/channel_settings_modal/channel_settings_permissions_policy_tab.scss', 188, 'F', 424],
    ['components/commercial_support_modal/commercial_support_modal.scss', 66, 'F', 78],
    ['components/common/multi_select_cards/multi_select_card.scss', 73, 'F', 77],
    ['components/date_picker/date_picker.scss', 27, 'F', 124],
    ['components/global_header/left_controls/left_controls.scss', 49, 'F', 206],
    ['components/global_header/left_controls/left_controls.scss', 63, 'C', 206],
    ['components/header_footer_route/content_layouts/column.scss', 18, 'F', 46],
    ['components/header_footer_route/header.scss', 29, 'F', 106],
    ['components/invitation_modal/no_permissions_view.scss', 21, 'F', 31],
    ['components/learn_more_trial_modal/learn_more_trial_modal_step.scss', 18, 'F', 70],
    ['components/learn_more_trial_modal/learn_more_trial_modal_step.scss', 27, 'F', 70],
    ['components/login/login.scss', 49, 'F', 360],
    ['components/login/login.scss', 117, 'F', 360],
    ['components/profile_popover/profile_popover.scss', 119, 'F', 301],
    ['components/recaps/recaps.scss', 40, 'F', 495],
    ['components/recaps/recaps.scss', 141, 'F', 495],
    ['components/recaps/recaps.scss', 251, 'F', 495],
    ['components/recaps/recaps.scss', 419, 'F', 495],
    ['components/recaps/scheduled_recap_item.scss', 31, 'F', 84],
    ['components/request_join_channel_modal/request_join_channel_modal.scss', 15, 'F', 52],
    ['components/sidebar/mobile_sidebar_header/mobile_sidebar_header.scss', 11, 'F', 35],
    ['components/sidebar/sidebar_header/sidebar_header.scss', 15, 'F', 58],
    ['components/signup/signup.scss', 40, 'F', 394],
    ['components/signup/signup.scss', 74, 'F', 394],
    ['components/signup/signup.scss', 147, 'F', 394],
    ['components/start_trial_form_modal/air_gapped_modal.scss', 51, 'F', 94],
    ['components/start_trial_form_modal/start_trial_form_modal.scss', 56, 'F', 149],
    ['components/team_settings/team_access_policies_tab/team_access_policies_tab.scss', 12, 'F', 136],
    ['components/team_settings/team_access_policies_tab/team_policy_editor.scss', 18, 'F', 115],
    ['components/team_settings/team_info_tab/team_picture_section.scss', 34, 'F', 61],
    ['components/team_settings/team_membership_tab/team_membership_tab.scss', 26, 'F', 152],
    ['components/trial_benefits_modal/trial_benefits_modal_step.scss', 22, 'F', 89],
    ['components/user_account_menu/user_account_menu.scss', 20, 'F', 179],
    ['components/user_groups_modal/user_groups_modal.scss', 398, 'F', 412],
    ['components/widgets/modals/components/modal_header.scss', 13, 'F', 67],
    ['components/widgets/modals/components/modal_section.scss', 17, 'F', 44],
    ['components/widgets/team_icon/team_icon.scss', 19, 'F', 138],
    ['sass/components/_admin-sidebar-header.scss', 31, 'F', 64],
    ['sass/components/_settings-modal.scss', 14, 'F', 93],
    ['sass/layout/_headers.scss', 224, 'F', 967],
    ['sass/layout/_headers.scss', 888, 'F', 967],
    ['sass/layout/_markdown.scss', 18, 'F', 496],
    ['sass/layout/_sidebar-right.scss', 128, 'F', 341],
    ['sass/responsive/_mobile.scss', 156, 'F', 2025],
    ['sass/routes/_admin-console.scss', 515, 'F', 1188],
];

const linesOf = (rel: string) => read(path.join(srcDir, rel)).split(/\r?\n/);
const newlineCount = (rel: string) => (read(path.join(srcDir, rel)).match(/\n/g) || []).length;

describe('3b.7.28 edge: same-line rule (SCSS, except _typography.scss)', () => {
    test('the fixture has 72 changed lines in 55 files, 68 font-family and 4 comment', () => {
        expect(SAME_LINE).toHaveLength(72);
        expect(new Set(SAME_LINE.map(([f]) => f)).size).toBe(55);
        expect(SAME_LINE.filter(([, , k]) => k === 'F')).toHaveLength(68);
    });

    test.each([...new Map(SAME_LINE.map(([f, , , n]) => [f, n])).entries()])('%s keeps its line count (%i)', (rel, count) => {
        expect(newlineCount(rel)).toBe(count);
    });

    test.each(SAME_LINE.filter(([, , k]) => k === 'F'))('%s:%i is `font-family: var(--sp-font-sans); // ADR-053`', (rel, line) => {
        expect(linesOf(rel)[line - 1]).toMatch(SANS_LINE);
    });

    test.each(SAME_LINE.filter(([, , k]) => k === 'C'))('%s:%i is still a // comment and no longer names the old font', (rel, line) => {
        const text = linesOf(rel)[line - 1];
        expect(text).toMatch(/^\s*\/\/ \S/);
        expect(text).not.toMatch(OLD);
    });

    test('_typography.scss: the h1-h3 rules carry var(--sp-font-sans) with // ADR-053, and only the 43 @font-face lines went', () => {
        const rel = 'sass/base/_typography.scss';
        const lines = linesOf(rel);
        expect(lines[48]).toMatch(SANS_LINE);
        expect(lines[272]).toMatch(SANS_LINE);
        expect(lines.filter((l) => l.includes('--sp-font-sans'))).toHaveLength(2);
        expect(newlineCount(rel)).toBe(330 - 43);
    });

    test('no swept SCSS file in the fixture still has a font-family that is a bare sans stack without the token', () => {
        const offenders: string[] = [];
        for (const rel of new Set(SAME_LINE.map(([f]) => f))) {
            linesOf(rel).forEach((l, i) => {
                if ((/font-family:\s*['"]?IBM Plex Sans/).test(l)) {
                    offenders.push(`${rel}:${i + 1}`);
                }
            });
        }
        expect(offenders).toEqual([]);
    });
});

// ---- font loading ----------------------------------------------------------------------------------------

const webpackConfig = read(path.join(channelsRoot, 'webpack.config.js'));
const copiedFonts = [...webpackConfig.matchAll(/\{\s*from:\s*'src\/fonts\/([^']+)',\s*to:\s*'fonts'\s*\}/g)].map((m) => m[1]);
const templatePath = path.join(repoRoot, 'server', 'templates', 'unsupported_desktop_app.html');
const template = read(templatePath);

function fontFaces(css: string): Array<{family: string; weight: string; urls: string[]}> {
    return [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => ({
        family: (/font-family:\s*['"]?([^;'"]+)['"]?\s*;/).exec(m[1])?.[1] ?? '',
        weight: (/font-weight:\s*([^;]+);/).exec(m[1])?.[1].trim() ?? '400',
        urls: [...m[1].matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map((u) => u[1]),
    }));
}

describe('3b.7.28 edge: font loading', () => {
    test('every @font-face left in _typography.scss points to a file that exists in src/fonts', () => {
        const faces = fontFaces(read(path.join(sassDir, 'base', '_typography.scss')));
        expect(faces.length).toBeGreaterThan(0);
        for (const face of faces) {
            expect(face.urls).toHaveLength(1);
            expect(face.urls[0]).toMatch(/^\.\.\/fonts\//);
            expect(fs.existsSync(path.join(fontsDir, path.basename(face.urls[0])))).toBe(true);
            expect(face.family).not.toMatch(OLD);
        }
    });

    test('every font file CopyWebpackPlugin copies exists, and none is the old font', () => {
        expect(copiedFonts.length).toBeGreaterThan(0);
        for (const f of copiedFonts) {
            expect(fs.existsSync(path.join(fontsDir, f))).toBe(true);
        }
        expect(webpackConfig).not.toMatch(OLD);
    });

    test('src/fonts holds no .woff (only the old font shipped as woff) and its README no longer lists it', () => {
        expect(fs.readdirSync(fontsDir).filter((f) => (/\.woff$/i).test(f))).toEqual([]);
        expect(read(path.join(fontsDir, 'README.md'))).not.toMatch(OLD);
    });

    test('the unsupported-desktop template does not name the old font anywhere', () => {
        expect(template).not.toMatch(OLD);
    });

    test('every template @font-face url is static/fonts/<file> and <file> is in the webpack copy list', () => {
        const faces = fontFaces(template);
        expect(faces.length).toBeGreaterThan(0);
        for (const face of faces) {
            for (const url of face.urls) {
                const m = (/^static\/fonts\/([^/]+)$/).exec(url);
                expect(m).not.toBeNull();
                expect(copiedFonts).toContain(m![1]);
            }
        }
    });

    test('every web font the template names in font-family has a template @font-face (system fonts excluded)', () => {
        const SYSTEM = new Set(['-apple-system', 'blinkmacsystemfont', 'segoe ui', 'roboto', 'sans-serif', 'serif', 'monospace', 'inherit']);
        const faces = new Set(fontFaces(template).map((f) => f.family));
        const css = template.replace(/@font-face\s*\{[^}]*\}/g, '');
        const named = new Set<string>();
        for (const m of css.matchAll(/font-family:\s*([^;]+);/g)) {
            for (const fam of splitTop(m[1], ',')) {
                const name = fam.replace(/^["']|["']$/g, '');
                if (!SYSTEM.has(name.toLowerCase())) {
                    named.add(name);
                }
            }
        }
        expect([...named]).toEqual(['IBM Plex Sans']);
        for (const name of named) {
            expect(faces.has(name)).toBe(true);
        }
    });

    test('the template .title uses IBM Plex Sans (was the old font)', () => {
        expect(template).toMatch(/\.title\s*\{[^}]*font-family:\s*'IBM Plex Sans', sans-serif;/);
    });

    // Finding: the template declares only a 400 IBM Plex Sans face (IBMPlexSans-Regular-Latin1.woff2), but .title and
    // the button use font-weight: 600, so the browser synthesises bold. Webpack copies no SemiBold file either.
    test.todo('unsupported_desktop_app.html: add a 600 IBM Plex Sans @font-face (and copy IBMPlexSans-SemiBold-Latin1.woff2) so the 600 title is not synthesised bold');
});

// ---- TSX (styled-components) -----------------------------------------------------------------------------

// styled-components injects its CSS into <style> sheets in the test env; collect the declarations that match el.
function styledDecls(el: Element): Array<[string, string]> {
    const out: Array<[string, string]> = [];
    for (const sheet of Array.from(document.styleSheets)) {
        for (const rule of Array.from(sheet.cssRules) as CSSStyleRule[]) {
            let matches = false;
            try {
                matches = Boolean(rule.selectorText) && el.matches(rule.selectorText);
            } catch {
                matches = false;
            }
            if (matches) {
                for (let i = 0; i < rule.style.length; i++) {
                    const p = rule.style[i];
                    out.push([p, rule.style.getPropertyValue(p).trim()]);
                }
            }
        }
    }
    return out;
}

const fontOf = (el: Element) => styledDecls(el).filter(([p]) => p === 'font-family').map(([, v]) => v);

// Nearest ancestor-or-self with a styled font-family.
function nearestStyledFont(el: Element): string[] {
    for (let n: Element | null = el; n; n = n.parentElement) {
        const f = fontOf(n);
        if (f.length) {
            return f;
        }
    }
    return [];
}

function allStyledCss(): string {
    return Array.from(document.styleSheets).flatMap((s) => Array.from(s.cssRules).map((r) => r.cssText)).join('\n');
}

const aboutState: DeepPartial<GlobalState> = {
    entities: {
        channels: {
            currentChannelId: 'current_channel_id',
            myMembers: {current_channel_id: {channel_id: 'current_channel_id', user_id: 'current_user_id', roles: 'channel_role', mention_count: 1, msg_count: 9}},
            channels: {current_channel_id: {id: 'current_channel_id', name: 'default-name', display_name: 'Default', delete_at: 0, type: 'O', team_id: 'team_id'}},
            channelsInTeam: {'team-id': new Set(['current_channel_id'])},
            messageCounts: {current_channel_id: {total: 10}},
        },
        teams: {
            currentTeamId: 'team-id',
            teams: {'team-id': {id: 'team_id', name: 'team-1', display_name: 'Team 1'}},
            myMembers: {'team-id': {roles: 'team_role'}},
        },
        users: {currentUserId: 'current_user_id', profiles: {current_user_id: {roles: 'system_role'}}},
        groups: {groups: {}, syncables: {}, myGroups: [], stats: {}},
        emojis: {customEmoji: {}},
        preferences: {
            myPreferences: {
                'display_settings--name_format': {category: 'display_settings', name: 'name_format', user_id: 'current_user_id', value: 'username'},
            },
        },
        roles: {roles: {system_role: {permissions: []}, team_role: {permissions: []}, channel_role: {permissions: []}}},
        general: {license: {IsLicensed: 'false'}, serverVersion: '5.4.0', config: {PostEditTimeLimit: '-1'}},
    },
    views: {browser: {windowSize: ''}},
};

describe('3b.7.28 edge: TSX styled-components use var(--sp-font-sans)', () => {
    test.each([1, 2, 3, 4, 5, 6])('text_style_dropdown: Heading %i sample is var(--sp-font-sans) (no level falls back to inherit)', async (level) => {
        renderWithContext(React.createElement(TextStyleDropdown, {getWysiwygEditor: () => null}));
        await userEvent.click(document.getElementById('textStyleDropdownButton')!);
        const sample = await screen.findByText(`Heading ${level}`);
        expect(fontOf(sample)).toEqual([SANS]);
        expect(styledDecls(sample).filter(([p]) => p === 'font-size').map(([, v]) => v)).toEqual([`${[20, 18, 16, 15, 14, 13][level - 1]}px`]);
    });

    test('text_style_dropdown: "Normal text" gets no heading font-family and no style names the old font', async () => {
        renderWithContext(React.createElement(TextStyleDropdown, {getWysiwygEditor: () => null}));
        await userEvent.click(document.getElementById('textStyleDropdownButton')!);
        const normal = (await screen.findAllByText('Normal text')).at(-1)!;
        expect(fontOf(normal)).toEqual([]);
        expect(allStyledCss()).not.toMatch(OLD);
    });

    test('about_area_channel: the channel name header is var(--sp-font-sans)', () => {
        renderWithContext(React.createElement(AboutAreaChannel, {
            channel: {id: 'test-c-id', name: 'my-channel', header: 'h', purpose: 'p', display_name: 'My Channel'} as Channel,
            channelURL: 'https://my-url.mm',
            canEditChannelProperties: true,
            actions: {editChannelName: jest.fn(), editChannelPurpose: jest.fn(), editChannelHeader: jest.fn()},
        } as any), aboutState); // eslint-disable-line @typescript-eslint/no-explicit-any
        expect(nearestStyledFont(screen.getByText('My Channel'))).toEqual([SANS]);
        expect(allStyledCss()).not.toMatch(OLD);
    });

    test('about_area_dm: the username header is var(--sp-font-sans)', () => {
        renderWithContext(React.createElement(AboutAreaDM, {
            channel: {id: 'test-c-id', header: 'h'} as Channel,
            dmUser: {
                user: {id: 'test-u-id', last_picture_update: 1234, is_bot: false, username: 'my_username', position: 'pos'} as UserProfile,
                display_name: 'my_display',
                is_guest: false,
                status: Constants.UserStatuses.ONLINE,
            },
            actions: {editChannelHeader: jest.fn()},
        } as any), aboutState); // eslint-disable-line @typescript-eslint/no-explicit-any
        const name = screen.getByText('my_display');
        expect(name.tagName).toBe('P');
        expect(fontOf(name)).toEqual([SANS]);
        expect(allStyledCss()).not.toMatch(OLD);
    });

    test('about_area_gm: the usernames header (18px p) is var(--sp-font-sans)', () => {
        const {container} = renderWithContext(React.createElement(AboutAreaGM, {
            channel: {id: 'test-c-id', header: 'h'} as Channel,
            gmUsers: [
                {id: 'test-u-id', last_picture_update: 1234, username: 'u1'} as UserProfile,
                {id: 'test-u-id2', last_picture_update: 4321, username: 'u2'} as UserProfile,
            ],
            actions: {editChannelHeader: jest.fn()},
        } as any), aboutState); // eslint-disable-line @typescript-eslint/no-explicit-any
        const header = Array.from(container.querySelectorAll('p')).find((p) => styledDecls(p).some(([k, v]) => k === 'font-size' && v === '18px'));
        expect(header).toBeDefined();
        expect(fontOf(header!)).toEqual([SANS]);
        expect(allStyledCss()).not.toMatch(OLD);
    });

    test('search_box_input: the input is var(--sp-font-sans)', () => {
        renderWithContext(React.createElement(SearchBoxInput, {searchType: 'messages', searchTerms: '', setSearchTerms: jest.fn(), onKeyDown: jest.fn(), focus: jest.fn()}));
        const input = screen.getByPlaceholderText('Search messages by keyword');
        expect(fontOf(input)).toEqual([SANS]);
        expect(allStyledCss()).not.toMatch(OLD);
    });

    test.each([
        'components/advanced_text_editor/formatting_bar/text_style_dropdown.tsx',
        'components/channel_info_rhs/about_area_channel.tsx',
        'components/channel_info_rhs/about_area_dm.tsx',
        'components/channel_info_rhs/about_area_gm.tsx',
        'components/new_search/search_box_input.tsx',
        'components/user_group_popover/user_group_popover.tsx',
    ])('%s: exactly one font-family, var(--sp-font-sans), no conditional', (rel) => {
        const decls = [...read(path.join(srcDir, rel)).matchAll(/font-family:\s*([^;\n]+);/g)].map((m) => m[1].trim());
        expect(decls).toEqual([SANS]);
    });
});

// ---- guard robustness ------------------------------------------------------------------------------------

// The guard (src/sass/metropolis_sweep.test.ts) does not export its scanner; these mirror its filter and regex,
// and the first test keeps them in sync with the guard's source.
const GUARD_PATH = path.join(sassDir, 'metropolis_sweep.test.ts');
const GUARD_BINARY = /\.(png|jpe?g|gif|svg|ico|woff2?|ttf|eot|mp4|webm|mp3|wav|pdf|zip|gz|webp|apng)$/i;
const GUARD_TEST = /\.test\.[jt]sx?$/;
const GUARD_NAME = 'metropolis_sweep.test.ts';
const scanned = (file: string) => !GUARD_TEST.test(file) && path.basename(file) !== GUARD_NAME && !GUARD_BINARY.test(file);
const flags = (text: string) => OLD.test(text);

describe('3b.7.28 edge: guard robustness', () => {
    const guardSrc = read(GUARD_PATH);

    test('the mirrored regexes match the guard source', () => {
        expect(guardSrc).toContain(GUARD_BINARY.source);
        expect(guardSrc).toContain(GUARD_TEST.source);
        expect(guardSrc).toContain('(/metropolis/i)');
        expect(guardSrc).toContain('path.basename(__filename)');
    });

    test.each([
        ['scss', 'a.scss', '.x {\n    font-family: Metropolis, sans-serif;\n}\n'],
        ['scss quoted', 'a.scss', ".x { font-family: 'Metropolis'; }"],
        ['scss url', 'a.scss', "@font-face { src: url('../fonts/Metropolis-SemiBold.woff'); }"],
        ['tsx styled', 'a.tsx', 'const H = styled.h1`\n    font-family: Metropolis, sans-serif;\n`;'],
        ['tsx object style', 'a.tsx', "const s = {fontFamily: 'METROPOLIS'};"],
        ['json', 'a.json', '{"font": "metropolis"}'],
    ])('catches a planted name in %s', (_kind, file, text) => {
        expect(scanned(path.join(srcDir, file))).toBe(true);
        expect(flags(text)).toBe(true);
    });

    test.each([
        ['a.scss', 'font-family: var(--sp-font-sans); // ADR-053'],
        ['a.tsx', "fontFamily: 'var(--sp-font-sans)'"],
        ['a.json', '{"font": "IBM Plex Sans"}'],
        ['empty.scss', ''],
    ])('does not flag clean %s', (_file, text) => {
        expect(flags(text)).toBe(false);
    });

    test.each(['Metropolis-SemiBold.woff', 'x.woff2', 'a.PNG', 'b.jpeg', 'c.svg', 'd.mp3', 'e.gif', 'f.ttf'])('skips binary %s', (file) => {
        expect(scanned(path.join(srcDir, 'fonts', file))).toBe(false);
    });

    test('every file under src that holds a NUL byte (a real binary) is skipped by the guard', () => {
        const uncovered = walk(srcDir).filter((f) => fs.readFileSync(f).subarray(0, 8192).includes(0) && GUARD_BINARY.test(f) === false);
        expect(uncovered.map((f) => path.relative(srcDir, f))).toEqual([]);
    });

    test('its own file names the word but is excluded, by basename and by the .test pattern, with / and \\ paths', () => {
        expect(flags(guardSrc)).toBe(true);
        expect(scanned(GUARD_PATH)).toBe(false);
        expect(path.win32.basename('C:\\repo\\webapp\\channels\\src\\sass\\metropolis_sweep.test.ts')).toBe(GUARD_NAME);
        expect(GUARD_TEST.test('C:\\repo\\src\\sass\\restyle\\metropolis_sweep_edge.test.ts')).toBe(true);
        expect(scanned(__filename)).toBe(false);
    });

    test('non-test sources that only look like tests are still scanned', () => {
        expect(scanned(path.join(srcDir, 'a.test_utils.ts'))).toBe(true);
        expect(scanned(path.join(srcDir, 'sp_scss_test_utils.ts'))).toBe(true);
        expect(scanned(path.join(srcDir, 'a.stories.tsx'))).toBe(true);
    });
});

// ---- mono untouched --------------------------------------------------------------------------------------

describe('3b.7.28 edge: mono fonts untouched', () => {
    test('_typography.scss still declares 6 IBM Plex Mono faces', () => {
        expect(fontFaces(read(path.join(sassDir, 'base', '_typography.scss'))).filter((f) => f.family === 'IBM Plex Mono')).toHaveLength(6);
    });

    test('no source font-family mixes the sans token with a mono family', () => {
        const offenders: string[] = [];
        for (const f of walk(srcDir).filter((x) => (/\.(scss|tsx?)$/).test(x) && !GUARD_TEST.test(x))) {
            read(f).split(/\r?\n/).forEach((l, i) => {
                if ((/font-?family/i).test(l) && l.includes('--sp-font-sans') && (/mono|monospace|menlo|consolas|courier/i).test(l)) {
                    offenders.push(`${path.relative(srcDir, f)}:${i + 1}`);
                }
            });
        }
        expect(offenders).toEqual([]);
    });

    test('the markdown code font stack is still monospace', () => {
        expect(read(path.join(sassDir, 'layout', '_markdown.scss'))).toMatch(/font-family: Menlo, Monaco, Consolas, "Courier New", monospace;/);
    });

    test('no swept line sits in a code/pre/kbd/mono rule', () => {
        const offenders: string[] = [];
        for (const [rel, line, kind] of SAME_LINE) {
            if (kind !== 'F') {
                continue;
            }
            const before = linesOf(rel).slice(Math.max(0, line - 12), line - 1).reverse();
            const opener = before.find((l) => l.trim().endsWith('{'));
            if (opener && (/(^|[\s,>+~(])(code|pre|kbd|samp)\b(?!-)|mono/i).test(opener.trim())) {
                offenders.push(`${rel}:${line} (${opener.trim()})`);
            }
        }
        expect(offenders).toEqual([]);
    });

    test('--sp-font-mono token is unchanged', () => {
        expect(read(path.join(sassDir, 'base', '_sp_tokens.scss'))).toContain("--sp-font-mono: 'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace;");
    });
});

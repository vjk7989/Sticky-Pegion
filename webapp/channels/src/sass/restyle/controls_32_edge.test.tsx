// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {createColumnHelper, getCoreRowModel, useReactTable} from '@tanstack/react-table';
import {render} from '@testing-library/react';
import postcss from 'postcss';
import type {AtRule, Node, Root, Rule} from 'postcss';
import React from 'react';

import {Button} from '@mattermost/compass-ui/components/button';
import {Icon} from '@mattermost/compass-ui/components/icon';
import {IconButton} from '@mattermost/compass-ui/components/icon-button';

import {ListTable, LoadingStates} from 'components/admin_console/list_table/list_table';
import type {TableMeta} from 'components/admin_console/list_table/list_table';
import SettingItemMax from 'components/setting_item_max';

import {renderWithContext} from 'tests/react_testing_utils';

import {compileScss} from './sp_scss_test_utils';

// 3b.8.16 edge cases: compass medium buttons inside `.admin-console` and `.setting-list-item__buttons` drop
// from compass's 10 + 20 + 10 = 40 to 6 + 20 + 6 = 32, and the console list footer's rows-per-page
// react-select gets a 32px control. The real components are mounted in jsdom and each declaration is
// resolved against bootstrap.css, the sass modules, compass Button/IconButton/Icon css, the list-table sheet
// and (for react-select) the emotion styles react-select injects at runtime.

jest.mock('@atlaskit/pragmatic-drag-and-drop/element/adapter', () => ({
    draggable: () => () => undefined,
    dropTargetForElements: () => () => undefined,
    monitorForElements: () => () => undefined,
}));
jest.mock('@atlaskit/pragmatic-drag-and-drop/combine', () => ({
    combine: () => () => undefined,
}));
jest.mock('@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview', () => ({
    setCustomNativeDragPreview: () => undefined,
}));
jest.mock('@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge', () => ({
    attachClosestEdge: (data: Record<string, unknown>) => data,
    extractClosestEdge: () => null,
}));
jest.mock('@atlaskit/pragmatic-drag-and-drop-react-drop-indicator/box', () => ({
    DropIndicator: () => null,
}));

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const buttonsPath = path.join(sassDir, 'components', '_buttons.scss');
const genericModalScss = path.join(webappRoot, 'platform', 'components', 'src', 'generic_modal', 'generic_modal.scss');

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

const compassDist = path.join('@mattermost', 'compass-ui', 'dist');
const bootstrapCss = fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8');
const compassCss = fs.readFileSync(vendorFile(path.join(compassDist, 'compass-ui.css')), 'utf8');
const compassComponentCss = ['button/Button.css', 'icon-button/IconButton.css', 'icon/Icon.css'].
    map((f) => fs.readFileSync(vendorFile(path.join(compassDist, 'components', f)), 'utf8'));
const bridgeSrc = fs.readFileSync(path.join(sassDir, 'tokens', '_compass_bridge.scss'), 'utf8');
const tokensSrc = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));
const buttonsSrc = fs.readFileSync(buttonsPath, 'utf8');

const MODULES = ['utils', 'base', 'routes', 'layout', 'components', 'responsive', 'widgets', 'admin_console_base'];
const moduleCss = MODULES.map((m) => compileScss(path.join(sassDir, m, '_module.scss')));
const listTableCss = compileScss(path.join(srcDir, 'components', 'admin_console', 'list_table', 'list_table.scss'));
const genericModalCss = compileScss(genericModalScss);
const SOURCE: Root = postcss.parse([bootstrapCss, ...moduleCss, ...compassComponentCss, genericModalCss, listTableCss].join('\n'));

const NEW_RULE = '_button--size-medium_';
const REMOVE_LABEL = 'Remove License';
const LEARN_MORE_LABEL = 'Learn more';
const NEW_RULE_SEL = /\[class\*=["']?_button--size-medium_/;

// ---- custom properties -----------------------------------------------------------------------------------

function cssVar(name: string): string {
    for (const src of [bridgeSrc, tokensSrc, compassCss]) {
        const m = new RegExp(`${name}:\\s*([^;}]+)`).exec(src);
        if (m) {
            return m[1].trim();
        }
    }
    throw new Error(`${name} undefined`);
}

function resolveVars(value: string): string {
    let v = value.replace(/!important/, '').trim();
    for (let i = 0; i < 8 && v.includes('var('); i++) {
        v = v.replace(/var\((--[\w-]+)(?:,[^)]*)?\)/g, (_m, name: string) => cssVar(name));
    }
    return v;
}

function px(value: string, fontSize = 14): number {
    const v = resolveVars(value);
    if (v === '0' || v === 'none') {
        return 0;
    }
    const m = (/^(-?[\d.]+)px$/).exec(v);
    if (m) {
        return Number(m[1]);
    }
    if ((/^[\d.]+$/).test(v)) {
        return Number(v) * fontSize;
    }
    if (v === 'normal') {
        return 1.2 * fontSize;
    }
    throw new Error(`cannot size "${value}" -> "${v}"`);
}

// ---- specificity and cascade -----------------------------------------------------------------------------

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

function safeMatches(el: Element, sel: string): boolean {
    if ((/::?(before|after|placeholder|-webkit-|-moz-|selection)/).test(sel)) {
        return false;
    }
    try {
        return el.matches(sel.replace(/:(hover|focus|focus-visible|focus-within|active)(?![\w-])/g, '.is-$1'));
    } catch {
        return false;
    }
}

function mediaOn(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if (p.type !== 'atrule') {
            continue;
        }
        const at = p as AtRule;
        if (at.name.endsWith('keyframes') || at.name === 'supports') {
            return false;
        }
        if (at.name !== 'media') {
            continue;
        }
        if ((/\bprint\b/).test(at.params) && !(/\bscreen\b/).test(at.params)) {
            return false;
        }
        const min = (/min-width:\s*(\d+)px/).exec(at.params);
        const max = (/max-width:\s*(\d+)px/).exec(at.params);
        if ((min && Number(min[1]) > 1280) || (max && Number(max[1]) < 1280)) {
            return false;
        }
    }
    return true;
}

type Hit = {prop: string; value: string; selector: string; spec: Spec; order: number; important: boolean; inline?: boolean};

// Runtime <style> tags (react-select's emotion css) load after the static sheets.
function runtimeCss(): Root {
    // Emotion inserts through CSSOM (insertRule), so read the sheet rules as well as any text content.
    const css = Array.from(document.querySelectorAll('style')).map((s) => {
        const rules = s.sheet ? Array.from(s.sheet.cssRules).map((r) => r.cssText).join('\n') : '';
        return rules || s.textContent || '';
    });
    return postcss.parse(css.join('\n'));
}

function hits(el: Element, props: string[], extra?: Root): Hit[] {
    const out: Hit[] = [];
    let order = 0;
    const walk = (root: Root) => root.walkRules((rule) => {
        order++;
        if (!mediaOn(rule)) {
            return;
        }
        const matching = rule.selectors.filter((s) => safeMatches(el, s));
        if (matching.length === 0) {
            return;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop() as Spec;
        rule.each((d) => {
            if (d.type === 'decl' && props.includes(d.prop)) {
                out.push({prop: d.prop, value: d.value.trim(), selector: rule.selector, spec, order, important: Boolean(d.important)});
            }
        });
    });
    walk(SOURCE);
    if (extra) {
        walk(extra);
    }
    return out;
}

const cascadeSort = (a: Hit, b: Hit) => (Number(a.important) - Number(b.important)) || cmpSpec(a.spec, b.spec) || (a.order - b.order);

function winner(el: Element, props: string[], extra?: Root): Hit | undefined {
    return hits(el, props, extra).sort(cascadeSort).pop();
}

function newRuleHits(el: Element): Hit[] {
    return hits(el, ['height', 'min-height', 'padding', 'padding-top', 'padding-bottom', 'padding-block']).filter((h) => NEW_RULE_SEL.test(h.selector));
}

// Top or bottom padding in px; an inline style attribute beats every non-important sheet declaration.
function padding(el: HTMLElement, side: 'top' | 'bottom', extra?: Root): number {
    const inline = side === 'top' ? el.style.paddingTop : el.style.paddingBottom;
    if (inline) {
        return px(inline);
    }
    const w = winner(el, ['padding', `padding-${side}`, 'padding-block'], extra);
    if (!w) {
        return 0;
    }
    const parts = resolveVars(w.value).split(/\s+/);
    if (w.prop === 'padding-block') {
        return px(side === 'top' ? parts[0] : parts[parts.length - 1]);
    }
    if (w.prop !== 'padding') {
        return px(parts[0]);
    }
    return px(side === 'top' ? parts[0] : parts[parts.length > 2 ? 2 : 0]);
}

function borderWidth(el: Element, side: 'top' | 'bottom', extra?: Root): number {
    const w = winner(el, ['border', `border-${side}`, `border-${side}-width`, 'border-width'], extra);
    if (!w) {
        return 0;
    }
    const v = w.value.replace(/!important/, '').trim();
    if ((/\b(none|hidden)\b/).test(v) || v === '0') {
        return 0;
    }
    const m = (/([\d.]+)px/).exec(v);
    return m ? Number(m[1]) : 0;
}

function fontSizeOf(el: Element): number {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const w = winner(e, ['font-size']);
        if (w && (/px|var\(/).test(w.value)) {
            return px(w.value);
        }
    }
    return 14;
}

function lineHeightOf(el: Element, extra?: Root): number {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const w = winner(e, ['line-height'], extra);
        if (w && w.value !== 'inherit') {
            return px(w.value, fontSizeOf(el));
        }
    }
    return 1.2 * fontSizeOf(el);
}

function heightOf(el: Element): number | undefined {
    const w = winner(el, ['height']);
    if (!w || w.value === 'auto' || w.value === 'fit-content') {
        return undefined;
    }
    return px(w.value);
}

// ---- compass button helpers ------------------------------------------------------------------------------

const EMPHASES = ['primary', 'secondary', 'tertiary', 'quaternary'] as const;
const CONTAINERS = [
    ['.admin-console', 'admin-console__wrapper admin-console'],
    ['.setting-list-item__buttons', 'setting-list-item__buttons'],
] as const;

// eslint-disable-next-line react/no-children-prop
const compass = (props: Record<string, unknown> = {}) => React.createElement(Button, {type: 'button', children: 'Save', ...props});

function mountIn(wrapperClass: string | null, node: React.ReactElement): HTMLButtonElement {
    document.body.className = 'app__body';
    const inner = wrapperClass ? React.createElement('div', {className: wrapperClass}, node) : node;
    const {container} = render(inner);
    return container.querySelector('button') as HTMLButtonElement;
}

function labelOf(b: Element): HTMLElement {
    return b.querySelector('span[class*="button__label"]') as HTMLElement;
}

// Vertical box: top/bottom padding + borders + the label's line box.
function box(b: HTMLButtonElement): number {
    return padding(b, 'top') + padding(b, 'bottom') + borderWidth(b, 'top') + borderWidth(b, 'bottom') + lineHeightOf(labelOf(b));
}

afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
    delete document.documentElement.dataset.spTheme;
});

// ---- E1. every emphasis of a real compass medium Button -------------------------------------------------

describe('3b.8.16 edge: real compass medium Buttons in the console and the settings footer', () => {
    test('compass defaults: no size prop renders the medium class (so default-size consumers are in scope)', () => {
        const b = mountIn(null, compass());
        expect(b.className).toMatch(/_button--size-medium_/);
    });

    test('baseline outside the containers: compass medium is 10 + 20 + 10 = 40', () => {
        const b = mountIn('app__content', compass({emphasis: 'primary'}));
        expect(padding(b, 'top')).toBe(10);
        expect(lineHeightOf(labelOf(b))).toBe(20);
        expect(box(b)).toBe(40);
        expect(newRuleHits(b)).toEqual([]);
    });

    describe.each(CONTAINERS)('inside %s', (_name, cls) => {
        test.each(EMPHASES)('%s: height 32, 6 + 20 + 6 box, label line box fits', (emphasis) => {
            const b = mountIn(cls, compass({emphasis}));
            expect(b.className).toMatch(/_button--size-medium_/);
            expect(heightOf(b)).toBe(32);
            expect(padding(b, 'top')).toBe(6);
            expect(padding(b, 'bottom')).toBe(6);
            expect(lineHeightOf(labelOf(b))).toBe(20);
            expect(box(b)).toBe(32);

            // Not clipped: the label line box fits the content box (height - vertical padding).
            expect(lineHeightOf(labelOf(b))).toBeLessThanOrEqual(32 - padding(b, 'top') - padding(b, 'bottom'));
        });

        test('destructive medium button is 32 with an unclipped label', () => {
            const b = mountIn(cls, compass({emphasis: 'primary', destructive: true}));
            expect(b.className).toMatch(/_button--destructive_/);
            expect(heightOf(b)).toBe(32);
            expect(box(b)).toBe(32);
        });

        test('leading icon: compass gives medium a 16px icon, which fits the 20px content box', () => {
            const b = mountIn(cls, compass({leadingIcon: React.createElement(Icon, {glyph: React.createElement('svg')})}));
            const slot = b.querySelector('span[class*="button__icon-slot"]') as HTMLElement;
            expect(slot).not.toBeNull();
            const icon = slot.querySelector('[class*="_icon--size-"]') as HTMLElement;
            expect(icon.className).toMatch(/_icon--size-16_/);
            const iconHeight = px(winner(icon, ['height'])?.value ?? '0');
            expect(iconHeight).toBe(16);
            expect(iconHeight).toBeLessThanOrEqual(32 - 12);
            expect(box(b)).toBe(32);
        });

        test('link emphasis is excluded: it keeps compass padding:0 and height:fit-content', () => {
            const b = mountIn(cls, compass({emphasis: 'link'}));
            expect(b.className).toMatch(/_button--size-medium_/);
            expect(newRuleHits(b)).toEqual([]);
            expect(winner(b, ['padding', 'padding-top', 'padding-bottom'])?.selector).toMatch(/_button--emphasis-link_/);
            expect(padding(b, 'top')).toBe(0);
            expect(padding(b, 'bottom')).toBe(0);
            const h = winner(b, ['height']);
            expect(h?.selector).toMatch(/_button--emphasis-link_/);
            expect(h?.value).toBe('fit-content');
        });

        test('compact link emphasis is excluded as well', () => {
            const b = mountIn(cls, compass({emphasis: 'link', compact: true}));
            expect(newRuleHits(b)).toEqual([]);
            expect(padding(b, 'top') + padding(b, 'bottom')).toBe(0);
        });

        test.each([
            ['small', {size: 'small'}],
            ['large', {size: 'large'}],
            ['x-small', {size: 'x-small'}],
            ['compact medium', {compact: true}],
        ])('%s is not matched and keeps the same box as outside the container', (_n, props) => {
            const inside = mountIn(cls, compass(props));
            expect(newRuleHits(inside)).toEqual([]);
            const insideBox = box(inside);
            document.body.innerHTML = '';
            const outside = mountIn('app__content', compass(props));
            expect(insideBox).toBe(box(outside));
        });
    });

    test('icon-only compass IconButton (medium) is not matched: it stays a 40 x 40 square, icon 20', () => {
        const {container} = (() => {
            document.body.className = 'app__body';
            return render(
                React.createElement('div', {className: 'admin-console'},
                    React.createElement(IconButton, {'aria-label': 'More', icon: React.createElement(Icon, {glyph: React.createElement('svg')})})),
            );
        })();
        const b = container.querySelector('button') as HTMLButtonElement;
        expect(b.className).toMatch(/_icon-button--size-medium_/);
        expect(b.className).not.toMatch(/(^|\s)_button--size-medium_/);
        expect(newRuleHits(b)).toEqual([]);
        expect(px(winner(b, ['height'])?.value ?? '0')).toBe(40);
        expect(px(winner(b, ['width'])?.value ?? '0')).toBe(40);
        const icon = b.querySelector('[class*="_icon--size-"]') as HTMLElement;
        expect(px(winner(icon, ['height'])?.value ?? '0')).toBeLessThanOrEqual(40 - (2 * 10));
    });

    test('the real license "Remove" link (enterprise_edition_left_panel) keeps its inline link box', () => {
        document.body.className = 'app__body';
        const {container} = render(
            <div className='admin-console__wrapper admin-console'>
                <div className='remove-button'>
                    <Button
                        type='button'
                        emphasis='link'
                        destructive={true}
                        id='remove-button'
                    >
                        {REMOVE_LABEL}
                    </Button>
                </div>
            </div>,
        );
        const b = container.querySelector('#remove-button') as HTMLButtonElement;
        expect(b.className).toMatch(/_button--size-medium_/);
        expect(b.className).toMatch(/_button--destructive_/);
        expect(newRuleHits(b)).toEqual([]);
        expect(padding(b, 'top') + padding(b, 'bottom')).toBe(0);
        expect(winner(b, ['height'])?.value).toBe('fit-content');
        expect(lineHeightOf(labelOf(b))).toBe(20);
    });

    test('asChild anchor (secondary emphasis, e.g. a Learn more link styled as a Button) is matched like a button', () => {
        document.body.className = 'app__body';
        const {container} = render(
            <div className='admin-console'>
                <Button
                    asChild={true}
                    emphasis='secondary'
                >
                    <a href='#x'>{LEARN_MORE_LABEL}</a>
                </Button>
            </div>,
        );
        const a = container.querySelector('a') as HTMLElement;
        expect(a.className).toMatch(/_button--size-medium_/);
        expect(px(winner(a, ['height'])?.value ?? '0')).toBe(32);
        expect(padding(a, 'top') + padding(a, 'bottom')).toBe(12);
    });
});

// ---- E2. the real settings footer ------------------------------------------------------------------------

describe('3b.8.16 edge: SettingItemMax footer (SaveButton + Cancel)', () => {
    function mountFooter(saving = false) {
        document.body.className = 'app__body';
        renderWithContext(
            <SettingItemMax
                title='Title'
                section='s'
                inputs={<input id='in'/>}
                submit={jest.fn()}
                updateSection={jest.fn()}
                saving={saving}
            />,
        );
        return {
            save: document.getElementById('saveSetting') as HTMLButtonElement,
            cancel: document.getElementById('cancelSetting') as HTMLButtonElement,
        };
    }

    test('Save and Cancel sit in .setting-list-item__buttons and are both 32', () => {
        const {save, cancel} = mountFooter();
        expect(save.closest('.setting-list-item__buttons')).not.toBeNull();
        expect(cancel.closest('.setting-list-item__buttons')).toBe(save.closest('.setting-list-item__buttons'));
        expect(heightOf(save)).toBe(32);
        expect(heightOf(cancel)).toBe(32);
        expect(box(save)).toBe(32);
        expect(box(cancel)).toBe(32);
    });

    test('Save and Cancel stay aligned: same height, padding and label line box', () => {
        const {save, cancel} = mountFooter();
        expect(padding(save, 'top')).toBe(padding(cancel, 'top'));
        expect(padding(save, 'bottom')).toBe(padding(cancel, 'bottom'));
        expect(lineHeightOf(labelOf(save))).toBe(lineHeightOf(labelOf(cancel)));
    });

    test('saving state: the 16px spinner fits the 20px content box and the button stays 32', () => {
        const {save, cancel} = mountFooter(true);
        expect(save.disabled).toBe(true);
        const spinner = save.querySelector('[role="status"]') as HTMLElement;
        expect(spinner).not.toBeNull();
        expect(px(spinner.style.height)).toBe(16);
        expect(px(spinner.style.height)).toBeLessThanOrEqual(32 - padding(save, 'top') - padding(save, 'bottom'));
        expect(box(save)).toBe(32);
        expect(box(cancel)).toBe(32);
    });
});

// ---- E3. portals ------------------------------------------------------------------------------------------

describe('3b.8.16 edge: portals rendered as siblings of .admin-console are not matched', () => {
    function mountPortal(portalHtml: string): HTMLButtonElement {
        document.body.className = 'app__body';
        document.body.innerHTML = `<div id="root"><div class="admin-console__wrapper admin-console"></div></div>${portalHtml}`;
        const host = document.getElementById('host') as HTMLElement;
        render(compass({emphasis: 'primary'}), {container: host});
        return host.querySelector('button') as HTMLButtonElement;
    }

    test('modal body (no footer rule): the new rule does not match, compass 40 stays', () => {
        const b = mountPortal('<div class="modal"><div class="modal-dialog"><div class="modal-content"><div class="modal-body" id="host"></div></div></div></div>');
        expect(newRuleHits(b)).toEqual([]);
        expect(box(b)).toBe(40);
    });

    test('modal footer: the modal keeps its own 32 rule, not the new one', () => {
        const b = mountPortal('<div class="modal"><div class="GenericModal GenericModal__compassDesign"><div class="modal-content"><div class="modal-footer" id="host"></div></div></div></div>');
        expect(newRuleHits(b)).toEqual([]);
        expect(winner(b, ['height'])?.selector).toContain('.modal-footer');
        expect(box(b)).toBe(32);
    });

    test('a settings footer inside a modal (user settings) is still matched through .setting-list-item__buttons', () => {
        const b = mountPortal('<div class="modal"><div class="modal-content"><div class="setting-list-item__buttons" id="host"></div></div></div>');
        expect(newRuleHits(b).length).toBeGreaterThan(0);
        expect(box(b)).toBe(32);
    });

    test('.Menu dropdown portal: the new rule does not match', () => {
        const b = mountPortal('<div class="Menu dropdown-menu"><ul class="Menu__content"><li id="host"></li></ul></div>');
        expect(newRuleHits(b)).toEqual([]);
    });
});

// ---- E4. rows-per-page react-select in the real ListTable -----------------------------------------------

type Row = {id: string; name: string};
const columnHelper = createColumnHelper<Row>();
const columns = [columnHelper.accessor('name', {id: 'name', header: 'Name', cell: (info) => info.getValue()})];

function Harness() {
    const meta: TableMeta = {tableId: 'edge-table', loadingState: LoadingStates.Loaded};
    const table = useReactTable<Row>({
        data: [{id: 'r0', name: 'Row 0'}],
        columns,
        getRowId: (row) => row.id,
        getCoreRowModel: getCoreRowModel<Row>(),
        meta,
    });
    return <ListTable table={table}/>;
}

describe('3b.8.16 edge: ListTable rows-per-page select', () => {
    function mountListTable() {
        document.body.className = 'app__body';
        renderWithContext(
            <div className='admin-console__wrapper admin-console'>
                <Harness/>
            </div>,
        );
        const pageSize = document.querySelector('[data-testid="listTableFoot-pageSize"]') as HTMLElement;
        const control = pageSize.querySelector('.react-select__control') as HTMLElement;
        return {pageSize, control, extra: runtimeCss()};
    }

    test('the real footer renders the select as a direct child of .adminConsoleListTablePageSize', () => {
        const {pageSize, control} = mountListTable();
        expect(pageSize.classList.contains('adminConsoleListTablePageSize')).toBe(true);
        expect(control.closest('.react-select')?.parentElement).toBe(pageSize);
    });

    test('control height and min-height resolve to 32 (beating react-select emotion min-height 38)', () => {
        const {control, extra} = mountListTable();
        expect(px(winner(control, ['height'], extra)?.value ?? '0')).toBe(32);
        expect(px(winner(control, ['min-height'], extra)?.value ?? '0')).toBe(32);
    });

    test('content fits inside 32 with the 1px borders', () => {
        const {control, extra} = mountListTable();
        const border = borderWidth(control, 'top', extra) + borderWidth(control, 'bottom', extra);
        expect(border).toBe(2);
        const inner = 32 - border;

        const vc = control.querySelector('.react-select__value-container') as HTMLElement;
        const vcBox = padding(vc, 'top', extra) + padding(vc, 'bottom', extra) + lineHeightOf(vc, extra);
        expect(padding(vc, 'top', extra)).toBe(0);
        expect(padding(vc, 'bottom', extra)).toBe(0);
        expect(vcBox).toBeLessThanOrEqual(inner);
    });

    test('the custom IndicatorsContainer renders no .react-select__indicator: the chevron icon fits on its own', () => {
        const {control, extra} = mountListTable();
        expect(control.querySelector('.react-select__indicator')).toBeNull();
        const chevron = control.querySelector('.icon-chevron-down') as HTMLElement;
        expect(chevron).not.toBeNull();
        const indicators = chevron.parentElement as HTMLElement;
        expect(padding(indicators, 'top', extra) + padding(indicators, 'bottom', extra) + lineHeightOf(chevron, extra)).toBeLessThanOrEqual(30);
    });

    test('list_table.scss carries no .react-select__indicator rule (the dead rule is gone)', () => {
        const sels: string[] = [];
        postcss.parse(listTableCss).walkRules((r) => {
            if (r.selector.includes('react-select__indicator')) {
                sels.push(r.selector);
            }
        });
        expect(sels).toEqual([]);
    });

    test('menu options are not touched by the page-size rules', () => {
        document.body.className = 'app__body';
        document.body.innerHTML = '<div class="admin-console"><div class="adminConsoleListTabletOptionalFoot"><div class="adminConsoleListTablePageSize"><div class="react-select"><div class="react-select__menu"><div class="react-select__menu-list"><div class="react-select__option" id="o">20</div></div></div></div></div></div></div>';
        const o = document.getElementById('o') as HTMLElement;
        const sizing = hits(o, ['height', 'min-height', 'padding', 'padding-top', 'padding-bottom', 'padding-block', 'line-height']);
        expect(sizing.filter((h) => h.selector.includes('adminConsoleListTablePageSize'))).toEqual([]);
    });

    test.each([
        ['a settings dropdown elsewhere in the console', '<div class="admin-console"><div class="form-group"><div class="react-select"><div class="react-select__control" id="c"></div></div></div></div>'],
        ['a react-select nested deeper than a direct child of the page-size box (child-combinator boundary)', '<div class="admin-console"><div class="adminConsoleListTabletOptionalFoot"><div class="adminConsoleListTablePageSize"><div class="wrap"><div class="react-select"><div class="react-select__control" id="c"></div></div></div></div></div></div>'],
    ])('%s keeps 36', (_n, html) => {
        document.body.className = 'app__body';
        document.body.innerHTML = html;
        const c = document.getElementById('c') as HTMLElement;
        expect(winner(c, ['height'])?.value).toBe('36px');
        expect(winner(c, ['min-height'])?.value).toBe('36px');
    });
});

// ---- E6. dark theme ---------------------------------------------------------------------------------------

describe('3b.8.16 edge: sizes do not depend on the theme', () => {
    test('no sp theme block redefines --sp-control-height-32 or --sp-space-6', () => {
        const redefined: string[] = [];
        postcss.parse(tokensSrc).walkRules((r) => {
            if (!r.selector.includes('data-sp-theme')) {
                return;
            }
            r.walkDecls((d) => {
                if (d.prop === '--sp-control-height-32' || d.prop === '--sp-space-6') {
                    redefined.push(`${r.selector} ${d.prop}`);
                }
            });
        });
        expect(redefined).toEqual([]);
    });

    test.each(CONTAINERS)('dark theme: a medium button in %s is still 32', (_n, cls) => {
        document.documentElement.dataset.spTheme = 'dark';
        const b = mountIn(cls, compass({emphasis: 'secondary'}));
        expect(box(b)).toBe(32);
    });

    test('dark theme: the rows-per-page control is still 32', () => {
        document.documentElement.dataset.spTheme = 'dark';
        document.body.className = 'app__body';
        document.body.innerHTML = '<div class="adminConsoleListTabletOptionalFoot"><div class="adminConsoleListTablePageSize"><div class="react-select"><div class="react-select__control" id="c"></div></div></div></div>';
        expect(px(winner(document.getElementById('c') as HTMLElement, ['height'])?.value ?? '0')).toBe(32);
    });
});

// ---- AC: _buttons.scss shape ------------------------------------------------------------------------------

describe('3b.8.16 AC: _buttons.scss is 493 lines and the new rule is appended last', () => {
    const lines = buttonsSrc.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');

    test('493 lines', () => {
        expect(lines.length).toBe(493);
    });

    test('the new rule starts after line 486 (earlier lines untouched) and is the last rule in the file', () => {
        const at = lines.findIndex((l) => l.includes(NEW_RULE));
        expect(at + 1).toBeGreaterThan(486);
        expect(lines.slice(at).join('\n')).toMatch(/^:is\(\.admin-console, \.setting-list-item__buttons\)[^{]*\{[^}]*\}$/);
    });

    test('the rule uses tokens only: no literal px values', () => {
        const at = lines.findIndex((l) => l.includes(NEW_RULE));
        expect(lines.slice(at + 1).join('\n')).not.toMatch(/\d+px/);
    });
});

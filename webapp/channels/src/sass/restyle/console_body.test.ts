// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Root, Rule} from 'postcss';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

import {aliasTokens, rampTokens, sharedTokens, surfaceBlocks, surfaceKeys} from '../tokens/sp_tokens';

// 3b.4.22: System Console body restyle (docs/plans/phase-3b-restyle.md §2 row 3b.4.22, §1, §8; ADR-053, ADR-054).
// Compiled CSS is checked per selector. The cascade tests mount the class names the admin_console TSX actually renders
// in jsdom and resolve the winner over bootstrap.css + routes + components + Compass AdminPanel CSS + the
// component scss that the console pages import. jsdom has no real :hover, so it becomes .is-hover (same specificity).

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const adminDir = path.join(srcDir, 'components', 'admin_console');

const FILES = {
    adminConsole: path.join(srcDir, 'sass', 'routes', '_admin-console.scss'),
    inputs: path.join(srcDir, 'sass', 'components', '_inputs.scss'),
    adminPanel: path.join(srcDir, 'components', 'widgets', 'admin_console', 'admin_panel.scss'),
    listTable: path.join(adminDir, 'list_table', 'list_table.scss'),
    jobsTable: path.join(adminDir, 'jobs', 'table.scss'),
    serverLogs: path.join(adminDir, 'server_logs', 'logs.scss'),
};
type FileKey = keyof typeof FILES;

const css = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, compileScss(f)])) as Record<FileKey, string>;

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

const readVendor = (rel: string) => fs.readFileSync(vendorFile(rel), 'utf8');
const COMPASS = path.join('@mattermost', 'compass-ui', 'dist');
const bootstrapCss = readVendor(path.join('bootstrap', 'dist', 'css', 'bootstrap.css'));
const panelCss = readVendor(path.join(COMPASS, 'components', 'admin-panel', 'AdminPanel.css'));
const panelHeaderCss = readVendor(path.join(COMPASS, 'components', 'admin-panel-header', 'AdminPanelHeader.css'));

// Compass CSS-module class names, read from the module maps so a hash bump does not break the test.
function moduleClasses(rel: string): Record<string, string> {
    const src = readVendor(rel);
    return Object.fromEntries([...src.matchAll(/"([\w-]+)":\s*"([\w-]+)"/g)].map((m) => [m[1], m[2]]));
}
const PANEL = moduleClasses(path.join(COMPASS, 'components', 'admin-panel', 'AdminPanel.module.scss.js'));
const PANEL_HEADER = moduleClasses(path.join(COMPASS, 'components', 'admin-panel-header', 'AdminPanelHeader.module.scss.js'));

// Compass theme values (--spacing-xxl, --font-size-200, ...), first definition wins.
const compassVars: Record<string, string> = {};
for (const m of readVendor(path.join(COMPASS, 'compass-ui.css')).matchAll(/(--[\w-]+):\s*([^;}]+)/g)) {
    compassVars[m[1]] ??= m[2].trim();
}

// styles.scss order (bootstrap, routes/module, components/module), then the CSS that console pages import.
const SOURCE_ROOT = postcss.parse([
    bootstrapCss,
    css.adminConsole,
    css.inputs,
    panelCss,
    panelHeaderCss,
    css.adminPanel,
    css.listTable,
    css.jobsTable,
    css.serverLogs,
].join('\n'));

const spTokens: Record<string, string> = Object.fromEntries([...aliasTokens, ...rampTokens, ...sharedTokens]);
const knownSp = new Set([...Object.keys(spTokens), ...surfaceKeys]);

// px value of a literal, a --sp-* scale token or a Compass var.
function pxOf(v: string): number {
    const m = (/^var\((--[\w-]+)\)$/).exec(v.trim());
    const raw = m ? (spTokens[m[1]] ?? compassVars[m[1]]) : v;
    return Number.parseFloat(raw);
}

function resolved(file: FileKey, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css[file], selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

// ---- cascade in jsdom (same model as console_sidebar.test.ts) ----------------------------------

type Spec = [number, number, number];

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

const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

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

const toStateClasses = (sel: string) => sel.replace(/:hover(?![\w-])/g, '.is-hover');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

function insideAtRule(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return true;
        }
    }
    return false;
}

type Hit = {selector: string; prop: string; value: string; important: boolean; spec: Spec; order: number};

// Every declaration of `props` from rules that match `el`, in cascade order (winner last).
function cascade(root: Root, el: Element, props: string[]): Hit[] {
    const hits: Hit[] = [];
    let order = 0;
    root.walkRules((rule) => {
        if (insideAtRule(rule)) {
            return;
        }
        const matching = rule.selectors.map(toStateClasses).filter((s) => safeMatches(el, s));
        if (!matching.length) {
            return;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop() as Spec;
        rule.walkDecls((d) => {
            if (d.parent === rule && props.includes(d.prop)) {
                hits.push({selector: rule.selector, prop: d.prop, value: d.value, important: Boolean(d.important), spec, order: order++});
            }
        });
    });
    return hits.sort((x, y) => (Number(x.important) - Number(y.important)) || cmpSpec(x.spec, y.spec) || (x.order - y.order));
}

const winnerHit = (el: Element, props: string[]) => cascade(SOURCE_ROOT, el, props).pop();
const winner = (el: Element, prop: string) => winnerHit(el, [prop])?.value;
const bgWinner = (el: Element) => winnerHit(el, ['background', 'background-color'])?.value;

// Top or bottom padding from whichever of the shorthand/logical/physical props wins.
function padPx(el: Element, side: 'top' | 'bottom'): number {
    const props = ['padding', 'padding-block', `padding-${side}`, `padding-block-${side === 'top' ? 'start' : 'end'}`];
    const hit = winnerHit(el, props);
    if (!hit) {
        return 0;
    }
    const parts = hit.value.trim().split(/\s+(?![^(]*\))/);
    if (hit.prop === 'padding') {
        return pxOf(side === 'top' ? parts[0] : (parts[2] ?? parts[0]));
    }
    if (hit.prop === 'padding-block') {
        return pxOf(side === 'top' ? parts[0] : (parts[1] ?? parts[0]));
    }
    return pxOf(hit.value);
}

// Bottom border shorthand value, from `border` or `border-bottom`.
const borderBottomWinner = (el: Element) => winnerHit(el, ['border', 'border-bottom'])?.value;

function mount(html: string, pick: string): Element {
    document.body.innerHTML = html;
    const el = document.querySelector(pick);
    if (!el) {
        throw new Error(`no element for ${pick}`);
    }
    return el;
}

// admin_console.tsx: <div id="adminConsoleWrapper" class="admin-console__wrapper admin-console"><div>{route}</div>;
// a route renders <div class="wrapper--fixed">, then <div class="admin-console__wrapper"> (schema_admin_settings.tsx).
const page = (inner: string) =>
    '<div id="adminConsoleWrapper" class="admin-console__wrapper admin-console"><div>' +
    `<div class="wrapper--fixed"><div class="admin-console__wrapper">${inner}</div></div></div></div>`;

// widgets/admin_console/admin_panel.tsx -> Compass <section class="AdminPanel clearfix _admin-panel_*"> with a header
// (<h2 class="_admin-panel-header__title_*">) and a body (<div class="_admin-panel__body_*">).
const adminPanel = (body: string, extra = '') =>
    `<section id="card" class="AdminPanel clearfix ${extra} ${PANEL['admin-panel']}">` +
    `<div class="${PANEL_HEADER['admin-panel-header']}"><div class="${PANEL_HEADER['admin-panel-header__main']}">` +
    `<div class="${PANEL_HEADER['admin-panel-header__title-stack']}"><h2 id="title" class="${PANEL_HEADER['admin-panel-header__title']}">Title</h2>` +
    '</div></div></div>' +
    `<div class="${PANEL['admin-panel__collapse']}"><div class="${PANEL['admin-panel__collapse-inner']}">` +
    `<div id="body" class="${PANEL['admin-panel__body']}">${body}</div></div></div></section>`;

// cluster_table.tsx / jobs/table.tsx / audit_table.tsx: <table class="table"><thead><tr><th>…; tbody rows.
const bootstrapTable = (tableClass = 'table', trClass = '') =>
    `<table class="${tableClass}"><thead><tr><th id="th">Status</th><th>Host</th></tr></thead>` +
    `<tbody><tr id="tr" class="${trClass}"><td id="td">ok</td><td>a</td></tr></tbody></table>`;

// list_table.tsx: <table class="adminConsoleListTable …"><thead><tr><th class="<id> pinned sortable">;
// DraggableRow: <tr class="clickable"><td class="pinned">…</td><td>…</td></tr>.
const listTable = (rowClass = 'clickable') =>
    '<table class="adminConsoleListTable"><thead><tr>' +
    '<th id="thPinned" class="name pinned sortable"><span>Name</span></th><th id="thSort" class="email sortable"><span>Email</span></th>' +
    '<th id="thLast" class="actions pinned"></th></tr></thead>' +
    `<tbody><tr id="row" class="${rowClass}"><td id="tdPinned" class="pinned">a</td><td id="tdPlain">b</td><td id="tdLast" class="pinned">c</td></tr>` +
    '</tbody></table>';

const A = '.admin-console';
const CONTAINER = `${A} .admin-console__wrapper .admin-console__container`;
const PANEL_SEL = `${A} section.AdminPanel`;
const TH = `${A} .table > thead > tr > th`;
const TR = `${A} .table > tbody > tr`;
const TR_HOVER = `${A} .table > tbody > tr:hover`;
const TD = `${A} .table > tbody > tr > td`;
const HELP = `${A} .form-horizontal .help-text`;
const PANEL_TITLE = `${A} .panel-title`;
const LT = 'table.adminConsoleListTable';
const LT_TR = `${LT} thead tr`;
const LT_TH = `${LT} thead tr th`;
const LT_BODY_TR = `${LT} tbody tr`;
const LT_BODY_TR_HOVER = `${LT} tbody tr.clickable:hover`;
const LT_PINNED_HOVER = `${LT} tbody tr.clickable:hover td.pinned`;
const LT_TD = `${LT} tbody tr td`;

const TRANSITION = 'background-color var(--sp-duration) var(--sp-ease)';
const HOVER_GRADIENT = 'linear-gradient(var(--sp-hover), var(--sp-hover))';

// Bootstrap 3 tables: cells use line-height 1.42857143.
const BOOTSTRAP_LINE_HEIGHT = 1.42857143;

afterEach(() => {
    document.body.innerHTML = '';
});

// ---- 1. exact compiled tokens per AC selector ---------------------------------------------------

describe('3b.4.22 page and card tokens (_admin-console.scss)', () => {
    test('console page background is --sp-app-bg', () => {
        expect(resolved('adminConsole', A).background).toBe('var(--sp-app-bg)');
        expect(resolved('adminConsole', `${A}.admin`)['background-color']).toBe('var(--sp-app-bg)');
    });

    test('legacy container: panel bg only, no border, radius, padding or shadow (section.AdminPanel is the card)', () => {
        const r = resolved('adminConsole', CONTAINER);
        expect(r).toEqual({'background-color': 'var(--sp-panel-bg)'});
    });

    test('section.AdminPanel card: panel bg, 1px divider border, radius 8', () => {
        const r = resolved('adminConsole', PANEL_SEL);
        expect(r['background-color']).toBe('var(--sp-panel-bg)');
        expect(r.border).toBe('1px solid var(--sp-divider)');
        expect(r['border-radius']).toBe('var(--sp-radius-8)');
    });

    test('help text is 12 --sp-text-secondary', () => {
        const r = resolved('adminConsole', HELP);
        expect(r.color).toBe('var(--sp-text-secondary)');
        expect(r['font-size']).toBe('var(--sp-font-size-12)');
    });

    test('.panel-title is 16/600 caption (was 24px)', () => {
        const r = resolved('adminConsole', PANEL_TITLE);
        expect(r.color).toBe('var(--sp-text-caption)');
        expect(r['font-size']).toBe('var(--sp-font-size-16)');
        expect(r['font-weight']).toBe('var(--sp-font-weight-600)');
        expect(r['font-size']).not.toBe('24px');
    });

    test.each([
        [`${A} .admin-console__header`, 'border-bottom'],
        [`${A} .admin-console-save`, 'border-top'],
    ])('%s: panel bg and divider %s, no white or black alpha', (sel, side) => {
        const r = resolved('adminConsole', sel);
        expect(r.background).toBe('var(--sp-panel-bg)');
        expect(r[side]).toBe('1px solid var(--sp-divider)');
    });
});

describe('3b.4.22 console .table tokens (_admin-console.scss)', () => {
    test('header: --sp-table-header, 32 high, 12/500 secondary, divider bottom border, 8 vertical padding', () => {
        const r = resolved('adminConsole', TH);
        expect(r['background-color']).toBe('var(--sp-table-header)');
        expect(r.height).toBe('var(--sp-control-height-32)');
        expect(r.color).toBe('var(--sp-text-secondary)');
        expect(r['font-size']).toBe('var(--sp-font-size-12)');
        expect(r['font-weight']).toBe('var(--sp-font-weight-500)');
        expect(r['border-bottom']).toBe('1px solid var(--sp-divider)');
        expect(r['padding-block']).toBe('var(--sp-space-8)');
    });

    test('rows: 40 high, background-color transition on --sp-duration/--sp-ease, hover --sp-hover', () => {
        expect(resolved('adminConsole', TR).height).toBe('var(--sp-control-height-40)');
        expect(resolved('adminConsole', TR).transition).toBe(TRANSITION);
        expect(resolved('adminConsole', TR_HOVER)['background-color']).toBe('var(--sp-hover)');
    });

    test('cells: divider bottom border, no top border, 10 vertical padding, middle aligned', () => {
        const r = resolved('adminConsole', TD);
        expect(r['border-bottom']).toBe('1px solid var(--sp-divider)');
        expect(r['border-top']).toBe('0');
        expect(r['padding-block']).toBe('var(--sp-space-10)');
        expect(r['vertical-align']).toBe('middle');
    });
});

describe('3b.4.22 list table tokens (list_table.scss)', () => {
    test('header row: 32 high, 12/500 secondary; cells --sp-table-header with 8 vertical padding', () => {
        const tr = resolved('listTable', LT_TR);
        expect(tr.height).toBe('var(--sp-control-height-32)');
        expect(tr.color).toBe('var(--sp-text-secondary)');
        expect(tr['font-size']).toBe('var(--sp-font-size-12)');
        expect(tr['font-weight']).toBe('var(--sp-font-weight-500)');
        const th = resolved('listTable', LT_TH);
        expect(th['background-color']).toBe('var(--sp-table-header)');
        expect(th['padding-block-start']).toBe('var(--sp-space-8)');
        expect(th['padding-block-end']).toBe('var(--sp-space-8)');
    });

    test('pinned header cell stays --sp-table-header; sortable hover is a --sp-hover gradient over it', () => {
        expect(resolved('listTable', `${LT_TH}.pinned`)['background-color']).toBe('var(--sp-table-header)');
        const hover = resolved('listTable', `${LT_TH}.sortable:hover`);
        expect(hover['background-image']).toBe(HOVER_GRADIENT);
        expect(hover['background-color']).toBeUndefined();
    });

    test('body rows: 40 high, divider bottom border, panel bg, content text, transition', () => {
        const r = resolved('listTable', LT_BODY_TR);
        expect(r.height).toBe('var(--sp-control-height-40)');
        expect(r['border-bottom']).toBe('1px solid var(--sp-divider)');
        expect(r['background-color']).toBe('var(--sp-panel-bg)');
        expect(r.color).toBe('var(--sp-text-content)');
        expect(r.transition).toBe(TRANSITION);
    });

    test('clickable row hover is --sp-hover; pinned cell on hover gets the --sp-hover gradient', () => {
        expect(resolved('listTable', LT_BODY_TR_HOVER)['background-color']).toBe('var(--sp-hover)');
        expect(resolved('listTable', LT_PINNED_HOVER)['background-image']).toBe(HOVER_GRADIENT);
        expect(resolved('listTable', LT_PINNED_HOVER)['background-color']).toBeUndefined();
    });

    test('cells: 10 vertical padding; pinned cells opaque --sp-panel-bg', () => {
        const td = resolved('listTable', LT_TD);
        expect(td['padding-block-start']).toBe('var(--sp-space-10)');
        expect(td['padding-block-end']).toBe('var(--sp-space-10)');
        expect(resolved('listTable', `${LT_TD}.pinned`)['background-color']).toBe('var(--sp-panel-bg)');
    });

    test('the dropped $sysCenterChannelColorWith8Alpha hex (#f0f0f0) is gone', () => {
        expect(css.listTable).not.toMatch(/#f0f0f0/i);
    });
});

// ---- 1b. selectors match markup that is actually rendered ---------------------------------------

describe('3b.4.22 AC selectors match class names rendered by admin_console TSX', () => {
    const read = (rel: string) => fs.readFileSync(path.join(srcDir, rel), 'utf8');

    test.each([
        ['components/admin_console/admin_console.tsx', "'admin-console__wrapper admin-console'"],
        ['components/admin_console/schema_admin_settings.tsx', "className='admin-console__wrapper'"],
        ['components/admin_console/schema_admin_settings.tsx', "className='form-horizontal'"],
        ['components/widgets/settings/setting.tsx', "className='help-text'"],
        ['components/widgets/admin_console/admin_panel.tsx', "classNames('AdminPanel'"],
        ['components/admin_console/cluster_table.tsx', "<table className='table'>"],
        ['components/admin_console/jobs/table.tsx', "className='table'"],
        ['components/admin_console/list_table/list_table.tsx', "'adminConsoleListTable'"],
        ['components/admin_console/list_table/list_table.tsx', "const PINNED_CLASS = 'pinned'"],
        ['components/admin_console/list_table/list_table.tsx', 'clickable: Boolean(tableMeta.onRowClick)'],
        ['components/admin_console/server_logs/logs.tsx', "'admin-console__container ServerLogs'"],
    ])('%s renders %s', (file, needle) => {
        expect(read(file)).toContain(needle);
    });

    test('Compass AdminPanel renders a <section> and an <h2> title, so section.AdminPanel and the h2 rules apply', () => {
        expect(readVendor(path.join(COMPASS, 'components', 'admin-panel', 'AdminPanel.js'))).toContain('"section"');
        expect(readVendor(path.join(COMPASS, 'components', 'admin-panel-header', 'AdminPanelHeader.js'))).toContain('"h2"');
        expect(PANEL['admin-panel__body']).toBeTruthy();
        expect(PANEL_HEADER['admin-panel-header__title']).toBeTruthy();
    });
});

// ---- 2. cascade on real console DOM -------------------------------------------------------------

describe('3b.4.22 cascade: card on a real console page', () => {
    test('outer #adminConsoleWrapper resolves to --sp-app-bg', () => {
        const el = mount(page(''), '#adminConsoleWrapper');
        expect(bgWinner(el)).toBe('var(--sp-app-bg)');
    });

    test('the outer wrapper (admin-console__wrapper + admin-console) is not itself bordered as a card', () => {
        const el = mount(page(''), '#adminConsoleWrapper');
        expect(winnerHit(el, ['border'])).toBeUndefined();
    });

    test('section.AdminPanel beats the Compass module: panel bg, divider border, radius 8', () => {
        const el = mount(page(`<div class="admin-console__content">${adminPanel('')}</div>`), '#card');
        expect(bgWinner(el)).toBe('var(--sp-panel-bg)');
        expect(winner(el, 'border')).toBe('1px solid var(--sp-divider)');
        expect(winner(el, 'border-radius')).toBe('var(--sp-radius-8)');
    });

    test('section.AdminPanel body padding is 24 on every side (Compass --spacing-xxl)', () => {
        const el = mount(page(adminPanel('')), '#body');
        const hit = winnerHit(el, ['padding']);
        expect(hit?.value).toBe('var(--spacing-xxl)');
        expect(pxOf(hit!.value)).toBe(24);
    });

    test('card title on the Compass header resolves to 16/600 with no console heading rule overriding it', () => {
        const el = mount(page(adminPanel('')), '#title');
        expect(pxOf(winner(el, 'font-size')!)).toBe(16);
        expect(compassVars[(/var\((--[\w-]+)\)/).exec(winner(el, 'font-weight')!)![1]]).toBe('600');
        expect(winner(el, 'font-size')).not.toBe('24px');
    });

    test('.panel-title on console DOM: 16/600 caption wins over bootstrap .panel-title and .h4', () => {
        const el = mount(page('<div class="panel panel-default"><div class="panel-heading"><h4 id="pt" class="panel-title h4">T</h4></div></div>'), '#pt');
        expect(winner(el, 'font-size')).toBe('var(--sp-font-size-16)');
        expect(winner(el, 'font-weight')).toBe('var(--sp-font-weight-600)');
        expect(winner(el, 'color')).toBe('var(--sp-text-caption)');
    });

    test('help text in a schema settings form resolves to 12 --sp-text-secondary over the global .help-text', () => {
        const html = page('<div class="admin-console__content"><form class="form-horizontal">' +
            adminPanel('<div class="form-group"><label class="control-label">L</label><div><div id="help" class="help-text">h</div></div></div>') +
            '</form></div>');
        const el = mount(html, '#help');
        expect(winner(el, 'color')).toBe('var(--sp-text-secondary)');
        expect(winner(el, 'font-size')).toBe('var(--sp-font-size-12)');
    });

    test('job table help text (data retention) keeps 12 secondary over .job-table__data-retention .help-text', () => {
        const html = page('<form class="form-horizontal"><div class="job-table__data-retention"><div id="help" class="help-text">h</div></div></form>');
        const el = mount(html, '#help');
        expect(winner(el, 'color')).toBe('var(--sp-text-secondary)');
    });

    test('Server Logs: the legacy container does not draw a second card frame around its AdminPanel', () => {
        // logs.tsx: <div class="admin-console__container ServerLogs"><AdminPanel className="ServerLogs__panel">.
        const html = page(`<div id="container" class="admin-console__container ServerLogs">${adminPanel('', 'ServerLogs__panel')}</div>`);
        const container = mount(html, '#container');
        const panel = document.querySelector('#card')!;
        const framed = (el: Element) => {
            const b = winner(el, 'border');
            return Boolean(b) && !(/^(0|none)\b/).test(b!);
        };
        expect(framed(panel)).toBe(true);
        expect(winner(panel, 'border')).toBe('1px solid var(--sp-divider)');
        expect(framed(container)).toBe(false);
        expect(winnerHit(container, ['border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'outline'])).toBeUndefined();
        expect(winnerHit(container, ['border-radius', 'box-shadow'])?.value ?? 'none').toBe('none');
        expect(padPx(container, 'top')).toBe(0);
        expect(padPx(container, 'bottom')).toBe(0);
    });
});

describe('3b.4.22 cascade: Bootstrap .table does not beat the console table tokens', () => {
    test.each(['table', 'table table-bordered', 'table table-striped table-hover'])('<table class="%s"> header cell', (cls) => {
        const el = mount(page(bootstrapTable(cls)), '#th');
        expect(bgWinner(el)).toBe('var(--sp-table-header)');
        expect(winner(el, 'height')).toBe('var(--sp-control-height-32)');
        expect(winner(el, 'color')).toBe('var(--sp-text-secondary)');
        expect(winner(el, 'font-size')).toBe('var(--sp-font-size-12)');
        expect(winner(el, 'font-weight')).toBe('var(--sp-font-weight-500)');
        expect(padPx(el, 'top')).toBe(8);
        expect(padPx(el, 'bottom')).toBe(8);
        expect(borderBottomWinner(el)).toBe('1px solid var(--sp-divider)');

        // Bootstrap .table-bordered `border-bottom-width: 2px` must lose to the 1px shorthand.
        const all = winnerHit(el, ['border', 'border-bottom', 'border-bottom-width']);
        expect(all?.value).toBe('1px solid var(--sp-divider)');
    });

    test.each(['table', 'table table-bordered'])('<table class="%s"> header 32 high: padding + one 12px line fits in 32', (cls) => {
        const el = mount(page(bootstrapTable(cls)), '#th');
        const lh = winner(el, 'line-height')!;
        const fontPx = pxOf(winner(el, 'font-size')!);
        const linePx = (/^[\d.]+$/).test(lh) ? fontPx * Number(lh) : pxOf(lh);
        const content = padPx(el, 'top') + padPx(el, 'bottom') + linePx;
        expect(content).toBeLessThanOrEqual(pxOf(winner(el, 'height')!));
    });

    test.each(['table', 'table table-bordered', 'table table-striped table-hover'])('<table class="%s"> body cell: divider bottom, no top border, 10 padding', (cls) => {
        const el = mount(page(bootstrapTable(cls)), '#td');
        expect(borderBottomWinner(el)).toBe('1px solid var(--sp-divider)');
        expect(winnerHit(el, ['border-top'])?.value).toBe('0');
        expect(padPx(el, 'top')).toBe(10);
        expect(padPx(el, 'bottom')).toBe(10);
    });

    test('<table class="table"> body row: 40 high, and padding + one 14px Bootstrap line fits in 40', () => {
        const tr = mount(page(bootstrapTable()), '#tr');
        expect(winner(tr, 'height')).toBe('var(--sp-control-height-40)');
        const td = document.querySelector('#td')!;
        const content = padPx(td, 'top') + padPx(td, 'bottom') + Math.round(14 * BOOTSTRAP_LINE_HEIGHT);
        expect(content).toBeLessThanOrEqual(40);
    });

    test.each([
        ['table table-striped table-hover', ''],
        ['table', 'clickable'],
    ])('<table class="%s"> row.%s hover resolves to --sp-hover (beats striped, .table-hover, .JobTable .clickable)', (cls, trCls) => {
        const html = page(`<div class="AdminPanel JobTable">${bootstrapTable(cls, `${trCls} is-hover`)}</div>`);
        const el = mount(html, '#tr');
        expect(bgWinner(el)).toBe('var(--sp-hover)');
        expect(winner(el, 'transition')).toBe(TRANSITION);
    });

    test('row at rest has no background, so the card shows through', () => {
        const el = mount(page(bootstrapTable('table table-striped')), '#tr');
        const hit = winnerHit(el, ['background', 'background-color']);
        expect(hit?.selector ?? '').not.toMatch(/admin-console/);
    });
});

describe('3b.4.22 cascade: list table sticky cells', () => {
    test('header: every cell gets --sp-table-header; pinned header cell is opaque', () => {
        mount(page(listTable()), '#thPinned');
        for (const id of ['#thPinned', '#thSort', '#thLast']) {
            expect(bgWinner(document.querySelector(id)!)).toBe('var(--sp-table-header)');
        }
        expect(winner(document.querySelector('#thPinned')!, 'position')).toBe('sticky');
    });

    test('header fits 32: 8 + 16px line + 8', () => {
        const th = mount(page(listTable()), '#thSort');
        const tr = th.parentElement!;
        expect(padPx(th, 'top') + padPx(th, 'bottom') + pxOf(winner(tr, 'line-height')!)).toBeLessThanOrEqual(32);
    });

    test('sortable header hover: gradient image over the opaque header colour', () => {
        const th = mount(page(listTable()), '#thPinned');
        th.classList.add('is-hover');
        expect(winner(th, 'background-image')).toBe(HOVER_GRADIENT);
        expect(bgWinner(th)).toBe('var(--sp-table-header)');
    });

    test('clickable row hover: row --sp-hover; sticky cells keep opaque --sp-panel-bg plus the --sp-hover gradient', () => {
        const row = mount(page(listTable('clickable is-hover')), '#row');
        expect(bgWinner(row)).toBe('var(--sp-hover)');
        for (const id of ['#tdPinned', '#tdLast']) {
            const td = document.querySelector(id)!;
            expect(bgWinner(td)).toBe('var(--sp-panel-bg)');
            expect(winner(td, 'background-image')).toBe(HOVER_GRADIENT);
            expect(winner(td, 'position')).toBe('sticky');
        }
    });

    test('clickable row hover: the non-sticky cell paints nothing, so the row --sp-hover shows', () => {
        mount(page(listTable('clickable is-hover')), '#row');
        const td = document.querySelector('#tdPlain')!;
        expect(winnerHit(td, ['background', 'background-color', 'background-image'])).toBeUndefined();
    });

    test('non-clickable row: no hover gradient on sticky cells, no hover bg on the row', () => {
        const row = mount(page(listTable('is-hover')), '#row');
        expect(bgWinner(row)).toBe('var(--sp-panel-bg)');
        expect(winner(document.querySelector('#tdPinned')!, 'background-image')).toBeUndefined();
    });

    test('rest state: sticky cell has no gradient', () => {
        mount(page(listTable()), '#row');
        expect(winner(document.querySelector('#tdPinned')!, 'background-image')).toBeUndefined();
    });

    test('body row fits 40: 10 + 20px line + 10', () => {
        const row = mount(page(listTable()), '#row');
        const td = document.querySelector('#tdPlain')!;
        expect(padPx(td, 'top') + padPx(td, 'bottom') + pxOf(winner(row, 'line-height')!)).toBeLessThanOrEqual(40);
    });

    test('--sp-table-header and --sp-panel-bg are opaque in the light and dark themes (sticky cells must not show through)', () => {
        expect(spTokens['--sp-panel-bg']).toBe('var(--center-channel-bg)');
        const i = surfaceKeys.indexOf('--sp-table-header');
        expect(i).toBeGreaterThanOrEqual(0);
        for (const {values} of surfaceBlocks) {
            expect(values[i]).not.toMatch(/rgba|hsla|transparent/);
        }
    });
});

// ---- 3. sidebar range unchanged, ADR-054 search__icon fill unchanged -----------------------------

describe('3b.4.22 leaves the 3b.4.21 sidebar range alone', () => {
    // sha256 over every compiled rule whose selectors all start with .admin-sidebar: `sel,sel{prop:value;…}` per line.
    // Pinned from the committed _admin-console.scss (HEAD a0f5e911): 43 rules.
    const SIDEBAR_HASH = 'a1c3072d8bed403cc3ffed7eb182454645babd6097dd51af248509e315f2b0f8';

    test('compiled .admin-sidebar rules hash to the committed value', () => {
        const lines: string[] = [];
        postcss.parse(css.adminConsole).walkRules((r) => {
            if (r.selectors.every((s) => s.startsWith('.admin-sidebar'))) {
                const d: string[] = [];
                r.walkDecls((x) => {
                    if (x.parent === r) {
                        d.push(`${x.prop}:${x.value}${x.important ? '!important' : ''}`);
                    }
                });
                lines.push(`${r.selectors.join(',')}{${d.join(';')}}`);
            }
        });
        expect(lines).toHaveLength(43);
        expect(crypto.createHash('sha256').update(lines.join('\n')).digest('hex')).toBe(SIDEBAR_HASH);
    });

    test('ADR-054: .admin-sidebar .filter-container .search__icon fill is unchanged', () => {
        const r = resolved('adminConsole', '.admin-sidebar .filter-container .search__icon');
        expect(r).toEqual({
            position: 'absolute',
            top: '7px',
            left: '22px',
            width: '16px',
            height: '16px',
            fill: 'rgba(var(--sys-sidebar-text-rgb), 0.64)',
        });
    });
});

// ---- 5. token rule on the added declarations (ADR-053) ------------------------------------------

describe('3b.4.22 ADR-053 token rule on added declarations', () => {
    const pick = (file: FileKey, sel: string, props?: string[]): Decl[] =>
        declsFor(css[file], sel).filter((d) => !props || props.includes(d.prop));

    const ADDED: Array<[FileKey, string, string[] | undefined]> = [
        ['adminConsole', A, ['background']],
        ['adminConsole', `${A}.admin`, ['background-color']],
        ['adminConsole', CONTAINER, undefined],
        ['adminConsole', PANEL_SEL, undefined],
        ['adminConsole', TH, undefined],
        ['adminConsole', TR, undefined],
        ['adminConsole', TR_HOVER, undefined],
        ['adminConsole', TD, undefined],
        ['adminConsole', HELP, ['color', 'font-size']],
        ['adminConsole', PANEL_TITLE, ['color', 'font-size', 'font-weight']],
        ['adminConsole', `${A} .admin-console__header`, ['border-bottom', 'background']],
        ['adminConsole', `${A} .admin-console-save`, ['border-top', 'background']],
        ['listTable', `${LT} thead`, undefined],
        ['listTable', LT_TR, ['height', 'color', 'font-size', 'font-weight']],
        ['listTable', LT_TH, ['background-color', 'padding-block-start', 'padding-block-end']],
        ['listTable', `${LT_TH}.pinned`, ['background-color']],
        ['listTable', `${LT_TH}.pinned:first-child::after`, ['background-color']],
        ['listTable', `${LT_TH}.pinned:last-child::before`, ['background-color']],
        ['listTable', `${LT_TH}.sortable:hover`, ['background-image']],
        ['listTable', `${LT_TH}.sortable > span.hoverSortingIcon`, ['color']],
        ['listTable', LT_BODY_TR, undefined],
        ['listTable', LT_BODY_TR_HOVER, ['background-color']],
        ['listTable', LT_PINNED_HOVER, undefined],
        ['listTable', `${LT_BODY_TR_HOVER} td.noRows`, ['background-color']],
        ['listTable', LT_TD, ['padding-block-start', 'padding-block-end']],
        ['listTable', `${LT_TD}.pinned`, ['background-color']],
        ['listTable', `${LT_TD}.pinned:first-child::after`, ['background-color']],
        ['listTable', `${LT_TD}.pinned:last-child::before`, ['background-color']],
        ['listTable', `${LT} tfoot`, undefined],
    ];

    test.each(ADDED)('%s %s: no hex, rgb literal, banned theme var, $var or v()', (file, sel, props) => {
        const decls = pick(file, sel, props);
        expect(decls.length).toBeGreaterThan(0);
        expect(tokenViolations(decls)).toEqual([]);
    });

    test.each(ADDED)('%s %s: every --sp-* var used is a defined token', (file, sel, props) => {
        const used = pick(file, sel, props).flatMap((d) => [...d.value.matchAll(/var\((--sp-[\w-]+)/g)].map((m) => m[1]));
        expect(used.filter((v) => !knownSp.has(v))).toEqual([]);
    });
});

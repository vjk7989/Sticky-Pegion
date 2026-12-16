// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

// 3b.3.7 groups a-h: icon `fill:` rules become `color:`. The generated icons are stroke SVGs
// (fill="none", stroke="currentColor"), so a CSS `fill` on them floods the outline into a solid blob.
// The expectations come from __fixtures__/icon_fill_to_color_a_h.json, generated once from
// `git diff -U0 92868e27 -- <group a-h files>` (one entry per removed or changed fill). Every removed `fill:` must
// be matched by a `color:` with the same value (or the entry's explicit correctedValue) on the same selector path
// (or the nearest ancestor that sets color), unless the old value was currentColor, which the stroke already uses.
// No git history is needed at test time (CI checks out with fetch-depth 1).

const channelsRoot = path.resolve(__dirname, '../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');

// Group a-h files (relative to webapp/channels/src). Group e is in the list but has no changes.
const FILES = [
    'components/admin_console/admin_user_card/admin_user_card.scss',
    'components/admin_console/content_flagging/delivery_tracking/channel_multiselector.scss',
    'components/admin_console/content_flagging/user_multiselector/user_profile_pill.scss',
    'components/admin_console/ip_filtering/add_edit_ip_filter_modal.scss',
    'components/admin_console/ip_filtering/save_confirmation_modal.scss',
    'components/admin_console/system_user_detail/system_user_detail.scss',
    'components/admin_console/workspace-optimization/dashboard.scss',
    'components/advanced_text_editor/advanced_text_editor.scss',
    'components/advanced_text_editor/send_button/send_button.scss',
    'components/app_bar/app_bar.scss',
    'components/apps_form/apps_form_component.scss',
    'components/browse_channels/browse_channels.scss',
    'components/burn_on_read/burn_on_read_label.scss',
    'components/channel_attributes/missing_required_attributes_notice.scss',
    'components/cloud_preview_modal/preview_modal_content.scss',
    'components/common/circular_chart/circular_chart.scss',
    'components/custom_status/custom_status.scss',
    'components/drafts/draft_actions/action.scss',
    'components/drafts/drafts_link/drafts_link.scss',
    'components/global_header/left_controls/left_controls.scss',
    'components/header_footer_route/header.scss',
    'components/hint-toast/hint_toast.scss',
    'components/invitation_modal/add_to_channels.scss',
    'components/invitation_modal/result_table.scss',
    'components/mobile_sidebar_right/mobile_sidebar_right.scss',
    'components/no_results_indicator/no_results_indicator.scss',
    'components/plugin_link_tooltip/plugin_link_tooltip.scss',
    'components/plugin_marketplace/marketplace_modal.scss',
    'components/post_view/acknowledgements/post_acknowledgements.scss',
    'components/post_view/reaction/reaction.scss',
    'components/preparing_workspace/invite_members_link.scss',
    'components/product_rail/product_rail.scss',
    'components/property_fields/user_attribute_fields/user_attribute_fields.scss',
    'components/scroll_to_bottom_toast/scroll_to_bottom_toast.scss',
    'components/sidebar/unread_channel_indicator/unread_channel_indicator.scss',
    'components/threading/global_threads_link/global_threads_link.scss',
    'components/toast/toast.scss',
    'components/user_account_menu/user_account_menu.scss',
    'components/widgets/inputs/channels_input.scss',
    'components/widgets/inputs/users_emails_input.scss',
];

// Compiled `<selector> svg { fill: ... }` rules in changed files that are allowed to keep fill, by selector.
// Each one targets a custom solid SVG with no fill/stroke attributes of its own.
const KEPT_FILL_EXCEPTIONS: Array<{file: string; selector: string; reason: string}> = [
    {
        file: 'components/admin_console/content_flagging/delivery_tracking/channel_multiselector.scss',
        selector: '.ChannelSelectorPill .Remove svg',
        reason: 'CloseCircleSolidIcon (widgets/icons, solid path, no fill attribute)',
    },
];

// Charts, logos, illustrations and tooltip arrows are out of scope.
const OUT_OF_SCOPE_SELECTOR = /logo|chart|circle|arrow|illustration/i;

// ---------- sass ----------

function loadSass() {
    const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
    const entry = candidates.find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error('sass package not found');
    }
    return require(entry);
}

type CompiledRule = {selectors: string[]; decls: Array<[string, string]>};

// Leaf rules only (no nested braces); rules inside @media still match because the regex starts after the '{'.
function parseCompiled(css: string): CompiledRule[] {
    const rules: CompiledRule[] = [];
    const re = /([^{}]+)\{([^{}]*)\}/g;
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
    let m;
    while ((m = re.exec(clean)) !== null) {
        const selectors = m[1].split(',').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
        const decls: Array<[string, string]> = [];
        for (const d of m[2].split(';')) {
            const idx = d.indexOf(':');
            if (idx > 0) {
                decls.push([d.slice(0, idx).trim(), d.slice(idx + 1).trim()]);
            }
        }
        rules.push({selectors, decls});
    }
    return rules;
}

const compiledCache = new Map<string, {css: string; rules: CompiledRule[]}>();
function compile(relPath: string) {
    if (!compiledCache.has(relPath)) {
        const sass = loadSass();
        const result = sass.compile(path.join(srcDir, relPath), {
            loadPaths: [sassDir, srcDir],
            quietDeps: true,
            logger: sass.Logger.silent,
        });
        compiledCache.set(relPath, {css: result.css, rules: parseCompiled(result.css)});
    }
    return compiledCache.get(relPath)!;
}

// ---------- scss source structure (dependency-free brace scanner) ----------

type SrcDecl = {line: number; prop: string; value: string; path: string[]};
type SrcBlock = {path: string[]; decls: SrcDecl[]};
type SrcTree = {decls: SrcDecl[]; blocks: SrcBlock[]};

const normSel = (s: string) => s.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();
const keyOf = (p: string[]) => p.join(' >> ');
const normVal = (v: string) => v.replace(/\s+/g, ' ').trim().replace(/^currentcolor$/i, 'currentColor');

function parseScss(text: string): SrcTree {
    const decls: SrcDecl[] = [];
    const blocks: SrcBlock[] = [];
    const stack: SrcBlock[] = [];
    let buf = '';
    let bufLine = 0;
    let line = 1;

    const flushDecl = () => {
        const t = buf.trim();
        if (t && stack.length) {
            const idx = t.indexOf(':');
            if (idx > 0 && (/^[\w-]+$/).test(t.slice(0, idx).trim())) {
                const d = {line: bufLine, prop: t.slice(0, idx).trim(), value: normVal(t.slice(idx + 1)), path: stack[stack.length - 1].path};
                decls.push(d);
                stack[stack.length - 1].decls.push(d);
            }
        }
        buf = '';
    };

    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '\n') {
            line++;
        }
        if (c === '/' && text[i + 1] === '*') {
            const end = text.indexOf('*/', i + 2);
            const stop = end === -1 ? text.length : end + 2;
            line += (text.slice(i, stop).match(/\n/g) || []).length;
            i = stop - 1;
            continue;
        }
        if (c === '/' && text[i + 1] === '/' && (i === 0 || (/\s/).test(text[i - 1]))) {
            const end = text.indexOf('\n', i);
            i = (end === -1 ? text.length : end) - 1;
            continue;
        }
        if (c === '#' && text[i + 1] === '{') {
            const end = text.indexOf('}', i);
            buf += text.slice(i, end + 1);
            i = end;
            continue;
        }
        if (c === '\'' || c === '"') {
            const end = text.indexOf(c, i + 1);
            buf += text.slice(i, end + 1);
            i = end;
            continue;
        }
        if (!buf.trim() && !(/\s/).test(c)) {
            bufLine = line;
        }
        if (c === '{') {
            const parentPath = stack.length ? stack[stack.length - 1].path : [];
            const block = {path: [...parentPath, normSel(buf)], decls: []};
            blocks.push(block);
            stack.push(block);
            buf = '';
        } else if (c === ';') {
            flushDecl();
        } else if (c === '}') {
            flushDecl();
            stack.pop();
        } else {
            buf += c;
        }
    }
    return {decls, blocks};
}

const lastColorAt = (tree: SrcTree, p: string[]): string | undefined => {
    const k = keyOf(p);
    let found: string | undefined;
    for (const b of tree.blocks) {
        if (keyOf(b.path) === k) {
            for (const d of b.decls) {
                if (d.prop === 'color') {
                    found = d.value;
                }
            }
        }
    }
    return found;
};

const isGuarded = (p: string[]) => p.some((s) => (/:not\(\[fill=['"]?none['"]?\]\)/).test(s));

// ---------- fixture ----------

type FixtureEntry = {
    file: string;
    selectorPath: string[];
    oldLine: number; // line in the base commit, informational only
    oldFill: string;
    correctedValue?: string; // explicit, reviewed correction of a broken old value
    correctionNote?: string;
    blockRemoved: boolean;
    newDecl: {prop: string; value: string} | null;
};
type Fixture = {base: string; generatedFrom: string; changedFiles: string[]; entries: FixtureEntry[]};

const FIXTURE: Fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '__fixtures__', 'icon_fill_to_color_a_h.json'), 'utf8'));
const CHANGED_FILES = FIXTURE.changedFiles;
const ENTRIES = FIXTURE.entries;

// ADR-071 (3b.7.29): a fill recorded as var(--button-bg) now lives on as text colour var(--sp-link).
const asText = (v: string) => (v === 'var(--button-bg)' || v === 'functions.v(button-bg)' ? 'var(--sp-link)' : v);
const expectedColor = (e: FixtureEntry) => asText(normVal(e.correctedValue ?? e.oldFill));

const treeCache = new Map<string, SrcTree>();
function newTree(file: string): SrcTree {
    if (!treeCache.has(file)) {
        treeCache.set(file, parseScss(fs.readFileSync(path.join(srcDir, file), 'utf8')));
    }
    return treeCache.get(file)!;
}

const label = (e: FixtureEntry) => `${e.file.replace(/^components\//, '')}:${e.oldLine} ${e.selectorPath[e.selectorPath.length - 1]}`;

// ---------- tests ----------

describe('3b.3.7 a-h: changed stylesheets compile', () => {
    test.each(FILES)('%s compiles with the repo sass', (file) => {
        expect(() => compile(file)).not.toThrow();
        expect(compile(file).css.length).toBeGreaterThan(0);
    });

    test('the fixture is non-empty and stays inside the group a-h files', () => {
        expect(ENTRIES.length).toBeGreaterThan(0);
        expect(CHANGED_FILES.length).toBeGreaterThan(0);
        for (const f of CHANGED_FILES) {
            expect(FILES).toContain(f);
        }
        for (const e of ENTRIES) {
            expect(CHANGED_FILES).toContain(e.file);
        }
    });

    test('every file named in the fixture exists (a moved file fails loudly)', () => {
        const files = [...new Set([...CHANGED_FILES, ...ENTRIES.map((e) => e.file)])];
        const missing = files.filter((f) => !fs.existsSync(path.join(srcDir, f)));
        expect(missing).toEqual([]);
    });

    test('correctedValue is used only with a note and only where it differs from the old fill', () => {
        for (const e of ENTRIES.filter((x) => x.correctedValue !== undefined)) {
            expect(e.correctionNote).toBeTruthy();
            expect(normVal(e.correctedValue!)).not.toBe(normVal(e.oldFill));
        }
    });

    test.each(ENTRIES.map((e) => ({...e, name: label(e)})))('$name: selector path matches the working tree (kept or removed as recorded)', (e) => {
        const tree = newTree(e.file);
        const has = (p: string[]) => tree.blocks.some((b) => keyOf(b.path) === keyOf(p));
        expect(has(e.selectorPath)).toBe(!e.blockRemoved);
        if (e.selectorPath.length > 1) {
            expect(has(e.selectorPath.slice(0, -1))).toBe(true);
        }
    });
});

describe('3b.3.7 a-h: every removed icon fill keeps its colour as `color`', () => {
    const cases = ENTRIES.map((e) => ({...e, name: `${label(e)} fill: ${e.oldFill}`}));

    test.each(cases)('$name', (e) => {
        const tree = newTree(e.file);
        const p = e.selectorPath;

        // The rule must not still carry an unguarded fill.
        const stillFilled = tree.decls.filter((d) => keyOf(d.path) === keyOf(p) && d.prop === 'fill' && d.value !== 'none');
        expect(stillFilled).toEqual([]);

        if (normVal(e.oldFill) === 'currentColor' && e.correctedValue === undefined) {
            // Dropped: the stroke is already currentColor, so the effective colour is unchanged.
            return;
        }

        // Same selector path sets color: <old fill>, or (for `> svg` children) the nearest ancestor does.
        let effective: string | undefined;
        for (let n = p.length; n > 0 && effective === undefined; n--) {
            effective = lastColorAt(tree, p.slice(0, n));
        }
        expect(effective).toBe(expectedColor(e));
    });
});

describe('3b.3.7 a-h: replacements add no colour change and no new unguarded fill', () => {
    const replaced = ENTRIES.filter((e) => e.newDecl).map((e) => ({...e, name: `${label(e)} color: ${e.newDecl!.value}`}));

    test('the fixture records at least one fill -> color replacement', () => {
        expect(replaced.length).toBeGreaterThan(0);
    });

    test.each(replaced)('$name replaces the fill with the same value (or its recorded correction)', (e) => {
        expect(e.newDecl!.prop).toBe('color');
        expect(asText(normVal(e.newDecl!.value))).toBe(expectedColor(e));

        // The working tree has that color on the same selector path.
        const colors = newTree(e.file).decls.filter((d) => keyOf(d.path) === keyOf(e.selectorPath) && d.prop === 'color').map((d) => d.value);
        expect(colors).toContain(asText(normVal(e.newDecl!.value)));
    });

    test.each(CHANGED_FILES)('%s: no fill declaration at a fixture selector path outside a svg:not([fill=\'none\']) guard', (file) => {
        const paths = new Set(ENTRIES.filter((e) => e.file === file).map((e) => keyOf(e.selectorPath)));
        const bad = newTree(file).decls.
            filter((d) => d.prop === 'fill' && d.value !== 'none' && paths.has(keyOf(d.path)) && !isGuarded(d.path)).
            map((d) => `${keyOf(d.path)} (line ${d.line})`);
        expect(bad).toEqual([]);
    });

    test.each(replaced)('$name compiles to a real CSS value (no unresolved sass function)', (e) => {
        const value = normVal(e.newDecl!.value);
        const cssFunctions = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'var', 'calc', 'color-mix']);
        const fnNames = [...value.matchAll(/([\w.-]+)\(/g)].map((m) => m[1]);
        const unknown = fnNames.filter((f) => !cssFunctions.has(f));
        if (unknown.length === 0) {
            return;
        }

        // A sass function (e.g. functions.v) is fine only if it resolved; its literal must not reach the CSS.
        const leaked = compile(e.file).rules.flatMap((r) => r.decls).filter(([prop, v]) => prop === 'color' && v === value);
        expect(leaked).toEqual([]);
    });
});

describe('3b.3.7f: no unresolved sass v() reaches the compiled CSS of a changed a-h file', () => {
    // functions.v($x) compiles to var(--$x). A bare v(...) without `@use 'utils/functions'` compiles to the literal
    // v(...), which browsers drop (apps_form_component.scss:50 and custom_status.scss:177 had this).
    const UNRESOLVED_V = /(^|[^\w-])([\w-]+\.)?v\(/;

    test('the matcher flags v() and functions.v() but not var() or rgba(var())', () => {
        expect(UNRESOLVED_V.test('v(button-bg)')).toBe(true);
        expect(UNRESOLVED_V.test('functions.v(button-bg)')).toBe(true);
        expect(UNRESOLVED_V.test('rgba(v(button-bg-rgb), 0.5)')).toBe(true);
        expect(UNRESOLVED_V.test('var(--button-bg)')).toBe(false);
        expect(UNRESOLVED_V.test('rgba(var(--button-bg-rgb), 0.08)')).toBe(false);
        expect(UNRESOLVED_V.test('')).toBe(false);
    });

    test.each(CHANGED_FILES)('%s: no compiled color or fill is a v() call', (file) => {
        const leaked = compile(file).rules.flatMap((r) => r.decls.map(([prop, v]) => ({sel: r.selectors.join(', '), prop, v}))).
            filter(({prop, v}) => (prop === 'color' || prop === 'fill') && UNRESOLVED_V.test(v)).
            map(({sel, prop, v}) => `${sel} { ${prop}: ${v} }`);
        expect(leaked).toEqual([]);
    });

    test('custom_status: compiled .statusSuggestion__row:active has color: var(--sp-link)', () => {
        const rules = compile('components/custom_status/custom_status.scss').rules.filter((r) => r.selectors.includes('.statusSuggestion__row:active'));
        expect(rules.length).toBeGreaterThan(0);
        const colors = rules.flatMap((r) => r.decls).filter(([p]) => p === 'color').map(([, v]) => v);
        expect(colors[colors.length - 1]).toBe('var(--sp-link)');
    });
});

describe('3b.3.7 a-h: compiled `... svg` rules in changed files carry no fill', () => {
    const SVG_END = /(^|[\s>+~])svg((\[[^\]]*\])|(:[\w-]+(\([^)]*\))?))*$/;
    const GUARD = /svg:not\(\[fill=['"]?none['"]?\]\)/;

    test.each(CHANGED_FILES)('%s', (file) => {
        const offenders: string[] = [];
        for (const rule of compile(file).rules) {
            const fill = rule.decls.filter(([p]) => p === 'fill').map(([, v]) => v);
            if (!fill.length || fill.every((v) => v === 'none')) {
                continue;
            }
            for (const sel of rule.selectors) {
                if (!SVG_END.test(sel) || GUARD.test(sel) || OUT_OF_SCOPE_SELECTOR.test(sel)) {
                    continue;
                }
                if (KEPT_FILL_EXCEPTIONS.some((e) => e.file === file && e.selector === sel)) {
                    continue;
                }
                offenders.push(`${sel} { fill: ${fill.join(', ')} }`);
            }
        }
        expect(offenders).toEqual([]);
    });

    test('the encoded exceptions still exist (a stale exception would hide nothing)', () => {
        for (const e of KEPT_FILL_EXCEPTIONS) {
            const rule = compile(e.file).rules.find((r) => r.selectors.includes(e.selector) && r.decls.some(([p]) => p === 'fill'));
            expect(rule).toBeDefined();
        }
    });

    test('product_rail keeps fill only behind the svg:not([fill=\'none\']) guard, on both icon wrappers', () => {
        const rules = compile('components/product_rail/product_rail.scss').rules;
        const filled = rules.filter((r) => r.decls.some(([p, v]) => p === 'fill' && v !== 'none'));
        const sels = filled.flatMap((r) => r.selectors);
        expect(sels).toEqual(expect.arrayContaining(['.ProductRail__icon svg:not([fill=none])', '.ProductRail__menuIcon svg:not([fill=none])']));
        for (const s of sels) {
            expect(s).toMatch(GUARD);
        }

        // Sizing stays on the unguarded svg rule, so stroke icons are still 20px / 18px.
        const size = (sel: string) => rules.find((r) => r.selectors.includes(sel) && r.decls.some(([p]) => p === 'width'));
        expect(size('.ProductRail__icon svg')?.decls).toEqual(expect.arrayContaining([['width', '20px'], ['height', '20px']]));
        expect(size('.ProductRail__menuIcon svg')?.decls).toEqual(expect.arrayContaining([['width', '18px'], ['height', '18px']]));
    });

    test('product_rail guards sit at source lines 96-100 and 385-389 (AC; moved by 3b.4.2, ADR-054)', () => {
        const lines = fs.readFileSync(path.join(srcDir, 'components/product_rail/product_rail.scss'), 'utf8').split(/\r?\n/);
        const guardLines = lines.map((l, i) => (l.includes('svg:not([fill=\'none\'])') ? i + 1 : 0)).filter(Boolean);
        expect(guardLines).toHaveLength(2);
        expect(guardLines[0]).toBeGreaterThanOrEqual(96);
        expect(guardLines[0]).toBeLessThanOrEqual(100);
        expect(guardLines[1]).toBeGreaterThanOrEqual(385);
        expect(guardLines[1]).toBeLessThanOrEqual(389);
    });
});

describe('3b.3.7 a-h: kept-solid icons are still coloured by their CSS fill', () => {
    const iconsDir = path.join(srcDir, 'components/widgets/icons');
    const fillAttr = /\bfill\s*[=:]/;
    const strokeAttr = /\bstroke\s*=\s*['"{]([^'"}]*)/g;

    test.each(['close_circle_solid_icon.tsx', 'checkbox_checked_icon.tsx'])('%s has no fill attribute and no painting stroke', (file) => {
        const source = fs.readFileSync(path.join(iconsDir, file), 'utf8');
        expect(source).toMatch(/<svg/);
        expect(source).not.toMatch(fillAttr);

        // CheckboxCheckedIcon sets stroke='none' on a <g>; that disables strokes, it does not paint.
        const strokes = [...source.matchAll(strokeAttr)].map((m) => m[1]);
        for (const s of strokes) {
            expect(s).toBe('none');
        }
    });

    test('the kept fill rules for those icons still exist in compiled CSS', () => {
        const pill = compile('components/admin_console/content_flagging/delivery_tracking/channel_multiselector.scss').rules;
        expect(pill.some((r) => r.selectors.includes('.ChannelSelectorPill .Remove svg') && r.decls.some(([p, v]) => p === 'fill' && v !== 'none'))).toBe(true);

        const checkbox = compile('components/browse_channels/browse_channels.scss').rules;
        expect(checkbox.some((r) => r.selectors.some((s) => s.endsWith('.get-app__checkbox svg')) && r.decls.some(([p, v]) => p === 'fill' && v !== 'none'))).toBe(true);
    });
});

// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';

// Helpers for the 3b.4 restyle tests: compile an scss file, pick the declarations of one selector and check
// them against the token-use rule (ADR-053, docs/plans/phase-3b-restyle.md §1 as amended by §8.9).

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');

export type Decl = {prop: string; value: string};

function loadSass() {
    // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
    const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
    const entry = candidates.find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error('sass.node.js not found');
    }
    // eslint-disable-next-line global-require, @typescript-eslint/no-require-imports
    return require(entry);
}

export function compileScss(file: string): string {
    const sass = loadSass();
    return sass.compile(path.resolve(file), {loadPaths: [sassDir, srcDir], quietDeps: true, logger: sass.Logger.silent}).css;
}

function insideAtRule(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return true;
        }
    }
    return false;
}

// Declarations of every rule whose selector list contains `selector` exactly. Rules nested in at-rules
// (@media, @supports, @keyframes) are skipped unless includeAtRules is set.
export function declsFor(css: string, selector: string, includeAtRules = false): Decl[] {
    const out: Decl[] = [];
    postcss.parse(css).walkRules((rule) => {
        if (!rule.selectors.includes(selector) || (!includeAtRules && insideAtRule(rule))) {
            return;
        }
        rule.walkDecls((d) => {
            if (d.parent === rule) {
                out.push({prop: d.prop, value: d.value});
            }
        });
    });
    return out;
}

// Banned theme vars; their -rgb forms are banned too, except --button-bg-rgb (primary tints, ADR-053).
const BANNED_VARS = new Set([
    '--center-channel-bg', '--sidebar-bg', '--sidebar-teambar-bg', '--button-bg', '--button-color', '--link-color',
    '--online-indicator', '--away-indicator', '--dnd-indicator', '--center-channel-color', '--sidebar-text',
]);
const BANNED_VAR_PATTERNS = [/^--(center-channel-color|sidebar-text)-\d+$/, /^--(radius|elevation)-/];

function bannedVar(name: string): boolean {
    if (name === '--button-bg-rgb') {
        return false;
    }
    const base = name.replace(/-rgb$/, '');
    return BANNED_VARS.has(base) || BANNED_VAR_PATTERNS.some((re) => re.test(base));
}

// Returns one message per violation: hex, literal rgb()/rgba(), banned theme var, `$` variable, or an unresolved
// v()/functions.v() call (sass leaves it as a literal when utils/functions is not used, and the browser drops it).
// `--sidebar-text-hover-bg` and the other theme-editor slots in the allowed list are not flagged.
// rgba(var(--x-rgb), a) is judged by `--x-rgb` alone, so it passes when that var is allowed or a --sp-* token.
export function tokenViolations(decls: Decl[]): string[] {
    const out: string[] = [];
    for (const {prop, value} of decls) {
        const at = `${prop}: ${value}`;
        if ((/#[0-9a-f]{3,8}\b/i).test(value)) {
            out.push(`hex: ${at}`);
        }
        if ((/\b(rgba?|hsla?)\(\s*[\d.]/i).test(value)) {
            out.push(`rgb/hsl literal: ${at}`);
        }
        if ((/\$[a-z_-]/i).test(value)) {
            out.push(`sass variable: ${at}`);
        }
        if ((/\bv\(/).test(value)) {
            out.push(`unresolved v(): ${at}`);
        }
        for (const m of value.matchAll(/var\(\s*(--[\w-]+)/g)) {
            if (bannedVar(m[1])) {
                out.push(`banned var ${m[1]}: ${at}`);
            }
        }
    }
    return out;
}

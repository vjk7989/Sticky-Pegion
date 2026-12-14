// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

// A2-a: MattermostLogo now renders an <img> instead of an inline <svg>. Every stylesheet rule that sized the logo's
// svg in one of its caller contexts must size the img the same way. Each changed file is compiled with the repo's
// sass package, and the compiled rules are checked; nothing is rendered.

const channelsRoot = path.resolve(__dirname, '../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');

function loadSass() {
    const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
    const entry = candidates.find((c) => fs.existsSync(c));
    expect(entry).toBeDefined();
    return require(entry!);
}

type Rule = {selectors: string[]; decls: Record<string, string>};

function stripComments(css: string): string {
    return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

// Leaf rules only (no nested braces). Rules inside @media still match because the regex starts after the '{'.
function parseRules(css: string): Rule[] {
    const rules: Rule[] = [];
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    const clean = stripComments(css);
    while ((m = re.exec(clean)) !== null) {
        const selectors = m[1].split(',').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
        const decls: Record<string, string> = {};
        for (const d of m[2].split(';')) {
            const idx = d.indexOf(':');
            if (idx > 0) {
                decls[d.slice(0, idx).trim()] = d.slice(idx + 1).trim();
            }
        }
        rules.push({selectors, decls});
    }
    return rules;
}

const compiledCache = new Map<string, Rule[]>();
function compiledRules(relPath: string): Rule[] {
    if (!compiledCache.has(relPath)) {
        const sass = loadSass();
        const result = sass.compile(path.join(srcDir, relPath), {
            loadPaths: [sassDir, srcDir],
            quietDeps: true,
            logger: sass.Logger.silent,
        });
        compiledCache.set(relPath, parseRules(result.css));
    }
    return compiledCache.get(relPath)!;
}

type Case = {
    name: string;
    file: string;
    context: string; // compiled selector up to (not including) the trailing svg/img
    width: string;
    height: string;
};

const CASES: Case[] = [
    {name: 'about modal logo', file: 'sass/routes/_about-modal.scss', context: '.modal .about-modal .about-modal__logo', width: '125px', height: '125px'},
    {name: 'cloud about modal logo', file: 'components/about_build_modal/about_build_modal_cloud/about_build_modal_cloud.scss', context: '.about-modal.cloud .modal-content .modal-body .about-modal__logo', width: '104px', height: '104px'},
    {name: 'mobile about modal logo', file: 'sass/responsive/_mobile.scss', context: '.app__body .modal .about-modal .about-modal__logo', width: '100px', height: '100px'},
    {name: 'system notice logo', file: 'sass/components/_system-notice.scss', context: '.system-notice__logo', width: '20px', height: '20px'},
    {name: 'cloud preview modal sku logo', file: 'components/cloud_preview_modal/preview_modal_content.scss', context: '.preview-modal-content__sku-label-logo', width: '100%', height: '100%'},
    {name: 'post system-message icon', file: 'sass/components/_post.scss', context: '.post .post__img .icon', width: '32px', height: '32px'},
];

describe('A2-a logo img sizing in compiled CSS (AC3)', () => {
    test.each(CASES)('$name: one rule sizes both svg and img at $width x $height', ({file, context, width, height}) => {
        const rules = compiledRules(file);
        const svgSel = `${context} svg`;
        const imgSel = `${context} img`;

        const svgRules = rules.filter((r) => r.selectors.includes(svgSel) && r.decls.width);
        expect(svgRules).toHaveLength(1);

        const [rule] = svgRules;
        expect(rule.selectors).toContain(imgSel);
        expect(rule.decls.width).toBe(width);
        expect(rule.decls.height).toBe(height);
    });

    test.each(CASES)('$name: no other rule gives the img a different width or height', ({file, context, width, height}) => {
        const imgSel = `${context} img`;
        const imgRules = compiledRules(file).filter((r) => r.selectors.includes(imgSel));
        expect(imgRules.length).toBeGreaterThan(0);
        for (const r of imgRules) {
            if (r.decls.width !== undefined) {
                expect(r.decls.width).toBe(width);
            }
            if (r.decls.height !== undefined) {
                expect(r.decls.height).toBe(height);
            }
        }
    });

    test.each(CASES)('$name: source keeps svg and img in the same selector list', ({file}) => {
        const source = fs.readFileSync(path.join(srcDir, file), 'utf8');
        expect(source).toMatch(/\bsvg,\s*\n?\s*img\s*\{/);
    });

    test('_about-modal.scss no longer has the svg-only `path { fill: inherit }` rule', () => {
        const source = fs.readFileSync(path.join(sassDir, 'routes', '_about-modal.scss'), 'utf8');
        expect(source).not.toMatch(/\bpath\s*\{[^}]*fill:\s*inherit/);

        const compiled = compiledRules('sass/routes/_about-modal.scss');
        const pathRules = compiled.filter((r) => r.selectors.some((s) => (/\.about-modal__logo path$/).test(s)));
        expect(pathRules).toEqual([]);
    });
});

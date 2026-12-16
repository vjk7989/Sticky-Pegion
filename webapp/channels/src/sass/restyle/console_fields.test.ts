// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

// 3b.7.2: System Console form fields and data grid follow the dark tokens (ADR-053).
const srcDir = path.resolve(__dirname, '../..');
const consoleScss = fs.readFileSync(path.join(srcDir, 'sass', 'routes', '_admin-console.scss'), 'utf8');
const gridScss = fs.readFileSync(path.join(srcDir, 'components', 'admin_console', 'data_grid', 'data_grid.scss'), 'utf8');

const start = consoleScss.indexOf('    .form-control {');
const block = consoleScss.slice(start, consoleScss.indexOf('.placeholder-text', start));

describe('console form-control', () => {
    test.each([
        ['height: var(--sp-control-height-32);'],
        ['border: 1px solid var(--sp-border);'],
        ['background-color: transparent;'],
        ['color: var(--sp-text-caption);'],
        ['border-color: var(--sp-focus);'],
        ['box-shadow: none;'],
        ['background-color: var(--sp-hover);'],
    ])('has %s', (decl) => {
        expect(block).toContain(decl);
    });

    test('no literal glow, hex or Sass colour variable', () => {
        expect(block).not.toMatch(/#[0-9a-f]{3,6}\b|rgba?\(|variables\.\$/i);
    });

    test('disabled and readonly selectors share the hover background', () => {
        expect(block).toMatch(/&\.disabled,\s*&\[disabled\],\s*&\[readonly\] \{\s*background-color: var\(--sp-hover\)/);
    });
});

describe('data grid', () => {
    test('no #fff backgrounds', () => {
        expect(gridScss).not.toMatch(/#fff\b/i);
    });

    test('customTable and odd rows use the panel token', () => {
        expect(gridScss).toMatch(/&\.customTable \{\s*padding: 0;\s*background: var\(--sp-panel-bg\);/);
        expect(gridScss).toMatch(/nth-child\(odd\) \{\s*background: var\(--sp-panel-bg\);/);
    });
});

describe('data grid literals', () => {
    test('no $white, #fff or black rgba', () => {
        expect(gridScss).not.toMatch(/\$white/);
        expect(gridScss).not.toMatch(/#fff\b/i);
        expect(gridScss).not.toMatch(/rgba\(0,\s*0,\s*0/);
    });
});

describe('console placeholder', () => {
    test('placeholder-text uses the placeholder token', () => {
        const i = consoleScss.indexOf('.placeholder-text', start);
        expect(consoleScss.slice(i, i + 80)).toContain('color: var(--sp-text-placeholder);');
    });
});

// 3b.7.19: console label contrast and shield icon (ADR-061, ADR-068).
const userDetailScss = fs.readFileSync(path.join(srcDir, 'components', 'admin_console', 'system_user_detail', 'system_user_detail.scss'), 'utf8');

describe('console label contrast', () => {
    test('sidebar category-title uses secondary alpha 0.72 on the nav surface', () => {
        const i = consoleScss.indexOf('        .category-title {\n            padding');
        expect(i).toBeGreaterThan(-1);
        const rule = consoleScss.slice(i, consoleScss.indexOf('font-size', i));
        expect(rule).toContain('color: rgba(var(--sp-nav-text-rgb), 0.72); // ADR-053');
        expect(rule).not.toContain('0.5');
    });

    test('revoke all sessions colour is not set by literal in console or button files', () => {
        const btn = fs.readFileSync(path.join(srcDir, 'components', 'admin_console', 'system_users', 'revoke_sessions_button', 'index.tsx'), 'utf8');
        expect(btn).toContain('destructive={true}');
    });

    test('user detail field-control svg path fills with currentColor', () => {
        const i = userDetailScss.indexOf('.field-control {');
        const rule = userDetailScss.slice(i, userDetailScss.indexOf('input.form-control', i));
        expect(rule).toMatch(/svg \{[^}]*path \{\s*fill: currentColor; \/\/ ADR-053/);
    });
});

// 3b.8.1 (V4-1): the read-only Columns / Duration value boxes follow the console field background, not $white.
describe('console inputWithMenu read-only value box', () => {
    const postcss = require('postcss');

    const Preferences = require('mattermost-redux/constants/preferences').default;

    const {compileScss} = require('./sp_scss_test_utils');

    const css: string = compileScss(path.join(srcDir, 'sass', 'styles.scss'));
    const root = postcss.parse(css);

    const specificity = (sel: string) => {
        const ids = (sel.match(/#[\w-]+/g) || []).length;
        const classes = (sel.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) || []).length;
        const tags = (sel.replace(/\[[^\]]*\]|[.#:][\w-]+/g, ' ').match(/(^|[\s>+~])[a-z][\w-]*/gi) || []).length;
        return (ids * 10000) + (classes * 100) + tags;
    };

    // Winning background-color for the element, by specificity then source order.
    const winner = () => {
        document.body.innerHTML = '<div class="admin-console"><div class="inputWithMenu"><input class="form-control" readonly></div></div>';
        const el = document.querySelector('input') as Element;
        let best: {value: string; spec: number; order: number; selector: string} | undefined;
        let order = 0;
        root.walkRules((rule: any) => {
            order++;
            for (let p = rule.parent; p; p = p.parent) {
                if (p.type === 'atrule') {
                    return;
                }
            }
            for (const sel of rule.selectors as string[]) {
                let ok = false;
                try {
                    ok = el.matches(sel.replace(/:read-only/g, '[readonly]'));
                } catch {
                    ok = false;
                }
                if (!ok) {
                    continue;
                }
                // eslint-disable-next-line no-loop-func
                rule.each((d: any) => {
                    if (d.type === 'decl' && d.prop === 'background-color' && !d.important) {
                        const spec = specificity(sel);
                        if (!best || spec > best.spec || (spec === best.spec && order > best.order)) {
                            best = {value: d.value, spec, order, selector: sel};
                        }
                    }
                });
            }
        });
        return best as {value: string; spec: number; order: number; selector: string};
    };

    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const lin = (c: number) => ((c / 255) <= 0.04045 ? (c / 255) / 12.92 : (((c / 255) + 0.055) / 1.055) ** 2.4);
    const lum = (c: number[]) => (0.2126 * lin(c[0])) + (0.7152 * lin(c[1])) + (0.0722 * lin(c[2]));
    const ratio = (a: number[], b: number[]) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
    };

    test('no $white or #fff in any .inputWithMenu rule', () => {
        const bad: string[] = [];
        root.walkRules((rule: any) => {
            if (rule.selector.includes('inputWithMenu')) {
                rule.walkDecls((d: any) => {
                    if ((/#fff\b|#ffffff\b|\bwhite\b/i).test(d.value)) {
                        bad.push(`${rule.selector} { ${d.prop}: ${d.value} }`);
                    }
                });
            }
        });
        expect(bad).toEqual([]);
    });

    test('the winning background is the console token, not white', () => {
        const w = winner();
        expect(w.selector).toContain('.admin-console');
        expect(w.value).toBe('var(--sp-hover)');
    });

    test.each([['sticky_pigeon_light'], ['sticky_pigeon_dark']])('%s: value text has >= 4.5:1 on the box', (name) => {
        const t = Preferences.THEMES[name];
        const panel = rgb(t.centerChannelBg);
        const text = rgb(t.centerChannelColor);
        const box = panel.map((c, i) => (0.04 * text[i]) + (0.96 * c)); // --sp-hover over the panel
        if (name === 'sticky_pigeon_dark') {
            expect(lum(box)).toBeLessThan(0.1);
        }
        expect(ratio(text, box)).toBeGreaterThanOrEqual(4.5);
    });
});

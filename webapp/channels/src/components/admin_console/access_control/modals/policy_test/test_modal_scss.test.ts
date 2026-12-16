// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.3.5: the members-step search icon in the policy test modal is drawn by a
// ::before mask, not a compass-icons glyph. The mask must stay byte-equal to
// `.icon-magnify::before` in sp_icons/icons.css so the two can't drift.

import fs from 'fs';
import path from 'path';

import postcss from 'postcss';
import type {Declaration, Root, Rule} from 'postcss';
import * as sass from 'sass';

const SCSS_PATH = path.join(__dirname, 'test_modal.scss');
const ICONS_CSS_PATH = path.join(__dirname, '../../../../../sp_icons/icons.css');
const BEFORE_SELECTOR = '.TestResultsModal .GenericModal__body .filter-row .col-xs-12::before';

function compileScss(): Root {
    const css = sass.compileString(fs.readFileSync(SCSS_PATH, 'utf8'), {style: 'expanded'}).css;
    return postcss.parse(css);
}

function findRule(root: Root, selector: string): Rule {
    const matches: Rule[] = [];
    root.walkRules((rule) => {
        if (rule.selectors.includes(selector)) {
            matches.push(rule);
        }
    });
    expect(matches).toHaveLength(1);
    return matches[0];
}

function decls(rule: Rule, prop: string): string[] {
    const out: string[] = [];
    rule.each((node) => {
        if (node.type === 'decl' && (node as Declaration).prop === prop) {
            out.push((node as Declaration).value);
        }
    });
    return out;
}

function single(rule: Rule, prop: string): string {
    const values = decls(rule, prop);
    expect(values).toHaveLength(1);
    return values[0];
}

describe('policy test modal: magnify ::before mask (3b.3.5)', () => {
    const before = findRule(compileScss(), BEFORE_SELECTOR);
    const iconsRoot = postcss.parse(fs.readFileSync(ICONS_CSS_PATH, 'utf8'));
    const magnify = findRule(iconsRoot, '.icon-magnify::before');

    test('icons.css magnify source is a non-empty svg data URI', () => {
        const src = single(magnify, 'mask-image');
        expect(src.startsWith('url("data:image/svg+xml,')).toBe(true);
        expect(src.length).toBeGreaterThan('url("data:image/svg+xml,")'.length);
    });

    test('mask-image is byte-equal to .icon-magnify::before in icons.css', () => {
        expect(single(before, 'mask-image')).toBe(single(magnify, 'mask-image'));
    });

    test('-webkit-mask-image equals mask-image (both in the modal and in the source)', () => {
        expect(single(before, '-webkit-mask-image')).toBe(single(before, 'mask-image'));
        expect(single(magnify, '-webkit-mask-image')).toBe(single(magnify, 'mask-image'));
    });

    test('the mask is the magnify glyph, not some other icon', () => {
        // Rule-level identity: no other icons.css rule may carry this exact URI.
        const uri = single(before, 'mask-image');
        const owners: string[] = [];
        iconsRoot.walkDecls('mask-image', (decl) => {
            if (decl.value === uri) {
                owners.push((decl.parent as Rule).selector);
            }
        });

        // Font Awesome `search` shares the magnify mask (3b.3.8); nothing else may.
        expect(owners).toContain('.icon-magnify::before');
        expect(owners.filter((s) => s !== '.icon-magnify::before' && s !== '.fa.fa-search::before')).toEqual([]);
    });

    test('content is the empty string, not a codepoint', () => {
        expect(['""', "''"]).toContain(single(before, 'content'));
    });

    test('mask is painted with currentColor', () => {
        expect(single(before, 'background-color')).toBe('currentColor');
    });

    test('size stays 18px (both axes) and no font-size/font-family is left', () => {
        expect(single(before, 'width')).toBe('18px');
        expect(single(before, 'height')).toBe('18px');
        expect(decls(before, 'font-family')).toEqual([]);
        expect(decls(before, 'font')).toEqual([]);
        expect(decls(before, 'font-size')).toEqual([]);
    });

    test('mask is centred, not repeated, and scaled to the box (prefixed and unprefixed)', () => {
        for (const [prop, value] of [['mask-position', 'center'], ['mask-repeat', 'no-repeat'], ['mask-size', 'contain']]) {
            expect(single(before, prop)).toBe(value);
            expect(single(before, `-webkit-${prop}`)).toBe(value);
        }
    });

    test('compiled stylesheet has no compass-icons reference anywhere', () => {
        const css = compileScss().toString();
        expect(css.toLowerCase()).not.toContain(['compass', 'icons'].join('-'));
    });
});

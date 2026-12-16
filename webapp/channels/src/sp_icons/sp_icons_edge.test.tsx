// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Render parity of the generated sp_icons components against the compass
// component contract (3b.3.3, ADR-046): size, color, className, title, svg root.

import React from 'react';

import {render} from 'tests/react_testing_utils';

import ElementOfDeep from './components/element-of.js';
import glyphMap, * as icons from './components/index.js';
import MattermostDeep from './components/mattermost.js';

type IconComponent = React.ComponentType<Record<string, unknown>>;

const STROKE = ['account-minus-outline', 'webhook-outgoing', 'brand-facebook', 'bookmark'];
const FILLED = ['mattermost', 'element-of'];
const SAMPLE = [...STROKE, ...FILLED];

function renderGlyph(glyph: string, props: Record<string, unknown> = {}) {
    const Icon = (glyphMap as unknown as Record<string, IconComponent>)[glyph];
    const {container} = render(<Icon {...props}/>);
    return container.firstElementChild as SVGSVGElement;
}

describe('sp_icons components: render parity', () => {
    test('glyphMap is the default export and holds the named exports', () => {
        expect(Object.keys(glyphMap)).toHaveLength(355);
        expect((icons as Record<string, unknown>).MattermostIcon).toBe((glyphMap as Record<string, unknown>).mattermost);
        expect(MattermostDeep).toBe((glyphMap as Record<string, unknown>).mattermost);
        expect(ElementOfDeep).toBe((glyphMap as Record<string, unknown>)['element-of']);
    });

    test('every glyph renders a single svg root without throwing', () => {
        for (const glyph of Object.keys(glyphMap)) {
            const svg = renderGlyph(glyph);
            expect(svg.tagName.toLowerCase()).toBe('svg');
            expect(svg.childElementCount).toBeGreaterThan(0);
        }
    });

    test.each(SAMPLE)('%s defaults to 1em and currentColor', (glyph) => {
        const svg = renderGlyph(glyph);
        expect(svg.getAttribute('width')).toBe('1em');
        expect(svg.getAttribute('height')).toBe('1em');
        expect(svg.outerHTML).toContain('currentColor');
    });

    test.each(SAMPLE)('%s: size sets width and height (number and string)', (glyph) => {
        let svg = renderGlyph(glyph, {size: 18});
        expect(svg.getAttribute('width')).toBe('18');
        expect(svg.getAttribute('height')).toBe('18');
        svg = renderGlyph(glyph, {size: '2rem'});
        expect(svg.getAttribute('width')).toBe('2rem');
        expect(svg.getAttribute('height')).toBe('2rem');
    });

    test.each(SAMPLE)('%s: color overrides currentColor', (glyph) => {
        const svg = renderGlyph(glyph, {color: 'rgb(255, 0, 0)'});
        expect(svg.outerHTML).toContain('rgb(255, 0, 0)');
        expect(svg.outerHTML).not.toContain('currentColor');
    });

    test.each(SAMPLE)('%s: className, title, aria and data props pass through', (glyph) => {
        const svg = renderGlyph(glyph, {className: 'my-icon', title: 'Hello', 'aria-hidden': 'true', 'data-testid': 'ic'});
        expect(svg.getAttribute('class')).toBe('my-icon');
        expect(svg.getAttribute('title')).toBe('Hello');
        expect(svg.getAttribute('aria-hidden')).toBe('true');
        expect(svg.getAttribute('data-testid')).toBe('ic');
    });

    test.each(SAMPLE)('%s: no hex colour is baked in', (glyph) => {
        expect(renderGlyph(glyph).outerHTML).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    });

    test.each(STROKE)('%s: stroke svg with stroke-width 1.5', (glyph) => {
        const svg = renderGlyph(glyph);
        expect(svg.getAttribute('stroke-width')).toBe('1.5');
        expect(svg.getAttribute('stroke')).toBe('currentColor');
        expect(svg.getAttribute('stroke-linecap')).toBe('round');
    });

    test('a plain outline icon has fill none, a fill:true icon fills with color', () => {
        expect(renderGlyph('account-minus-outline').getAttribute('fill')).toBe('none');
        expect(renderGlyph('bookmark', {color: 'red'}).getAttribute('fill')).toBe('red');
    });

    test.each(FILLED)('%s: filled paths take the colour and carry no stroke', (glyph) => {
        const svg = renderGlyph(glyph, {color: 'blue'});
        expect(svg.getAttribute('fill')).toBe('blue');
        expect(svg.getAttribute('stroke')).toBeNull();
    });

    test('mattermost renders the pigeon (48x48 viewBox)', () => {
        expect(renderGlyph('mattermost').getAttribute('viewBox')).toBe('0 0 48 48');
    });

    test('a caller style merges without dropping the outline fill', () => {
        const svg = renderGlyph('account-minus-outline', {style: {opacity: 0.5}});
        expect(svg.style.opacity).toBe('0.5');
        expect(svg.style.fill).toBe('none');
    });

    test('size 0 falls back to 1em like compass', () => {
        const svg = renderGlyph('account-minus-outline', {size: 0});
        expect(svg.getAttribute('width')).toBe('1em');
    });
});

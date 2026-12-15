// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {render} from '@testing-library/react';
import React from 'react';

import {ProductBoardsIcon} from '@mattermost/compass-icons/components';

// 3b.3.7 group g: product_rail keeps `fill: currentColor` only for `svg:not([fill='none'])`, so solid SVGs are
// still painted while stroke icons (fill="none") are not flooded. The real compiled product_rail CSS is injected
// into jsdom and the computed `fill` is read. jsdom does not apply presentation attributes to the cascade, so an
// empty computed fill means "no stylesheet fill matched" and the fill="none" attribute stays in effect.

const channelsRoot = path.resolve(__dirname, '../..');
const srcDir = path.join(channelsRoot, 'src');

function compiledProductRailCss(): string {
    const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
    const entry = candidates.find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error('sass package not found');
    }
    const sass = require(entry);
    return sass.compile(path.join(srcDir, 'components/product_rail/product_rail.scss'), {
        loadPaths: [path.join(srcDir, 'sass'), srcDir],
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
}

const fillOf = (el: Element) => window.getComputedStyle(el).getPropertyValue('fill').trim().toLowerCase();

describe('3b.3.7 product_rail svg:not([fill=\'none\']) guard in the DOM', () => {
    let style: HTMLStyleElement;

    beforeAll(() => {
        style = document.createElement('style');
        style.textContent = compiledProductRailCss() + '\n.FillControl svg { fill: currentColor; }';
        document.head.appendChild(style);
    });

    afterAll(() => {
        style.remove();
    });

    test('control: jsdom applies an unguarded svg fill rule, so the guard checks below are meaningful', () => {
        const {container} = render(
            <div className='FillControl'>
                <svg
                    data-testid='bare'
                    fill='none'
                />
            </div>,
        );
        expect(fillOf(container.querySelector('svg')!)).toBe('currentcolor');
    });

    test.each(['ProductRail__icon', 'ProductRail__menuIcon'])('.%s: a plain solid svg (no fill attribute) gets fill: currentColor', (wrapper) => {
        const {container} = render(
            <div className={wrapper}>
                <svg viewBox='0 0 24 24'><path d='M0 0h24v24H0z'/></svg>
            </div>,
        );
        expect(fillOf(container.querySelector('svg')!)).toBe('currentcolor');
    });

    test.each(['ProductRail__icon', 'ProductRail__menuIcon'])('.%s: a bare svg with fill="none" is not matched by the fill rule', (wrapper) => {
        const {container} = render(
            <div className={wrapper}>
                <svg
                    viewBox='0 0 24 24'
                    fill='none'
                    stroke='currentColor'
                />
            </div>,
        );
        const svg = container.querySelector('svg')!;
        expect(fillOf(svg)).not.toBe('currentcolor');
        expect(svg.getAttribute('fill')).toBe('none');
    });

    test.each(['ProductRail__icon', 'ProductRail__menuIcon'])('.%s: the generated ProductBoardsIcon keeps fill none and a currentColor stroke', (wrapper) => {
        const {container} = render(
            <div className={wrapper}>
                <ProductBoardsIcon size={20}/>
            </div>,
        );
        const svg = container.querySelector('svg')!;
        expect(svg.getAttribute('fill')).toBe('none');
        expect(svg.getAttribute('stroke')).toBe('currentColor');
        expect(fillOf(svg)).not.toBe('currentcolor');
    });

    test('a solid svg whose fill attribute is not "none" is still painted (guard is not over-broad)', () => {
        const {container} = render(
            <div className='ProductRail__icon'>
                <svg fill='red'/>
            </div>,
        );
        expect(fillOf(container.querySelector('svg')!)).toBe('currentcolor');
    });

    test('empty wrapper renders nothing to colour (no crash, no stray svg)', () => {
        const {container} = render(<div className='ProductRail__icon'/>);
        expect(container.querySelector('svg')).toBeNull();
    });
});
